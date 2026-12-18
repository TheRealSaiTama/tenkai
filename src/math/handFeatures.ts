import type { Point3D, SmoothedHand } from '../engine/types'

export const SINGLE_HAND_FEATURE_DIM = 72
export const TWO_HAND_FEATURE_DIM = 148

const EPSILON = 1e-5

function dist3(a: Point3D, b: Point3D): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  const dz = a.z - b.z
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

export function extractSingleHandFeatures(
  hand: SmoothedHand,
  out = new Float32Array(SINGLE_HAND_FEATURE_DIM),
): Float32Array {
  const lm = hand.landmarks
  const wrist = lm[0]
  const middleMcp = lm[9]
  const scale = Math.max(dist3(wrist, middleMcp), EPSILON)
  const invScale = 1 / scale

  let offset = 0
  for (let i = 0; i < 21; i++) {
    const pt = lm[i]
    out[offset++] = (pt.x - wrist.x) * invScale
    out[offset++] = (pt.y - wrist.y) * invScale
    out[offset++] = (pt.z - wrist.z) * invScale
  }

  out[offset++] = dist3(lm[4], wrist) / Math.max(dist3(lm[2], wrist), EPSILON)
  out[offset++] = dist3(lm[8], wrist) / Math.max(dist3(lm[5], wrist), EPSILON)
  out[offset++] = dist3(lm[12], wrist) / Math.max(dist3(lm[9], wrist), EPSILON)
  out[offset++] = dist3(lm[16], wrist) / Math.max(dist3(lm[13], wrist), EPSILON)
  out[offset++] = dist3(lm[20], wrist) / Math.max(dist3(lm[17], wrist), EPSILON)

  const ax = lm[5].x - wrist.x
  const ay = lm[5].y - wrist.y
  const az = lm[5].z - wrist.z
  const bx = lm[17].x - wrist.x
  const by = lm[17].y - wrist.y
  const bz = lm[17].z - wrist.z

  const nx = ay * bz - az * by
  const ny = az * bx - ax * bz
  const nz = ax * by - ay * bx
  const nLen = Math.max(Math.sqrt(nx * nx + ny * ny + nz * nz), EPSILON)

  out[offset++] = nx / nLen
  out[offset++] = ny / nLen
  out[offset++] = nz / nLen

  out[offset] = 1
  return out
}

export function extractTwoHandFeatures(
  leftHand: SmoothedHand | null,
  rightHand: SmoothedHand | null,
  out = new Float32Array(TWO_HAND_FEATURE_DIM),
): Float32Array {
  out.fill(0)

  if (leftHand) {
    const leftSlice = out.subarray(0, SINGLE_HAND_FEATURE_DIM)
    extractSingleHandFeatures(leftHand, leftSlice)
  }

  if (rightHand) {
    const rightSlice = out.subarray(SINGLE_HAND_FEATURE_DIM, SINGLE_HAND_FEATURE_DIM * 2)
    extractSingleHandFeatures(rightHand, rightSlice)
  }

  if (leftHand && rightHand) {
    const leftScale = Math.max(dist3(leftHand.landmarks[0], leftHand.landmarks[9]), EPSILON)
    const rightScale = Math.max(dist3(rightHand.landmarks[0], rightHand.landmarks[9]), EPSILON)
    const invMeanScale = 1 / Math.max((leftScale + rightScale) * 0.5, EPSILON)

    const wristDist = dist3(leftHand.wrist, rightHand.wrist) * invMeanScale
    const palmDist = dist3(leftHand.palmCenter, rightHand.palmCenter) * invMeanScale
    const palmDx = (rightHand.palmCenter.x - leftHand.palmCenter.x) * invMeanScale
    const palmDy = (rightHand.palmCenter.y - leftHand.palmCenter.y) * invMeanScale

    const base = SINGLE_HAND_FEATURE_DIM * 2
    out[base] = wristDist
    out[base + 1] = palmDist
    out[base + 2] = palmDx
    out[base + 3] = palmDy
  }

  return out
}

export function computeScreenPalmDistance(
  leftHand: SmoothedHand | null,
  rightHand: SmoothedHand | null,
): number | null {
  if (!leftHand || !rightHand) {
    return null
  }
  const dx = rightHand.palmCenter.x - leftHand.palmCenter.x
  const dy = rightHand.palmCenter.y - leftHand.palmCenter.y
  return Math.sqrt(dx * dx + dy * dy)
}
