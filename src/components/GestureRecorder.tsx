import { Download, Play, Radio, Trash2, Upload } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import type { TenkaiPipeline } from '../engine/pipeline'
import type {
  ComboFsmState,
  GestureBankKind,
  GestureClass,
  GestureTunerConfig,
  PerHandClass,
  TelemetrySnapshot,
  TwoHandClass,
} from '../engine/types'

interface GestureRecorderProps {
  telemetry: TelemetrySnapshot
  pipeline: TenkaiPipeline | null
}

const TWO_HAND_ITEMS: ReadonlyArray<{
  id: TwoHandClass
  label: string
  accent: string
}> = [
  { id: 'neutral', label: 'neutral', accent: '#9CA3AF' },
  { id: 'domain_void', label: 'domain_void', accent: '#A855F7' },
  { id: 'domain_shrine', label: 'domain_shrine', accent: '#F59E0B' },
  { id: 'seal_a', label: 'seal_a', accent: '#22D3EE' },
  { id: 'seal_b', label: 'seal_b', accent: '#A855F7' },
  { id: 'seal_c', label: 'seal_c', accent: '#F43F5E' },
]

const PER_HAND_ITEMS: ReadonlyArray<{
  id: PerHandClass
  label: string
  accent: string
}> = [
  { id: 'neutral_hand', label: 'neutral_hand', accent: '#9CA3AF' },
  { id: 'lapse_blue', label: 'lapse_blue', accent: '#22D3EE' },
  { id: 'reversal_red', label: 'reversal_red', accent: '#F43F5E' },
]

const COMBO_PILLS: ReadonlyArray<ComboFsmState> = [
  'IDLE',
  'SEAL_A',
  'SEAL_B',
  'SEAL_C',
  'TRIGGERED',
]

export function GestureRecorder({ telemetry, pipeline }: GestureRecorderProps) {
  const [selectedBank, setSelectedBank] = useState<GestureBankKind>('two_hand')
  const [selectedTwoHand, setSelectedTwoHand] = useState<TwoHandClass>('neutral')
  const [selectedPerHand, setSelectedPerHand] = useState<PerHandClass>('neutral_hand')
  const [slotPref, setSlotPref] = useState<'auto' | 'left' | 'right'>('auto')
  const [importError, setImportError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const { gesture } = telemetry
  const activeLabel: GestureClass =
    selectedBank === 'two_hand' ? selectedTwoHand : selectedPerHand
  const isRecording = gesture.recording.active

  const handSlotHint =
    telemetry.leftHandActive && telemetry.rightHandActive
      ? '2H: L + R'
      : telemetry.leftHandActive
        ? '1H: L-SLOT'
        : telemetry.rightHandActive
          ? '1H: R-SLOT'
          : 'NO HANDS'

  const selectTwoHand = (id: TwoHandClass): void => {
    setSelectedBank('two_hand')
    setSelectedTwoHand(id)
  }

  const selectPerHand = (id: PerHandClass): void => {
    setSelectedBank('per_hand')
    setSelectedPerHand(id)
  }

  const handleImportChange = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !pipeline) {
      return
    }
    try {
      const text = await file.text()
      pipeline.importGesturesJson(text)
      setImportError(null)
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid gestures.json file.')
    }
  }

  const updateConfig = (patch: Partial<GestureTunerConfig>): void => {
    pipeline?.updateTunerConfig(patch)
  }

  const visibleComboPills = gesture.config.twoSealMode
    ? COMBO_PILLS.filter((step) => step !== 'SEAL_C')
    : COMBO_PILLS

  const hasNonNeutralTwoHand =
    gesture.twoHandCounts.domain_void +
      gesture.twoHandCounts.domain_shrine +
      gesture.twoHandCounts.seal_a +
      gesture.twoHandCounts.seal_b +
      gesture.twoHandCounts.seal_c >
    0
  const needsNeutral = hasNonNeutralTwoHand && gesture.twoHandCounts.neutral < 30

  return (
    <div className="flex flex-col gap-3 border-t border-white/[0.08] pt-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => pipeline?.setAutoTriggerEnabled(!gesture.autoTriggerEnabled)}
          className={`font-mono-tech flex-1 border px-2.5 py-1.5 text-left text-[11px] transition ${
            gesture.autoTriggerEnabled
              ? 'border-[#22D3EE]/60 bg-[#22D3EE]/12 text-[#22D3EE]'
              : 'border-[#F59E0B]/50 bg-[#F59E0B]/12 text-[#F59E0B]'
          }`}
        >
          AUTO GESTURES: {gesture.autoTriggerEnabled ? 'ON' : 'PAUSED'}
        </button>
        <span className="font-mono-tech border border-white/[0.08] bg-[#11141B] px-2 py-1.5 text-[10px] text-white/70">
          D:{gesture.twoHandDistance.toFixed(2)}
        </span>
      </div>

      {needsNeutral && (
        <div className="font-mono-tech border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[10px] text-[#F59E0B]">
          RECORD 30+ &quot;neutral&quot; SAMPLES TO PREVENT FALSE TRIGGERS
        </div>
      )}
      <div className="flex items-center justify-between">
        <span className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
          GESTURE TRAINER
        </span>
        <span className="font-mono-tech border border-white/[0.08] bg-[#11141B] px-1.5 py-0.5 text-[10px] text-[#22D3EE]">
          {handSlotHint}
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="font-mono-tech text-[10px] text-white/40">TWO-HAND BANK</div>
        <div className="flex flex-col gap-1">
          {TWO_HAND_ITEMS.map((item) => {
            const selected = selectedBank === 'two_hand' && selectedTwoHand === item.id
            const count = gesture.twoHandCounts[item.id]
            const conf = gesture.twoHandConfidences[item.id] ?? 0
            const isPredicted = gesture.twoHandClass === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTwoHand(item.id)}
                className="font-mono-tech relative flex flex-col gap-1 overflow-hidden border px-2.5 py-1.5 text-left text-[11px] transition"
                style={{
                  borderColor: selected ? item.accent : 'rgba(255,255,255,0.08)',
                  backgroundColor: selected ? `${item.accent}14` : '#11141B',
                }}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="font-medium"
                    style={{ color: isPredicted || selected ? item.accent : '#E6EAF0' }}
                  >
                    {item.label}
                  </span>
                  <span className="text-[10px] text-white/55">
                    {count} · {Math.round(conf * 100)}%
                  </span>
                </div>
                <div className="h-0.5 w-full bg-white/[0.06]">
                  <div
                    className="h-full transition-all duration-100"
                    style={{
                      width: `${Math.round(conf * 100)}%`,
                      backgroundColor: item.accent,
                    }}
                  />
                </div>
              </button>
            )
          })}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span className="font-mono-tech text-[10px] text-white/40">PER-HAND BANK</span>
          {selectedBank === 'per_hand' && (
            <div className="flex items-center gap-1">
              {(['auto', 'left', 'right'] as const).map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setSlotPref(slot)}
                  className={`font-mono-tech border px-1.5 py-0.5 text-[9px] uppercase ${
                    slotPref === slot
                      ? 'border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE]'
                      : 'border-white/[0.08] text-white/45'
                  }`}
                >
                  {slot}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1">
          {PER_HAND_ITEMS.map((item) => {
            const selected = selectedBank === 'per_hand' && selectedPerHand === item.id
            const count = gesture.perHandCounts[item.id]
            const leftConf = gesture.leftHandConfidences[item.id] ?? 0
            const rightConf = gesture.rightHandConfidences[item.id] ?? 0
            const maxConf = Math.max(leftConf, rightConf)
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectPerHand(item.id)}
                className="font-mono-tech relative flex flex-col gap-1 overflow-hidden border px-2.5 py-1.5 text-left text-[11px] transition"
                style={{
                  borderColor: selected ? item.accent : 'rgba(255,255,255,0.08)',
                  backgroundColor: selected ? `${item.accent}14` : '#11141B',
                }}
              >
                <div className="flex items-center justify-between">
                  <span
                    className="font-medium"
                    style={{ color: selected ? item.accent : '#E6EAF0' }}
                  >
                    {item.label}
                  </span>
                  <span className="text-[10px] text-white/55">
                    {count} · L{Math.round(leftConf * 100)} R{Math.round(rightConf * 100)}
                  </span>
                </div>
                <div className="h-0.5 w-full bg-white/[0.06]">
                  <div
                    className="h-full transition-all duration-100"
                    style={{
                      width: `${Math.round(maxConf * 100)}%`,
                      backgroundColor: item.accent,
                    }}
                  />
                </div>
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => {
            if (isRecording) {
              pipeline?.stopRecording()
            } else {
              pipeline?.startBurstRecording(selectedBank, activeLabel, 180, slotPref)
            }
          }}
          className={`font-mono-tech flex items-center justify-center gap-1.5 border px-2 py-2 text-[11px] transition ${
            isRecording && gesture.recording.mode === 'burst'
              ? 'border-[#F43F5E] bg-[#F43F5E]/20 text-[#F43F5E]'
              : 'border-white/[0.08] bg-[#11141B] text-[#E6EAF0] hover:border-[#22D3EE]/50'
          }`}
        >
          <Play className="h-3 w-3" />
          <span>
            {isRecording && gesture.recording.mode === 'burst'
              ? gesture.recording.countdown > 0
                ? `IN ${gesture.recording.countdown}`
                : `${gesture.recording.captured}/${gesture.recording.target}`
              : '3S BURST'}
          </span>
        </button>

        <button
          type="button"
          onPointerDown={() =>
            pipeline?.startHoldRecording(selectedBank, activeLabel, slotPref)
          }
          onPointerUp={() => pipeline?.stopRecording()}
          onPointerLeave={() => {
            if (isRecording && gesture.recording.mode === 'hold') {
              pipeline?.stopRecording()
            }
          }}
          className={`font-mono-tech flex items-center justify-center gap-1.5 border px-2 py-2 text-[11px] transition ${
            isRecording && gesture.recording.mode === 'hold'
              ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#F59E0B]'
              : 'border-white/[0.08] bg-[#11141B] text-[#E6EAF0] hover:border-[#F59E0B]/50'
          }`}
        >
          <Radio className="h-3 w-3" />
          <span>
            {isRecording && gesture.recording.mode === 'hold'
              ? `REC ${gesture.recording.captured}`
              : 'HOLD REC'}
          </span>
        </button>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={() => pipeline?.clearGestureClass(selectedBank, activeLabel)}
          className="font-mono-tech flex items-center justify-center gap-1 border border-white/[0.08] bg-[#11141B] px-2 py-1.5 text-[10px] text-white/75 transition hover:border-[#F43F5E]/50 hover:text-[#F43F5E]"
        >
          <Trash2 className="h-3 w-3" />
          <span>CLEAR</span>
        </button>

        <button
          type="button"
          onClick={() => pipeline?.exportGestures()}
          className="font-mono-tech flex items-center justify-center gap-1 border border-white/[0.08] bg-[#11141B] px-2 py-1.5 text-[10px] text-white/75 transition hover:border-[#22D3EE]/50 hover:text-[#22D3EE]"
        >
          <Download className="h-3 w-3" />
          <span>EXPORT</span>
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="font-mono-tech flex items-center justify-center gap-1 border border-white/[0.08] bg-[#11141B] px-2 py-1.5 text-[10px] text-white/75 transition hover:border-[#A855F7]/50 hover:text-[#A855F7]"
        >
          <Upload className="h-3 w-3" />
          <span>IMPORT</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          onChange={(event) => void handleImportChange(event)}
          className="hidden"
        />
      </div>

      {importError && (
        <div className="font-mono-tech border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-2 py-1 text-[10px] text-[#F43F5E]">
          {importError}
        </div>
      )}

      <div className="flex flex-col gap-1.5 border-t border-white/[0.08] pt-2.5">
        <div className="flex items-center justify-between">
          <span className="font-mono-tech text-[10px] text-white/40">COMBO FSM</span>
          <button
            type="button"
            onClick={() => updateConfig({ twoSealMode: !gesture.config.twoSealMode })}
            className="font-mono-tech border border-white/[0.08] bg-[#11141B] px-1.5 py-0.5 text-[10px] text-[#A855F7] hover:border-[#A855F7]/50"
          >
            {gesture.config.twoSealMode ? '2-SEAL' : '3-SEAL'}
          </button>
        </div>

        <div className="flex flex-wrap gap-1">
          {visibleComboPills.map((pill) => {
            const active = gesture.comboState === pill
            const color =
              pill === 'TRIGGERED'
                ? '#F43F5E'
                : pill === 'IDLE'
                  ? '#9CA3AF'
                  : '#A855F7'
            return (
              <span
                key={pill}
                className="font-mono-tech border px-1.5 py-0.5 text-[9px]"
                style={{
                  borderColor: active ? color : 'rgba(255,255,255,0.08)',
                  backgroundColor: active ? `${color}22` : '#11141B',
                  color: active ? color : 'rgba(255,255,255,0.4)',
                }}
              >
                {pill}
              </span>
            )
          })}
        </div>

        <div className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-2 py-1 text-[10px]">
          <span className="text-white/50">ORBS</span>
          <div className="flex items-center gap-2">
            <span
              className={
                gesture.leftEffect === 'BLUE'
                  ? 'text-[#22D3EE]'
                  : gesture.leftEffect === 'RED'
                    ? 'text-[#F43F5E]'
                    : 'text-white/35'
              }
            >
              L:{gesture.leftEffect}
            </span>
            <span
              className={
                gesture.rightEffect === 'BLUE'
                  ? 'text-[#22D3EE]'
                  : gesture.rightEffect === 'RED'
                    ? 'text-[#F43F5E]'
                    : 'text-white/35'
              }
            >
              R:{gesture.rightEffect}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 border-t border-white/[0.08] pt-2.5">
        <div className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
          TUNER
        </div>

        <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
          <div className="flex justify-between">
            <span>holdMs</span>
            <span className="text-[#22D3EE]">{gesture.config.holdMs}ms</span>
          </div>
          <input
            type="range"
            min={80}
            max={800}
            step={20}
            value={gesture.config.holdMs}
            onChange={(e) => updateConfig({ holdMs: Number(e.target.value) })}
            className="accent-[#22D3EE]"
          />
        </label>

        <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
          <div className="flex justify-between">
            <span>minVoteRatio</span>
            <span className="text-[#22D3EE]">{gesture.config.minVoteRatio.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.5}
            max={0.95}
            step={0.02}
            value={gesture.config.minVoteRatio}
            onChange={(e) => updateConfig({ minVoteRatio: Number(e.target.value) })}
            className="accent-[#22D3EE]"
          />
        </label>

        <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
          <div className="flex justify-between">
            <span>maxMeanDistance</span>
            <span className="text-[#22D3EE]">
              {gesture.config.maxMeanDistance.toFixed(2)}
            </span>
          </div>
          <input
            type="range"
            min={0.08}
            max={0.8}
            step={0.02}
            value={gesture.config.maxMeanDistance}
            onChange={(e) => updateConfig({ maxMeanDistance: Number(e.target.value) })}
            className="accent-[#22D3EE]"
          />
        </label>

        <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
          <div className="flex justify-between">
            <span>mergeRadius</span>
            <span className="text-[#A855F7]">{gesture.config.mergeRadius.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.06}
            max={0.35}
            step={0.01}
            value={gesture.config.mergeRadius}
            onChange={(e) => updateConfig({ mergeRadius: Number(e.target.value) })}
            className="accent-[#A855F7]"
          />
        </label>

        <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
          <div className="flex justify-between">
            <span>sealWindowMs</span>
            <span className="text-[#A855F7]">{gesture.config.sealStepWindowMs}ms</span>
          </div>
          <input
            type="range"
            min={1200}
            max={5000}
            step={200}
            value={gesture.config.sealStepWindowMs}
            onChange={(e) => updateConfig({ sealStepWindowMs: Number(e.target.value) })}
            className="accent-[#A855F7]"
          />
        </label>
      </div>
    </div>
  )
}
