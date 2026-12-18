import { useEffect, useRef } from 'react'
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, TenkaiPipeline } from '../engine/pipeline'
import type { TelemetrySnapshot } from '../engine/types'

const NOOP_TELEMETRY = (_snapshot: TelemetrySnapshot): void => {}

export function StageView() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const pipelineRef = useRef<TenkaiPipeline | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    const pipeline = new TenkaiPipeline({
      canvas,
      stageMode: true,
      onTelemetry: NOOP_TELEMETRY,
    })
    pipelineRef.current = pipeline
    void pipeline.start()

    const onKeyDown = (event: KeyboardEvent): void => {
      const key = event.key.toLowerCase()
      if (key === '1') pipeline.setVfxState('DOMAIN_VOID')
      else if (key === '2') pipeline.setVfxState('DOMAIN_SHRINE')
      else if (key === '3') pipeline.setVfxState('LAPSE_BLUE')
      else if (key === '4') pipeline.setVfxState('REVERSAL_RED')
      else if (key === '5') pipeline.setVfxState('HOLLOW_PURPLE')
      else if (key === '6') pipeline.toggleCrowVanish()
      else if (key === 'b') pipeline.startBackgroundCapture()
      else if (key === 'r') pipeline.resetState()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      pipeline.destroy()
      pipelineRef.current = null
    }
  }, [])

  return (
    <main className="flex h-screen w-screen items-center justify-center overflow-hidden bg-black">
      <canvas
        ref={canvasRef}
        width={OUTPUT_WIDTH}
        height={OUTPUT_HEIGHT}
        className="h-full w-full object-contain"
      />
    </main>
  )
}
