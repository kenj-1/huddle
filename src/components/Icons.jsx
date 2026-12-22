/**
 * Uniform, minimal monochrome SVG icons (`currentColor`, consistent stroke weight).
 * Replaces decorative emojis while preserving multi-cue accessibility (icon + text + tone).
 */
const baseProps = {
  className: 'ui-icon',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}

export function BrandMarkIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="4" y="4" width="16" height="16" rx="4.5" />
      <path d="M9 8.5v7M15 8.5v7M9 12h6" />
    </svg>
  )
}

export function LockIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

export function ClockIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  )
}

export function UsersIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="9.5" cy="8.5" r="3" />
      <path d="M4 19c.7-2.8 2.8-4.5 5.5-4.5S14.3 16.2 15 19" />
      <circle cx="16.8" cy="9.5" r="2.2" />
      <path d="M17.2 14.8c1.7.4 3 1.7 3.5 3.7" />
    </svg>
  )
}

export function CalendarIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M16 3.5v3M8 3.5v3M3.5 9.5h17" />
    </svg>
  )
}

export function PinIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M9 4h6l-1 6 3 3v1.5H7V13l3-3-1-6z" />
      <path d="M12 14.5V20" />
    </svg>
  )
}

export function CloudIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M6.5 18.5h10.8a4.2 4.2 0 0 0 .5-8.4A5.8 5.8 0 0 0 6.6 8.6a3.8 3.8 0 0 0-.1 9.9z" />
    </svg>
  )
}

export function SparkIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M12 3.5l2.1 5.9 5.9 2.1-5.9 2.1L12 19.5l-2.1-5.9-5.9-2.1 5.9-2.1L12 3.5z" />
    </svg>
  )
}

export function CheckIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className} strokeWidth={2.2}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

export function CloseIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className} strokeWidth={2.1}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

export function CameraIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M4 8.5A2 2 0 0 1 6 6.5h2.2l1.3-2h5l1.3 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9z" />
      <circle cx="12" cy="12.8" r="3.2" />
    </svg>
  )
}

export function RepeatIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M17 3l3 3-3 3" />
      <path d="M4 11V9a3 3 0 0 1 3-3h13" />
      <path d="M7 21l-3-3 3-3" />
      <path d="M20 13v2a3 3 0 0 1-3 3H4" />
    </svg>
  )
}

export function AlertIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v4.5M12 16h.01" />
    </svg>
  )
}

export function BookIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M4.5 5.5A2 2 0 0 1 6.5 3.5H19v16H6.5a2 2 0 0 0-2 2v-16z" />
      <path d="M6.5 19.5H19" />
    </svg>
  )
}

export function DownloadIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M12 4v10.5M8 10.8l4 4 4-4" />
      <path d="M4.5 16.5v2A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </svg>
  )
}

export function IosShareIcon({ className = 'ui-icon' }) {
  return (
    <svg {...baseProps} className={className}>
      <path d="M12 15V4M8.2 7.8L12 4l3.8 3.8" />
      <path d="M6.5 11.5H6A1.5 1.5 0 0 0 4.5 13v6A1.5 1.5 0 0 0 6 20.5h12a1.5 1.5 0 0 0 1.5-1.5v-6A1.5 1.5 0 0 0 18 11.5h-.5" />
    </svg>
  )
}

export function VisibilityIcon({ tone = 'private', className = 'ui-icon' }) {
  if (tone === 'details') return <UsersIcon className={className} />
  if (tone === 'busy' || tone === 'busy_only') return <ClockIcon className={className} />
  return <LockIcon className={className} />
}

export function CategoryIcon({ id = 'task', className = 'ui-icon' }) {
  switch (id) {
    case 'study':
    case 'class':
      return <BookIcon className={className} />
    case 'submit':
      return (
        <svg {...baseProps} className={className}>
          <path d="M12 15V4M8 8l4-4 4 4" />
          <path d="M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3" />
        </svg>
      )
    case 'meeting':
    case 'org':
      return <UsersIcon className={className} />
    case 'shift':
      return <ClockIcon className={className} />
    case 'chore':
    case 'other':
      return <RepeatIcon className={className} />
    case 'personal':
      return (
        <svg {...baseProps} className={className}>
          <circle cx="12" cy="8.5" r="3.2" />
          <path d="M5.5 19c1-3 3.4-4.6 6.5-4.6s5.5 1.6 6.5 4.6" />
        </svg>
      )
    default:
      return <CheckIcon className={className} />
  }
}
