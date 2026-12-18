import type {
  PerHandClass,
  PerHandSample,
  TwoHandClass,
  TwoHandSample,
} from '../engine/types'
import { SINGLE_HAND_FEATURE_DIM, TWO_HAND_FEATURE_DIM } from '../math/handFeatures'

export const TWO_HAND_CLASSES: ReadonlyArray<TwoHandClass> = [
  'neutral',
  'domain_void',
  'domain_shrine',
  'seal_a',
  'seal_b',
  'seal_c',
]

export const PER_HAND_CLASSES: ReadonlyArray<PerHandClass> = [
  'neutral_hand',
  'lapse_blue',
  'reversal_red',
]

const K_NEIGHBORS = 7
const WEIGHT_EPSILON = 1e-4

export interface KnnPrediction<TClass extends string> {
  label: TClass
  rawBestLabel: TClass
  voteRatio: number
  meanDistance: number
  confidences: Record<TClass, number>
}

interface IndexedSample<TClass extends string> {
  label: TClass
  vector: Float32Array
  norm: number
  handCount: number
}

interface NeighborMatch<TClass extends string> {
  label: TClass
  distance: number
  weight: number
}

function vectorNorm(vec: Float32Array): number {
  let sumSq = 0
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i]
    sumSq += v * v
  }
  return Math.sqrt(sumSq)
}

function blendedDistance(
  query: Float32Array,
  queryNorm: number,
  sample: Float32Array,
  sampleNorm: number,
): number {
  const dim = query.length
  let dot = 0
  let sumSq = 0
  for (let i = 0; i < dim; i++) {
    const q = query[i]
    const s = sample[i]
    dot += q * s
    const diff = q - s
    sumSq += diff * diff
  }

  const denom = queryNorm * sampleNorm
  const cosineSim = denom > 1e-6 ? Math.max(-1, Math.min(1, dot / denom)) : 0
  const cosineDist = 1 - cosineSim
  const rmsL2 = Math.sqrt(sumSq / dim)
  return 0.5 * cosineDist + 0.5 * rmsL2
}

function createEmptyConfidences<TClass extends string>(
  classes: ReadonlyArray<TClass>,
  defaultLabel: TClass,
): Record<TClass, number> {
  const confidences = {} as Record<TClass, number>
  for (const cls of classes) {
    confidences[cls] = cls === defaultLabel ? 1 : 0
  }
  return confidences
}

export class DualKnnClassifier {
  private twoHandSamples: IndexedSample<TwoHandClass>[] = []
  private perHandSamples: IndexedSample<PerHandClass>[] = []

  setTwoHandSamples(samples: TwoHandSample[]): void {
    this.twoHandSamples = samples
      .filter((s) => s.vector.length === TWO_HAND_FEATURE_DIM)
      .map((s) => {
        const vector = Float32Array.from(s.vector)
        return {
          label: s.label,
          vector,
          norm: vectorNorm(vector),
          handCount: s.handCount,
        }
      })
  }

  setPerHandSamples(samples: PerHandSample[]): void {
    this.perHandSamples = samples
      .filter((s) => s.vector.length === SINGLE_HAND_FEATURE_DIM)
      .map((s) => {
        const vector = Float32Array.from(s.vector)
        return {
          label: s.label,
          vector,
          norm: vectorNorm(vector),
          handCount: 1,
        }
      })
  }

  predictTwoHand(
    query: Float32Array,
    handCount: number,
    minVoteRatio: number,
    maxMeanDistance: number,
  ): KnnPrediction<TwoHandClass> {
    if (this.twoHandSamples.length === 0 || handCount === 0) {
      return {
        label: 'neutral',
        rawBestLabel: 'neutral',
        voteRatio: 1,
        meanDistance: 0,
        confidences: createEmptyConfidences(TWO_HAND_CLASSES, 'neutral'),
      }
    }

    const queryNorm = vectorNorm(query)
    const neighbors: NeighborMatch<TwoHandClass>[] = []

    for (let i = 0; i < this.twoHandSamples.length; i++) {
      const sample = this.twoHandSamples[i]
      if (sample.label !== 'neutral' && sample.handCount !== handCount) {
        continue
      }
      let dist = blendedDistance(query, queryNorm, sample.vector, sample.norm)
      if (sample.label === 'neutral' && sample.handCount !== handCount) {
        dist += 0.45
      }
      const weight = 1 / (dist + WEIGHT_EPSILON)
      this.insertTopK(neighbors, { label: sample.label, distance: dist, weight }, K_NEIGHBORS)
    }

    return this.resolveNeighbors(
      neighbors,
      TWO_HAND_CLASSES,
      'neutral',
      minVoteRatio,
      maxMeanDistance,
    )
  }

  predictPerHand(
    query: Float32Array,
    minVoteRatio: number,
    maxMeanDistance: number,
  ): KnnPrediction<PerHandClass> {
    if (this.perHandSamples.length === 0 || query[SINGLE_HAND_FEATURE_DIM - 1] < 0.5) {
      return {
        label: 'neutral_hand',
        rawBestLabel: 'neutral_hand',
        voteRatio: 1,
        meanDistance: 0,
        confidences: createEmptyConfidences(PER_HAND_CLASSES, 'neutral_hand'),
      }
    }

    const queryNorm = vectorNorm(query)
    const neighbors: NeighborMatch<PerHandClass>[] = []

    for (let i = 0; i < this.perHandSamples.length; i++) {
      const sample = this.perHandSamples[i]
      const dist = blendedDistance(query, queryNorm, sample.vector, sample.norm)
      const weight = 1 / (dist + WEIGHT_EPSILON)
      this.insertTopK(neighbors, { label: sample.label, distance: dist, weight }, K_NEIGHBORS)
    }

    return this.resolveNeighbors(
      neighbors,
      PER_HAND_CLASSES,
      'neutral_hand',
      minVoteRatio,
      maxMeanDistance,
    )
  }

  private insertTopK<TClass extends string>(
    list: NeighborMatch<TClass>[],
    entry: NeighborMatch<TClass>,
    k: number,
  ): void {
    if (list.length < k) {
      list.push(entry)
      list.sort((a, b) => a.distance - b.distance)
      return
    }
    if (entry.distance < list[list.length - 1].distance) {
      list[list.length - 1] = entry
      list.sort((a, b) => a.distance - b.distance)
    }
  }

  private resolveNeighbors<TClass extends string>(
    neighbors: NeighborMatch<TClass>[],
    classes: ReadonlyArray<TClass>,
    neutralLabel: TClass,
    minVoteRatio: number,
    maxMeanDistance: number,
  ): KnnPrediction<TClass> {
    const confidences = {} as Record<TClass, number>
    const weightByClass = {} as Record<TClass, number>
    const distWeightSumByClass = {} as Record<TClass, number>

    for (const cls of classes) {
      confidences[cls] = 0
      weightByClass[cls] = 0
      distWeightSumByClass[cls] = 0
    }

    if (neighbors.length === 0) {
      confidences[neutralLabel] = 1
      return {
        label: neutralLabel,
        rawBestLabel: neutralLabel,
        voteRatio: 1,
        meanDistance: 0,
        confidences,
      }
    }

    let totalWeight = 0
    for (const n of neighbors) {
      totalWeight += n.weight
      weightByClass[n.label] += n.weight
      distWeightSumByClass[n.label] += n.distance * n.weight
    }

    let bestLabel = neutralLabel
    let bestWeight = -1
    for (const cls of classes) {
      const share = totalWeight > 0 ? weightByClass[cls] / totalWeight : 0
      confidences[cls] = share
      if (weightByClass[cls] > bestWeight) {
        bestWeight = weightByClass[cls]
        bestLabel = cls
      }
    }

    const voteRatio = totalWeight > 0 ? bestWeight / totalWeight : 0
    const meanDistance =
      bestWeight > 0 ? distWeightSumByClass[bestLabel] / bestWeight : Number.POSITIVE_INFINITY

    const gatedLabel =
      bestLabel !== neutralLabel &&
      (voteRatio < minVoteRatio || meanDistance > maxMeanDistance)
        ? neutralLabel
        : bestLabel

    return {
      label: gatedLabel,
      rawBestLabel: bestLabel,
      voteRatio,
      meanDistance,
      confidences,
    }
  }
}
