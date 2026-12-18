import { useEffect, useState } from 'react'

interface IntroShutterProps {
  onComplete?: () => void
}

export function IntroShutter({ onComplete }: IntroShutterProps) {
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVisible(false)
      onComplete?.()
    }, 1200)
    return () => {
      clearTimeout(timer)
    }
  }, [onComplete])

  if (!visible) {
    return null
  }

  return (
    <div
      className="tenkai-shutter-overlay pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#0B0D11]"
      aria-hidden="true"
    >
      <div className="relative flex h-64 w-64 items-center justify-center">
        <svg
          viewBox="0 0 200 200"
          className="tenkai-iris-ring h-full w-full"
          fill="none"
        >
          <circle
            cx="100"
            cy="100"
            r="84"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />
          <circle
            cx="100"
            cy="100"
            r="68"
            stroke="#22D3EE"
            strokeWidth="1.5"
            className="tenkai-energy-trace"
          />
          <circle
            cx="100"
            cy="100"
            r="54"
            stroke="#A855F7"
            strokeWidth="1.25"
            strokeDasharray="16 10"
          />
          <circle
            cx="100"
            cy="100"
            r="40"
            stroke="#F43F5E"
            strokeWidth="1"
            className="tenkai-energy-trace"
          />
          <polygon
            points="100,18 170,60 170,140 100,182 30,140 30,60"
            stroke="#F59E0B"
            strokeOpacity="0.6"
            strokeWidth="1"
          />
          <line x1="100" y1="8" x2="100" y2="34" stroke="#22D3EE" strokeWidth="1.5" />
          <line x1="100" y1="166" x2="100" y2="192" stroke="#22D3EE" strokeWidth="1.5" />
          <line x1="8" y1="100" x2="34" y2="100" stroke="#F43F5E" strokeWidth="1.5" />
          <line x1="166" y1="100" x2="192" y2="100" stroke="#F43F5E" strokeWidth="1.5" />
        </svg>

        <div className="absolute flex flex-col items-center gap-1">
          <span className="font-mono-tech text-xs font-semibold tracking-[0.42em] text-[#E6EAF0]">
            TENKAI
          </span>
          <span className="font-mono-tech text-[10px] tracking-[0.24em] text-[#22D3EE]">
            INIT
          </span>
        </div>
      </div>
    </div>
  )
}
