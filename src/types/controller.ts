/**
 * Centre de configuration des manettes : types partagés avec le backend
 * (`src-tauri/src/controller`). Noms des champs identiques au JSON Rust.
 */

/** Commande d'une manette (source physique ou action produite). */
export type Control =
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'back'
  | 'start'
  | 'ls'
  | 'rs'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'guide'
  | 'touchpad'
  | 'mute'
  | 'none'

export type Curve = 'linear' | 'exponential' | 'custom'

export type StickSettings = {
  innerDeadzone: number
  outerDeadzone: number
  sensitivity: number
  curve: Curve
  curveExponent: number
  curvePoints: [number, number, number]
  invertX: boolean
  invertY: boolean
  scaleX: number
  scaleY: number
}

export type TriggerSettings = {
  deadzone: number
  saturation: number
  sensitivity: number
  threshold: number
}

export type PadSettings = {
  /** Source → cible, seulement les boutons réaffectés. */
  buttons: Partial<Record<Control, Control>>
  leftStick: StickSettings
  rightStick: StickSettings
  swapSticks: boolean
  leftTrigger: TriggerSettings
  rightTrigger: TriggerSettings
}

export type Family = 'any' | 'xbox' | 'playstation'

export type ControllerProfile = {
  id: string
  name: string
  gameId: string | null
  family: Family
  favorite: boolean
  createdAt: number
  updatedAt: number
  settings: PadSettings
}

export type EngineConfig = {
  enabled: boolean
  autoSwitch: boolean
  defaultProfileId: string
  emulatePlaystation: boolean
  forwardRumble: boolean
}

export type DeviceInfo = {
  id: string
  kind: 'xbox' | 'playstation' | 'generic'
  model: 'xinput' | 'dualsense' | 'dualshock4' | 'web'
  name: string
  connection: 'usb' | 'bluetooth' | 'wireless' | 'unknown'
  batteryPercent: number | null
  batteryLevel: 'vide' | 'faible' | 'moyen' | 'plein' | null
  charging: boolean
  active: boolean
}

export type PadView = {
  pressed: Control[]
  lx: number
  ly: number
  rx: number
  ry: number
  lt: number
  rt: number
}

export type LiveState = {
  deviceId: string | null
  raw: PadView
  output: PadView
  sequence: number
}

export type EngineStatus = {
  enabled: boolean
  virtualActive: boolean
  virtualSlot: number | null
  profileId: string | null
  profileName: string | null
  gameId: string | null
  gameTitle: string | null
  profileNeutral: boolean
  rumble: 'xinput' | 'dualsense' | 'unsupported' | null
  error: string | null
}

export type Drivers = {
  vigem: boolean
  vigemMessage: string | null
  hidhide: boolean
  steamRunning: boolean
}

export type ControllerStatus = {
  devices: DeviceInfo[]
  drivers: Drivers
  engine: EngineStatus
}
