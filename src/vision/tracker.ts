import {
  FilesetResolver,
  HandLandmarker,
  ImageSegmenter,
  type HandLandmarkerResult,
  type ImageSegmenterResult,
} from '@mediapipe/tasks-vision'
import type { DelegateMode, Point3D } from '../engine/types'
import type { MaskBuffer } from './maskBuffer'

export const TRACKER_WIDTH = 480
export const TRACKER_HEIGHT = 270

const LOCAL_WASM_PATH = '/mediapipe/wasm'
const REMOTE_WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm'

const HAND_MODEL_PATHS = [
  '/mediapipe/models/hand_landmarker.task',
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
] as const

const SEGMENTER_MODEL_PATHS = [
  '/mediapipe/models/selfie_segmenter_landscape.tflite',
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter_landscape/float16/latest/selfie_segmenter_landscape.tflite',
] as const

export interface RawHandDetection {
  landmarks: Point3D[]
  handedness: 'Left' | 'Right'
  score: number
}

export interface TrackerFrameOutput {
  hands: RawHandDetection[]
  inferenceMs: number
  segmentationSkipped: boolean
  delegate: DelegateMode
  segmentationRateHz: number
}

type WasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>

export class VisionTracker {
  readonly offscreenCanvas: HTMLCanvasElement
  readonly offscreenCtx: CanvasRenderingContext2D

  private fileset: WasmFileset | null = null
  private handLandmarker: HandLandmarker | null = null
  private imageSegmenter: ImageSegmenter | null = null
  private _delegate: DelegateMode = 'GPU'
  private _ready = false
  private selfieMaskIndex = 0
  private invertSelfieMask = false
  private lastTimestampMs = 0
  private frameCounter = 0
  private baseSegStride = 1
  private fallbackSegStride = 2
  private segStride = 1
  private frameTimeEmaMs = 16.6
  private lastSegTimeMs = 0
  private segRateHz = 0
  private switchingToCpu = false

  constructor() {
    this.offscreenCanvas = document.createElement('canvas')
    this.offscreenCanvas.width = TRACKER_WIDTH
    this.offscreenCanvas.height = TRACKER_HEIGHT
    const ctx = this.offscreenCanvas.getContext('2d', {
      alpha: false,
      willReadFrequently: false,
    })
    if (!ctx) {
      throw new Error('Failed to create offscreen 2D context.')
    }
    this.offscreenCtx = ctx
  }

  get width(): number {
    return this.offscreenCanvas.width
  }

  get height(): number {
    return this.offscreenCanvas.height
  }

  setPerformanceProfile(
    width: number,
    height: number,
    baseSegStride: number,
    fallbackSegStride: number,
  ): void {
    if (this.offscreenCanvas.width !== width) {
      this.offscreenCanvas.width = width
    }
    if (this.offscreenCanvas.height !== height) {
      this.offscreenCanvas.height = height
    }
    this.baseSegStride = Math.max(1, baseSegStride)
    this.fallbackSegStride = Math.max(this.baseSegStride, fallbackSegStride)
    this.segStride = this.baseSegStride
  }

  get ready(): boolean {
    return this._ready
  }

  get delegate(): DelegateMode {
    return this._delegate
  }

  async init(): Promise<DelegateMode> {
    this.fileset = await this.loadWasmFileset()

    try {
      await this.createTasks('GPU')
      this._delegate = 'GPU'
    } catch {
      await this.createTasks('CPU')
      this._delegate = 'CPU'
    }

    this._ready = true
    return this._delegate
  }

  private async loadWasmFileset(): Promise<WasmFileset> {
    try {
      return await FilesetResolver.forVisionTasks(LOCAL_WASM_PATH)
    } catch {
      return await FilesetResolver.forVisionTasks(REMOTE_WASM_PATH)
    }
  }

  private async createTasks(delegate: DelegateMode): Promise<void> {
    if (!this.fileset) {
      throw new Error('MediaPipe WASM fileset is not initialized.')
    }

    this.closeTasks()

    let handTask: HandLandmarker | null = null
    let lastHandErr: unknown = null
    for (const modelPath of HAND_MODEL_PATHS) {
      try {
        handTask = await HandLandmarker.createFromOptions(this.fileset, {
          baseOptions: {
            modelAssetPath: modelPath,
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        })
        break
      } catch (err) {
        lastHandErr = err
      }
    }

    if (!handTask) {
      throw lastHandErr instanceof Error
        ? lastHandErr
        : new Error('Failed to load MediaPipe HandLandmarker model.')
    }

    let segmentTask: ImageSegmenter | null = null
    let lastSegErr: unknown = null
    for (const modelPath of SEGMENTER_MODEL_PATHS) {
      try {
        segmentTask = await ImageSegmenter.createFromOptions(this.fileset, {
          baseOptions: {
            modelAssetPath: modelPath,
            delegate,
          },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        })
        break
      } catch (err) {
        lastSegErr = err
      }
    }

    if (!segmentTask) {
      handTask.close()
      throw lastSegErr instanceof Error
        ? lastSegErr
        : new Error('Failed to load MediaPipe ImageSegmenter model.')
    }

    const labels = segmentTask.getLabels()
    this.selfieMaskIndex = 0
    this.invertSelfieMask = false
    if (labels.length > 1) {
      const selfieIdx = labels.findIndex((label) => /selfie|person|foreground/i.test(label))
      this.selfieMaskIndex = selfieIdx >= 0 ? selfieIdx : labels.length - 1
    } else if (labels.length === 1 && /background/i.test(labels[0])) {
      this.invertSelfieMask = true
    }

    this.handLandmarker = handTask
    this.imageSegmenter = segmentTask
  }

  private async fallbackToCpu(): Promise<void> {
    if (this._delegate === 'CPU' || this.switchingToCpu) {
      return
    }
    this.switchingToCpu = true
    try {
      await this.createTasks('CPU')
      this._delegate = 'CPU'
    } finally {
      this.switchingToCpu = false
    }
  }

  processFrame(lastFrameTimeMs: number, maskBuffer: MaskBuffer): TrackerFrameOutput {
    if (!this._ready || !this.handLandmarker || !this.imageSegmenter || this.switchingToCpu) {
      return {
        hands: [],
        inferenceMs: 0,
        segmentationSkipped: false,
        delegate: this._delegate,
        segmentationRateHz: this.segRateHz,
      }
    }

    if (lastFrameTimeMs > 0 && lastFrameTimeMs < 250) {
      this.frameTimeEmaMs = this.frameTimeEmaMs * 0.85 + lastFrameTimeMs * 0.15
    }

    if (lastFrameTimeMs > 22 || this.frameTimeEmaMs > 22) {
      this.segStride = this.fallbackSegStride
    } else if (this.frameTimeEmaMs < 17) {
      this.segStride = this.baseSegStride
    }

    const nowMs = performance.now()
    const timestampMs = Math.max(this.lastTimestampMs + 1, nowMs)
    this.lastTimestampMs = timestampMs
    this.frameCounter += 1

    const runSegmentation = this.segStride === 1 || this.frameCounter % this.segStride === 0
    const t0 = performance.now()
    let handResult: HandLandmarkerResult | null = null

    try {
      handResult = this.handLandmarker.detectForVideo(this.offscreenCanvas, timestampMs)

      if (runSegmentation) {
        this.imageSegmenter.segmentForVideo(
          this.offscreenCanvas,
          timestampMs,
          (result: ImageSegmenterResult) => {
            const masks = result.confidenceMasks
            if (!masks || masks.length === 0) {
              return
            }
            const mask = masks[Math.min(this.selfieMaskIndex, masks.length - 1)]
            const floatMask = mask.getAsFloat32Array()
            if (this.invertSelfieMask) {
              const inverted = new Float32Array(floatMask.length)
              for (let i = 0; i < floatMask.length; i++) {
                inverted[i] = 1 - floatMask[i]
              }
              maskBuffer.update(inverted, mask.width, mask.height)
            } else {
              maskBuffer.update(floatMask, mask.width, mask.height)
            }
          },
        )
        if (this.lastSegTimeMs > 0) {
          const segDt = timestampMs - this.lastSegTimeMs
          if (segDt > 0) {
            const instHz = 1000 / segDt
            this.segRateHz = this.segRateHz === 0 ? instHz : this.segRateHz * 0.8 + instHz * 0.2
          }
        }
        this.lastSegTimeMs = timestampMs
      }
    } catch {
      if (this._delegate === 'GPU') {
        void this.fallbackToCpu()
      }
      return {
        hands: [],
        inferenceMs: performance.now() - t0,
        segmentationSkipped: !runSegmentation,
        delegate: this._delegate,
        segmentationRateHz: this.segRateHz,
      }
    }

    const inferenceMs = performance.now() - t0
    const hands = this.extractHands(handResult)

    return {
      hands,
      inferenceMs,
      segmentationSkipped: !runSegmentation,
      delegate: this._delegate,
      segmentationRateHz: this.segRateHz,
    }
  }

  private extractHands(result: HandLandmarkerResult | null): RawHandDetection[] {
    if (!result || !result.landmarks || result.landmarks.length === 0) {
      return []
    }

    const detections: RawHandDetection[] = []
    for (let i = 0; i < result.landmarks.length; i++) {
      const lmList = result.landmarks[i]
      if (!lmList || lmList.length < 21) {
        continue
      }
      const category = result.handedness?.[i]?.[0]
      const rawName = category?.categoryName ?? 'Right'
      const handedness: 'Left' | 'Right' = rawName === 'Left' ? 'Left' : 'Right'
      const score = category?.score ?? 1

      const landmarks: Point3D[] = new Array(21)
      for (let j = 0; j < 21; j++) {
        const pt = lmList[j]
        landmarks[j] = { x: pt.x, y: pt.y, z: pt.z ?? 0 }
      }

      detections.push({
        landmarks,
        handedness,
        score,
      })
    }

    return detections
  }

  private closeTasks(): void {
    if (this.handLandmarker) {
      this.handLandmarker.close()
      this.handLandmarker = null
    }
    if (this.imageSegmenter) {
      this.imageSegmenter.close()
      this.imageSegmenter = null
    }
  }

  close(): void {
    this._ready = false
    this.closeTasks()
  }
}
