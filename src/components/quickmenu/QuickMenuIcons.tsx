/** Icônes minimalistes du Quick Menu (même trait que `components/Icons`). */

const base = {
  width: '1em',
  height: '1em',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

export const GamepadIcon = () => (
  <svg {...base}>
    <path d="M7.5 8h9a4.5 4.5 0 0 1 4.4 5.4l-.7 3.4a2.2 2.2 0 0 1-3.8 1L14.6 16H9.4l-1.8 1.8a2.2 2.2 0 0 1-3.8-1l-.7-3.4A4.5 4.5 0 0 1 7.5 8Z" />
    <path d="M8 11v3M6.5 12.5h3" />
    <circle cx="15.5" cy="11.5" r=".6" fill="currentColor" />
    <circle cx="17" cy="13.5" r=".6" fill="currentColor" />
  </svg>
)

export const UserIcon = () => (
  <svg {...base}>
    <circle cx="12" cy="8.5" r="3.5" />
    <path d="M5 19.5a7 7 0 0 1 14 0" />
  </svg>
)

export const MusicIcon = () => (
  <svg {...base}>
    <path d="M9 18V5.5l11-2V16" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </svg>
)

export const DownloadsIcon = () => (
  <svg {...base}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
    <path d="M5 19.5h14" />
  </svg>
)

export const SlidersIcon = () => (
  <svg {...base}>
    <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="10" cy="17" r="2" />
  </svg>
)

export const PowerIcon = () => (
  <svg {...base}>
    <path d="M12 3.5v8" />
    <path d="M6.3 6.8a8 8 0 1 0 11.4 0" />
  </svg>
)

export const PlayIcon = () => (
  <svg {...base} strokeWidth={0}>
    <path d="M8 5v14l11-7L8 5Z" fill="currentColor" />
  </svg>
)

export const PauseIcon = () => (
  <svg {...base} strokeWidth={0}>
    <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />
  </svg>
)

export const PreviousIcon = () => (
  <svg {...base} strokeWidth={0}>
    <path d="M6 5h2v14H6zM19 5v14L9 12l10-7Z" fill="currentColor" />
  </svg>
)

export const NextIcon = () => (
  <svg {...base} strokeWidth={0}>
    <path d="M16 5h2v14h-2zM5 5v14l10-7L5 5Z" fill="currentColor" />
  </svg>
)

export const VolumeIcon = ({ muted = false }: { muted?: boolean }) => (
  <svg {...base}>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    {muted ? <path d="m16 9.5 5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
  </svg>
)

export const ReturnIcon = () => (
  <svg {...base}>
    <path d="M9 7 4.5 11.5 9 16" />
    <path d="M5 11.5h9.5a5 5 0 0 1 0 10H12" />
  </svg>
)

export const InfoIcon = () => (
  <svg {...base}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5.5M12 7.8v.2" />
  </svg>
)

export const CloseGameIcon = () => (
  <svg {...base}>
    <rect x="4" y="4" width="16" height="16" rx="4" />
    <path d="m9.5 9.5 5 5M14.5 9.5l-5 5" />
  </svg>
)

export const HomeIcon = () => (
  <svg {...base}>
    <path d="M4 11 12 4.5l8 6.5" />
    <path d="M6.5 9.5v9.5h11V9.5" />
  </svg>
)

export const MinimizeIcon = () => (
  <svg {...base}>
    <path d="M5 18h14" />
    <path d="M12 5v9M8 10.5 12 14l4-3.5" />
  </svg>
)

export const RestartIcon = () => (
  <svg {...base}>
    <path d="M19 12a7 7 0 1 1-2.1-5" />
    <path d="M19 4.5V8h-3.5" />
  </svg>
)

export const BoltIcon = () => (
  <svg {...base}>
    <path d="M13 3 5.5 13.5H12L11 21l7.5-10.5H12L13 3Z" />
  </svg>
)

export const FullscreenIcon = () => (
  <svg {...base}>
    <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
  </svg>
)

export const BluetoothIcon = () => (
  <svg {...base}>
    <path d="m7 7.5 10 9-5 4v-17l5 4-10 9" />
  </svg>
)

export const KeyboardIcon = () => (
  <svg {...base}>
    <rect x="3" y="6.5" width="18" height="11" rx="2.5" />
    <path d="M7 10h.01M10.5 10h.01M14 10h.01M17 10h.01M8 14h8" />
  </svg>
)

export const ChatIcon = () => (
  <svg {...base}>
    <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z" />
  </svg>
)

export const UsersIcon = () => (
  <svg {...base}>
    <circle cx="9" cy="9" r="3" />
    <path d="M3.5 18.5a5.5 5.5 0 0 1 11 0" />
    <path d="M15.5 6.3a3 3 0 0 1 0 5.4M17.5 13.5a5.5 5.5 0 0 1 3 5" />
  </svg>
)

export const BellIcon = () => (
  <svg {...base}>
    <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </svg>
)

export const ExternalIcon = () => (
  <svg {...base}>
    <path d="M14 4.5h5.5V10M19.5 4.5 11 13M17 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 4 18.5v-10A1.5 1.5 0 0 1 5.5 7H10" />
  </svg>
)
