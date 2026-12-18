import type { BoundingBox2D, HandSlot, Point3D } from '../engine/types'

class LowPassFilter {
  private y = 0
  private s = 0
  private initialized = false

  filterWithAlpha(value: number, alpha: number): number {
    if (!this.initialized) {
      this.s = value
      this.y = value
      this.initialized = true
      return value
    }
    this.s = alpha * value + (1 - alpha) * this.s
    this.y = value
    return this.s
  }

  lastRawValue(): number {
    return this.y
  }

  hasLastRawValue(): boolean {
    return this.initialized
  }

  reset(): void {
    this.initialized = false
    this.y = 0
    this.s = 0
  }
}

export class OneEuroFilter {
  private readonly minCutoff: number
  private readonly beta: number
  private readonly dCutoff: number
  private readonly defaultFreq: number
  private readonly xFilter = new LowPassFilter()
  private readonly dxFilter = new LowPassFilter()
  private lastTimestampSec: number | null = null

  constructor(defaultFreq = 60, minCutoff = 1.2, beta = 0.08, dCutoff = 1.0) {
    this.defaultFreq = defaultFreq
    this.minCutoff = minCutoff
    this.beta = beta
    this.dCutoff = dCutoff
  }

  private computeAlpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff)
    return 1 / (1 + tau / dt)
  }

  filter(value: number, timestampSec: number): number {
    let dt = 1 / this.defaultFreq
    if (this.lastTimestampSec !== null) {
      const elapsed = timestampSec - this.lastTimestampSec
      dt = Math.max(1e-4, Math.min(0.25, elapsed))
    }
    this.lastTimestampSec = timestampSec

    const dValue = this.xFilter.hasLastRawValue()
      ? (value - this.xFilter.lastRawValue()) / dt
      : 0
    const edx = this.dxFilter.filterWithAlpha(dValue, this.computeAlpha(this.dCutoff, dt))
    const cutoff = this.minCutoff + this.beta * Math.abs(edx)
    return this.xFilter.filterWithAlpha(value, this.computeAlpha(cutoff, dt))
  }

  reset(): void {
    this.lastTimestampSec = null
    this.xFilter.reset()
    this.dxFilter.reset()
  }
}

export class OneEuroPoint3D {
  private readonly fx: OneEuroFilter
  private readonly fy: OneEuroFilter
  private readonly fz: OneEuroFilter

  constructor(defaultFreq = 60, minCutoff = 1.2, beta = 0.08, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(defaultFreq, minCutoff, beta, dCutoff)
    this.fy = new OneEuroFilter(defaultFreq, minCutoff, beta, dCutoff)
    this.fz = new OneEuroFilter(defaultFreq, minCutoff, beta, dCutoff)
  }

  filter(point: Point3D, timestampSec: number): Point3D {
    return {
      x: this.fx.filter(point.x, timestampSec),
      y: this.fy.filter(point.y, timestampSec),
      z: this.fz.filter(point.z, timestampSec),
    }
  }

  reset(): void {
    this.fx.reset()
    this.fy.reset()
    this.fz.reset()
  }
}

export class OneEuroBox2D {
  private readonly fMinX: OneEuroFilter
  private readonly fMinY: OneEuroFilter
  private readonly fMaxX: OneEuroFilter
  private readonly fMaxY: OneEuroFilter

  constructor(defaultFreq = 60, minCutoff = 1.0, beta = 0.05, dCutoff = 1.0) {
    this.fMinX = new OneEuroFilter(defaultFreq, minCutoff, beta, dCutoff)
    this.fMinY = new OneEuroFilter(defaultFreq, minCutoff, beta, dCutoff)
    this.fMaxX = new OneEuroFilter(defaultFreq, minCutoff, beta, dCutoff)
    this.fMaxY = new OneEuroFilter(defaultFreq, minCutoff, beta, dCutoff)
  }

  filter(minX: number, minY: number, maxX: number, maxY: number, timestampSec: number): BoundingBox2D {
    const sMinX = this.fMinX.filter(minX, timestampSec)
    const sMinY = this.fMinY.filter(minY, timestampSec)
    const sMaxX = this.fMaxX.filter(maxX, timestampSec)
    const sMaxY = this.fMaxY.filter(maxY, timestampSec)
    return {
      minX: sMinX,
      minY: sMinY,
      maxX: sMaxX,
      maxY: sMaxY,
      width: Math.max(0, sMaxX - sMinX),
      height: Math.max(0, sMaxY - sMinY),
    }
  }

  reset(): void {
    this.fMinX.reset()
    this.fMinY.reset()
    this.fMaxX.reset()
    this.fMaxY.reset()
  }
}

const PALM_INDICES = [0, 5, 9, 13, 17] as const

interface SlotFilterBank {
  wrist: OneEuroPoint3D
  indexTip: OneEuroPoint3D
  palmCenter: OneEuroPoint3D
  bbox: OneEuroBox2D
  landmarks: OneEuroPoint3D[]
  lastSeenMs: number
}

function createSlotFilterBank(): SlotFilterBank {
  const landmarks: OneEuroPoint3D[] = []
  for (let i = 0; i < 21; i++) {
    landmarks.push(new OneEuroPoint3D(60, 1.35, 0.08, 1.0))
  }
  return {
    wrist: new OneEuroPoint3D(60, 1.1, 0.06, 1.0),
    indexTip: new OneEuroPoint3D(60, 1.4, 0.1, 1.0),
    palmCenter: new OneEuroPoint3D(60, 1.1, 0.06, 1.0),
    bbox: new OneEuroBox2D(60, 1.0, 0.05, 1.0),
    landmarks,
    lastSeenMs: 0,
  }
}

function resetSlotFilterBank(bank: SlotFilterBank): void {
  bank.wrist.reset()
  bank.indexTip.reset()
  bank.palmCenter.reset()
  bank.bbox.reset()
  for (const lm of bank.landmarks) {
    lm.reset()
  }
}

export class HandSmoother {
  private readonly banks: Record<HandSlot, SlotFilterBank> = {
    left: createSlotFilterBank(),
    right: createSlotFilterBank(),
  }

  smoothHand(
    slot: HandSlot,
    rawLandmarks: Point3D[],
    timestampMs: number,
  ): {
    wrist: Point3D
    indexTip: Point3D
    palmCenter: Point3D
    bbox: BoundingBox2D
    landmarks: Point3D[]
  } {
    const bank = this.banks[slot]
    if (bank.lastSeenMs === 0 || timestampMs - bank.lastSeenMs > 350) {
      resetSlotFilterBank(bank)
    }
    bank.lastSeenMs = timestampMs
    const timestampSec = timestampMs * 0.001

    let sumX = 0
    let sumY = 0
    let sumZ = 0
    for (const idx of PALM_INDICES) {
      const pt = rawLandmarks[idx]
      sumX += pt.x
      sumY += pt.y
      sumZ += pt.z
    }
    const invCount = 1 / PALM_INDICES.length
    const rawPalm: Point3D = {
      x: sumX * invCount,
      y: sumY * invCount,
      z: sumZ * invCount,
    }

    let minX = 1
    let minY = 1
    let maxX = 0
    let maxY = 0
    const smoothedLandmarks: Point3D[] = new Array(rawLandmarks.length)
    for (let i = 0; i < rawLandmarks.length; i++) {
      const lm = rawLandmarks[i]
      if (lm.x < minX) minX = lm.x
      if (lm.y < minY) minY = lm.y
      if (lm.x > maxX) maxX = lm.x
      if (lm.y > maxY) maxY = lm.y
      smoothedLandmarks[i] = bank.landmarks[i].filter(lm, timestampSec)
    }

    const wrist = bank.wrist.filter(rawLandmarks[0], timestampSec)
    const indexTip = bank.indexTip.filter(rawLandmarks[8], timestampSec)
    smoothedLandmarks[0] = wrist
    smoothedLandmarks[8] = indexTip
    const palmCenter = bank.palmCenter.filter(rawPalm, timestampSec)
    const bbox = bank.bbox.filter(minX, minY, maxX, maxY, timestampSec)

    return {
      wrist,
      indexTip,
      palmCenter,
      bbox,
      landmarks: smoothedLandmarks,
    }
  }

  resetSlot(slot: HandSlot): void {
    resetSlotFilterBank(this.banks[slot])
    this.banks[slot].lastSeenMs = 0
  }

  resetAll(): void {
    this.resetSlot('left')
    this.resetSlot('right')
  }
}
