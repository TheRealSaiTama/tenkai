export type DelegateMode = 'GPU' | 'CPU'

export type HandSlot = 'left' | 'right'

export type VfxState =
  | 'IDLE'
  | 'DOMAIN_VOID'
  | 'DOMAIN_SHRINE'
  | 'LAPSE_BLUE'
  | 'REVERSAL_RED'
  | 'HOLLOW_PURPLE'
  | 'CROW_VANISH'

export interface CameraLocks {
  exposureLocked: boolean
  whiteBalanceLocked: boolean
}

export interface CameraCapabilities {
  exposureSupported: boolean
  whiteBalanceSupported: boolean
}

export interface Point3D {
  x: number
  y: number
  z: number
}

export interface BoundingBox2D {
  minX: number
  minY: number
  maxX: number
  maxY: number
  width: number
  height: number
}

export interface SmoothedHand {
  slot: HandSlot
  handedness: 'Left' | 'Right'
  score: number
  wrist: Point3D
  indexTip: Point3D
  palmCenter: Point3D
  bbox: BoundingBox2D
  landmarks: Point3D[]
}

export interface TelemetrySnapshot {
  fps: number
  frameTimeMs: number
  inferenceMs: number
  handCount: number
  delegate: DelegateMode
  segmentationSkipped: boolean
  segmentationRateHz: number
  cameraReady: boolean
  cameraResolution: string
  cameraLocks: CameraLocks
  cameraCapabilities: CameraCapabilities
  vfxState: VfxState
  backgroundCountdown: number
  hasBackgroundPlate: boolean
  errorBanner: string | null
  modelsReady: boolean
  leftHandActive: boolean
  rightHandActive: boolean
  mirrored: boolean
  showDebugOverlay: boolean
}
