import {
  AlertTriangle,
  Aperture,
  Camera,
  ExternalLink,
  Eye,
  FlipHorizontal2,
  HelpCircle,
  Lock,
  PanelRight,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { GestureRecorder } from './components/GestureRecorder'
import { IntroShutter } from './components/IntroShutter'
import { StageView } from './components/StageView'
import { TelemetryStrip } from './components/TelemetryStrip'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, TenkaiPipeline } from './engine/pipeline'
import type { PerformancePreset, TelemetrySnapshot, VfxState } from './engine/types'
import { DEFAULT_TUNER_CONFIG } from './gestures/stateMachine'

type DrawerTab = 'vfx' | 'gestures' | 'system'

const INITIAL_TELEMETRY: TelemetrySnapshot = {
  fps: 0,
  frameTimeMs: 0,
  inferenceMs: 0,
  handCount: 0,
  delegate: 'GPU',
  segmentationSkipped: false,
  segmentationRateHz: 0,
  cameraReady: false,
  cameraResolution: '0x0',
  cameraLocks: {
    exposureLocked: false,
    whiteBalanceLocked: false,
  },
  cameraCapabilities: {
    exposureSupported: false,
    whiteBalanceSupported: false,
  },
  vfxState: 'IDLE',
  backgroundCountdown: 0,
  hasBackgroundPlate: false,
  errorBanner: null,
  modelsReady: false,
  leftHandActive: false,
  rightHandActive: false,
  mirrored: true,
  showDebugOverlay: false,
  rimIntensity: 1.0,
  bloomStrength: 0.45,
  orbAnchor: 'palm',
  orbScale: 1.0,
  cheekLightIntensity: 1.0,
  hollowPurpleStage: 'IDLE',
  hollowPurpleProgress: 0,
  crowState: 'VISIBLE',
  crowProgress: 0,
  activeCrowCount: 0,
  crowCountSetting: 120,
  plateNudgeToast: false,
  performancePreset: 'balanced',
  mirrorOutput: true,
  audio: {
    unlocked: false,
    muted: false,
    volume: 0.75,
    overrideCount: 0,
  },
  gesture: {
    autoTriggerEnabled: true,
    twoHandClass: 'neutral',
    twoHandDistance: 0,
    twoHandConfidences: {
      neutral: 1,
      domain_void: 0,
      domain_shrine: 0,
      seal_a: 0,
      seal_b: 0,
      seal_c: 0,
    },
    leftHandClass: 'neutral_hand',
    rightHandClass: 'neutral_hand',
    leftHandConfidences: {
      neutral_hand: 1,
      lapse_blue: 0,
      reversal_red: 0,
    },
    rightHandConfidences: {
      neutral_hand: 1,
      lapse_blue: 0,
      reversal_red: 0,
    },
    leftEffect: 'NONE',
    rightEffect: 'NONE',
    comboState: 'IDLE',
    crowHidden: false,
    hollowPurpleFlash: false,
    palmDistance: null,
    twoHandCounts: {
      neutral: 0,
      domain_void: 0,
      domain_shrine: 0,
      seal_a: 0,
      seal_b: 0,
      seal_c: 0,
    },
    perHandCounts: {
      neutral_hand: 0,
      lapse_blue: 0,
      reversal_red: 0,
    },
    config: DEFAULT_TUNER_CONFIG,
    recording: {
      active: false,
      bank: 'two_hand',
      label: 'neutral',
      mode: 'burst',
      countdown: 0,
      captured: 0,
      target: 0,
    },
  },
}

const OVERRIDE_BUTTONS: ReadonlyArray<{
  key: string
  label: string
  state: VfxState
  accent: string
}> = [
  { key: '1', label: 'Domain Void', state: 'DOMAIN_VOID', accent: '#A855F7' },
  { key: '2', label: 'Domain Shrine', state: 'DOMAIN_SHRINE', accent: '#F59E0B' },
  { key: '3', label: 'Lapse Blue', state: 'LAPSE_BLUE', accent: '#22D3EE' },
  { key: '4', label: 'Reversal Red', state: 'REVERSAL_RED', accent: '#F43F5E' },
  { key: '5', label: 'Hollow Purple', state: 'HOLLOW_PURPLE', accent: '#A855F7' },
  { key: '6', label: 'Crow Vanish', state: 'CROW_VANISH', accent: '#F43F5E' },
]

const PRESET_OPTIONS: ReadonlyArray<{
  id: PerformancePreset
  label: string
  spec: string
}> = [
  { id: 'laptop_safe', label: 'LAPTOP SAFE', spec: '320x180 · 1.0x DPR · 80 crows' },
  { id: 'balanced', label: 'BALANCED', spec: '480x270 · 1.5x DPR · 120 crows' },
  { id: 'high_quality', label: 'HIGH QUALITY', spec: '640x360 · 1.5x DPR · 180 crows' },
]

const HOTKEY_ITEMS: ReadonlyArray<{ key: string; action: string; accent?: string }> = [
  { key: '1', action: 'Domain Void', accent: '#A855F7' },
  { key: '2', action: 'Domain Shrine', accent: '#F59E0B' },
  { key: '3', action: 'Lapse Blue', accent: '#22D3EE' },
  { key: '4', action: 'Reversal Red', accent: '#F43F5E' },
  { key: '5', action: 'Hollow Purple', accent: '#A855F7' },
  { key: '6', action: 'Crow Disappear / Respawn', accent: '#F43F5E' },
  { key: 'B', action: 'Capture Clean Plate (3s)', accent: '#22D3EE' },
  { key: 'R', action: 'Reset All States' },
  { key: 'H', action: 'Toggle Control Drawer' },
  { key: 'M', action: 'Mute / Unmute SFX' },
  { key: '?', action: 'Toggle Hotkey Legend' },
]

function StudioView() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const pipelineRef = useRef<TenkaiPipeline | null>(null)
  const [pipelineInstance, setPipelineInstance] = useState<TenkaiPipeline | null>(null)
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY)
  const [drawerOpen, setDrawerOpen] = useState(true)
  const [activeTab, setActiveTab] = useState<DrawerTab>('vfx')
  const [legendOpen, setLegendOpen] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    const pipeline = new TenkaiPipeline({
      canvas,
      overlayCanvas: overlayCanvasRef.current,
      stageMode: false,
      onTelemetry: setTelemetry,
    })
    pipelineRef.current = pipeline
    setPipelineInstance(pipeline)
    void pipeline.start()

    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return
      }
      if (event.key === '?') {
        setLegendOpen((prev) => !prev)
        return
      }
      if (event.key === 'Escape') {
        setLegendOpen(false)
        return
      }
      const key = event.key.toLowerCase()
      if (key === '1') pipeline.setDomainOverride('DOMAIN_VOID')
      else if (key === '2') pipeline.setDomainOverride('DOMAIN_SHRINE')
      else if (key === '3') pipeline.toggleBlueOverride()
      else if (key === '4') pipeline.toggleRedOverride()
      else if (key === '5') pipeline.triggerHollowPurpleBurst()
      else if (key === '6') pipeline.toggleCrowVanish()
      else if (key === 'b') pipeline.startBackgroundCapture()
      else if (key === 'r') pipeline.resetState()
      else if (key === 'h') setDrawerOpen((prev) => !prev)
      else if (key === 'm') pipeline.toggleAudioMute()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      pipeline.destroy()
      pipelineRef.current = null
      setPipelineInstance(null)
    }
  }, [])

  const toggleExposureLock = (): void => {
    const pipeline = pipelineRef.current
    if (!pipeline) return
    void pipeline.setCameraLocks({
      ...telemetry.cameraLocks,
      exposureLocked: !telemetry.cameraLocks.exposureLocked,
    })
  }

  const toggleWhiteBalanceLock = (): void => {
    const pipeline = pipelineRef.current
    if (!pipeline) return
    void pipeline.setCameraLocks({
      ...telemetry.cameraLocks,
      whiteBalanceLocked: !telemetry.cameraLocks.whiteBalanceLocked,
    })
  }

  const isOverrideActive = (state: VfxState): boolean => {
    if (state === 'LAPSE_BLUE') {
      return (
        telemetry.gesture.leftEffect === 'BLUE' ||
        telemetry.gesture.rightEffect === 'BLUE'
      )
    }
    if (state === 'REVERSAL_RED') {
      return (
        telemetry.gesture.leftEffect === 'RED' ||
        telemetry.gesture.rightEffect === 'RED'
      )
    }
    if (state === 'HOLLOW_PURPLE') {
      return telemetry.gesture.hollowPurpleFlash
    }
    if (state === 'CROW_VANISH') {
      return telemetry.crowState !== 'VISIBLE'
    }
    return telemetry.vfxState === state
  }

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#0B0D11] text-[#E6EAF0]">
      <IntroShutter />

      <header className="flex h-11 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#0B0D11] px-4">
        <div className="flex items-center gap-3">
          <Aperture className="h-4 w-4 text-[#22D3EE]" />
          <span className="font-mono-tech text-xs font-semibold tracking-[0.28em]">
            TENKAI
          </span>
          <span className="h-3 w-px bg-white/[0.08]" />
          <span className="font-mono-tech text-[11px] text-white/50">
            {telemetry.cameraReady ? telemetry.cameraResolution : 'OFFLINE'}
          </span>
          <span
            className={`font-mono-tech text-[10px] ${
              telemetry.modelsReady ? 'text-[#22D3EE]' : 'text-[#F59E0B]'
            }`}
          >
            {telemetry.modelsReady ? 'VISION READY' : 'LOADING MODELS'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => pipelineRef.current?.toggleAudioMute()}
            className="font-mono-tech flex items-center gap-1.5 border border-white/[0.08] bg-[#11141B] px-2.5 py-1 text-[11px] text-white/80 transition hover:border-white/25 hover:text-white"
          >
            {telemetry.audio.muted ? (
              <VolumeX className="h-3.5 w-3.5 text-[#F43F5E]" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-[#22D3EE]" />
            )}
            <span>[M]</span>
          </button>

          <button
            type="button"
            onClick={() => setLegendOpen((prev) => !prev)}
            className={`font-mono-tech flex items-center gap-1 border border-white/[0.08] bg-[#11141B] px-2 py-1 text-[11px] transition hover:border-white/25 ${
              legendOpen ? 'border-[#22D3EE]/60 text-[#22D3EE]' : 'text-white/80'
            }`}
          >
            <HelpCircle className="h-3.5 w-3.5" />
            <span>?</span>
          </button>

          <a
            href="/?mode=stage&audio=0"
            target="_blank"
            rel="noreferrer"
            className="font-mono-tech flex items-center gap-1.5 border border-white/[0.08] bg-[#11141B] px-2.5 py-1 text-[11px] text-white/80 transition hover:border-white/25 hover:text-white"
          >
            <span>STAGE</span>
            <ExternalLink className="h-3 w-3" />
          </a>

          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            className="font-mono-tech flex items-center gap-1.5 border border-white/[0.08] bg-[#11141B] px-2.5 py-1 text-[11px] text-white/80 transition hover:border-white/25 hover:text-white"
          >
            <PanelRight className="h-3.5 w-3.5" />
            <span>[H]</span>
          </button>
        </div>
      </header>

      {telemetry.errorBanner && (
        <div className="font-mono-tech flex shrink-0 items-center gap-2 border-b border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-2 text-xs text-[#F43F5E]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{telemetry.errorBanner}</span>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <main className="flex flex-1 flex-col items-center justify-center gap-3 overflow-y-auto p-4">
          <div className="relative w-full max-w-[1120px] border border-white/[0.08] bg-black">
            <div className="relative aspect-video w-full">
              <canvas
                ref={canvasRef}
                width={OUTPUT_WIDTH}
                height={OUTPUT_HEIGHT}
                className="h-full w-full object-contain"
              />
              <canvas
                ref={overlayCanvasRef}
                width={OUTPUT_WIDTH}
                height={OUTPUT_HEIGHT}
                style={{
                  transform: telemetry.mirrorOutput ? 'none' : 'scaleX(-1)',
                }}
                className="pointer-events-none absolute inset-0 h-full w-full object-contain"
              />
            </div>

            {telemetry.backgroundCountdown > 0 && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#0B0D11]/65">
                <span className="font-mono-tech text-xs tracking-[0.25em] text-[#22D3EE]">
                  STEP OUT OF FRAME
                </span>
                <span className="font-mono-tech mt-1 text-6xl font-bold text-[#E6EAF0]">
                  {telemetry.backgroundCountdown}
                </span>
              </div>
            )}

            {telemetry.gesture.recording.active &&
              telemetry.gesture.recording.countdown > 0 && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#0B0D11]/55">
                  <span className="font-mono-tech text-xs tracking-[0.25em] text-[#A855F7]">
                    HOLD POSE · {telemetry.gesture.recording.label.toUpperCase()}
                  </span>
                  <span className="font-mono-tech mt-1 text-6xl font-bold text-[#E6EAF0]">
                    {telemetry.gesture.recording.countdown}
                  </span>
                </div>
              )}

            {telemetry.plateNudgeToast && (
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 border border-[#F59E0B]/50 bg-[#0B0D11]/90 px-3 py-1.5">
                <span className="font-mono-tech text-[11px] tracking-wider text-[#F59E0B]">
                  NO CLEAN PLATE · STEP OUT &amp; PRESS [B] TO CAPTURE ROOM
                </span>
              </div>
            )}
          </div>

          <div className="w-full max-w-[1120px]">
            <TelemetryStrip telemetry={telemetry} />
          </div>
        </main>

        <aside
          className={`flex shrink-0 flex-col bg-[#0B0D11] transition-all duration-200 ease-out ${
            drawerOpen
              ? 'w-80 translate-x-0 border-l border-white/[0.08] opacity-100'
              : 'pointer-events-none w-0 translate-x-4 overflow-hidden border-l-0 opacity-0'
          }`}
        >
          <div className="grid shrink-0 grid-cols-3 border-b border-white/[0.08]">
            {(['vfx', 'gestures', 'system'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`font-mono-tech py-2.5 text-[10px] font-semibold tracking-[0.18em] uppercase transition ${
                  activeTab === tab
                    ? 'border-b-2 border-[#22D3EE] bg-[#11141B] text-[#22D3EE]'
                    : 'text-white/45 hover:text-white/80'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
            {activeTab === 'vfx' && (
              <>
                <section className="flex flex-col gap-1.5">
                  <div className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
                    OVERRIDES
                  </div>

                  <div className="grid grid-cols-1 gap-1">
                    {OVERRIDE_BUTTONS.map((item) => {
                      const active = isOverrideActive(item.state)
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            const pipeline = pipelineRef.current
                            if (!pipeline) return
                            if (
                              item.state === 'DOMAIN_VOID' ||
                              item.state === 'DOMAIN_SHRINE'
                            ) {
                              pipeline.setDomainOverride(item.state)
                            } else if (item.state === 'LAPSE_BLUE') {
                              pipeline.toggleBlueOverride()
                            } else if (item.state === 'REVERSAL_RED') {
                              pipeline.toggleRedOverride()
                            } else if (item.state === 'HOLLOW_PURPLE') {
                              pipeline.triggerHollowPurpleBurst()
                            } else if (item.state === 'CROW_VANISH') {
                              pipeline.toggleCrowVanish()
                            }
                          }}
                          className="font-mono-tech flex items-center justify-between border px-3 py-1.5 text-xs transition"
                          style={{
                            borderColor: active
                              ? item.accent
                              : 'rgba(255,255,255,0.08)',
                            backgroundColor: active ? `${item.accent}1A` : '#11141B',
                            color: active ? item.accent : '#E6EAF0',
                          }}
                        >
                          <span>{item.label}</span>
                          <span className="text-[10px] opacity-60">[{item.key}]</span>
                        </button>
                      )
                    })}
                  </div>
                </section>

                <section className="flex flex-col gap-2 border-t border-white/[0.08] pt-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
                      PLATE &amp; SHADERS
                    </span>
                    <span
                      className={`font-mono-tech border px-1.5 py-0.5 text-[9px] ${
                        telemetry.hasBackgroundPlate
                          ? 'border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]'
                          : 'border-white/[0.08] text-white/35'
                      }`}
                    >
                      {telemetry.hasBackgroundPlate ? 'PLATE READY' : 'NO PLATE'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => pipelineRef.current?.startBackgroundCapture()}
                      className="font-mono-tech flex items-center justify-center gap-1.5 border border-white/[0.08] bg-[#11141B] px-2 py-1.5 text-[11px] transition hover:border-[#22D3EE]/50"
                    >
                      <Camera className="h-3.5 w-3.5 text-[#22D3EE]" />
                      <span>Capture [B]</span>
                    </button>

                    <button
                      type="button"
                      disabled={!telemetry.hasBackgroundPlate}
                      onClick={() => pipelineRef.current?.clearBackgroundPlate()}
                      className="font-mono-tech flex items-center justify-center gap-1.5 border border-white/[0.08] bg-[#11141B] px-2 py-1.5 text-[11px] transition hover:border-[#F43F5E]/50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[#F43F5E]" />
                      <span>Clear Plate</span>
                    </button>
                  </div>

                  <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
                    <div className="flex justify-between">
                      <span>Rim Light</span>
                      <span className="text-[#22D3EE]">
                        {telemetry.rimIntensity.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.2}
                      step={0.05}
                      value={telemetry.rimIntensity}
                      onChange={(e) =>
                        pipelineRef.current?.setRimIntensity(Number(e.target.value))
                      }
                      className="accent-[#22D3EE]"
                    />
                  </label>

                  <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
                    <div className="flex justify-between">
                      <span>Bloom Strength</span>
                      <span className="text-[#A855F7]">
                        {telemetry.bloomStrength.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.2}
                      step={0.05}
                      value={telemetry.bloomStrength}
                      onChange={(e) =>
                        pipelineRef.current?.setBloomStrength(Number(e.target.value))
                      }
                      className="accent-[#A855F7]"
                    />
                  </label>

                  <div className="flex items-center justify-between pt-1">
                    <span className="font-mono-tech text-[10px] text-white/70">
                      Orb Anchor
                    </span>
                    <div className="flex items-center gap-1">
                      {(['palm', 'index'] as const).map((anchor) => (
                        <button
                          key={anchor}
                          type="button"
                          onClick={() => pipelineRef.current?.setOrbAnchor(anchor)}
                          className={`font-mono-tech border px-2 py-0.5 text-[10px] uppercase transition ${
                            telemetry.orbAnchor === anchor
                              ? 'border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE]'
                              : 'border-white/[0.08] bg-[#11141B] text-white/45'
                          }`}
                        >
                          {anchor}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
                    <div className="flex justify-between">
                      <span>Orb Scale</span>
                      <span className="text-[#22D3EE]">
                        {telemetry.orbScale.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={1.8}
                      step={0.05}
                      value={telemetry.orbScale}
                      onChange={(e) =>
                        pipelineRef.current?.setOrbScale(Number(e.target.value))
                      }
                      className="accent-[#22D3EE]"
                    />
                  </label>

                  <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
                    <div className="flex justify-between">
                      <span>Cheek Light</span>
                      <span className="text-[#F43F5E]">
                        {telemetry.cheekLightIntensity.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.0}
                      step={0.05}
                      value={telemetry.cheekLightIntensity}
                      onChange={(e) =>
                        pipelineRef.current?.setCheekLightIntensity(Number(e.target.value))
                      }
                      className="accent-[#F43F5E]"
                    />
                  </label>

                  <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
                    <div className="flex justify-between">
                      <span>Crow Count</span>
                      <span className="text-[#F43F5E]">{telemetry.crowCountSetting}</span>
                    </div>
                    <input
                      type="range"
                      min={50}
                      max={220}
                      step={5}
                      value={telemetry.crowCountSetting}
                      onChange={(e) =>
                        pipelineRef.current?.setCrowCount(Number(e.target.value))
                      }
                      className="accent-[#F43F5E]"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => pipelineRef.current?.toggleCrowVanish()}
                    className={`font-mono-tech flex items-center justify-between border px-3 py-1.5 text-xs transition ${
                      telemetry.crowState !== 'VISIBLE'
                        ? 'border-[#F43F5E] bg-[#F43F5E]/15 text-[#F43F5E]'
                        : 'border-white/[0.08] bg-[#11141B] text-[#E6EAF0] hover:border-[#F43F5E]/50'
                    }`}
                  >
                    <span>Crow Toggle ({telemetry.crowState})</span>
                    <span className="text-[10px] opacity-60">[6]</span>
                  </button>
                </section>
              </>
            )}

            {activeTab === 'gestures' && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    pipelineRef.current?.setShowDebugOverlay(!telemetry.showDebugOverlay)
                  }
                  className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-white/25"
                >
                  <span className="flex items-center gap-2">
                    <Eye className="h-3.5 w-3.5 text-[#22D3EE]" />
                    Landmark Overlay
                  </span>
                  <span
                    className={
                      telemetry.showDebugOverlay ? 'text-[#22D3EE]' : 'text-white/40'
                    }
                  >
                    {telemetry.showDebugOverlay ? 'ON' : 'OFF'}
                  </span>
                </button>

                <GestureRecorder telemetry={telemetry} pipeline={pipelineInstance} />
              </>
            )}

            {activeTab === 'system' && (
              <>
                <section className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
                      AUDIO SFX
                    </span>
                    <span className="font-mono-tech border border-white/[0.08] px-1.5 py-0.5 text-[9px] text-white/60">
                      {telemetry.audio.overrideCount}/5 MP3
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => pipelineRef.current?.toggleAudioMute()}
                    className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-white/25"
                  >
                    <span className="flex items-center gap-2">
                      {telemetry.audio.muted ? (
                        <VolumeX className="h-3.5 w-3.5 text-[#F43F5E]" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-[#22D3EE]" />
                      )}
                      Master Audio
                    </span>
                    <span
                      className={
                        telemetry.audio.muted ? 'text-[#F43F5E]' : 'text-[#22D3EE]'
                      }
                    >
                      {telemetry.audio.muted ? 'MUTED' : 'ACTIVE'}
                    </span>
                  </button>

                  <label className="font-mono-tech flex flex-col gap-1 text-[10px] text-white/70">
                    <div className="flex justify-between">
                      <span>Volume</span>
                      <span className="text-[#22D3EE]">
                        {Math.round(telemetry.audio.volume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={telemetry.audio.volume}
                      onChange={(e) =>
                        pipelineRef.current?.setAudioVolume(Number(e.target.value))
                      }
                      className="accent-[#22D3EE]"
                    />
                  </label>

                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['void', 'Void'],
                        ['shrine', 'Shrine'],
                        ['blue', 'Blue'],
                        ['red', 'Red'],
                        ['purple', 'Purple'],
                        ['crows', 'Crows'],
                      ] as const
                    ).map(([kind, label]) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => void pipelineRef.current?.testSfx(kind)}
                        className="font-mono-tech border border-white/[0.08] bg-[#11141B] py-1 text-[10px] text-white/75 transition hover:border-[#22D3EE]/50 hover:text-[#22D3EE]"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="flex flex-col gap-1.5 border-t border-white/[0.08] pt-3">
                  <div className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
                    PERFORMANCE PRESET
                  </div>

                  {PRESET_OPTIONS.map((preset) => {
                    const active = telemetry.performancePreset === preset.id
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          pipelineRef.current?.setPerformancePreset(preset.id)
                        }
                        className={`font-mono-tech flex flex-col gap-0.5 border px-3 py-2 text-left transition ${
                          active
                            ? 'border-[#22D3EE] bg-[#22D3EE]/12 text-[#22D3EE]'
                            : 'border-white/[0.08] bg-[#11141B] text-[#E6EAF0] hover:border-white/25'
                        }`}
                      >
                        <span className="text-[11px] font-semibold">{preset.label}</span>
                        <span className="text-[9px] text-white/45">{preset.spec}</span>
                      </button>
                    )
                  })}
                </section>

                <section className="flex flex-col gap-1.5 border-t border-white/[0.08] pt-3">
                  <div className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
                    DISPLAY &amp; CAMERA
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      pipelineRef.current?.setOutputMirror(!telemetry.mirrorOutput)
                    }
                    className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-1.5 text-xs transition hover:border-white/25"
                  >
                    <span className="flex items-center gap-2">
                      <FlipHorizontal2 className="h-3.5 w-3.5 text-[#22D3EE]" />
                      Output Mirror
                    </span>
                    <span
                      className={
                        telemetry.mirrorOutput ? 'text-[#22D3EE]' : 'text-[#F59E0B]'
                      }
                    >
                      {telemetry.mirrorOutput ? 'MIRRORED' : 'RAW'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!telemetry.cameraCapabilities.exposureSupported}
                    onClick={toggleExposureLock}
                    className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-1.5 text-xs transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span className="flex items-center gap-2">
                      <Lock className="h-3.5 w-3.5 text-white/60" />
                      Exposure Lock
                    </span>
                    <span
                      className={
                        telemetry.cameraLocks.exposureLocked
                          ? 'text-[#F59E0B]'
                          : 'text-white/40'
                      }
                    >
                      {telemetry.cameraCapabilities.exposureSupported
                        ? telemetry.cameraLocks.exposureLocked
                          ? 'LOCKED'
                          : 'AUTO'
                        : 'N/A'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={!telemetry.cameraCapabilities.whiteBalanceSupported}
                    onClick={toggleWhiteBalanceLock}
                    className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-1.5 text-xs transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span className="flex items-center gap-2">
                      <Lock className="h-3.5 w-3.5 text-white/60" />
                      White Balance
                    </span>
                    <span
                      className={
                        telemetry.cameraLocks.whiteBalanceLocked
                          ? 'text-[#F59E0B]'
                          : 'text-white/40'
                      }
                    >
                      {telemetry.cameraCapabilities.whiteBalanceSupported
                        ? telemetry.cameraLocks.whiteBalanceLocked
                          ? 'LOCKED'
                          : 'AUTO'
                        : 'N/A'}
                    </span>
                  </button>
                </section>
              </>
            )}

            <section className="mt-auto flex flex-col gap-1.5 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => pipelineRef.current?.resetState()}
                className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-[#F43F5E]/50"
              >
                <span className="flex items-center gap-2">
                  <RotateCcw className="h-3.5 w-3.5 text-[#F43F5E]" />
                  Reset State
                </span>
                <span className="text-[10px] text-white/50">[R]</span>
              </button>
            </section>
          </div>
        </aside>
      </div>

      {legendOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setLegendOpen(false)}
        >
          <div
            className="w-full max-w-md border border-white/[0.12] bg-[#0B0D11] p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-white/[0.08] pb-2.5">
              <span className="font-mono-tech text-xs font-semibold tracking-[0.22em] text-[#E6EAF0]">
                TENKAI HOTKEYS
              </span>
              <button
                type="button"
                onClick={() => setLegendOpen(false)}
                className="text-white/50 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {HOTKEY_ITEMS.map((item) => (
                <div
                  key={item.key}
                  className="font-mono-tech flex items-center justify-between border border-white/[0.06] bg-[#11141B] px-3 py-1.5 text-xs"
                >
                  <span style={{ color: item.accent ?? '#E6EAF0' }}>
                    {item.action}
                  </span>
                  <kbd className="border border-white/[0.14] bg-[#0B0D11] px-2 py-0.5 text-[10px] text-white/80">
                    {item.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function App() {
  const isStage =
    new URLSearchParams(window.location.search).get('mode') === 'stage'

  return isStage ? <StageView /> : <StudioView />
}

export default App
