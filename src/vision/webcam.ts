import type { CameraCapabilities, CameraLocks } from '../engine/types'

interface ExtendedMediaTrackCapabilities extends MediaTrackCapabilities {
  exposureMode?: string[]
  whiteBalanceMode?: string[]
}

interface ExtendedConstraintSet extends MediaTrackConstraintSet {
  exposureMode?: string
  whiteBalanceMode?: string
}

export class WebcamController {
  readonly video: HTMLVideoElement
  private stream: MediaStream | null = null
  private videoTrack: MediaStreamTrack | null = null
  private _mirrored = true
  private _ready = false
  private _resolution = '0x0'
  private _locks: CameraLocks = {
    exposureLocked: false,
    whiteBalanceLocked: false,
  }
  private _capabilities: CameraCapabilities = {
    exposureSupported: false,
    whiteBalanceSupported: false,
  }

  constructor() {
    this.video = document.createElement('video')
    this.video.playsInline = true
    this.video.muted = true
    this.video.autoplay = true
  }

  get ready(): boolean {
    return this._ready && this.video.readyState >= 2
  }

  get resolution(): string {
    return this._resolution
  }

  get mirrored(): boolean {
    return this._mirrored
  }

  set mirrored(value: boolean) {
    this._mirrored = value
  }

  get locks(): CameraLocks {
    return { ...this._locks }
  }

  get capabilities(): CameraCapabilities {
    return { ...this._capabilities }
  }

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Webcam access is unavailable in this browser context.')
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 60, min: 30 },
        facingMode: 'user',
      },
      audio: false,
    })

    this.stream = stream
    this.video.srcObject = stream
    await this.video.play()

    const [track] = stream.getVideoTracks()
    this.videoTrack = track ?? null

    if (this.videoTrack) {
      const settings = this.videoTrack.getSettings()
      const w = settings.width ?? this.video.videoWidth ?? 1280
      const h = settings.height ?? this.video.videoHeight ?? 720
      this._resolution = `${w}x${h}`

      try {
        const caps = this.videoTrack.getCapabilities() as ExtendedMediaTrackCapabilities
        this._capabilities = {
          exposureSupported: Array.isArray(caps.exposureMode) && caps.exposureMode.length > 0,
          whiteBalanceSupported:
            Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.length > 0,
        }
      } catch {
        this._capabilities = {
          exposureSupported: false,
          whiteBalanceSupported: false,
        }
      }
    } else {
      this._resolution = `${this.video.videoWidth}x${this.video.videoHeight}`
    }

    this._ready = true
  }

  async applyLocks(nextLocks: CameraLocks): Promise<CameraLocks> {
    if (!this.videoTrack) {
      return this.locks
    }

    const advancedConstraint: ExtendedConstraintSet = {}
    let hasAnyConstraint = false

    if (this._capabilities.exposureSupported) {
      advancedConstraint.exposureMode = nextLocks.exposureLocked ? 'manual' : 'continuous'
      hasAnyConstraint = true
    }
    if (this._capabilities.whiteBalanceSupported) {
      advancedConstraint.whiteBalanceMode = nextLocks.whiteBalanceLocked ? 'manual' : 'continuous'
      hasAnyConstraint = true
    }

    if (!hasAnyConstraint) {
      this._locks = {
        exposureLocked: false,
        whiteBalanceLocked: false,
      }
      return this.locks
    }

    try {
      await this.videoTrack.applyConstraints({
        advanced: [advancedConstraint as MediaTrackConstraintSet],
      })
      this._locks = {
        exposureLocked: this._capabilities.exposureSupported ? nextLocks.exposureLocked : false,
        whiteBalanceLocked: this._capabilities.whiteBalanceSupported
          ? nextLocks.whiteBalanceLocked
          : false,
      }
    } catch {
      this._locks = {
        exposureLocked: false,
        whiteBalanceLocked: false,
      }
    }

    return this.locks
  }

  drawToCanvas(ctx: CanvasRenderingContext2D, targetWidth: number, targetHeight: number): boolean {
    if (!this.ready) {
      return false
    }

    const vw = this.video.videoWidth
    const vh = this.video.videoHeight
    if (vw === 0 || vh === 0) {
      return false
    }

    const targetAspect = targetWidth / targetHeight
    const videoAspect = vw / vh
    let sx = 0
    let sy = 0
    let sw = vw
    let sh = vh

    if (videoAspect > targetAspect) {
      sw = vh * targetAspect
      sx = (vw - sw) * 0.5
    } else if (videoAspect < targetAspect) {
      sh = vw / targetAspect
      sy = (vh - sh) * 0.5
    }

    ctx.save()
    if (this._mirrored) {
      ctx.translate(targetWidth, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(this.video, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight)
    ctx.restore()
    return true
  }

  stop(): void {
    this._ready = false
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop()
      }
      this.stream = null
    }
    this.videoTrack = null
    this.video.srcObject = null
  }
}
