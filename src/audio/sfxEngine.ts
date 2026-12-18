import type { AudioTelemetry } from '../engine/types'

const STORAGE_KEY = 'tenkai-audio-prefs'

export type SfxOverrideKey =
  | 'domain_void'
  | 'domain_shrine'
  | 'purple'
  | 'crows'
  | 'crows_in'

type RealLayerKey =
  | 'real_shatter'
  | 'real_gong'
  | 'real_explosion'
  | 'real_crow'
  | 'real_raven'

const OVERRIDE_PATHS: ReadonlyArray<{ key: SfxOverrideKey; url: string }> = [
  { key: 'domain_void', url: '/sfx/domain_void.mp3' },
  { key: 'domain_shrine', url: '/sfx/domain_shrine.mp3' },
  { key: 'purple', url: '/sfx/purple.mp3' },
  { key: 'crows', url: '/sfx/crows.mp3' },
  { key: 'crows_in', url: '/sfx/crows_in.mp3' },
]

const REAL_LAYER_PATHS: ReadonlyArray<{ key: RealLayerKey; url: string }> = [
  { key: 'real_shatter', url: '/sfx/real_shatter.ogg' },
  { key: 'real_gong', url: '/sfx/real_gong.ogg' },
  { key: 'real_explosion', url: '/sfx/real_explosion.ogg' },
  { key: 'real_crow', url: '/sfx/real_crow.ogg' },
  { key: 'real_raven', url: '/sfx/real_raven.ogg' },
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

function makeSaturationCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 1024
  const buffer = new ArrayBuffer(samples * 4)
  const curve = new Float32Array(buffer)
  const deg = Math.PI / 180
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x))
  }
  return curve
}

function findActiveOffsetSec(buffer: AudioBuffer, threshold = 0.08): number {
  const ch = buffer.getChannelData(0)
  for (let i = 0; i < ch.length; i++) {
    if (Math.abs(ch[i]) >= threshold) {
      return Math.max(0, i / buffer.sampleRate - 0.025)
    }
  }
  return 0
}

export class SfxEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private reverbNode: ConvolverNode | null = null
  private reverbSend: GainNode | null = null
  private noiseBuffer: AudioBuffer | null = null
  private saturator: WaveShaperNode | null = null

  private readonly rawOverrideBytes = new Map<SfxOverrideKey, ArrayBuffer>()
  private readonly decodedOverrides = new Map<SfxOverrideKey, AudioBuffer>()

  private readonly rawRealBytes = new Map<RealLayerKey, ArrayBuffer>()
  private readonly decodedRealLayers = new Map<RealLayerKey, AudioBuffer>()
  private readonly realOffsets = new Map<RealLayerKey, number>()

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
    void this.probeRealLayers()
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
        compressor.threshold.value = -10
        compressor.knee.value = 12
        compressor.ratio.value = 6
        compressor.attack.value = 0.003
        compressor.release.value = 0.2

        this.masterGain = this.ctx.createGain()
        this.masterGain.gain.value = this.muted ? 0 : this.volume
        this.masterGain.connect(compressor)
        compressor.connect(this.ctx.destination)

        this.reverbNode = this.ctx.createConvolver()
        this.reverbNode.buffer = this.createImpulseResponse(this.ctx, 1.85, 2.8)
        this.reverbSend = this.ctx.createGain()
        this.reverbSend.gain.value = 0.42
        this.reverbSend.connect(this.reverbNode)
        this.reverbNode.connect(this.masterGain)

        this.saturator = this.ctx.createWaveShaper()
        this.saturator.curve = makeSaturationCurve(18)
        this.saturator.oversample = '2x'
        this.saturator.connect(this.masterGain)

        this.noiseBuffer = this.createNoiseBuffer(this.ctx)
      }

      if (this.ctx.state === 'suspended') {
        await this.ctx.resume()
      }

      if (this.ctx.state === 'running') {
        this.unlocked = true
        await this.decodePendingBuffers()
      }
    } catch {
      return
    }
  }

  private createImpulseResponse(
    ctx: AudioContext,
    durationSec: number,
    decay: number,
  ): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec)
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch)
      let lp = 0
      for (let i = 0; i < length; i++) {
        const t = i / length
        const env = Math.pow(1 - t, decay)
        const white = Math.random() * 2 - 1
        lp = lp * 0.68 + white * 0.32
        data[i] = lp * env
      }
    }
    return impulse
  }

  private async probeAllOverrides(): Promise<void> {
    await Promise.all(
      OVERRIDE_PATHS.map(async (entry) => {
        try {
          const head = await fetch(entry.url, { method: 'HEAD' })
          if (!head.ok || this.disposed) return
          const contentType = (head.headers.get('content-type') ?? '').toLowerCase()
          if (!contentType.startsWith('audio/')) return
          const res = await fetch(entry.url)
          if (!res.ok || this.disposed) return
          const resType = (res.headers.get('content-type') ?? '').toLowerCase()
          if (!resType.startsWith('audio/')) return
          const bytes = await res.arrayBuffer()
          if (this.disposed) return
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

  private async probeRealLayers(): Promise<void> {
    await Promise.all(
      REAL_LAYER_PATHS.map(async (entry) => {
        try {
          const res = await fetch(entry.url)
          if (!res.ok || this.disposed) return
          const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
          if (!contentType.startsWith('audio/') && !contentType.includes('ogg')) return
          const bytes = await res.arrayBuffer()
          if (this.disposed) return
          this.rawRealBytes.set(entry.key, bytes)
          if (this.ctx && this.unlocked) {
            await this.decodeRealLayer(entry.key, bytes)
          }
        } catch {
          return
        }
      }),
    )
  }

  private async decodePendingBuffers(): Promise<void> {
    for (const [key, bytes] of this.rawOverrideBytes.entries()) {
      if (!this.decodedOverrides.has(key)) {
        await this.decodeOverride(key, bytes)
      }
    }
    for (const [key, bytes] of this.rawRealBytes.entries()) {
      if (!this.decodedRealLayers.has(key)) {
        await this.decodeRealLayer(key, bytes)
      }
    }
  }

  private async decodeOverride(key: SfxOverrideKey, bytes: ArrayBuffer): Promise<void> {
    if (!this.ctx || this.disposed) return
    try {
      const decoded = await this.ctx.decodeAudioData(bytes.slice(0))
      if (!this.disposed) {
        this.decodedOverrides.set(key, decoded)
      }
    } catch {
      this.rawOverrideBytes.delete(key)
    }
  }

  private async decodeRealLayer(key: RealLayerKey, bytes: ArrayBuffer): Promise<void> {
    if (!this.ctx || this.disposed) return
    try {
      const decoded = await this.ctx.decodeAudioData(bytes.slice(0))
      if (!this.disposed) {
        this.decodedRealLayers.set(key, decoded)
        this.realOffsets.set(key, findActiveOffsetSec(decoded))
      }
    } catch {
      this.rawRealBytes.delete(key)
    }
  }

  private syncMasterGain(): void {
    if (!this.ctx || !this.masterGain) return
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
    if (!this.ctx || !this.masterGain || !this.unlocked) return false
    const buf = this.decodedOverrides.get(key)
    if (!buf) return false
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    const gain = this.ctx.createGain()
    gain.gain.value = playbackGain
    src.connect(gain)
    gain.connect(this.masterGain)
    src.start()
    return true
  }

  private playRealLayer(
    key: RealLayerKey,
    options: {
      delaySec?: number
      durationSec?: number
      gainValue?: number
      playbackRate?: number
      pan?: number
      wetAmount?: number
    } = {},
  ): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    const buf = this.decodedRealLayers.get(key)
    if (!buf) return

    const ctx = this.ctx
    const startAt = ctx.currentTime + (options.delaySec ?? 0)
    const offset = this.realOffsets.get(key) ?? 0
    const avail = Math.max(0.05, buf.duration - offset)
    const dur = Math.min(avail, options.durationSec ?? avail)
    const peakGain = options.gainValue ?? 0.8

    const src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = options.playbackRate ?? 1

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.001, startAt)
    gain.gain.linearRampToValueAtTime(peakGain, startAt + 0.015)
    if (dur > 0.14) {
      gain.gain.setValueAtTime(peakGain, startAt + dur - 0.12)
    }
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + dur)

    const panner = ctx.createStereoPanner()
    panner.pan.value = options.pan ?? 0

    src.connect(gain)
    gain.connect(panner)
    this.routeWetDry(panner, options.wetAmount ?? 0.55)
    src.start(startAt, offset, dur)
  }

  private routeWetDry(node: AudioNode, wetAmount = 0.5): void {
    if (!this.masterGain) return
    node.connect(this.masterGain)
    if (this.reverbSend && wetAmount > 0) {
      const wet = this.ctx!.createGain()
      wet.gain.value = wetAmount
      node.connect(wet)
      wet.connect(this.reverbSend)
    }
  }

  playDomainVoid(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    if (this.tryPlayOverride('domain_void', 0.95)) return

    const ctx = this.ctx
    const now = ctx.currentTime

    this.playRealLayer('real_shatter', {
      gainValue: 0.72,
      playbackRate: 0.78,
      wetAmount: 0.85,
    })

    const sub = ctx.createOscillator()
    const subGain = ctx.createGain()
    sub.type = 'sine'
    sub.frequency.setValueAtTime(118, now)
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.95)
    subGain.gain.setValueAtTime(0.001, now)
    subGain.gain.linearRampToValueAtTime(0.75, now + 0.015)
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.55)
    sub.connect(subGain)
    if (this.saturator) subGain.connect(this.saturator)
    else subGain.connect(this.masterGain)
    sub.start(now)
    sub.stop(now + 1.6)

    const chord = [55, 82.41, 110, 164.81]
    for (let i = 0; i < chord.length; i++) {
      const osc = ctx.createOscillator()
      const lp = ctx.createBiquadFilter()
      const g = ctx.createGain()
      osc.type = i % 2 === 0 ? 'triangle' : 'sawtooth'
      osc.frequency.setValueAtTime(chord[i], now)
      lp.type = 'lowpass'
      lp.frequency.setValueAtTime(420, now)
      lp.frequency.exponentialRampToValueAtTime(140, now + 1.8)
      g.gain.setValueAtTime(0.001, now)
      g.gain.linearRampToValueAtTime(0.085, now + 0.14)
      g.gain.exponentialRampToValueAtTime(0.0008, now + 1.85)
      osc.connect(lp)
      lp.connect(g)
      this.routeWetDry(g, 0.85)
      osc.start(now)
      osc.stop(now + 1.9)
    }

    if (this.noiseBuffer) {
      const air = ctx.createBufferSource()
      air.buffer = this.noiseBuffer
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.Q.value = 1.6
      bp.frequency.setValueAtTime(2400, now)
      bp.frequency.exponentialRampToValueAtTime(240, now + 1.45)
      const nGain = ctx.createGain()
      nGain.gain.setValueAtTime(0.001, now)
      nGain.gain.linearRampToValueAtTime(0.22, now + 0.04)
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.5)
      air.connect(bp)
      bp.connect(nGain)
      this.routeWetDry(nGain, 0.75)
      air.start(now)
      air.stop(now + 1.55)
    }
  }

  playDomainShrine(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    if (this.tryPlayOverride('domain_shrine', 0.95)) return

    const ctx = this.ctx
    const now = ctx.currentTime

    this.playRealLayer('real_gong', {
      gainValue: 0.95,
      playbackRate: 0.86,
      wetAmount: 0.8,
    })

    const taiko = ctx.createOscillator()
    const taikoGain = ctx.createGain()
    taiko.type = 'sine'
    taiko.frequency.setValueAtTime(148, now)
    taiko.frequency.exponentialRampToValueAtTime(42, now + 0.14)
    taikoGain.gain.setValueAtTime(0.001, now)
    taikoGain.gain.linearRampToValueAtTime(0.85, now + 0.008)
    taikoGain.gain.exponentialRampToValueAtTime(0.001, now + 0.95)
    taiko.connect(taikoGain)
    if (this.saturator) taikoGain.connect(this.saturator)
    this.routeWetDry(taikoGain, 0.65)
    taiko.start(now)
    taiko.stop(now + 1.0)

    if (this.noiseBuffer) {
      const slash = ctx.createBufferSource()
      slash.buffer = this.noiseBuffer
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.Q.value = 2.8
      bp.frequency.setValueAtTime(4800, now + 0.05)
      bp.frequency.exponentialRampToValueAtTime(750, now + 0.24)
      const sGain = ctx.createGain()
      sGain.gain.setValueAtTime(0.001, now + 0.05)
      sGain.gain.linearRampToValueAtTime(0.3, now + 0.07)
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
      slash.connect(bp)
      bp.connect(sGain)
      this.routeWetDry(sGain, 0.65)
      slash.start(now + 0.05)
      slash.stop(now + 0.3)
    }
  }

  setBlueHum(active: boolean): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    if (!this.blueHum) {
      if (!active) return
      this.blueHum = this.createOrbHum('blue')
    }
    this.rampHum(this.blueHum, active, 0.13)
  }

  setRedHum(active: boolean): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    if (!this.redHum) {
      if (!active) return
      this.redHum = this.createOrbHum('red')
    }
    this.rampHum(this.redHum, active, 0.15)
  }

  private createOrbHum(kind: 'blue' | 'red'): HumNodes {
    const ctx = this.ctx!
    const master = this.masterGain!

    const modGain = ctx.createGain()
    modGain.gain.value = 1.0

    const outGain = ctx.createGain()
    outGain.gain.value = 0

    const oscA = ctx.createOscillator()
    const oscB = ctx.createOscillator()
    const lfo = ctx.createOscillator()
    const lfoGain = ctx.createGain()
    const filter = ctx.createBiquadFilter()

    if (kind === 'blue') {
      oscA.type = 'sine'
      oscA.frequency.value = 240
      oscB.type = 'triangle'
      oscB.frequency.value = 482
      lfo.frequency.value = 4.2
      lfoGain.gain.value = 0.22
      filter.type = 'bandpass'
      filter.frequency.value = 460
      filter.Q.value = 1.4
    } else {
      oscA.type = 'triangle'
      oscA.frequency.value = 98
      oscB.type = 'sine'
      oscB.frequency.value = 147
      lfo.frequency.value = 5.5
      lfoGain.gain.value = 0.22
      filter.type = 'lowpass'
      filter.frequency.value = 260
      filter.Q.value = 1.8
    }

    oscA.connect(filter)
    oscB.connect(filter)
    filter.connect(modGain)
    lfo.connect(lfoGain)
    lfoGain.connect(modGain.gain)
    modGain.connect(outGain)
    outGain.connect(master)

    oscA.start()
    oscB.start()
    lfo.start()

    return {
      gainNode: outGain,
      active: false,
      stop: (immediate = false) => {
        try {
          if (immediate) outGain.gain.setValueAtTime(0, ctx.currentTime)
          oscA.stop()
          oscB.stop()
          lfo.stop()
          modGain.disconnect()
          outGain.disconnect()
        } catch {
          return
        }
      },
    }
  }

  private rampHum(hum: HumNodes, active: boolean, peakGain: number): void {
    if (!this.ctx || hum.active === active) return
    hum.active = active
    const now = this.ctx.currentTime
    const target = active ? peakGain : 0
    hum.gainNode.gain.cancelScheduledValues(now)
    hum.gainNode.gain.setValueAtTime(hum.gainNode.gain.value, now)
    hum.gainNode.gain.linearRampToValueAtTime(target, now + 0.04)
  }

  playHollowPurpleConverge(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    if (this.tryPlayOverride('purple', 0.95)) return

    const ctx = this.ctx
    const now = ctx.currentTime

    const riseA = ctx.createOscillator()
    const riseB = ctx.createOscillator()
    const riseGain = ctx.createGain()
    riseA.type = 'triangle'
    riseB.type = 'sine'
    riseA.frequency.setValueAtTime(180, now)
    riseA.frequency.exponentialRampToValueAtTime(860, now + 0.74)
    riseB.frequency.setValueAtTime(270, now)
    riseB.frequency.exponentialRampToValueAtTime(1290, now + 0.74)
    riseGain.gain.setValueAtTime(0.001, now)
    riseGain.gain.linearRampToValueAtTime(0.22, now + 0.68)
    riseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.78)
    riseA.connect(riseGain)
    riseB.connect(riseGain)
    this.routeWetDry(riseGain, 0.75)
    riseA.start(now)
    riseB.start(now)
    riseA.stop(now + 0.8)
    riseB.stop(now + 0.8)
  }

  playHollowPurpleSnap(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    const ctx = this.ctx
    const now = ctx.currentTime

    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(680, now)
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.16)
    g.gain.setValueAtTime(0.001, now)
    g.gain.linearRampToValueAtTime(0.35, now + 0.008)
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18)
    osc.connect(g)
    this.routeWetDry(g, 0.7)
    osc.start(now)
    osc.stop(now + 0.2)
  }

  playHollowPurpleBlast(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    if (this.decodedOverrides.has('purple')) return

    const ctx = this.ctx
    const now = ctx.currentTime

    this.playRealLayer('real_explosion', {
      gainValue: 1.0,
      playbackRate: 0.74,
      wetAmount: 0.85,
    })

    const boom = ctx.createOscillator()
    const boomGain = ctx.createGain()
    boom.type = 'sine'
    boom.frequency.setValueAtTime(140, now)
    boom.frequency.exponentialRampToValueAtTime(22, now + 1.35)
    boomGain.gain.setValueAtTime(0.001, now)
    boomGain.gain.linearRampToValueAtTime(0.85, now + 0.01)
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 1.55)
    boom.connect(boomGain)
    if (this.saturator) boomGain.connect(this.saturator)
    else boomGain.connect(this.masterGain)
    boom.start(now)
    boom.stop(now + 1.6)

    if (this.noiseBuffer) {
      const plasma = ctx.createBufferSource()
      plasma.buffer = this.noiseBuffer
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.Q.value = 1.9
      bp.frequency.setValueAtTime(3400, now + 0.04)
      bp.frequency.exponentialRampToValueAtTime(320, now + 1.15)
      const pGain = ctx.createGain()
      pGain.gain.setValueAtTime(0.3, now + 0.04)
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 1.25)
      plasma.connect(bp)
      bp.connect(pGain)
      this.routeWetDry(pGain, 0.9)
      plasma.start(now + 0.04)
      plasma.stop(now + 1.3)
    }
  }

  playCrows(direction: 'out' | 'in'): void {
    if (!this.ctx || !this.masterGain || !this.unlocked) return
    const overrideKey: SfxOverrideKey =
      direction === 'in' && this.decodedOverrides.has('crows_in')
        ? 'crows_in'
        : 'crows'
    if (this.tryPlayOverride(overrideKey, 0.95)) return

    const ctx = this.ctx
    const now = ctx.currentTime

    this.playRealLayer('real_crow', {
      delaySec: 0.02,
      durationSec: 1.05,
      gainValue: 0.95,
      playbackRate: direction === 'out' ? 1.02 : 0.94,
      pan: -0.35,
      wetAmount: 0.65,
    })
    this.playRealLayer('real_raven', {
      delaySec: 0.14,
      durationSec: 1.1,
      gainValue: 0.78,
      playbackRate: direction === 'out' ? 1.08 : 0.98,
      pan: 0.42,
      wetAmount: 0.7,
    })

    if (this.noiseBuffer) {
      const flapOffsets = [0, 0.05, 0.105, 0.165, 0.23, 0.3, 0.37]
      for (let i = 0; i < flapOffsets.length; i++) {
        const start = now + flapOffsets[i]
        const src = ctx.createBufferSource()
        src.buffer = this.noiseBuffer
        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.Q.value = 1.6
        const baseFreq = direction === 'out' ? 520 + i * 110 : 1180 - i * 105
        bp.frequency.setValueAtTime(baseFreq, start)
        bp.frequency.exponentialRampToValueAtTime(
          direction === 'out' ? baseFreq * 1.4 : baseFreq * 0.65,
          start + 0.13,
        )
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.001, start)
        g.gain.linearRampToValueAtTime(0.24, start + 0.025)
        g.gain.exponentialRampToValueAtTime(0.001, start + 0.15)
        const panner = ctx.createStereoPanner()
        panner.pan.value = ((i % 3) - 1) * 0.65
        src.connect(bp)
        bp.connect(g)
        g.connect(panner)
        this.routeWetDry(panner, 0.65)
        src.start(start)
        src.stop(start + 0.17)
      }
    }
  }

  stopAllLoops(): void {
    if (this.blueHum) this.rampHum(this.blueHum, false, 0)
    if (this.redHum) this.rampHum(this.redHum, false, 0)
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
