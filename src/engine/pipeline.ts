import { SfxEngine } from '../audio/sfxEngine'
import {
  DualKnnClassifier,
  PER_HAND_CLASSES,
  TWO_HAND_CLASSES,
} from '../gestures/knnClassifier'
import { DEFAULT_TUNER_CONFIG, GestureStateMachine } from '../gestures/stateMachine'
import {
  exportGesturesJson,
  loadGestureStore,
  parseAndValidateGesturesJson,
  saveBanksToStore,
  saveConfigToStore,
} from '../gestures/store'
import {
  computeScreenPalmDistance,
  extractSingleHandFeatures,
  extractTwoHandFeatures,
  SINGLE_HAND_FEATURE_DIM,
  TWO_HAND_FEATURE_DIM,
} from '../math/handFeatures'
import { HandSmoother } from '../math/oneEuroFilter'
import { TenkaiCompositor, type ActiveDomain } from '../vfx/compositor'
import { DEFAULT_CROW_COUNT } from '../vfx/effects/crowFlock'
import { MaskBuffer, type SilhouetteBox } from '../vision/maskBuffer'
import { VisionTracker } from '../vision/tracker'
import { WebcamController } from '../vision/webcam'
import type {
  CameraLocks,
  ComboFsmState,
  CrowTransitionState,
  DelegateMode,
  GestureBankKind,
  GestureClass,
  GestureTelemetry,
  GestureTunerConfig,
  HandEffect,
  HandSlot,
  HollowPurpleStage,
  OrbAnchor,
  PerHandClass,
  PerHandSample,
  PerformancePreset,
  Point3D,
  RecordingStatus,
  SmoothedHand,
  TelemetrySnapshot,
  TwoHandClass,
  TwoHandSample,
  VfxState,
} from './types'

export const OUTPUT_WIDTH = 1280
export const OUTPUT_HEIGHT = 720

const PRESET_STORAGE_KEY = 'tenkai-perf-preset'
const MIRROR_STORAGE_KEY = 'tenkai-output-mirror'

interface PresetSpec {
  trackerWidth: number
  trackerHeight: number
  baseSegStride: number
  fallbackSegStride: number
  maxDpr: number
  crowCount: number
}

const PRESET_SPECS: Record<PerformancePreset, PresetSpec> = {
  laptop_safe: {
    trackerWidth: 320,
    trackerHeight: 180,
    baseSegStride: 2,
    fallbackSegStride: 3,
    maxDpr: 1.0,
    crowCount: 80,
  },
  balanced: {
    trackerWidth: 480,
    trackerHeight: 270,
    baseSegStride: 1,
    fallbackSegStride: 2,
    maxDpr: 1.5,
    crowCount: 120,
  },
  high_quality: {
    trackerWidth: 640,
    trackerHeight: 360,
    baseSegStride: 1,
    fallbackSegStride: 2,
    maxDpr: 1.5,
    crowCount: 180,
  },
}

function loadStoredPreset(): PerformancePreset {
  try {
    const val = localStorage.getItem(PRESET_STORAGE_KEY)
    if (val === 'laptop_safe' || val === 'balanced' || val === 'high_quality') {
      return val
    }
  } catch {
    return 'balanced'
  }
  return 'balanced'
}

function loadStoredMirror(queryMirrorParam: string | null): boolean {
  if (queryMirrorParam === '0') {
    return false
  }
  if (queryMirrorParam === '1') {
    return true
  }
  try {
    const val = localStorage.getItem(MIRROR_STORAGE_KEY)
    if (val === 'false') return false
    if (val === 'true') return true
  } catch {
    return true
  }
  return true
}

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

function emptyTwoHandCounts(): Record<TwoHandClass, number> {
  return {
    neutral: 0,
    domain_void: 0,
    domain_shrine: 0,
    seal_a: 0,
    seal_b: 0,
    seal_c: 0,
  }
}

function emptyPerHandCounts(): Record<PerHandClass, number> {
  return {
    neutral_hand: 0,
    lapse_blue: 0,
    reversal_red: 0,
  }
}

function emptyTwoHandConfidences(): Record<TwoHandClass, number> {
  return {
    neutral: 1,
    domain_void: 0,
    domain_shrine: 0,
    seal_a: 0,
    seal_b: 0,
    seal_c: 0,
  }
}

function emptyPerHandConfidences(): Record<PerHandClass, number> {
  return {
    neutral_hand: 1,
    lapse_blue: 0,
    reversal_red: 0,
  }
}

export interface PipelineOptions {
  canvas: HTMLCanvasElement
  overlayCanvas?: HTMLCanvasElement | null
  stageMode: boolean
  onTelemetry: (snapshot: TelemetrySnapshot) => void
}

export class TenkaiPipeline {
  private readonly compositor: TenkaiCompositor
  private readonly overlayCanvas: HTMLCanvasElement | null
  private readonly overlayCtx: CanvasRenderingContext2D | null
  private readonly stageMode: boolean
  private readonly onTelemetry: (snapshot: TelemetrySnapshot) => void

  private readonly webcam = new WebcamController()
  private readonly tracker = new VisionTracker()
  private readonly maskBuffer = new MaskBuffer()
  private readonly smoother = new HandSmoother()
  private readonly classifier = new DualKnnClassifier()
  private readonly stateMachine = new GestureStateMachine()
  private readonly sfx: SfxEngine

  private readonly singleLeftFeatureBuf = new Float32Array(SINGLE_HAND_FEATURE_DIM)
  private readonly singleRightFeatureBuf = new Float32Array(SINGLE_HAND_FEATURE_DIM)
  private readonly twoHandFeatureBuf = new Float32Array(TWO_HAND_FEATURE_DIM)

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
  private activeDomain: ActiveDomain = 'NONE'
  private prevAudioDomain: ActiveDomain = 'NONE'
  private showDebugOverlay = false
  private rimIntensity = 1.0
  private bloomStrength = 0.45
  private orbAnchor: OrbAnchor = 'palm'
  private orbScale = 1.0
  private cheekLightIntensity = 1.0
  private hollowPurpleStage: HollowPurpleStage = 'IDLE'
  private prevAudioHpStage: HollowPurpleStage = 'IDLE'
  private hollowPurpleProgress = 0
  private crowState: CrowTransitionState = 'VISIBLE'
  private crowProgress = 0
  private activeCrowCount = 0
  private crowCountSetting = DEFAULT_CROW_COUNT
  private liveSilhouetteBox: SilhouetteBox | null = null
  private plateNudgeUntilMs = 0
  private performancePreset: PerformancePreset = 'balanced'
  private mirrorOutput = true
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

  private twoHandSamples: TwoHandSample[] = []
  private perHandSamples: PerHandSample[] = []
  private twoHandCounts: Record<TwoHandClass, number> = emptyTwoHandCounts()
  private perHandCounts: Record<PerHandClass, number> = emptyPerHandCounts()

  private twoHandClass: TwoHandClass = 'neutral'
  private twoHandDistance = 0
  private autoTriggerEnabled = true
  private twoHandConfidences: Record<TwoHandClass, number> = emptyTwoHandConfidences()
  private leftHandClass: PerHandClass = 'neutral_hand'
  private rightHandClass: PerHandClass = 'neutral_hand'
  private leftHandConfidences: Record<PerHandClass, number> = emptyPerHandConfidences()
  private rightHandConfidences: Record<PerHandClass, number> = emptyPerHandConfidences()
  private leftEffect: HandEffect = 'NONE'
  private rightEffect: HandEffect = 'NONE'
  private comboState: ComboFsmState = 'IDLE'
  private crowHidden = false
  private hollowPurpleFlash = false
  private palmDistance: number | null = null

  private recordCountdownTimerId: number | null = null
  private recordingSlotPref: 'auto' | 'left' | 'right' = 'auto'
  private recording: RecordingStatus = {
    active: false,
    bank: 'two_hand',
    label: 'neutral',
    mode: 'burst',
    countdown: 0,
    captured: 0,
    target: 0,
  }

  constructor(options: PipelineOptions) {
    options.canvas.width = OUTPUT_WIDTH
    options.canvas.height = OUTPUT_HEIGHT
    this.compositor = new TenkaiCompositor(options.canvas, OUTPUT_WIDTH, OUTPUT_HEIGHT)

    this.stageMode = options.stageMode
    this.onTelemetry = options.onTelemetry

    const searchParams = new URLSearchParams(window.location.search)
    this.sfx = new SfxEngine(searchParams.get('audio'))

    this.performancePreset = loadStoredPreset()
    this.mirrorOutput = loadStoredMirror(searchParams.get('mirror'))
    this.applyPresetInternal(this.performancePreset, false)
    this.compositor.setMirrorOutput(this.mirrorOutput)

    if (!options.stageMode && options.overlayCanvas) {
      this.overlayCanvas = options.overlayCanvas
      this.overlayCanvas.width = OUTPUT_WIDTH
      this.overlayCanvas.height = OUTPUT_HEIGHT
      this.overlayCtx = this.overlayCanvas.getContext('2d')
    } else {
      this.overlayCanvas = null
      this.overlayCtx = null
    }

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

    const storePromise = loadGestureStore()
      .then((loaded) => {
        this.twoHandSamples = loaded.twoHandSamples
        this.perHandSamples = loaded.perHandSamples
        this.stateMachine.setConfig(loaded.config)
        this.syncClassifierBanks()
        this.emitTelemetry(true)
      })
      .catch(() => {
        this.stateMachine.setConfig(DEFAULT_TUNER_CONFIG)
      })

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

    await Promise.all([storePromise, cameraPromise, trackerPromise])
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

    if (this.webcam.ready) {
      if (this.captureNextCleanFrame) {
        if (this.webcam.drawToCanvas(this.bgPlateCtx, OUTPUT_WIDTH, OUTPUT_HEIGHT)) {
          this.hasBgPlate = true
          this.compositor.uploadCleanPlate(this.bgPlateCanvas)
        }
        this.captureNextCleanFrame = false
        this.emitTelemetry(true)
      }

      if (this.tracker.ready) {
        this.webcam.drawToCanvas(
          this.tracker.offscreenCtx,
          this.tracker.width,
          this.tracker.height,
        )
        const trackerOut = this.tracker.processFrame(this.lastFrameTimeMs, this.maskBuffer)
        this.activeDelegate = trackerOut.delegate
        this.segSkipped = trackerOut.segmentationSkipped
        this.segRateHz = trackerOut.segmentationRateHz
        this.inferenceEmaMs =
          this.inferenceEmaMs === 0
            ? trackerOut.inferenceMs
            : this.inferenceEmaMs * 0.85 + trackerOut.inferenceMs * 0.15

        this.smoothedHands = this.updateSmoothedHands(trackerOut.hands, nowMs)
        this.liveSilhouetteBox = this.maskBuffer.computeSilhouetteBox(4, 0.45)
      }

      this.evaluateGestures(nowMs)
    }

    this.compositor.render({
      nowMs,
      dtMs,
      video: this.webcam.video,
      videoReady: this.webcam.ready,
      mirrored: this.webcam.mirrored,
      maskData: this.maskBuffer.data,
      maskWidth: this.maskBuffer.width,
      maskHeight: this.maskBuffer.height,
      hasMask: this.maskBuffer.hasData,
      activeDomain: this.activeDomain,
      leftEffect: this.leftEffect,
      rightEffect: this.rightEffect,
      hands: this.smoothedHands,
      liveBox: this.liveSilhouetteBox,
    })

    const hpState = this.compositor.getHollowPurpleState()
    this.hollowPurpleStage = hpState.stage
    this.hollowPurpleProgress = hpState.progress

    if (hpState.stage !== this.prevAudioHpStage) {
      if (hpState.stage === 'CONVERGING') {
        this.sfx.playHollowPurpleConverge()
      } else if (hpState.stage === 'SNAP') {
        this.sfx.playHollowPurpleSnap()
      } else if (hpState.stage === 'BLAST') {
        this.sfx.playHollowPurpleBlast()
      }
      this.prevAudioHpStage = hpState.stage
    }

    if (this.activeDomain !== this.prevAudioDomain) {
      if (this.activeDomain === 'DOMAIN_VOID') {
        this.sfx.playDomainVoid()
      } else if (this.activeDomain === 'DOMAIN_SHRINE') {
        this.sfx.playDomainShrine()
      }
      this.prevAudioDomain = this.activeDomain
    }

    const hpIdle = hpState.stage === 'IDLE'
    this.sfx.setBlueHum(
      hpIdle && (this.leftEffect === 'BLUE' || this.rightEffect === 'BLUE'),
    )
    this.sfx.setRedHum(
      hpIdle && (this.leftEffect === 'RED' || this.rightEffect === 'RED'),
    )

    const crowInfo = this.compositor.getCrowState()
    this.crowState = crowInfo.state
    this.crowProgress = crowInfo.progress
    this.activeCrowCount = crowInfo.activeCrows
    this.crowCountSetting = crowInfo.crowCountSetting
    this.crowHidden = crowInfo.state === 'HIDDEN' || crowInfo.state === 'DISAPPEARING'

    if (hpState.stage !== 'IDLE') {
      this.hollowPurpleFlash = true
      this.vfxState = 'HOLLOW_PURPLE'
    } else {
      this.hollowPurpleFlash = false
      this.vfxState = this.crowHidden
        ? 'CROW_VANISH'
        : this.activeDomain !== 'NONE'
          ? this.activeDomain
          : this.leftEffect === 'BLUE' || this.rightEffect === 'BLUE'
            ? 'LAPSE_BLUE'
            : this.leftEffect === 'RED' || this.rightEffect === 'RED'
              ? 'REVERSAL_RED'
              : 'IDLE'
    }

    if (!this.stageMode && this.overlayCtx) {
      this.overlayCtx.clearRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT)
      if (this.showDebugOverlay && this.webcam.ready) {
        this.renderHandOverlays(this.overlayCtx)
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
      const slot: HandSlot = single.palmX < 0.5 ? 'left' : 'right'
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
        displayHandedness: sorted[0].displayHandedness,
      })
      assigned.push({
        slot: 'right',
        hand: sorted[sorted.length - 1].hand,
        displayHandedness: sorted[sorted.length - 1].displayHandedness,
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

    if (results.length === 2 && results[0].palmCenter.x > results[1].palmCenter.x) {
      results[0] = { ...results[0], slot: 'right' }
      results[1] = { ...results[1], slot: 'left' }
      results.reverse()
    }

    return results
  }

  private evaluateGestures(nowMs: number): void {
    const leftHand = this.smoothedHands.find((h) => h.slot === 'left') ?? null
    const rightHand = this.smoothedHands.find((h) => h.slot === 'right') ?? null
    const handCount = (leftHand ? 1 : 0) + (rightHand ? 1 : 0)

    if (leftHand) {
      extractSingleHandFeatures(leftHand, this.singleLeftFeatureBuf)
    } else {
      this.singleLeftFeatureBuf.fill(0)
    }

    if (rightHand) {
      extractSingleHandFeatures(rightHand, this.singleRightFeatureBuf)
    } else {
      this.singleRightFeatureBuf.fill(0)
    }

    extractTwoHandFeatures(leftHand, rightHand, this.twoHandFeatureBuf)
    this.palmDistance = computeScreenPalmDistance(leftHand, rightHand)

    if (this.recording.active && this.recording.countdown === 0) {
      this.captureRecordingFrame(leftHand, rightHand, handCount)
    }

    const config = this.stateMachine.getConfig()
    const twoPred = this.classifier.predictTwoHand(
      this.twoHandFeatureBuf,
      handCount,
      config.minVoteRatio,
      config.maxMeanDistance,
    )
    const leftPred = this.classifier.predictPerHand(
      this.singleLeftFeatureBuf,
      config.minVoteRatio,
      config.maxMeanDistance,
    )
    const rightPred = this.classifier.predictPerHand(
      this.singleRightFeatureBuf,
      config.minVoteRatio,
      config.maxMeanDistance,
    )

    this.twoHandClass = twoPred.label
    this.twoHandDistance = Number.isFinite(twoPred.meanDistance) ? twoPred.meanDistance : 0
    this.twoHandConfidences = twoPred.confidences
    this.leftHandClass = leftPred.label
    this.rightHandClass = rightPred.label
    this.leftHandConfidences = leftPred.confidences
    this.rightHandConfidences = rightPred.confidences

    const allowAuto = this.autoTriggerEnabled && !this.recording.active
    const fsmOut = this.stateMachine.update({
      nowMs,
      twoHandClass: allowAuto ? twoPred.label : 'neutral',
      leftHandClass: allowAuto ? leftPred.label : 'neutral_hand',
      rightHandClass: allowAuto ? rightPred.label : 'neutral_hand',
      leftVisible: leftHand !== null,
      rightVisible: rightHand !== null,
      palmDistance: this.palmDistance,
    })

    this.vfxState = fsmOut.vfxState
    this.activeDomain = fsmOut.activeDomain
    this.leftEffect = fsmOut.leftEffect
    this.rightEffect = fsmOut.rightEffect
    this.comboState = fsmOut.comboState
    this.hollowPurpleFlash = fsmOut.hollowPurpleFlash

    if (fsmOut.hollowPurpleMergeTriggered) {
      this.compositor.triggerHollowPurple(nowMs, this.smoothedHands)
    }
    if (fsmOut.crowComboTriggered) {
      this.triggerCrowTransition(nowMs)
    }
  }

  private captureRecordingFrame(
    leftHand: SmoothedHand | null,
    rightHand: SmoothedHand | null,
    handCount: number,
  ): void {
    if (this.recording.bank === 'two_hand') {
      const label = this.recording.label as TwoHandClass
      const requiresTwo = label === 'domain_void' || label === 'domain_shrine'
      const requiresAny = label === 'seal_a' || label === 'seal_b' || label === 'seal_c'
      if ((requiresTwo && handCount === 2) || (requiresAny && handCount >= 1) || label === 'neutral') {
        this.twoHandSamples.push({
          label,
          vector: Array.from(this.twoHandFeatureBuf),
          handCount,
        })
        this.recording.captured += 1
      }
    } else {
      const label = this.recording.label as PerHandClass
      const captureLeft =
        leftHand !== null &&
        (this.recordingSlotPref === 'left' ||
          (this.recordingSlotPref === 'auto' &&
            (rightHand === null || label === 'neutral_hand')))
      const captureRight =
        rightHand !== null &&
        (this.recordingSlotPref === 'right' ||
          (this.recordingSlotPref === 'auto' &&
            (leftHand === null || label === 'neutral_hand')))

      if (captureLeft) {
        this.perHandSamples.push({
          label,
          vector: Array.from(this.singleLeftFeatureBuf),
        })
        this.recording.captured += 1
      }
      if (captureRight && (this.recording.mode === 'hold' || this.recording.captured < this.recording.target)) {
        this.perHandSamples.push({
          label,
          vector: Array.from(this.singleRightFeatureBuf),
        })
        this.recording.captured += 1
      }
    }

    if (this.recording.mode === 'burst' && this.recording.captured >= this.recording.target) {
      this.stopRecording()
    }
  }

  private syncClassifierBanks(): void {
    this.classifier.setTwoHandSamples(this.twoHandSamples)
    this.classifier.setPerHandSamples(this.perHandSamples)

    const tCounts = emptyTwoHandCounts()
    for (const s of this.twoHandSamples) {
      tCounts[s.label] += 1
    }
    this.twoHandCounts = tCounts

    const pCounts = emptyPerHandCounts()
    for (const s of this.perHandSamples) {
      pCounts[s.label] += 1
    }
    this.perHandCounts = pCounts
  }

  private renderHandOverlays(ctx: CanvasRenderingContext2D): void {
    for (const hand of this.smoothedHands) {
      const accent = hand.slot === 'left' ? '#22D3EE' : '#F43F5E'
      const x = hand.bbox.minX * OUTPUT_WIDTH
      const y = hand.bbox.minY * OUTPUT_HEIGHT
      const w = hand.bbox.width * OUTPUT_WIDTH
      const h = hand.bbox.height * OUTPUT_HEIGHT

      ctx.save()
      ctx.strokeStyle = accent
      ctx.globalAlpha = 0.65
      ctx.lineWidth = 1.25
      ctx.setLineDash([5, 4])
      ctx.strokeRect(x, y, w, h)
      ctx.setLineDash([])

      ctx.fillStyle = accent
      ctx.globalAlpha = 0.95
      ctx.font = '600 11px Consolas, monospace'
      const slotEffect = hand.slot === 'left' ? this.leftEffect : this.rightEffect
      const slotLabel = `${hand.slot === 'left' ? 'L-SLOT' : 'R-SLOT'}${
        slotEffect !== 'NONE' ? ` · ${slotEffect}` : ''
      }`
      ctx.fillText(slotLabel, x + 4, Math.max(14, y - 6))

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)'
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

      this.drawReticle(ctx, hand.palmCenter, accent, 9)
      ctx.restore()
    }
  }

  private drawReticle(
    ctx: CanvasRenderingContext2D,
    point: Point3D,
    color: string,
    radius: number,
  ): void {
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

  setDomainOverride(domain: 'DOMAIN_VOID' | 'DOMAIN_SHRINE'): void {
    this.stateMachine.setDomainOverride(domain)
    this.emitTelemetry(true)
  }

  toggleBlueOverride(): void {
    this.stateMachine.toggleBlueOverride()
    this.emitTelemetry(true)
  }

  toggleRedOverride(): void {
    this.stateMachine.toggleRedOverride()
    this.emitTelemetry(true)
  }

  triggerHollowPurpleBurst(): void {
    const nowMs = performance.now()
    if (this.compositor.triggerHollowPurple(nowMs, this.smoothedHands)) {
      this.stateMachine.triggerHollowPurpleBurst(nowMs)
      this.hollowPurpleStage =
        this.hollowPurpleStage === 'CARRYING' ? 'BLAST' : 'CONVERGING'
      this.hollowPurpleProgress = 0
      this.hollowPurpleFlash = true
      this.emitTelemetry(true)
    }
  }

  private triggerCrowTransition(nowMs: number): void {
    const started = this.compositor.triggerCrowToggle(nowMs, this.liveSilhouetteBox)
    if (started) {
      const next = this.compositor.getCrowState()
      this.crowState = next.state
      if (next.state === 'DISAPPEARING') {
        this.sfx.playCrows('out')
        if (!this.stageMode && !this.hasBgPlate && this.activeDomain === 'NONE') {
          this.plateNudgeUntilMs = nowMs + 3800
        }
      } else if (next.state === 'RESPAWNING') {
        this.sfx.playCrows('in')
      }
      this.emitTelemetry(true)
    }
  }

  toggleCrowVanish(): void {
    this.triggerCrowTransition(performance.now())
  }

  setCrowCount(count: number): void {
    this.compositor.setCrowCount(count)
    this.crowCountSetting = this.compositor.getCrowState().crowCountSetting
    this.emitTelemetry(true)
  }

  setPerformancePreset(preset: PerformancePreset): void {
    this.applyPresetInternal(preset, true)
    this.emitTelemetry(true)
  }

  private applyPresetInternal(preset: PerformancePreset, persist: boolean): void {
    const spec = PRESET_SPECS[preset]
    this.performancePreset = preset
    this.tracker.setPerformanceProfile(
      spec.trackerWidth,
      spec.trackerHeight,
      spec.baseSegStride,
      spec.fallbackSegStride,
    )
    this.compositor.setMaxDpr(spec.maxDpr)
    this.compositor.setCrowCount(spec.crowCount)
    this.crowCountSetting = this.compositor.getCrowState().crowCountSetting
    if (persist) {
      try {
        localStorage.setItem(PRESET_STORAGE_KEY, preset)
      } catch {
        return
      }
    }
  }

  setOutputMirror(mirror: boolean): void {
    this.mirrorOutput = mirror
    this.compositor.setMirrorOutput(mirror)
    try {
      localStorage.setItem(MIRROR_STORAGE_KEY, String(mirror))
    } catch {
      return
    }
    this.emitTelemetry(true)
  }

  toggleAudioMute(): void {
    void this.sfx.unlock()
    this.sfx.toggleMute()
    this.emitTelemetry(true)
  }

  setAudioVolume(volume: number): void {
    void this.sfx.unlock()
    this.sfx.setVolume(volume)
    this.emitTelemetry(true)
  }

  async testSfx(
    kind: 'void' | 'shrine' | 'blue' | 'red' | 'purple' | 'crows',
  ): Promise<void> {
    await this.sfx.unlock()
    if (kind === 'void') this.sfx.playDomainVoid()
    else if (kind === 'shrine') this.sfx.playDomainShrine()
    else if (kind === 'purple') this.sfx.playHollowPurpleBlast()
    else if (kind === 'crows') this.sfx.playCrows('out')
    else if (kind === 'blue') {
      this.sfx.setBlueHum(true)
      window.setTimeout(() => {
        if (!this.destroyed && this.leftEffect !== 'BLUE' && this.rightEffect !== 'BLUE') {
          this.sfx.setBlueHum(false)
        }
      }, 450)
    } else if (kind === 'red') {
      this.sfx.setRedHum(true)
      window.setTimeout(() => {
        if (!this.destroyed && this.leftEffect !== 'RED' && this.rightEffect !== 'RED') {
          this.sfx.setRedHum(false)
        }
      }, 450)
    }
    this.emitTelemetry(true)
  }

  resetState(): void {
    this.stateMachine.reset()
    this.compositor.resetEffects()
    this.sfx.stopAllLoops()
    this.vfxState = 'IDLE'
    this.activeDomain = 'NONE'
    this.prevAudioDomain = 'NONE'
    this.leftEffect = 'NONE'
    this.rightEffect = 'NONE'
    this.comboState = 'IDLE'
    this.crowHidden = false
    this.crowState = 'VISIBLE'
    this.crowProgress = 0
    this.activeCrowCount = 0
    this.plateNudgeUntilMs = 0
    this.hollowPurpleFlash = false
    this.hollowPurpleStage = 'IDLE'
    this.prevAudioHpStage = 'IDLE'
    this.hollowPurpleProgress = 0
    this.smoother.resetAll()
    this.maskBuffer.reset()
    this.liveSilhouetteBox = null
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
    if (!visible && this.overlayCtx) {
      this.overlayCtx.clearRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT)
    }
    this.emitTelemetry(true)
  }

  setRimIntensity(value: number): void {
    this.rimIntensity = Math.max(0, Math.min(2.5, value))
    this.compositor.setRimIntensity(this.rimIntensity)
    this.emitTelemetry(true)
  }

  setBloomStrength(value: number): void {
    this.bloomStrength = Math.max(0, Math.min(1.5, value))
    this.compositor.setBloomStrength(this.bloomStrength)
    this.emitTelemetry(true)
  }

  setOrbAnchor(anchor: OrbAnchor): void {
    this.orbAnchor = anchor
    this.compositor.setOrbAnchor(anchor)
    this.emitTelemetry(true)
  }

  setOrbScale(scale: number): void {
    this.orbScale = Math.max(0.5, Math.min(1.8, scale))
    this.compositor.setOrbScale(this.orbScale)
    this.emitTelemetry(true)
  }

  setCheekLightIntensity(intensity: number): void {
    this.cheekLightIntensity = Math.max(0, Math.min(2.0, intensity))
    this.compositor.setCheekLightIntensity(this.cheekLightIntensity)
    this.emitTelemetry(true)
  }

  clearBackgroundPlate(): void {
    this.hasBgPlate = false
    this.captureNextCleanFrame = false
    this.bgPlateCtx.clearRect(0, 0, OUTPUT_WIDTH, OUTPUT_HEIGHT)
    this.compositor.clearCleanPlate()
    this.emitTelemetry(true)
  }

  async setCameraLocks(locks: CameraLocks): Promise<void> {
    await this.webcam.applyLocks(locks)
    this.emitTelemetry(true)
  }

  updateTunerConfig(partial: Partial<GestureTunerConfig>): void {
    const next = this.stateMachine.setConfig(partial)
    void saveConfigToStore(next)
    this.emitTelemetry(true)
  }

  setAutoTriggerEnabled(enabled: boolean): void {
    this.autoTriggerEnabled = enabled
    this.emitTelemetry(true)
  }

  startBurstRecording(
    bank: GestureBankKind,
    label: GestureClass,
    targetSamples = 180,
    slotPref: 'auto' | 'left' | 'right' = 'auto',
  ): void {
    this.cancelRecordCountdown()
    this.recordingSlotPref = slotPref
    this.recording = {
      active: true,
      bank,
      label,
      mode: 'burst',
      countdown: 3,
      captured: 0,
      target: targetSamples,
    }
    this.emitTelemetry(true)

    this.recordCountdownTimerId = window.setInterval(() => {
      if (this.destroyed || !this.recording.active) {
        this.cancelRecordCountdown()
        return
      }
      this.recording.countdown -= 1
      if (this.recording.countdown <= 0) {
        this.recording.countdown = 0
        this.cancelRecordCountdown()
      }
      this.emitTelemetry(true)
    }, 1000)
  }

  startHoldRecording(
    bank: GestureBankKind,
    label: GestureClass,
    slotPref: 'auto' | 'left' | 'right' = 'auto',
  ): void {
    this.cancelRecordCountdown()
    this.recordingSlotPref = slotPref
    this.recording = {
      active: true,
      bank,
      label,
      mode: 'hold',
      countdown: 0,
      captured: 0,
      target: 0,
    }
    this.emitTelemetry(true)
  }

  stopRecording(): void {
    this.cancelRecordCountdown()
    if (!this.recording.active) {
      return
    }
    this.recording = {
      ...this.recording,
      active: false,
      countdown: 0,
    }
    this.syncClassifierBanks()
    void saveBanksToStore(this.twoHandSamples, this.perHandSamples)
    this.emitTelemetry(true)
  }

  clearGestureClass(bank: GestureBankKind, label: GestureClass): void {
    if (bank === 'two_hand') {
      this.twoHandSamples = this.twoHandSamples.filter((s) => s.label !== label)
    } else {
      this.perHandSamples = this.perHandSamples.filter((s) => s.label !== label)
    }
    this.syncClassifierBanks()
    void saveBanksToStore(this.twoHandSamples, this.perHandSamples)
    this.emitTelemetry(true)
  }

  clearAllGestures(): void {
    this.twoHandSamples = []
    this.perHandSamples = []
    this.syncClassifierBanks()
    void saveBanksToStore(this.twoHandSamples, this.perHandSamples)
    this.emitTelemetry(true)
  }

  exportGestures(): void {
    exportGesturesJson(
      this.twoHandSamples,
      this.perHandSamples,
      this.stateMachine.getConfig(),
    )
  }

  importGesturesJson(text: string): void {
    const payload = parseAndValidateGesturesJson(text)
    this.twoHandSamples = payload.twoHandSamples
    this.perHandSamples = payload.perHandSamples
    if (payload.config) {
      const next = this.stateMachine.setConfig(payload.config)
      void saveConfigToStore(next)
    }
    this.syncClassifierBanks()
    void saveBanksToStore(this.twoHandSamples, this.perHandSamples)
    this.emitTelemetry(true)
  }

  startBackgroundCapture(): void {
    this.cancelBackgroundCapture()
    this.plateNudgeUntilMs = 0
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

  private cancelRecordCountdown(): void {
    if (this.recordCountdownTimerId !== null) {
      clearInterval(this.recordCountdownTimerId)
      this.recordCountdownTimerId = null
    }
  }

  private emitTelemetry(force: boolean, nowMs = performance.now()): void {
    if (!force && nowMs - this.lastTelemetryEmitMs < 100) {
      return
    }
    this.lastTelemetryEmitMs = nowMs

    const leftActive = this.smoothedHands.some((hand) => hand.slot === 'left')
    const rightActive = this.smoothedHands.some((hand) => hand.slot === 'right')

    const twoHandConfCopy = {} as Record<TwoHandClass, number>
    for (const cls of TWO_HAND_CLASSES) {
      twoHandConfCopy[cls] = this.twoHandConfidences[cls]
    }

    const leftConfCopy = {} as Record<PerHandClass, number>
    const rightConfCopy = {} as Record<PerHandClass, number>
    for (const cls of PER_HAND_CLASSES) {
      leftConfCopy[cls] = this.leftHandConfidences[cls]
      rightConfCopy[cls] = this.rightHandConfidences[cls]
    }

    const gesture: GestureTelemetry = {
      autoTriggerEnabled: this.autoTriggerEnabled,
      twoHandClass: this.twoHandClass,
      twoHandDistance: Number(this.twoHandDistance.toFixed(3)),
      twoHandConfidences: twoHandConfCopy,
      leftHandClass: this.leftHandClass,
      rightHandClass: this.rightHandClass,
      leftHandConfidences: leftConfCopy,
      rightHandConfidences: rightConfCopy,
      leftEffect: this.leftEffect,
      rightEffect: this.rightEffect,
      comboState: this.comboState,
      crowHidden: this.crowHidden,
      hollowPurpleFlash: this.hollowPurpleFlash,
      palmDistance: this.palmDistance,
      twoHandCounts: { ...this.twoHandCounts },
      perHandCounts: { ...this.perHandCounts },
      config: this.stateMachine.getConfig(),
      recording: { ...this.recording },
    }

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
      rimIntensity: this.rimIntensity,
      bloomStrength: this.bloomStrength,
      orbAnchor: this.orbAnchor,
      orbScale: this.orbScale,
      cheekLightIntensity: this.cheekLightIntensity,
      hollowPurpleStage: this.hollowPurpleStage,
      hollowPurpleProgress: Number(this.hollowPurpleProgress.toFixed(2)),
      crowState: this.crowState,
      crowProgress: Number(this.crowProgress.toFixed(2)),
      activeCrowCount: this.activeCrowCount,
      crowCountSetting: this.crowCountSetting,
      plateNudgeToast: !this.stageMode && nowMs < this.plateNudgeUntilMs,
      performancePreset: this.performancePreset,
      mirrorOutput: this.mirrorOutput,
      audio: this.sfx.getState(),
      gesture,
    })
  }

  destroy(): void {
    this.destroyed = true
    this.cancelBackgroundCapture()
    this.cancelRecordCountdown()
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.sfx.dispose()
    this.tracker.close()
    this.webcam.stop()
    this.compositor.dispose()
  }
}
