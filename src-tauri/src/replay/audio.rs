//! Audio du replay : son du PC (bouclage WASAPI de la sortie par défaut) et
//! micro facultatif, mélangés puis envoyés à FFmpeg en PCM brut.
//!
//! Synchronisation : chaque paquet WASAPI porte l'instant (QPC) de sa
//! première image ; il est rangé à cette position sur une piste dont
//! l'origine est T0, l'instant où FFmpeg est lancé. La vidéo est calée sur
//! le même T0 (voir `ffmpeg::capture_args`). Le PTS d'un échantillon vaut
//! donc son instant de capture moins T0, sans dépendre des délais du pipe.
//! Quand rien ne joue, Windows n'envoie aucun paquet : la piste est
//! complétée par du silence, la durée audio suit toujours l'horloge.

use std::collections::VecDeque;
use std::io::Write;
use std::process::ChildStdin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

pub const RATE: u32 = 48_000;
const CHANNELS: usize = 2;
/// Retard du mélange sur le temps réel : laisse aux paquets WASAPI (période
/// de ~10 ms) le temps d'arriver avant d'écrire leur créneau.
const LAG_FRAMES: i64 = RATE as i64 * 60 / 1000;
/// Écart toléré entre l'horodatage d'un paquet et la fin de la piste.
const TOLERANCE_FRAMES: i64 = RATE as i64 * 4 / 1000;
const MAX_TRACK_FRAMES: usize = RATE as usize * 2;
const MIC_GAIN: f32 = 1.0;

/// Horloge haute précision, en unités de 100 ns (celle des paquets WASAPI).
pub fn clock() -> i64 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
        let (mut count, mut frequency) = (0i64, 0i64);
        QueryPerformanceCounter(&mut count);
        QueryPerformanceFrequency(&mut frequency);
        (i128::from(count) * 10_000_000 / i128::from(frequency.max(1))) as i64
    }
    #[cfg(not(windows))]
    0
}

fn frame_at(time: i64, origin: i64) -> i64 {
    (i128::from(time - origin) * i128::from(RATE) / 10_000_000) as i64
}

/// Échantillons stéréo entrelacés, rangés par position (image 0 = T0).
#[derive(Default)]
struct Track {
    start: i64,
    samples: VecDeque<f32>,
}

impl Track {
    fn frames(&self) -> usize {
        self.samples.len() / CHANNELS
    }

    fn end(&self) -> i64 {
        self.start + self.frames() as i64
    }

    fn put(&mut self, position: i64, mut data: &[f32]) {
        if self.samples.is_empty() {
            self.start = position;
        } else {
            let end = self.end();
            if position > end + TOLERANCE_FRAMES {
                // Trou (silence non signalé) : complété par du silence.
                let gap = ((position - end) as usize).min(MAX_TRACK_FRAMES);
                self.samples.extend(std::iter::repeat_n(0.0, gap * CHANNELS));
            } else if position < end - TOLERANCE_FRAMES {
                // Recouvrement : la partie déjà couverte est ignorée.
                let skip = ((end - position) as usize).min(data.len() / CHANNELS);
                data = &data[skip * CHANNELS..];
            }
        }
        self.samples.extend(data);
        let excess = self.frames().saturating_sub(MAX_TRACK_FRAMES);
        if excess > 0 {
            self.samples.drain(..excess * CHANNELS);
            self.start += excess as i64;
        }
    }

    /// Ajoute à `out` les images [from, from + len) disponibles et oublie
    /// tout ce qui précède `from + len`.
    fn mix_into(&mut self, from: i64, out: &mut [f32], gain: f32) {
        let count = (out.len() / CHANNELS) as i64;
        if self.start < from {
            let late = ((from - self.start) as usize).min(self.frames());
            self.samples.drain(..late * CHANNELS);
            self.start += late as i64;
        }
        if self.samples.is_empty() {
            return;
        }
        let offset = self.start - from;
        if offset >= count {
            return;
        }
        let n = ((count - offset) as usize).min(self.frames());
        let base = offset as usize * CHANNELS;
        for (i, sample) in self.samples.drain(..n * CHANNELS).enumerate() {
            out[base + i] += sample * gain;
        }
        self.start += n as i64;
    }
}

pub struct AudioCapture {
    stop: Arc<AtomicBool>,
}

impl AudioCapture {
    /// Démarre la capture et l'écriture vers FFmpeg. `origin` : T0 (horloge
    /// de `clock`).
    pub fn start(stdin: ChildStdin, origin: i64, desktop: bool, mic: bool) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let mut tracks = Vec::new();
        for (enabled, loopback, gain) in [(desktop, true, 1.0), (mic, false, MIC_GAIN)] {
            if !enabled {
                continue;
            }
            let track = Arc::new(Mutex::new(Track::default()));
            tracks.push((track.clone(), gain));
            let stop = stop.clone();
            thread::Builder::new()
                .name(if loopback { "replay-audio-desktop" } else { "replay-audio-mic" }.into())
                .spawn(move || capture_loop(loopback, origin, track, stop))
                .ok();
        }
        let writer_stop = stop.clone();
        thread::Builder::new()
            .name("replay-audio-writer".into())
            .spawn(move || write_loop(stdin, origin, tracks, writer_stop))
            .ok();
        AudioCapture { stop }
    }
}

impl Drop for AudioCapture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

/// Écrit en continu, au rythme de l'horloge, le mélange des pistes.
fn write_loop(mut stdin: ChildStdin, origin: i64, tracks: Vec<(Arc<Mutex<Track>>, f32)>, stop: Arc<AtomicBool>) {
    let mut written: i64 = 0;
    let mut mix: Vec<f32> = Vec::new();
    let mut bytes: Vec<u8> = Vec::new();
    while !stop.load(Ordering::SeqCst) {
        thread::sleep(Duration::from_millis(10));
        let target = frame_at(clock(), origin) - LAG_FRAMES;
        if target <= written {
            continue;
        }
        let count = (target - written) as usize;
        mix.clear();
        mix.resize(count * CHANNELS, 0.0);
        for (track, gain) in &tracks {
            track.lock().unwrap().mix_into(written, &mut mix, *gain);
        }
        bytes.clear();
        bytes.reserve(mix.len() * 4);
        for sample in &mix {
            bytes.extend_from_slice(&sample.clamp(-1.0, 1.0).to_le_bytes());
        }
        if stdin.write_all(&bytes).is_err() {
            break; // FFmpeg arrêté
        }
        written = target;
    }
}

fn capture_loop(loopback: bool, origin: i64, track: Arc<Mutex<Track>>, stop: Arc<AtomicBool>) {
    #[cfg(windows)]
    {
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        while !stop.load(Ordering::SeqCst) {
            // Ok : périphérique par défaut changé, on rouvre aussitôt.
            if let Err(error) = unsafe { wasapi::run(loopback, origin, &track, &stop) } {
                eprintln!("replay: capture audio ({}) : {error}", if loopback { "PC" } else { "micro" });
                // Pas de micro branché, périphérique débranché… : nouvel essai.
                let wait = Instant::now();
                while wait.elapsed() < Duration::from_secs(3) && !stop.load(Ordering::SeqCst) {
                    thread::sleep(Duration::from_millis(100));
                }
            }
        }
        unsafe { CoUninitialize() };
    }
    #[cfg(not(windows))]
    let _ = (loopback, origin, track, stop);
}

#[cfg(windows)]
mod wasapi {
    use super::*;
    use windows::core::Result;
    use windows::Win32::Media::Audio::{
        eCapture, eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDevice, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR,
        AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_LOOPBACK,
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, WAVEFORMATEX,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL};

    const FLOAT_TAG: u16 = 3; // WAVE_FORMAT_IEEE_FLOAT
    const BUFFER_100NS: i64 = 2_000_000; // 200 ms

    unsafe fn device_id(device: &IMMDevice) -> Option<String> {
        let id = device.GetId().ok()?;
        let text = id.to_string().ok();
        CoTaskMemFree(Some(id.0 as *const _));
        text
    }

    /// Une session de capture, jusqu'à l'arrêt (`Ok`) ou un changement de
    /// périphérique par défaut (`Ok` aussi : l'appelant rouvre).
    pub unsafe fn run(loopback: bool, origin: i64, track: &Mutex<Track>, stop: &AtomicBool) -> Result<()> {
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let flow = if loopback { eRender } else { eCapture };
        let device = enumerator.GetDefaultAudioEndpoint(flow, eConsole)?;
        let id = device_id(&device);
        let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;

        // Windows convertit lui-même (fréquence, nombre de canaux) en
        // 48 kHz stéréo flottant.
        let format = WAVEFORMATEX {
            wFormatTag: FLOAT_TAG,
            nChannels: CHANNELS as u16,
            nSamplesPerSec: RATE,
            nAvgBytesPerSec: RATE * (CHANNELS as u32) * 4,
            nBlockAlign: (CHANNELS as u16) * 4,
            wBitsPerSample: 32,
            cbSize: 0,
        };
        let mut flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
        if loopback {
            flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
        }
        client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, BUFFER_100NS, 0, &format, None)?;
        let capture: IAudioCaptureClient = client.GetService()?;
        client.Start()?;

        let mut checked = Instant::now();
        let result = loop {
            if stop.load(Ordering::SeqCst) {
                break Ok(());
            }
            thread::sleep(Duration::from_millis(5));
            if let Err(error) = drain(&capture, origin, track) {
                break Err(error);
            }
            if checked.elapsed() > Duration::from_secs(2) {
                checked = Instant::now();
                let current = enumerator.GetDefaultAudioEndpoint(flow, eConsole).ok();
                if current.and_then(|device| device_id(&device)) != id {
                    break Ok(());
                }
            }
        };
        let _ = client.Stop();
        result
    }

    unsafe fn drain(capture: &IAudioCaptureClient, origin: i64, track: &Mutex<Track>) -> Result<()> {
        loop {
            if capture.GetNextPacketSize()? == 0 {
                return Ok(());
            }
            let mut data: *mut u8 = std::ptr::null_mut();
            let mut frames = 0u32;
            let mut flags = 0u32;
            let mut qpc = 0u64;
            capture.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut qpc))?;
            let count = frames as usize * CHANNELS;
            let samples = if flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 || data.is_null() {
                vec![0.0f32; count]
            } else {
                std::slice::from_raw_parts(data as *const f32, count).to_vec()
            };
            capture.ReleaseBuffer(frames)?;
            let position = if flags & (AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32) == 0 && qpc != 0 {
                frame_at(qpc as i64, origin)
            } else {
                frame_at(clock(), origin) - i64::from(frames)
            };
            track.lock().unwrap().put(position, &samples);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn track_places_packets_by_timestamp_and_fills_gaps() {
        let mut track = Track::default();
        track.put(1000, &[0.5; 200]); // images 1000..1100
        track.put(2000, &[0.25; 200]); // trou jusqu'à 2000
        let mut out = vec![0.0; 2 * 2200];
        track.mix_into(0, &mut out, 1.0);
        assert_eq!(out[0], 0.0);
        assert_eq!(out[2 * 1000], 0.5);
        assert_eq!(out[2 * 1500], 0.0);
        assert_eq!(out[2 * 2050], 0.25);
        assert_eq!(out[2 * 2150], 0.0);
    }

    #[test]
    fn late_samples_are_dropped_and_overlaps_ignored() {
        let mut track = Track::default();
        track.put(0, &[1.0; 2000]); // 0..1000
        track.put(500, &[2.0; 2000]); // recouvre 500..1000 : seuls 1000..1500 comptent
        assert_eq!(track.end(), 1500);
        let mut out = vec![0.0; 2 * 500];
        track.mix_into(800, &mut out, 1.0); // 0..800 trop tard
        assert_eq!(out[0], 1.0);
        assert_eq!(out[2 * 200], 2.0);
        assert_eq!(track.start, 1300);
    }
}
