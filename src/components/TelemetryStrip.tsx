import type {
  PerformancePreset,
  TelemetrySnapshot,
  VfxState,
} from '../engine/types'

interface TelemetryStripProps {
  telemetry: TelemetrySnapshot
}

const STATE_BADGE: Record<VfxState, { label: string; color: string }> = {
  IDLE: { label: 'STANDBY', color: '#9CA3AF' },
  DOMAIN_VOID: { label: 'DOMAIN VOID', color: '#A855F7' },
  DOMAIN_SHRINE: { label: 'DOMAIN SHRINE', color: '#F59E0B' },
  LAPSE_BLUE: { label: 'LAPSE BLUE', color: '#22D3EE' },
  REVERSAL_RED: { label: 'REVERSAL RED', color: '#F43F5E' },
  HOLLOW_PURPLE: { label: 'HOLLOW PURPLE', color: '#A855F7' },
  CROW_VANISH: { label: 'CROW VANISH', color: '#F43F5E' },
}

const PRESET_LABEL: Record<PerformancePreset, string> = {
  laptop_safe: 'SAFE',
  balanced: 'BAL',
  high_quality: 'HIGH',
}

export function TelemetryStrip({ telemetry }: TelemetryStripProps) {
  const badge = STATE_BADGE[telemetry.vfxState]
  const { gesture } = telemetry
  const fpsColor =
    telemetry.fps >= 50
      ? 'text-[#22D3EE]'
      : telemetry.fps >= 30
        ? 'text-[#F59E0B]'
        : 'text-[#F43F5E]'

  const hasBlue = gesture.leftEffect === 'BLUE' || gesture.rightEffect === 'BLUE'
  const hasRed = gesture.leftEffect === 'RED' || gesture.rightEffect === 'RED'

  return (
    <div className="font-mono-tech flex flex-wrap items-center justify-between gap-3 border border-white/[0.08] bg-[#11141B] px-3.5 py-2 text-[11px] tracking-wider text-[#9CA3AF]">
      <div className="flex flex-wrap items-center gap-3.5">
        <div className="flex items-center gap-1.5">
          <span className="text-white/40">FPS</span>
          <span className={`font-semibold ${fpsColor}`}>{telemetry.fps}</span>
        </div>

        <div className="h-3 w-px bg-white/[0.08]" />

        <div className="flex items-center gap-1.5">
          <span className="text-white/40">INF</span>
          <span className="text-[#E6EAF0]">{telemetry.inferenceMs.toFixed(1)}ms</span>
          <span className="text-white/30">/</span>
          <span className="text-white/60">{telemetry.frameTimeMs.toFixed(1)}ms</span>
        </div>

        <div className="h-3 w-px bg-white/[0.08]" />

        <div className="flex items-center gap-2">
          <span className="text-white/40">HANDS</span>
          <span className="text-[#E6EAF0]">{telemetry.handCount}</span>
          <span
            className={`border px-1 py-0.5 text-[10px] leading-none ${
              telemetry.leftHandActive
                ? 'border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]'
                : 'border-white/[0.08] text-white/25'
            }`}
          >
            L
          </span>
          <span
            className={`border px-1 py-0.5 text-[10px] leading-none ${
              telemetry.rightHandActive
                ? 'border-[#F43F5E]/50 bg-[#F43F5E]/15 text-[#F43F5E]'
                : 'border-white/[0.08] text-white/25'
            }`}
          >
            R
          </span>
        </div>

        <div className="h-3 w-px bg-white/[0.08]" />

        <div className="flex items-center gap-1.5">
          <span className="text-white/40">DELEGATE</span>
          <span
            className={
              telemetry.delegate === 'GPU' ? 'text-[#22D3EE]' : 'text-[#F59E0B]'
            }
          >
            {telemetry.delegate}
          </span>
        </div>

        <div className="h-3 w-px bg-white/[0.08]" />

        <div className="flex items-center gap-1.5">
          <span className="text-white/40">SEG</span>
          <span className="text-[#E6EAF0]">
            {telemetry.segmentationSkipped ? '1:2' : '1:1'}
          </span>
          {telemetry.segmentationRateHz > 0 && (
            <span className="text-white/45">{telemetry.segmentationRateHz}Hz</span>
          )}
        </div>

        <div className="h-3 w-px bg-white/[0.08]" />

        <span className="border border-white/[0.08] px-1.5 py-0.5 text-[10px] text-white/70">
          {PRESET_LABEL[telemetry.performancePreset]}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!telemetry.mirrorOutput && (
          <span className="border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-1.5 py-0.5 text-[10px] text-[#F59E0B]">
            RAW ORIENT
          </span>
        )}
        <span
          className={`border px-1.5 py-0.5 text-[10px] ${
            telemetry.audio.muted
              ? 'border-[#F43F5E]/40 text-[#F43F5E]/80'
              : 'border-white/[0.08] text-[#22D3EE]'
          }`}
        >
          {telemetry.audio.muted ? 'MUTED' : 'SFX'}
        </span>
        {hasBlue && (
          <span className="border border-[#22D3EE]/50 bg-[#22D3EE]/15 px-1.5 py-0.5 text-[10px] text-[#22D3EE]">
            BLUE
          </span>
        )}
        {hasRed && (
          <span className="border border-[#F43F5E]/50 bg-[#F43F5E]/15 px-1.5 py-0.5 text-[10px] text-[#F43F5E]">
            RED
          </span>
        )}
        {telemetry.crowState !== 'VISIBLE' && (
          <span className="border border-[#F43F5E]/50 bg-[#F43F5E]/15 px-1.5 py-0.5 text-[10px] text-[#F43F5E]">
            {telemetry.activeCrowCount > 0
              ? `CROWS · ${telemetry.crowState} (${telemetry.activeCrowCount})`
              : `CROWS · ${telemetry.crowState}`}
          </span>
        )}
        {(telemetry.hollowPurpleStage !== 'IDLE' || gesture.hollowPurpleFlash) && (
          <span className="border border-[#A855F7]/70 bg-[#A855F7]/25 px-1.5 py-0.5 text-[10px] text-[#A855F7]">
            {telemetry.hollowPurpleStage === 'CARRYING'
              ? 'PURPLE · CARRY [FLICK / 5]'
              : telemetry.hollowPurpleStage !== 'IDLE'
                ? `PURPLE · ${telemetry.hollowPurpleStage}`
                : 'PURPLE MERGE'}
          </span>
        )}
        {telemetry.hasBackgroundPlate && (
          <span className="border border-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#E6EAF0]">
            PLATE OK
          </span>
        )}
        <span
          className="flex items-center gap-1.5 border px-2 py-0.5 text-[10px] font-semibold"
          style={{
            borderColor: `${badge.color}66`,
            color: badge.color,
            backgroundColor: `${badge.color}14`,
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: badge.color }}
          />
          {badge.label}
        </span>
      </div>
    </div>
  )
}
