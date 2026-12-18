import type { AudioTelemetry } from '../engine/types'

const STORAGE_KEY = 'tenkai-audio-prefs'

type SfxOverrideKey = 'domain_void' | 'domain_shrine' | 'purple' | 'crows' | 'crows_in'

const OVERRIDE_PATHS: ReadonlyArray<{ key: SfxOverrideKey; url: string }> = [
  { key: 'domain_void', url: '/sfx/domain_void.mp3' },
  { key: 'domain_shrine', url: '/sfx/domain_shrine.mp3' },
  { key: 'purple', url: '/sfx/purple.mp3' },
  { key: 'crows', url: '/sfx/crows.mp3' },
  { key: 'crows_in', url: '/sfx/crows_in.mp3' },
]

interface StoredAudioPrefs {
  muted: boolean
  volume: number
}

interface HumNodes {
  stop: (immediate?: boolean) => void
  gainNode: GainNode
  active: boolean
}

function readAudioPrefs(): StoredAudioPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAudioPrefs>
      return {
        muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
        volume:
          typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
            ? Math.max(0, Math.min(1, parsed.volume))
            : 0.75,
      }
    }
  } catch {
    return { muted: false, volume: 0.75 }
  }
  return { muted: false, volume: 0.75 }
}

function writeAudioPrefs(prefs: StoredAudioPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    return
  }
}

export class SfxEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null

  private readonly rawOverrideBytes = new Map<SfxOverrideKey, ArrayBuffer>()
  private readonly decodedOverrides = new Map<SfxOverrideKey, AudioBuffer>()

  private blueHum: HumNodes | null = null
  private redHum: HumNodes | null = null

  private muted: boolean
  private volume: number
  private unlocked = false
  private disposed = false

  private readonly handleUserGesture = (): void => {
    void this.unlock()
  }

  constructor(queryAudioParam: string | null) {
    const prefs = readAudioPrefs()
    this.volume = prefs.volume
    if (queryAudioParam === '0') {
      this.muted = true
    } else if (queryAudioParam === '1') {
      this.muted = false
    } else {
      this.muted = prefs.muted
    }

    window.addEventListener('pointerdown', this.handleUserGesture, { passive: true })
    window.addEventListener('keydown', this.handleUserGesture, { passive: true })

    void this.probeAllOverrides()
  }

  getState(): AudioTelemetry {
    return {
      unlocked: this.unlocked,
      muted: this.muted,
      volume: this.volume,
      overrideCount: this.rawOverrideBytes.size,
    }
  }

  setMuted(muted: boolean): AudioTelemetry {
    this.muted = muted
    writeAudioPrefs({ muted: this.muted, volume: this.volume })
    this.syncMasterGain()
    return this.getState()
  }

  toggleMute(): AudioTelemetry {
    return this.setMuted(!this.muted)
  }

  setVolume(volume: number): AudioTelemetry {
    this.volume = Math.max(0, Math.min(1, volume))
    writeAudioPrefs({ muted: this.muted, volume: this.volume })
    this.syncMasterGain()
    return this.getState()
  }

  async unlock(): Promise<void> {
    if (this.disposed) {
      return
    }
    try {
      if (!this.ctx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext
        if (!AudioCtor) {
          return
        }
        this.ctx = new AudioCtor()
        const compressor = this.ctx.createDynamicsCompressor()
        compressor.threshold.value = -12
        compressor.ratio.value = 4
        this.masterGain = this.ctx.createGain()
        this.masterGain.gain.value = this.muted ? 0 : this.volume
        this.masterGain.connect(compressor)
        compressor.connect(this.ctx.destination)
        this.noiseBuffer = this.createNoiseBuffer(this.ctx)
      }

      if (this.ctx.state === 'suspended') {
        await this.ctx.resume()
      }

      if (this.ctx.state === 'running') {
        this.unlocked = true
        await this.decodePendingOverrides()
      }
    } catch {
      return
    }
  }

  private async probeAllOverrides(): Promise<void> {
    await Promise.all(
      OVERRIDE_PATHS.map(async (entry) => {
        try {
          const head = await fetch(entry.url, { method: 'HEAD' })
          if (!head.ok || this.disposed) {
            return
          }
          const contentType = (head.headers.get('content-type') ?? '').toLowerCase()
          if (!contentType.startsWith('audio/')) {
            return
          }
          const res = await fetch(entry.url)
          if (!res.ok || this.disposed) {
            return
          }
          const resType = (res.headers.get('content-type') ?? '').toLowerCase()
          if (!resType.startsWith('audio/')) {
            return
          }
          const bytes = await res.arrayBuffer()
          if (this.disposed) {
            return
          }
          this.rawOverrideBytes.set(entry.key, bytes)
          if (this.ctx && this.unlocked) {
            await this.decodeOverride(entry.key, bytes)
          }
        } catch {
          return
        }
      }),
    )
  }

  private async decodePendingOverrides(): Promise<void> {
    for (const [key, bytes] of this.rawOverrideBytes.entries()) {
      if (!this.decodedOverrides.has(key)) {
        await this.decodeOverride(key, bytes)
      }
    }
  }

  private async decodeOverride(key: SfxOverrideKey, bytes: ArrayBuffer): Promise<void> {
    if (!this.ctx || this.disposed) {
      return
    }
    try {
      const copy = bytes.slice(0)
      const decoded = await this.ctx.decodeAudioData(copy)
      if (!this.disposed) {
        this.decodedOverrides.set(key, decoded)
      }
    } catch {
      this.rawOverrideBytes.delete(key)
    }
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) {
      return
    }
    const now = this.ctx.currentTime
    const target = this.muted ? 0 : this.volume
    this.masterGain.gain.cancelScheduledValues(now)
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now)
    this.masterGain.gain.linearRampToValueAtTime(target, now + 0.03)
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 2
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1
    }
    return buffer
  }

  private tryPlayOverride(key: SfxOverrideKey, playbackGain = 1): boolean {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return false
    }
    const buf = this.decodedOverrides.get(key)
    if (!buf) {
      return false
    }
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    const gain = this.ctx.createGain()
    gain.gain.value = playbackGain
    src.connect(gain)
    gain.connect(this.masterGain)
    src.start()
    return true
  }

  playDomainVoid(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return
    }
    if (this.tryPlayOverride('domain_void', 0.9)) {
      return
    }

    const ctx = this.ctx
    const now = ctx.currentTime

    const sub = ctx.createOscillator()
    const subGain = ctx.createGain()
    sub.type = 'sine'
    sub.frequency.setValueAtTime(95, now)
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.85)
    subGain.gain.setValueAtTime(0.001, now)
    subGain.gain.linearRampToValueAtTime(0.55, now + 0.03)
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.25)
    sub.connect(subGain)
    subGain.connect(this.masterGain)
    sub.start(now)
    sub.stop(now + 1.3)

    const ringFreqs = [520, 835, 1290]
    for (let i = 0; i < ringFreqs.length; i++) {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(ringFreqs[i], now)
      osc.frequency.exponentialRampToValueAtTime(ringFreqs[i] * 0.96, now + 1.35)
      g.gain.setValueAtTime(0.001, now)
      g.gain.linearRampToValueAtTime(0.11 / (i + 1), now + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0005, now + 1.4)
      osc.connect(g)
      g.connect(this.masterGain)
      osc.start(now)
      osc.stop(now + 1.45)
    }

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource()
      noise.buffer = this.noiseBuffer
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.Q.value = 1.8
      filter.frequency.setValueAtTime(1800, now)
      filter.frequency.exponentialRampToValueAtTime(280, now + 1.1)
      const nGain = ctx.createGain()
      nGain.gain.setValueAtTime(0.001, now)
      nGain.gain.linearRampToValueAtTime(0.18, now + 0.05)
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.15)
      noise.connect(filter)
      filter.connect(nGain)
      nGain.connect(this.masterGain)
      noise.start(now)
      noise.stop(now + 1.2)
    }
  }

  playDomainShrine(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return
    }
    if (this.tryPlayOverride('domain_shrine', 0.9)) {
      return
    }

    const ctx = this.ctx
    const now = ctx.currentTime

    const rumble = ctx.createOscillator()
    const rumbleFilter = ctx.createBiquadFilter()
    const rumbleGain = ctx.createGain()
    rumble.type = 'sawtooth'
    rumble.frequency.setValueAtTime(62, now)
    rumble.frequency.exponentialRampToValueAtTime(38, now + 1.2)
    rumbleFilter.type = 'lowpass'
    rumbleFilter.frequency.setValueAtTime(220, now)
    rumbleGain.gain.setValueAtTime(0.001, now)
    rumbleGain.gain.linearRampToValueAtTime(0.35, now + 0.04)
    rumbleGain.gain.exponentialRampToValueAtTime(0.001, now + 1.35)
    rumble.connect(rumbleFilter)
    rumbleFilter.connect(rumbleGain)
    rumbleGain.connect(this.masterGain)
    rumble.start(now)
    rumble.stop(now + 1.4)

    const bellFreqs = [196, 294, 441]
    for (let i = 0; i < bellFreqs.length; i++) {
      const bell = ctx.createOscillator()
      const bGain = ctx.createGain()
      bell.type = 'triangle'
      bell.frequency.setValueAtTime(bellFreqs[i], now)
      bGain.gain.setValueAtTime(0.001, now)
      bGain.gain.linearRampToValueAtTime(0.16 / (i + 1), now + 0.015)
      bGain.gain.exponentialRampToValueAtTime(0.0008, now + 1.5)
      bell.connect(bGain)
      bGain.connect(this.masterGain)
      bell.start(now)
      bell.stop(now + 1.55)
    }

    if (this.noiseBuffer) {
      const crackle = ctx.createBufferSource()
      crackle.buffer = this.noiseBuffer
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.setValueAtTime(2100, now)
      const cGain = ctx.createGain()
      cGain.gain.setValueAtTime(0.001, now)
      cGain.gain.linearRampToValueAtTime(0.16, now + 0.02)
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42)
      crackle.connect(hp)
      hp.connect(cGain)
      cGain.connect(this.masterGain)
      crackle.start(now)
      crackle.stop(now + 0.45)
    }
  }

  setBlueHum(active: boolean): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return
    }
    if (!this.blueHum) {
      this.blueHum = this.createOrbHum('blue')
    }
    this.rampHum(this.blueHum, active, 0.14)
  }

  setRedHum(active: boolean): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return
    }
    if (!this.redHum) {
      this.redHum = this.createOrbHum('red')
    }
    this.rampHum(this.redHum, active, 0.16)
  }

  private createOrbHum(kind: 'blue' | 'red'): HumNodes {
    const ctx = this.ctx!
    const master = this.masterGain!

    const outGain = ctx.createGain()
    outGain.gain.value = 0

    const oscA = ctx.createOscillator()
    const oscB = ctx.createOscillator()
    const lfo = ctx.createOscillator()
    const lfoGain = ctx.createGain()
    const filter = ctx.createBiquadFilter()

    if (kind === 'blue') {
      oscA.type = 'sine'
      oscA.frequency.value = 285
      oscB.type = 'triangle'
      oscB.frequency.value = 572
      lfo.frequency.value = 4.5
      lfoGain.gain.value = 0.035
      filter.type = 'bandpass'
      filter.frequency.value = 520
      filter.Q.value = 1.4
    } else {
      oscA.type = 'sawtooth'
      oscA.frequency.value = 112
      oscB.type = 'sine'
      oscB.frequency.value = 168
      lfo.frequency.value = 6.5
      lfoGain.gain.value = 0.045
      filter.type = 'lowpass'
      filter.frequency.value = 380
      filter.Q.value = 2.2
    }

    oscA.connect(filter)
    oscB.connect(filter)
    filter.connect(outGain)
    lfo.connect(lfoGain)
    lfoGain.connect(outGain.gain)
    outGain.connect(master)

    oscA.start()
    oscB.start()
    lfo.start()

    return {
      gainNode: outGain,
      active: false,
      stop: (immediate = false) => {
        try {
          if (immediate) {
            outGain.gain.setValueAtTime(0, ctx.currentTime)
          }
          oscA.stop()
          oscB.stop()
          lfo.stop()
          outGain.disconnect()
        } catch {
          return
        }
      },
    }
  }

  private rampHum(hum: HumNodes, active: boolean, peakGain: number): void {
    if (!this.ctx || hum.active === active) {
      return
    }
    hum.active = active
    const now = this.ctx.currentTime
    const target = active ? peakGain : 0
    hum.gainNode.gain.cancelScheduledValues(now)
    hum.gainNode.gain.setValueAtTime(hum.gainNode.gain.value, now)
    hum.gainNode.gain.linearRampToValueAtTime(target, now + 0.04)
  }

  playHollowPurpleConverge(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return
    }
    if (this.tryPlayOverride('purple', 0.95)) {
      return
    }

    const ctx = this.ctx
    const now = ctx.currentTime

    const rise = ctx.createOscillator()
    const riseGain = ctx.createGain()
    rise.type = 'triangle'
    rise.frequency.setValueAtTime(220, now)
    rise.frequency.exponentialRampToValueAtTime(920, now + 0.35)
    riseGain.gain.setValueAtTime(0.001, now)
    riseGain.gain.linearRampToValueAtTime(0.24, now + 0.32)
    riseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38)
    rise.connect(riseGain)
    riseGain.connect(this.masterGain)
    rise.start(now)
    rise.stop(now + 0.4)
  }

  playHollowPurpleBlast(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return
    }
    if (this.decodedOverrides.has('purple')) {
      return
    }

    const ctx = this.ctx
    const now = ctx.currentTime

    const boom = ctx.createOscillator()
    const boomGain = ctx.createGain()
    boom.type = 'sine'
    boom.frequency.setValueAtTime(125, now)
    boom.frequency.exponentialRampToValueAtTime(26, now + 1.15)
    boomGain.gain.setValueAtTime(0.001, now)
    boomGain.gain.linearRampToValueAtTime(0.62, now + 0.018)
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 1.3)
    boom.connect(boomGain)
    boomGain.connect(this.masterGain)
    boom.start(now)
    boom.stop(now + 1.35)

    const crack = ctx.createOscillator()
    const crackGain = ctx.createGain()
    crack.type = 'sawtooth'
    crack.frequency.setValueAtTime(1450, now)
    crack.frequency.exponentialRampToValueAtTime(180, now + 0.14)
    crackGain.gain.setValueAtTime(0.26, now)
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
    crack.connect(crackGain)
    crackGain.connect(this.masterGain)
    crack.start(now)
    crack.stop(now + 0.18)

    if (this.noiseBuffer) {
      const burst = ctx.createBufferSource()
      burst.buffer = this.noiseBuffer
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.Q.value = 1.4
      bp.frequency.setValueAtTime(2600, now)
      bp.frequency.exponentialRampToValueAtTime(420, now + 0.95)
      const nGain = ctx.createGain()
      nGain.gain.setValueAtTime(0.35, now)
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.0)
      burst.connect(bp)
      bp.connect(nGain)
      nGain.connect(this.masterGain)
      burst.start(now)
      burst.stop(now + 1.05)
    }
  }

  playCrows(direction: 'out' | 'in'): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) {
      return
    }
    const overrideKey: SfxOverrideKey =
      direction === 'in' && this.decodedOverrides.has('crows_in')
        ? 'crows_in'
        : 'crows'
    if (this.tryPlayOverride(overrideKey, 0.9)) {
      return
    }

    const ctx = this.ctx
    const now = ctx.currentTime

    if (this.noiseBuffer) {
      const flapOffsets = [0, 0.055, 0.115, 0.185, 0.26]
      for (let i = 0; i < flapOffsets.length; i++) {
        const start = now + flapOffsets[i]
        const src = ctx.createBufferSource()
        src.buffer = this.noiseBuffer
        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.Q.value = 2.4
        const baseFreq = direction === 'out' ? 680 + i * 140 : 1280 - i * 130
        bp.frequency.setValueAtTime(baseFreq, start)
        bp.frequency.exponentialRampToValueAtTime(
          direction === 'out' ? baseFreq * 1.35 : baseFreq * 0.72,
          start + 0.11,
        )
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.001, start)
        g.gain.linearRampToValueAtTime(0.22, start + 0.025)
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.13)
        src.connect(bp)
        bp.connect(g)
        g.connect(this.masterGain)
        src.start(start)
        src.stop(start + 0.14)
      }
    }

    const cawTimes = direction === 'out' ? [0.05, 0.2] : [0.12, 0.3]
    for (let i = 0; i < cawTimes.length; i++) {
      const start = now + cawTimes[i]
      const osc = ctx.createOscillator()
      const bp = ctx.createBiquadFilter()
      const g = ctx.createGain()
      osc.type = 'sawtooth'
      const f0 = direction === 'out' ? 760 - i * 60 : 620 + i * 70
      osc.frequency.setValueAtTime(f0, start)
      osc.frequency.linearRampToValueAtTime(f0 * 0.72, start + 0.14)
      bp.type = 'bandpass'
      bp.frequency.value = 1150
      bp.Q.value = 3.2
      g.gain.setValueAtTime(0.001, start)
      g.gain.linearRampToValueAtTime(0.11, start + 0.02)
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.16)
      osc.connect(bp)
      bp.connect(g)
      g.connect(this.masterGain)
      osc.start(start)
      osc.stop(start + 0.18)
    }
  }

  stopAllLoops(): void {
    if (this.blueHum) {
      this.rampHum(this.blueHum, false, 0)
    }
    if (this.redHum) {
      this.rampHum(this.redHum, false, 0)
    }
  }

  dispose(): void {
    this.disposed = true
    window.removeEventListener('pointerdown', this.handleUserGesture)
    window.removeEventListener('keydown', this.handleUserGesture)
    if (this.blueHum) {
      this.blueHum.stop(true)
      this.blueHum = null
    }
    if (this.redHum) {
      this.redHum.stop(true)
      this.redHum = null
    }
    if (this.ctx) {
      void this.ctx.close()
      this.ctx = null
    }
  }
}
