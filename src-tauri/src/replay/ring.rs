//! Tampon circulaire, en mémoire, du flux MPEG-TS produit par l'encodeur.
//!
//! Le flux est rangé par GOP (une image clé + les images qui en dépendent) :
//! un clip commence toujours sur une image clé, il suffit donc de recoller
//! les GOP voulus, sans rien réencoder. FFmpeg émet une image clé par
//! seconde : c'est la précision du début d'un clip.
//!
//! Aucune écriture disque tant qu'on ne sauvegarde pas (2 min à 35 Mb/s ≈
//! 525 Mo de RAM, contre ~16 Go écrits par heure sur le SSD avec des
//! segments sur disque).

use std::collections::VecDeque;
use std::sync::Arc;

pub const PACKET: usize = 188;
const SYNC: u8 = 0x47;
/// Horloge des PTS MPEG-TS.
pub const CLOCK: i64 = 90_000;
const PTS_WRAP: i64 = 1 << 33;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VideoCodec {
    H264,
    Hevc,
    Other(u8),
}

struct Gop {
    /// PTS (90 kHz, sans repliement) de l'image clé.
    pts: i64,
    data: Arc<Vec<u8>>,
}

/// GOP en cours d'écriture.
struct Current {
    pts: i64,
    data: Vec<u8>,
    /// Début du dernier paquet PES vidéo : tout ce qui précède est complet
    /// (FFmpeg écrit chaque image d'un bloc). Une copie s'arrête là, pour ne
    /// jamais finir sur une image tronquée.
    cut: usize,
}

/// Morceaux d'un clip, prêts à être recollés dans l'ordre.
pub struct Snapshot {
    /// PAT + PMT : décrivent le flux, en tête du fichier.
    pub head: Vec<u8>,
    pub gops: Vec<Arc<Vec<u8>>>,
    pub tail: Vec<u8>,
    pub start_pts: i64,
    pub end_pts: i64,
}

impl Snapshot {
    pub fn seconds(&self) -> f64 {
        (self.end_pts - self.start_pts) as f64 / CLOCK as f64
    }

    pub fn bytes(&self) -> usize {
        self.head.len() + self.gops.iter().map(|gop| gop.len()).sum::<usize>() + self.tail.len()
    }

    pub fn parts(&self) -> impl Iterator<Item = &[u8]> {
        std::iter::once(self.head.as_slice())
            .chain(self.gops.iter().map(|gop| gop.as_slice()))
            .chain(std::iter::once(self.tail.as_slice()))
    }
}

pub struct Ring {
    gops: VecDeque<Gop>,
    current: Option<Current>,
    pending: Vec<u8>,
    pat: Option<[u8; PACKET]>,
    pmt: Option<[u8; PACKET]>,
    pmt_pid: Option<u16>,
    video_pid: Option<u16>,
    pub codec: Option<VideoCodec>,
    /// PTS de la dernière image vidéo reçue.
    last_pts: Option<i64>,
    raw_prev: Option<i64>,
    wraps: i64,
    bytes: usize,
    /// Durée conservée (au moins), en secondes.
    keep_seconds: u32,
    /// Plafond mémoire : les GOP les plus anciens partent au-delà.
    max_bytes: usize,
}

impl Ring {
    pub fn new(keep_seconds: u32, max_bytes: usize) -> Self {
        Ring {
            gops: VecDeque::new(),
            current: None,
            pending: Vec::with_capacity(PACKET * 512),
            pat: None,
            pmt: None,
            pmt_pid: None,
            video_pid: None,
            codec: None,
            last_pts: None,
            raw_prev: None,
            wraps: 0,
            bytes: 0,
            keep_seconds,
            max_bytes,
        }
    }

    pub fn set_limits(&mut self, keep_seconds: u32, max_bytes: usize) {
        self.keep_seconds = keep_seconds;
        self.max_bytes = max_bytes;
        self.trim();
    }

    pub fn has_keyframe(&self) -> bool {
        self.current.is_some()
    }

    pub fn last_pts(&self) -> Option<i64> {
        self.last_pts
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }

    /// Durée disponible, en secondes.
    pub fn seconds(&self) -> f64 {
        let first = self.gops.front().map(|gop| gop.pts).or(self.current.as_ref().map(|c| c.pts));
        match (first, self.last_pts) {
            (Some(first), Some(last)) => ((last - first).max(0)) as f64 / CLOCK as f64,
            _ => 0.0,
        }
    }

    /// Données brutes lues sur la sortie de FFmpeg (découpage quelconque).
    pub fn push(&mut self, bytes: &[u8]) {
        self.pending.extend_from_slice(bytes);
        let mut offset = 0;
        while self.pending.len() - offset >= PACKET {
            if self.pending[offset] != SYNC {
                // Resynchronisation (ne devrait pas arriver sur un pipe).
                offset += 1;
                continue;
            }
            let mut packet = [0u8; PACKET];
            packet.copy_from_slice(&self.pending[offset..offset + PACKET]);
            self.packet(&packet);
            offset += PACKET;
        }
        self.pending.drain(..offset);
    }

    fn packet(&mut self, p: &[u8; PACKET]) {
        let pid = (u16::from(p[1] & 0x1F) << 8) | u16::from(p[2]);
        let unit_start = p[1] & 0x40 != 0;
        let control = (p[3] >> 4) & 0x3;
        let mut payload = 4;
        let mut random_access = false;
        if control & 0x2 != 0 {
            let length = p[4] as usize;
            if length > 0 {
                random_access = p[5] & 0x40 != 0;
            }
            payload = 5 + length;
        }
        let payload = if control & 0x1 != 0 && payload < PACKET { &p[payload..] } else { &[][..] };

        if pid == 0 {
            if unit_start {
                self.pmt_pid = parse_pat(payload).or(self.pmt_pid);
            }
            self.pat = Some(*p);
            return;
        }
        if Some(pid) == self.pmt_pid {
            if unit_start {
                if let Some((video, codec)) = parse_pmt(payload) {
                    self.video_pid = Some(video);
                    self.codec = Some(codec);
                }
            }
            self.pmt = Some(*p);
            return;
        }
        // Autres tables (SDT…) et bourrage : inutiles au clip.
        if pid < 0x20 || pid == 0x1FFF {
            return;
        }

        if Some(pid) == self.video_pid && unit_start {
            if let Some(raw) = parse_pts(payload) {
                let pts = self.unwrap(raw);
                self.last_pts = Some(self.last_pts.map_or(pts, |last| last.max(pts)));
                // Indicateur d'accès aléatoire, sinon paramètres de flux (SPS)
                // en tête d'image : FFmpeg les répète devant chaque image clé.
                if random_access || starts_keyframe(payload, self.codec) {
                    self.start_gop(pts);
                }
            }
            if let Some(current) = &mut self.current {
                current.cut = current.data.len();
            }
        }

        if let Some(current) = &mut self.current {
            // Plus d'image clé depuis trop longtemps : on repart de la
            // prochaine plutôt que de remplir la mémoire.
            if current.data.len() >= self.max_bytes {
                self.bytes -= current.data.len();
                self.current = None;
                return;
            }
            current.data.extend_from_slice(p);
            self.bytes += PACKET;
        }
    }

    fn unwrap(&mut self, raw: i64) -> i64 {
        if let Some(prev) = self.raw_prev {
            if raw < prev - PTS_WRAP / 2 {
                self.wraps += 1;
            } else if raw > prev + PTS_WRAP / 2 && self.wraps > 0 {
                self.wraps -= 1;
            }
        }
        self.raw_prev = Some(raw);
        raw + self.wraps * PTS_WRAP
    }

    fn start_gop(&mut self, pts: i64) {
        if let Some(done) = self.current.take() {
            let mut data = done.data;
            data.shrink_to_fit();
            self.gops.push_back(Gop { pts: done.pts, data: Arc::new(data) });
        }
        self.current = Some(Current { pts, data: Vec::with_capacity(4 << 20), cut: 0 });
        self.trim();
    }

    fn trim(&mut self) {
        let Some(last) = self.last_pts else { return };
        let target = last - i64::from(self.keep_seconds) * CLOCK;
        // Le premier GOP n'est utile que si le suivant commence trop tard.
        while self.gops.len() >= 2 && self.gops[1].pts <= target {
            self.pop_front();
        }
        while self.bytes > self.max_bytes && !self.gops.is_empty() {
            self.pop_front();
        }
    }

    fn pop_front(&mut self) {
        if let Some(gop) = self.gops.pop_front() {
            self.bytes -= gop.data.len();
        }
    }

    /// Les `seconds` dernières secondes (un peu plus : le début est calé sur
    /// l'image clé qui précède). Copie rapide : seuls les pointeurs des GOP
    /// terminés sont dupliqués.
    pub fn snapshot(&self, seconds: u32) -> Option<Snapshot> {
        let last = self.last_pts?;
        let current = self.current.as_ref()?;
        let (pat, pmt) = (self.pat?, self.pmt?);
        let target = last - i64::from(seconds) * CLOCK;

        // Dernier GOP qui commence avant la cible (sinon : le plus ancien).
        let starts: Vec<i64> = self.gops.iter().map(|gop| gop.pts).chain([current.pts]).collect();
        let first = starts.iter().rposition(|&pts| pts <= target).unwrap_or(0);

        let mut head = Vec::with_capacity(PACKET * 2);
        head.extend_from_slice(&pat);
        head.extend_from_slice(&pmt);
        let gops: Vec<_> = self.gops.iter().skip(first).map(|gop| gop.data.clone()).collect();
        let tail = current.data[..current.cut].to_vec();
        Some(Snapshot { head, gops, tail, start_pts: starts[first], end_pts: last })
    }
}

/// PID de la PMT du premier programme.
fn parse_pat(payload: &[u8]) -> Option<u16> {
    let section = payload.get(1 + *payload.first()? as usize..)?;
    if *section.first()? != 0x00 {
        return None;
    }
    let length = ((usize::from(section[1] & 0x0F)) << 8) | usize::from(section[2]);
    let end = (3 + length).checked_sub(4)?.min(section.len());
    let mut i = 8;
    while i + 4 <= end {
        let program = (u16::from(section[i]) << 8) | u16::from(section[i + 1]);
        let pid = (u16::from(section[i + 2] & 0x1F) << 8) | u16::from(section[i + 3]);
        if program != 0 {
            return Some(pid);
        }
        i += 4;
    }
    None
}

/// PID et codec du flux vidéo.
fn parse_pmt(payload: &[u8]) -> Option<(u16, VideoCodec)> {
    let section = payload.get(1 + *payload.first()? as usize..)?;
    if *section.first()? != 0x02 {
        return None;
    }
    let length = ((usize::from(section[1] & 0x0F)) << 8) | usize::from(section[2]);
    let end = (3 + length).checked_sub(4)?.min(section.len());
    let info = ((usize::from(*section.get(10)? & 0x0F)) << 8) | usize::from(*section.get(11)?);
    let mut i = 12 + info;
    while i + 5 <= end {
        let kind = section[i];
        let pid = (u16::from(section[i + 1] & 0x1F) << 8) | u16::from(section[i + 2]);
        let es_info = ((usize::from(section[i + 3] & 0x0F)) << 8) | usize::from(section[i + 4]);
        let codec = match kind {
            0x1B => Some(VideoCodec::H264),
            0x24 => Some(VideoCodec::Hevc),
            0x01 | 0x02 | 0x10 | 0x20 | 0x27 => Some(VideoCodec::Other(kind)),
            _ => None,
        };
        if let Some(codec) = codec {
            return Some((pid, codec));
        }
        i += 5 + es_info;
    }
    None
}

/// Début d'image clé reconnu à ses unités NAL (premier paquet du PES).
fn starts_keyframe(payload: &[u8], codec: Option<VideoCodec>) -> bool {
    let Some(&header) = payload.get(8) else { return false };
    let Some(es) = payload.get(9 + header as usize..) else { return false };
    es.windows(4).any(|w| {
        w[..3] == [0, 0, 1]
            && match codec {
                Some(VideoCodec::H264) => matches!(w[3] & 0x1F, 5 | 7),
                Some(VideoCodec::Hevc) => matches!((w[3] >> 1) & 0x3F, 16..=21 | 32 | 33),
                _ => false,
            }
    })
}

/// PTS d'un en-tête PES (33 bits).
fn parse_pts(payload: &[u8]) -> Option<i64> {
    if payload.len() < 14 || payload[0..3] != [0, 0, 1] || payload[7] & 0x80 == 0 {
        return None;
    }
    let b = &payload[9..14];
    Some(
        (i64::from(b[0] & 0x0E) << 29)
            | (i64::from(b[1]) << 22)
            | (i64::from(b[2] & 0xFE) << 14)
            | (i64::from(b[3]) << 7)
            | (i64::from(b[4]) >> 1),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const PMT_PID: u16 = 0x1000;
    const VIDEO: u16 = 0x100;
    const AUDIO: u16 = 0x101;

    fn header(pid: u16, unit_start: bool, adaptation: Option<u8>) -> Vec<u8> {
        let mut p = vec![SYNC, ((pid >> 8) as u8 & 0x1F) | if unit_start { 0x40 } else { 0 }, pid as u8];
        match adaptation {
            Some(flags) => p.extend_from_slice(&[0x30, 1, flags]),
            None => p.push(0x10),
        }
        p
    }

    fn finish(mut p: Vec<u8>) -> Vec<u8> {
        p.resize(PACKET, 0xFF);
        p
    }

    fn pat() -> Vec<u8> {
        let mut p = header(0, true, None);
        p.extend_from_slice(&[0, 0x00, 0xB0, 13, 0, 1, 0xC1, 0, 0, 0, 1, 0xE0 | (PMT_PID >> 8) as u8, PMT_PID as u8, 0, 0, 0, 0]);
        finish(p)
    }

    fn pmt() -> Vec<u8> {
        let mut p = header(PMT_PID, true, None);
        p.extend_from_slice(&[0, 0x02, 0xB0, 23, 0, 1, 0xC1, 0, 0, 0xE1, 0x00, 0xF0, 0]);
        p.extend_from_slice(&[0x0F, 0xE1, 0x01, 0xF0, 0]); // AAC d'abord
        p.extend_from_slice(&[0x1B, 0xE1, 0x00, 0xF0, 0]);
        p.extend_from_slice(&[0, 0, 0, 0]);
        finish(p)
    }

    fn pes(pid: u16, pts: i64, key: bool) -> Vec<u8> {
        let mut p = header(pid, true, Some(if key { 0x40 } else { 0 }));
        p.extend_from_slice(&[0, 0, 1, 0xE0, 0, 0, 0x80, 0x80, 5]);
        p.extend_from_slice(&[
            0x21 | ((pts >> 29) as u8 & 0x0E),
            (pts >> 22) as u8,
            ((pts >> 14) as u8 & 0xFE) | 1,
            (pts >> 7) as u8,
            ((pts << 1) as u8) | 1,
        ]);
        finish(p)
    }

    fn continuation(pid: u16) -> Vec<u8> {
        finish(header(pid, false, None))
    }

    /// `seconds` secondes à 10 i/s, image clé chaque seconde.
    fn stream(seconds: i64) -> Vec<u8> {
        let mut out = [pat(), pmt()].concat();
        for frame in 0..seconds * 10 {
            let pts = 1_000 + frame * CLOCK / 10;
            out.extend(pes(VIDEO, pts, frame % 10 == 0));
            out.extend(continuation(VIDEO));
            out.extend(pes(AUDIO, pts, true));
        }
        out
    }

    #[test]
    fn parses_pts_round_trip() {
        let packet = pes(VIDEO, 0x1_2345_6789, true);
        assert_eq!(parse_pts(&packet[6..]), Some(0x1_2345_6789));
    }

    #[test]
    fn finds_video_pid_and_codec() {
        let mut ring = Ring::new(10, usize::MAX);
        ring.push(&[pat(), pmt()].concat());
        assert_eq!(ring.pmt_pid, Some(PMT_PID));
        assert_eq!(ring.video_pid, Some(VIDEO));
        assert_eq!(ring.codec, Some(VideoCodec::H264));
    }

    #[test]
    fn keeps_only_the_requested_history() {
        let mut ring = Ring::new(5, usize::MAX);
        // Découpage arbitraire, comme sur un pipe.
        for chunk in stream(30).chunks(1000) {
            ring.push(chunk);
        }
        assert!(ring.seconds() >= 5.0 && ring.seconds() < 6.5, "{}", ring.seconds());
    }

    #[test]
    fn snapshot_starts_on_a_keyframe_and_ends_on_a_whole_frame() {
        let mut ring = Ring::new(60, usize::MAX);
        let data = stream(20);
        // Dernière image volontairement tronquée (lecture en cours).
        ring.push(&data[..data.len() - PACKET * 2]);
        let snap = ring.snapshot(5).unwrap();
        assert!(snap.seconds() >= 5.0 && snap.seconds() < 6.0, "{}", snap.seconds());
        let bytes: Vec<u8> = snap.parts().flatten().copied().collect();
        assert_eq!(bytes.len() % PACKET, 0);
        // PAT, PMT, puis l'image clé.
        assert_eq!(&bytes[..PACKET * 2], &[pat(), pmt()].concat()[..]);
        let first = &bytes[PACKET * 2..PACKET * 3];
        assert_eq!(first[1] & 0x40, 0x40);
        assert_eq!(first[5] & 0x40, 0x40);
        // La fin s'arrête avant le PES vidéo incomplet.
        let last_video = bytes.chunks(PACKET).rev().find(|p| p[2] == VIDEO as u8 && p[1] & 0x40 != 0).unwrap();
        assert!(parse_pts(&last_video[6..]).unwrap() < ring.last_pts().unwrap());
    }

    #[test]
    fn short_buffer_gives_everything_available() {
        let mut ring = Ring::new(60, usize::MAX);
        ring.push(&stream(3));
        let snap = ring.snapshot(30).unwrap();
        assert!(snap.seconds() > 2.5 && snap.seconds() < 3.0);
    }

    #[test]
    fn memory_cap_drops_oldest_gops() {
        let mut ring = Ring::new(600, PACKET * 30 * 3);
        ring.push(&stream(20));
        assert!(ring.bytes() <= PACKET * 30 * 3 + PACKET * 30);
        assert!(ring.seconds() < 5.0);
    }

    #[test]
    fn recognizes_keyframes_without_the_random_access_flag() {
        let mut ring = Ring::new(60, usize::MAX);
        ring.push(&[pat(), pmt()].concat());
        let mut frame = pes(VIDEO, 9_000, false);
        // AUD puis SPS (type 7), juste après l'en-tête PES.
        frame[20..28].copy_from_slice(&[0, 0, 0, 1, 0x09, 0, 0, 1]);
        frame[28] = 0x67;
        ring.push(&frame);
        assert!(ring.has_keyframe());
        let plain = pes(VIDEO, 12_000, false);
        ring.push(&plain);
        assert_eq!(ring.gops.len(), 0);
    }

    #[test]
    fn unwraps_33_bit_pts() {
        let mut ring = Ring::new(60, usize::MAX);
        assert_eq!(ring.unwrap(PTS_WRAP - 10), PTS_WRAP - 10);
        assert_eq!(ring.unwrap(5), PTS_WRAP + 5);
    }
}
