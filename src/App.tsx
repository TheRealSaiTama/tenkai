import {
  AlertTriangle,
  Aperture,
  Camera,
  ExternalLink,
  Eye,
  FlipHorizontal2,
  Lock,
  PanelRight,
  RotateCcw,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { IntroShutter } from './components/IntroShutter'
import { StageView } from './components/StageView'
import { TelemetryStrip } from './components/TelemetryStrip'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, TenkaiPipeline } from './engine/pipeline'
import type { TelemetrySnapshot, VfxState } from './engine/types'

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
  showDebugOverlay: true,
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

function StudioView() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const pipelineRef = useRef<TenkaiPipeline | null>(null)
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(INITIAL_TELEMETRY)
  const [drawerOpen, setDrawerOpen] = useState(true)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    const pipeline = new TenkaiPipeline({
      canvas,
      stageMode: false,
      onTelemetry: setTelemetry,
    })
    pipelineRef.current = pipeline
    void pipeline.start()

    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return
      }
      const key = event.key.toLowerCase()
      if (key === '1') pipeline.setVfxState('DOMAIN_VOID')
      else if (key === '2') pipeline.setVfxState('DOMAIN_SHRINE')
      else if (key === '3') pipeline.setVfxState('LAPSE_BLUE')
      else if (key === '4') pipeline.setVfxState('REVERSAL_RED')
      else if (key === '5') pipeline.setVfxState('HOLLOW_PURPLE')
      else if (key === '6') pipeline.toggleCrowVanish()
      else if (key === 'b') pipeline.startBackgroundCapture()
      else if (key === 'r') pipeline.resetState()
      else if (key === 'h') setDrawerOpen((prev) => !prev)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      pipeline.destroy()
      pipelineRef.current = null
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

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#0B0D11] text-[#E6EAF0]">
      <IntroShutter />

      <header className="flex h-11 items-center justify-between border-b border-white/[0.08] bg-[#0B0D11] px-4">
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
          <a
            href="/?mode=stage"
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
        <div className="font-mono-tech flex items-center gap-2 border-b border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-2 text-xs text-[#F43F5E]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{telemetry.errorBanner}</span>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-4">
          <div className="relative w-full max-w-[1120px] border border-white/[0.08] bg-black">
            <div className="aspect-video w-full">
              <canvas
                ref={canvasRef}
                width={OUTPUT_WIDTH}
                height={OUTPUT_HEIGHT}
                className="h-full w-full object-contain"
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
          </div>

          <div className="w-full max-w-[1120px]">
            <TelemetryStrip telemetry={telemetry} />
          </div>
        </main>

        {drawerOpen && (
          <aside className="flex w-72 shrink-0 flex-col gap-4 border-l border-white/[0.08] bg-[#0B0D11] p-4">
            <section className="flex flex-col gap-2">
              <div className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
                CAMERA & VISION
              </div>

              <button
                type="button"
                onClick={() => pipelineRef.current?.setMirrored(!telemetry.mirrored)}
                className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-white/25"
              >
                <span className="flex items-center gap-2">
                  <FlipHorizontal2 className="h-3.5 w-3.5 text-[#22D3EE]" />
                  Mirror Feed
                </span>
                <span className={telemetry.mirrored ? 'text-[#22D3EE]' : 'text-white/40'}>
                  {telemetry.mirrored ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  pipelineRef.current?.setShowDebugOverlay(!telemetry.showDebugOverlay)
                }
                className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-white/25"
              >
                <span className="flex items-center gap-2">
                  <Eye className="h-3.5 w-3.5 text-[#22D3EE]" />
                  Vision Overlay
                </span>
                <span
                  className={telemetry.showDebugOverlay ? 'text-[#22D3EE]' : 'text-white/40'}
                >
                  {telemetry.showDebugOverlay ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                disabled={!telemetry.cameraCapabilities.exposureSupported}
                onClick={toggleExposureLock}
                className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-45"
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
                className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-45"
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

            <section className="flex flex-col gap-2">
              <div className="font-mono-tech text-[10px] tracking-[0.2em] text-white/40">
                OVERRIDES
              </div>

              <div className="grid grid-cols-1 gap-1.5">
                {OVERRIDE_BUTTONS.map((item) => {
                  const active = telemetry.vfxState === item.state
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => {
                        if (item.state === 'CROW_VANISH') {
                          pipelineRef.current?.toggleCrowVanish()
                        } else {
                          pipelineRef.current?.setVfxState(item.state)
                        }
                      }}
                      className="font-mono-tech flex items-center justify-between border px-3 py-1.5 text-xs transition"
                      style={{
                        borderColor: active ? item.accent : 'rgba(255,255,255,0.08)',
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

            <section className="mt-auto flex flex-col gap-2 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => pipelineRef.current?.startBackgroundCapture()}
                className="font-mono-tech flex items-center justify-between border border-white/[0.08] bg-[#11141B] px-3 py-2 text-xs transition hover:border-[#22D3EE]/50"
              >
                <span className="flex items-center gap-2">
                  <Camera className="h-3.5 w-3.5 text-[#22D3EE]" />
                  Clean Plate
                </span>
                <span className="text-[10px] text-white/50">[B]</span>
              </button>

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
          </aside>
        )}
      </div>
    </div>
  )
}

export function App() {
  const isStage =
    new URLSearchParams(window.location.search).get('mode') === 'stage'

  return isStage ? <StageView /> : <StudioView />
}

export default App
