import { useEffect, useRef, useState } from 'react'
import { viewFromGamepad } from '../lib/controller/pad'
import { detectPadKind } from '../lib/inputState'
import { controllerService } from '../services/controllerService'
import type { ControllerStatus, DeviceInfo, LiveState } from '../types/controller'

const EMPTY: LiveState = {
  deviceId: null,
  raw: { pressed: [], lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 },
  output: { pressed: [], lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 },
  sequence: 0,
}

/** Manette vue par le navigateur mais pas par le Hub (ni XInput, ni Sony
 * lue en HID) : manette générique, testable mais pas réaffectable. */
function genericWebPad(): Gamepad | null {
  const pads = (navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad => !!pad?.connected)
  return pads.find((pad) => !/xinput|054c|dualsense|dualshock|wireless controller/i.test(pad.id)) ?? null
}

export function genericDevice(pad: Gamepad): DeviceInfo {
  return {
    id: `web:${pad.index}`,
    kind: detectPadKind(pad.id) === 'generic' ? 'generic' : detectPadKind(pad.id),
    model: 'web',
    name: pad.id.replace(/\s*\(.*?\)\s*/g, ' ').trim() || 'Manette générique',
    connection: 'unknown',
    batteryPercent: null,
    batteryLevel: null,
    charging: false,
    active: true,
  }
}

/**
 * État de la manette en direct, à la cadence de l'écran, tant que
 * `enabled`. Une seule requête à la fois vers le backend : si une lecture
 * tarde, les images suivantes ne s'empilent pas.
 */
export function useControllerLive(enabled: boolean): LiveState & { generic: DeviceInfo | null } {
  const [state, setState] = useState<LiveState & { generic: DeviceInfo | null }>({ ...EMPTY, generic: null })
  const pending = useRef(false)

  useEffect(() => {
    if (!enabled) return
    let frame = 0
    let alive = true
    const tick = () => {
      frame = requestAnimationFrame(tick)
      if (pending.current) return
      pending.current = true
      controllerService
        .live()
        .then((live) => {
          if (!alive) return
          if (!live.deviceId && controllerService.native) {
            const pad = genericWebPad()
            if (pad) {
              const view = viewFromGamepad(pad)
              setState({ deviceId: `web:${pad.index}`, raw: view, output: view, sequence: live.sequence, generic: genericDevice(pad) })
              return
            }
          }
          setState({ ...live, generic: null })
        })
        .catch(() => undefined)
        .finally(() => {
          pending.current = false
        })
    }
    frame = requestAnimationFrame(tick)
    return () => {
      alive = false
      cancelAnimationFrame(frame)
    }
  }, [enabled])

  return state
}

/** Manettes, pilotes et moteur, relus toutes les 1,5 s. */
export function useControllerStatus(): { status: ControllerStatus | null; refresh: () => void } {
  const [status, setStatus] = useState<ControllerStatus | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    const load = () =>
      controllerService
        .status()
        .then((next) => alive && setStatus(next))
        .catch(() => undefined)
    void load()
    const timer = window.setInterval(load, 1500)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [version])

  return { status, refresh: () => setVersion((v) => v + 1) }
}
