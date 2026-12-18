import type {
  GestureTunerConfig,
  PerHandClass,
  PerHandSample,
  TwoHandClass,
  TwoHandSample,
} from '../engine/types'
import { SINGLE_HAND_FEATURE_DIM, TWO_HAND_FEATURE_DIM } from '../math/handFeatures'
import { PER_HAND_CLASSES, TWO_HAND_CLASSES } from './knnClassifier'
import { DEFAULT_TUNER_CONFIG } from './stateMachine'

const DB_NAME = 'tenkai-gestures'
const DB_VERSION = 1
const STORE_NAME = 'gesture_data'
const BANK_KEY = 'banks'
const CONFIG_KEY = 'config_v4'

export interface GestureBankPayload {
  version: 2
  twoHandSamples: TwoHandSample[]
  perHandSamples: PerHandSample[]
  config?: Partial<GestureTunerConfig>
}

export interface LoadedGestureStore {
  twoHandSamples: TwoHandSample[]
  perHandSamples: PerHandSample[]
  config: GestureTunerConfig
}

const VALID_TWO_HAND_SET = new Set<string>(TWO_HAND_CLASSES)
const VALID_PER_HAND_SET = new Set<string>(PER_HAND_CLASSES)

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'))
  })
}

function readKey<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const req = store.get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => reject(req.error ?? new Error(`Failed to read key ${key}.`))
  })
}

function writeKey(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const req = store.put(value, key)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error ?? new Error(`Failed to write key ${key}.`))
  })
}

function sanitizeTwoHandSamples(raw: unknown): TwoHandSample[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: TwoHandSample[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.label !== 'string' || !VALID_TWO_HAND_SET.has(rec.label)) continue
    if (!Array.isArray(rec.vector) || rec.vector.length !== TWO_HAND_FEATURE_DIM) continue
    const vector = rec.vector.map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0))
    const handCount =
      typeof rec.handCount === 'number' && Number.isFinite(rec.handCount)
        ? Math.max(0, Math.min(2, Math.round(rec.handCount)))
        : Math.round(vector[71]) + Math.round(vector[143])
    result.push({
      label: rec.label as TwoHandClass,
      vector,
      handCount,
    })
  }
  return result
}

function sanitizePerHandSamples(raw: unknown): PerHandSample[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const result: PerHandSample[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.label !== 'string' || !VALID_PER_HAND_SET.has(rec.label)) continue
    if (!Array.isArray(rec.vector) || rec.vector.length !== SINGLE_HAND_FEATURE_DIM) continue
    const vector = rec.vector.map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0))
    result.push({
      label: rec.label as PerHandClass,
      vector,
    })
  }
  return result
}

function sanitizeConfig(raw: unknown): GestureTunerConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_TUNER_CONFIG }
  }
  const rec = raw as Record<string, unknown>
  return {
    holdMs:
      typeof rec.holdMs === 'number' && Number.isFinite(rec.holdMs)
        ? Math.max(50, Math.min(1500, rec.holdMs))
        : DEFAULT_TUNER_CONFIG.holdMs,
    graceMs:
      typeof rec.graceMs === 'number' && Number.isFinite(rec.graceMs)
        ? Math.max(0, Math.min(500, rec.graceMs))
        : DEFAULT_TUNER_CONFIG.graceMs,
    cooldownMs:
      typeof rec.cooldownMs === 'number' && Number.isFinite(rec.cooldownMs)
        ? Math.max(100, Math.min(5000, rec.cooldownMs))
        : DEFAULT_TUNER_CONFIG.cooldownMs,
    minVoteRatio:
      typeof rec.minVoteRatio === 'number' && Number.isFinite(rec.minVoteRatio)
        ? Math.max(0.4, Math.min(0.98, rec.minVoteRatio))
        : DEFAULT_TUNER_CONFIG.minVoteRatio,
    maxMeanDistance:
      typeof rec.maxMeanDistance === 'number' && Number.isFinite(rec.maxMeanDistance)
        ? Math.max(0.1, Math.min(2.0, rec.maxMeanDistance))
        : DEFAULT_TUNER_CONFIG.maxMeanDistance,
    mergeRadius:
      typeof rec.mergeRadius === 'number' && Number.isFinite(rec.mergeRadius)
        ? Math.max(0.05, Math.min(0.45, rec.mergeRadius))
        : DEFAULT_TUNER_CONFIG.mergeRadius,
    sealStepWindowMs:
      typeof rec.sealStepWindowMs === 'number' && Number.isFinite(rec.sealStepWindowMs)
        ? Math.max(500, Math.min(5000, rec.sealStepWindowMs))
        : DEFAULT_TUNER_CONFIG.sealStepWindowMs,
    twoSealMode:
      typeof rec.twoSealMode === 'boolean' ? rec.twoSealMode : DEFAULT_TUNER_CONFIG.twoSealMode,
  }
}

export function parseAndValidateGesturesJson(text: string): GestureBankPayload {
  const parsed = JSON.parse(text) as unknown
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid gestures.json root object.')
  }
  const rec = parsed as Record<string, unknown>
  const twoHandSamples = sanitizeTwoHandSamples(rec.twoHandSamples)
  const perHandSamples = sanitizePerHandSamples(rec.perHandSamples)

  if (
    twoHandSamples.length === 0 &&
    perHandSamples.length === 0 &&
    !Array.isArray(rec.twoHandSamples) &&
    !Array.isArray(rec.perHandSamples)
  ) {
    throw new Error('gestures.json must contain twoHandSamples or perHandSamples arrays.')
  }

  return {
    version: 2,
    twoHandSamples,
    perHandSamples,
    config: rec.config ? sanitizeConfig(rec.config) : undefined,
  }
}

async function tryFetchPublicGestures(): Promise<GestureBankPayload | null> {
  try {
    const response = await fetch('/gestures.json', { cache: 'no-store' })
    if (!response.ok) {
      return null
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.toLowerCase().includes('application/json')) {
      return null
    }
    const text = await response.text()
    return parseAndValidateGesturesJson(text)
  } catch {
    return null
  }
}

export async function loadGestureStore(): Promise<LoadedGestureStore> {
  let twoHandSamples: TwoHandSample[] = []
  let perHandSamples: PerHandSample[] = []
  let config: GestureTunerConfig = { ...DEFAULT_TUNER_CONFIG }

  try {
    const db = await openDatabase()
    try {
      const savedBanks = await readKey<{
        twoHandSamples?: unknown
        perHandSamples?: unknown
      }>(db, BANK_KEY)
      const savedConfig = await readKey<unknown>(db, CONFIG_KEY)

      if (savedBanks) {
        twoHandSamples = sanitizeTwoHandSamples(savedBanks.twoHandSamples)
        perHandSamples = sanitizePerHandSamples(savedBanks.perHandSamples)
      }
      if (savedConfig) {
        config = sanitizeConfig(savedConfig)
      }
    } finally {
      db.close()
    }
  } catch {
    twoHandSamples = []
    perHandSamples = []
  }

  if (twoHandSamples.length === 0 && perHandSamples.length === 0) {
    const remote = await tryFetchPublicGestures()
    if (remote) {
      twoHandSamples = remote.twoHandSamples
      perHandSamples = remote.perHandSamples
      if (remote.config) {
        config = sanitizeConfig(remote.config)
      }
      await saveBanksToStore(twoHandSamples, perHandSamples)
      await saveConfigToStore(config)
    }
  }

  return { twoHandSamples, perHandSamples, config }
}

export async function saveBanksToStore(
  twoHandSamples: TwoHandSample[],
  perHandSamples: PerHandSample[],
): Promise<void> {
  try {
    const db = await openDatabase()
    try {
      await writeKey(db, BANK_KEY, { twoHandSamples, perHandSamples })
    } finally {
      db.close()
    }
  } catch {
    return
  }
}

export async function saveConfigToStore(config: GestureTunerConfig): Promise<void> {
  try {
    const db = await openDatabase()
    try {
      await writeKey(db, CONFIG_KEY, config)
    } finally {
      db.close()
    }
  } catch {
    return
  }
}

export function exportGesturesJson(
  twoHandSamples: TwoHandSample[],
  perHandSamples: PerHandSample[],
  config: GestureTunerConfig,
): void {
  const payload: GestureBankPayload = {
    version: 2,
    twoHandSamples,
    perHandSamples,
    config,
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'gestures.json'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}
