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

export type TwoHandClass =
  | 'neutral'
  | 'domain_void'
  | 'domain_shrine'
  | 'seal_a'
  | 'seal_b'
  | 'seal_c'

export type PerHandClass = 'neutral_hand' | 'lapse_blue' | 'reversal_red'

export type GestureBankKind = 'two_hand' | 'per_hand'

export type GestureClass = TwoHandClass | PerHandClass

export type HandEffect = 'NONE' | 'BLUE' | 'RED'

export type OrbAnchor = 'palm' | 'index'

export type HollowPurpleStage =
  | 'IDLE'
  | 'CONVERGING'
  | 'SNAP'
  | 'CARRYING'
  | 'BLAST'
  | 'DISSIPATE'

export type CrowTransitionState = 'VISIBLE' | 'DISAPPEARING' | 'HIDDEN' | 'RESPAWNING'

export type PerformancePreset = 'laptop_safe' | 'balanced' | 'high_quality'

export type ComboFsmState = 'IDLE' | 'SEAL_A' | 'SEAL_B' | 'SEAL_C' | 'TRIGGERED'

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

export interface TwoHandSample {
  label: TwoHandClass
  vector: number[]
  handCount: number
}

export interface PerHandSample {
  label: PerHandClass
  vector: number[]
}

export interface GestureTunerConfig {
  holdMs: number
  graceMs: number
  cooldownMs: number
  minVoteRatio: number
  maxMeanDistance: number
  mergeRadius: number
  sealStepWindowMs: number
  twoSealMode: boolean
}

export interface RecordingStatus {
  active: boolean
  bank: GestureBankKind
  label: GestureClass
  mode: 'burst' | 'hold'
  countdown: number
  captured: number
  target: number
}

export interface GestureTelemetry {
  autoTriggerEnabled: boolean
  twoHandClass: TwoHandClass
  twoHandDistance: number
  twoHandConfidences: Record<TwoHandClass, number>
  leftHandClass: PerHandClass
  rightHandClass: PerHandClass
  leftHandConfidences: Record<PerHandClass, number>
  rightHandConfidences: Record<PerHandClass, number>
  leftEffect: HandEffect
  rightEffect: HandEffect
  comboState: ComboFsmState
  crowHidden: boolean
  hollowPurpleFlash: boolean
  palmDistance: number | null
  twoHandCounts: Record<TwoHandClass, number>
  perHandCounts: Record<PerHandClass, number>
  config: GestureTunerConfig
  recording: RecordingStatus
}

export interface AudioTelemetry {
  unlocked: boolean
  muted: boolean
  volume: number
  overrideCount: number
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
  rimIntensity: number
  bloomStrength: number
  orbAnchor: OrbAnchor
  orbScale: number
  cheekLightIntensity: number
  hollowPurpleStage: HollowPurpleStage
  hollowPurpleProgress: number
  crowState: CrowTransitionState
  crowProgress: number
  activeCrowCount: number
  crowCountSetting: number
  plateNudgeToast: boolean
  performancePreset: PerformancePreset
  mirrorOutput: boolean
  audio: AudioTelemetry
  gesture: GestureTelemetry
}
