import { HandSmoother } from '../math/oneEuroFilter'
import { MaskBuffer } from '../vision/maskBuffer'
import { TRACKER_HEIGHT, TRACKER_WIDTH, VisionTracker } from '../vision/tracker'
import { WebcamController } from '../vision/webcam'
import type {
  CameraLocks,
  DelegateMode,
  HandSlot,
  Point3D,
  SmoothedHand,
  TelemetrySnapshot,
  VfxState,
} from './types'

export const OUTPUT_WIDTH = 1280
export const OUTPUT_HEIGHT = 720

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [0, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [0, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [5, 9],
  [9, 13],
  [13, 17],
]

const STATE_ACCENTS: Record<VfxState, string> = {
  IDLE: '#22D3EE',
  DOMAIN_VOID: '#A855F7',
  DOMAIN_SHRINE: '#F59E0B',
  LAPSE_BLUE: '#22D3EE',
  REVERSAL_RED: '#F43F5E',
  HOLLOW_PURPLE: '#A855F7',
  CROW_VANISH: '#F43F5E',
}

export interface PipelineOptions {
  canvas: HTMLCanvasElement
  stageMode: boolean
  onTelemetry: (snapshot: TelemetrySnapshot) => void
}

export class TenkaiPipeline {
  private readonly outputCanvas: HTMLCanvasElement
  private readonly outputCtx: CanvasRenderingContext2D
  private readonly stageMode: boolean
  private readonly onTelemetry: (snapshot: TelemetrySnapshot) => void

  private readonly webcam = new WebcamController()
  private readonly tracker = new VisionTracker()
  private readonly maskBuffer = new MaskBuffer()
  private readonly smoother = new HandSmoother()

  private readonly maskCanvas: HTMLCanvasElement
  private readonly maskCtx: CanvasRenderingContext2D
  private maskImageData: ImageData | null = null

  private readonly bgPlateCanvas: HTMLCanvasElement
  private readonly bgPlateCtx: CanvasRenderingContext2D

  private rafId: number | null = null
  private destroyed = false
  private lastLoopTimeMs = 0
  private lastFrameTimeMs = 16.6
  private fpsEma = 60
  private inferenceEmaMs = 0
  private lastTelemetryEmitMs = 0

  private vfxState: VfxState = 'IDLE'
  private showDebugOverlay: boolean
  private errorBanner: string | null = null
  private modelsReady = false
  private activeDelegate: DelegateMode = 'GPU'
  private segSkipped = false
  private segRateHz = 0
  private smoothedHands: SmoothedHand[] = []

  private bgCountdownTimerId: number | null = null
  private bgCountdown = 0
  private hasBgPlate = false
  private captureNextCleanFrame = false

  constructor(options: PipelineOptions) {
    this.outputCanvas = options.canvas
    this.outputCanvas.width = OUTPUT_WIDTH
    this.outputCanvas.height = OUTPUT_HEIGHT
    const ctx = this.outputCanvas.getContext('2d', { alpha: false })
    if (!ctx) {
      throw new Error('Failed to create 1280x720 output 2D context.')
    }
    this.outputCtx = ctx

    this.stageMode = options.stageMode
    this.showDebugOverlay = !options.stageMode
    this.onTelemetry = options.onTelemetry

    this.maskCanvas = document.createElement('canvas')
    const maskCtx = this.maskCanvas.getContext('2d')
    if (!maskCtx) {
      throw new Error('Failed to create mask buffer 2D context.')
    }
    this.maskCtx = maskCtx

    this.bgPlateCanvas = document.createElement('canvas')
    this.bgPlateCanvas.width = OUTPUT_WIDTH
    this.bgPlateCanvas.height = OUTPUT_HEIGHT
    const bgCtx = this.bgPlateCanvas.getContext('2d', { alpha: false })
    if (!bgCtx) {
      throw new Error('Failed to create background plate 2D context.')
    }
    this.bgPlateCtx = bgCtx
  }

  async start(): Promise<void> {
    this.emitTelemetry(true)

    const cameraPromise = this.webcam.start().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Camera permission denied or unavailable.'
      this.errorBanner = `Webcam error: ${msg}`
      this.emitTelemetry(true)
    })

    const trackerPromise = this.tracker
      .init()
      .then((delegate) => {
        this.activeDelegate = delegate
        this.modelsReady = true
        this.emitTelemetry(true)
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Failed to load MediaPipe models.'
        this.errorBanner = this.errorBanner
          ? `${this.errorBanner} | Model error: ${msg}`
          : `Model loading failed: ${msg}`
        this.emitTelemetry(true)
      })

    await Promise.all([cameraPromise, trackerPromise])
    if (this.destroyed) {
      return
    }

    this.lastLoopTimeMs = performance.now()
    this.rafId = requestAnimationFrame(this.loop)
  }

  private readonly loop = (nowMs: number): void => {
    if (this.destroyed) {
      return
    }

    const dtMs = this.lastLoopTimeMs > 0 ? Math.max(1, nowMs - this.lastLoopTimeMs) : 16.67
    this.lastLoopTimeMs = nowMs
    this.lastFrameTimeMs = dtMs
    const instFps = 1000 / dtMs
    this.fpsEma = this.fpsEma * 0.9 + instFps * 0.1

    this.outputCtx.fillStyle = '#0B0D11'
    this.outputCtx.fillRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT)

    if (this.webcam.ready) {
      this.webcam.drawToCanvas(this.outputCtx, OUTPUT_WIDTH, OUTPUT_HEIGHT)

      if (this.captureNextCleanFrame) {
        this.bgPlateCtx.drawImage(this.outputCanvas, 0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT)
        this.hasBgPlate = true
        this.captureNextCleanFrame = false
        this.emitTelemetry(true)
      }

      if (this.tracker.ready) {
        this.webcam.drawToCanvas(this.tracker.offscreenCtx, TRACKER_WIDTH, TRACKER_HEIGHT)
        const trackerOut = this.tracker.processFrame(this.lastFrameTimeMs, this.maskBuffer)
        this.activeDelegate = trackerOut.delegate
        this.segSkipped = trackerOut.segmentationSkipped
        this.segRateHz = trackerOut.segmentationRateHz
        this.inferenceEmaMs =
          this.inferenceEmaMs === 0
            ? trackerOut.inferenceMs
            : this.inferenceEmaMs * 0.85 + trackerOut.inferenceMs * 0.15

        this.smoothedHands = this.updateSmoothedHands(trackerOut.hands, nowMs)
      }

      if (!this.stageMode && this.showDebugOverlay) {
        this.renderSegmentationTint()
        this.renderHandOverlays()
        this.renderStateAccentFrame()
      }
    }

    if (nowMs - this.lastTelemetryEmitMs >= 100) {
      this.emitTelemetry(false, nowMs)
    }

    this.rafId = requestAnimationFrame(this.loop)
  }

  private updateSmoothedHands(
    rawHands: ReturnType<VisionTracker['processFrame']>['hands'],
    nowMs: number,
  ): SmoothedHand[] {
    if (rawHands.length === 0) {
      return []
    }

    const mirrored = this.webcam.mirrored

    const withPalmX = rawHands.map((hand) => {
      const lm = hand.landmarks
      const palmX = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) * 0.2
      const displayHandedness: 'Left' | 'Right' = mirrored
        ? hand.handedness === 'Right'
          ? 'Left'
          : 'Right'
        : hand.handedness
      return { hand, palmX, displayHandedness }
    })

    const assigned: Array<{
      slot: HandSlot
      hand: (typeof withPalmX)[number]['hand']
      displayHandedness: 'Left' | 'Right'
    }> = []

    if (withPalmX.length === 1) {
      const single = withPalmX[0]
      const slot: HandSlot = single.displayHandedness === 'Left' ? 'left' : 'right'
      assigned.push({
        slot,
        hand: single.hand,
        displayHandedness: single.displayHandedness,
      })
    } else {
      const sorted = [...withPalmX].sort((a, b) => a.palmX - b.palmX)
      assigned.push({
        slot: 'left',
        hand: sorted[0].hand,
        displayHandedness: 'Left',
      })
      assigned.push({
        slot: 'right',
        hand: sorted[sorted.length - 1].hand,
        displayHandedness: 'Right',
      })
    }

    const results: SmoothedHand[] = []
    for (const item of assigned) {
      const smoothed = this.smoother.smoothHand(item.slot, item.hand.landmarks, nowMs)
      results.push({
        slot: item.slot,
        handedness: item.displayHandedness,
        score: item.hand.score,
        wrist: smoothed.wrist,
        indexTip: smoothed.indexTip,
        palmCenter: smoothed.palmCenter,
        bbox: smoothed.bbox,
        landmarks: smoothed.landmarks,
      })
    }

    return results
  }

  private renderSegmentationTint(): void {
    if (!this.maskBuffer.hasData) {
      return
    }

    const w = this.maskBuffer.width
    const h = this.maskBuffer.height
    if (w === 0 || h === 0) {
      return
    }

    if (this.maskCanvas.width !== w || this.maskCanvas.height !== h || !this.maskImageData) {
      this.maskCanvas.width = w
      this.maskCanvas.height = h
      this.maskImageData = this.maskCtx.createImageData(w, h)
    }

    const maskData = this.maskBuffer.data
    const pixels = this.maskImageData.data
    const size = w * h

    for (let i = 0; i < size; i++) {
      const c = maskData[i]
      const offset = i * 4

      if (c < 0.35) {
        const bgStrength = (0.35 - c) / 0.35
        pixels[offset] = 11
        pixels[offset + 1] = 13
        pixels[offset + 2] = 17
        pixels[offset + 3] = Math.round(bgStrength * 68)
      } else if (c < 0.82) {
        const edgeBand = 1 - Math.abs(c - 0.58) / 0.24
        const alpha = Math.max(0, edgeBand) * 95
        pixels[offset] = 34
        pixels[offset + 1] = 211
        pixels[offset + 2] = 238
        pixels[offset + 3] = Math.round(alpha)
      } else {
        pixels[offset] = 34
        pixels[offset + 1] = 211
        pixels[offset + 2] = 238
        pixels[offset + 3] = 14
      }
    }

    this.maskCtx.putImageData(this.maskImageData, 0, 0)
    this.outputCtx.save()
    this.outputCtx.imageSmoothingEnabled = true
    this.outputCtx.imageSmoothingQuality = 'high'
    this.outputCtx.drawImage(this.maskCanvas, 0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT)
    this.outputCtx.restore()
  }

  private renderHandOverlays(): void {
    const ctx = this.outputCtx
    for (const hand of this.smoothedHands) {
      const accent = hand.slot === 'left' ? '#22D3EE' : '#F43F5E'
      const x = hand.bbox.minX * OUTPUT_WIDTH
      const y = hand.bbox.minY * OUTPUT_HEIGHT
      const w = hand.bbox.width * OUTPUT_WIDTH
      const h = hand.bbox.height * OUTPUT_HEIGHT

      ctx.save()
      ctx.strokeStyle = accent
      ctx.globalAlpha = 0.55
      ctx.lineWidth = 1.25
      ctx.setLineDash([5, 4])
      ctx.strokeRect(x, y, w, h)
      ctx.setLineDash([])

      ctx.fillStyle = accent
      ctx.globalAlpha = 0.92
      ctx.font = '600 11px Consolas, monospace'
      const slotLabel = hand.slot === 'left' ? 'L-SLOT' : 'R-SLOT'
      ctx.fillText(slotLabel, x + 4, Math.max(14, y - 6))

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      for (const [startIdx, endIdx] of HAND_CONNECTIONS) {
        const a = hand.landmarks[startIdx]
        const b = hand.landmarks[endIdx]
        ctx.moveTo(a.x * OUTPUT_WIDTH, a.y * OUTPUT_HEIGHT)
        ctx.lineTo(b.x * OUTPUT_WIDTH, b.y * OUTPUT_HEIGHT)
      }
      ctx.stroke()

      for (let i = 0; i < hand.landmarks.length; i++) {
        const pt = hand.landmarks[i]
        const px = pt.x * OUTPUT_WIDTH
        const py = pt.y * OUTPUT_HEIGHT
        const isPrimary = i === 0 || i === 8
        ctx.fillStyle = isPrimary ? accent : '#E6EAF0'
        ctx.beginPath()
        ctx.arc(px, py, isPrimary ? 4.5 : 2.5, 0, Math.PI * 2)
        ctx.fill()
      }

      this.drawReticle(hand.palmCenter, accent, 9)
      ctx.restore()
    }
  }

  private drawReticle(point: Point3D, color: string, radius: number): void {
    const ctx = this.outputCtx
    const cx = point.x * OUTPUT_WIDTH
    const cy = point.y * OUTPUT_HEIGHT

    ctx.strokeStyle = color
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.moveTo(cx - radius - 4, cy)
    ctx.lineTo(cx - radius + 3, cy)
    ctx.moveTo(cx + radius - 3, cy)
    ctx.lineTo(cx + radius + 4, cy)
    ctx.moveTo(cx, cy - radius - 4)
    ctx.lineTo(cx, cy - radius + 3)
    ctx.moveTo(cx, cy + radius - 3)
    ctx.lineTo(cx, cy + radius + 4)
    ctx.stroke()
  }

  private renderStateAccentFrame(): void {
    if (this.vfxState === 'IDLE') {
      return
    }
    const ctx = this.outputCtx
    const accent = STATE_ACCENTS[this.vfxState]
    ctx.save()
    ctx.strokeStyle = accent
    ctx.globalAlpha = 0.45
    ctx.lineWidth = 3
    ctx.strokeRect(1.5, 1.5, OUTPUT_WIDTH - 3, OUTPUT_HEIGHT - 3)
    ctx.restore()
  }

  setVfxState(nextState: VfxState): void {
    this.vfxState = nextState
    this.emitTelemetry(true)
  }

  toggleCrowVanish(): void {
    this.vfxState = this.vfxState === 'CROW_VANISH' ? 'IDLE' : 'CROW_VANISH'
    this.emitTelemetry(true)
  }

  resetState(): void {
    this.vfxState = 'IDLE'
    this.smoother.resetAll()
    this.maskBuffer.reset()
    this.cancelBackgroundCapture()
    this.emitTelemetry(true)
  }

  setMirrored(mirrored: boolean): void {
    this.webcam.mirrored = mirrored
    this.smoother.resetAll()
    this.emitTelemetry(true)
  }

  setShowDebugOverlay(visible: boolean): void {
    this.showDebugOverlay = visible
    this.emitTelemetry(true)
  }

  async setCameraLocks(locks: CameraLocks): Promise<void> {
    await this.webcam.applyLocks(locks)
    this.emitTelemetry(true)
  }

  startBackgroundCapture(): void {
    this.cancelBackgroundCapture()
    this.bgCountdown = 3
    this.emitTelemetry(true)

    this.bgCountdownTimerId = window.setInterval(() => {
      if (this.destroyed) {
        this.cancelBackgroundCapture()
        return
      }
      this.bgCountdown -= 1
      if (this.bgCountdown <= 0) {
        this.cancelBackgroundCapture()
        this.captureNextCleanFrame = true
      }
      this.emitTelemetry(true)
    }, 1000)
  }

  private cancelBackgroundCapture(): void {
    if (this.bgCountdownTimerId !== null) {
      clearInterval(this.bgCountdownTimerId)
      this.bgCountdownTimerId = null
    }
    this.bgCountdown = 0
  }

  private emitTelemetry(force: boolean, nowMs = performance.now()): void {
    if (!force && nowMs - this.lastTelemetryEmitMs < 100) {
      return
    }
    this.lastTelemetryEmitMs = nowMs

    const leftActive = this.smoothedHands.some((hand) => hand.slot === 'left')
    const rightActive = this.smoothedHands.some((hand) => hand.slot === 'right')

    this.onTelemetry({
      fps: Math.round(this.fpsEma),
      frameTimeMs: Number(this.lastFrameTimeMs.toFixed(1)),
      inferenceMs: Number(this.inferenceEmaMs.toFixed(1)),
      handCount: this.smoothedHands.length,
      delegate: this.activeDelegate,
      segmentationSkipped: this.segSkipped,
      segmentationRateHz: Math.round(this.segRateHz),
      cameraReady: this.webcam.ready,
      cameraResolution: this.webcam.resolution,
      cameraLocks: this.webcam.locks,
      cameraCapabilities: this.webcam.capabilities,
      vfxState: this.vfxState,
      backgroundCountdown: this.bgCountdown,
      hasBackgroundPlate: this.hasBgPlate,
      errorBanner: this.errorBanner,
      modelsReady: this.modelsReady,
      leftHandActive: leftActive,
      rightHandActive: rightActive,
      mirrored: this.webcam.mirrored,
      showDebugOverlay: this.showDebugOverlay,
    })
  }

  destroy(): void {
    this.destroyed = true
    this.cancelBackgroundCapture()
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.tracker.close()
    this.webcam.stop()
  }
}
