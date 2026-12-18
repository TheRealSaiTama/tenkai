import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type {
  CrowTransitionState,
  HandEffect,
  HollowPurpleStage,
  OrbAnchor,
  SmoothedHand,
} from '../engine/types'
import type { SilhouetteBox } from '../vision/maskBuffer'
import { CrowFlockEffect, DEFAULT_CROW_COUNT } from './effects/crowFlock'
import { HollowPurpleEffect } from './effects/hollowPurple'
import { createCompositeMaterial } from './shaders/compositePass'
import { createDomainShrineMaterial } from './shaders/domainShrine'
import { createDomainVoidMaterial } from './shaders/domainVoid'
import { createEnergyOrbMaterial } from './shaders/energyOrb'
import { ImpactShader } from './shaders/impactPass'

export type ActiveDomain = 'NONE' | 'DOMAIN_VOID' | 'DOMAIN_SHRINE'

export interface CompositorFrameInput {
  nowMs: number
  dtMs: number
  video: HTMLVideoElement
  videoReady: boolean
  mirrored: boolean
  maskData: Float32Array
  maskWidth: number
  maskHeight: number
  hasMask: boolean
  activeDomain: ActiveDomain
  leftEffect: HandEffect
  rightEffect: HandEffect
  hands: SmoothedHand[]
  liveBox: SilhouetteBox | null
}

const DOMAIN_RT_WIDTH = 960
const DOMAIN_RT_HEIGHT = 540
const IMPACT_DURATION_MS = 68
const PUNCH_DURATION_MS = 340
const DEFAULT_LEFT_FALLBACK_UV = new THREE.Vector2(0.26, 0.44)
const DEFAULT_RIGHT_FALLBACK_UV = new THREE.Vector2(0.74, 0.44)

interface OptionalVideoDomain {
  video: HTMLVideoElement
  texture: THREE.VideoTexture
  ready: boolean
}

export class TenkaiCompositor {
  private readonly renderer: THREE.WebGLRenderer
  private readonly composer: EffectComposer
  private readonly bloomPass: UnrealBloomPass
  private readonly impactPass: ShaderPass

  private readonly compositeScene: THREE.Scene
  private readonly orthoCamera: THREE.OrthographicCamera
  private readonly compositeMaterial: THREE.ShaderMaterial

  private readonly leftOrbMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly rightOrbMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly leftOrbMat: THREE.ShaderMaterial
  private readonly rightOrbMat: THREE.ShaderMaterial
  private readonly hollowPurple: HollowPurpleEffect
  private readonly crowFlock: CrowFlockEffect

  private readonly domainScene: THREE.Scene
  private readonly domainQuad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly domainVoidMaterial: THREE.ShaderMaterial
  private readonly domainShrineMaterial: THREE.ShaderMaterial
  private readonly domainRenderTarget: THREE.WebGLRenderTarget

  private readonly quadGeometry: THREE.PlaneGeometry
  private readonly videoTexture: THREE.VideoTexture
  private plateTexture: THREE.CanvasTexture | null = null

  private maskTexture: THREE.DataTexture | null = null
  private maskBytes = new Uint8Array(0)
  private maskTexWidth = 0
  private maskTexHeight = 0

  private voidVideoDomain: OptionalVideoDomain | null = null
  private shrineVideoDomain: OptionalVideoDomain | null = null

  private width = 1280
  private height = 720
  private startTimeMs = performance.now()
  private lastDomain: ActiveDomain = 'NONE'
  private displayDomain: ActiveDomain = 'NONE'
  private domainProgress = 0
  private impactStartMs = -10000
  private originUv = new THREE.Vector2(0.5, 0.5)

  private rimIntensity = 1.0
  private bloomStrength = 0.45
  private orbAnchor: OrbAnchor = 'palm'
  private orbScale = 1.0
  private cheekLightIntensity = 1.0
  private maxDpr = 1.5
  private mirrorOutput = true

  private leftOrbOpacity = 0
  private rightOrbOpacity = 0
  private leftOrbScaleLerp = 0.35
  private rightOrbScaleLerp = 0.35
  private readonly leftOrbUv = DEFAULT_LEFT_FALLBACK_UV.clone()
  private readonly rightOrbUv = DEFAULT_RIGHT_FALLBACK_UV.clone()

  private hpStage: HollowPurpleStage = 'IDLE'
  private hpProgress = 0
  private crowState: CrowTransitionState = 'VISIBLE'
  private crowProgress = 0
  private activeCrowCount = 0
  private crowCountSetting = DEFAULT_CROW_COUNT
  private disposed = false

  constructor(canvas: HTMLCanvasElement, width = 1280, height = 720) {
    this.width = width
    this.height = height

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      powerPreference: 'high-performance',
      antialias: false,
      alpha: false,
    })
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(width, height, false)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.NoToneMapping

    this.orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    this.quadGeometry = new THREE.PlaneGeometry(2, 2)

    this.compositeScene = new THREE.Scene()
    this.compositeMaterial = createCompositeMaterial()
    const compositeMesh = new THREE.Mesh(this.quadGeometry, this.compositeMaterial)
    compositeMesh.frustumCulled = false
    compositeMesh.renderOrder = 0
    this.compositeScene.add(compositeMesh)

    this.leftOrbMat = createEnergyOrbMaterial(0)
    this.leftOrbMesh = new THREE.Mesh(this.quadGeometry, this.leftOrbMat)
    this.leftOrbMesh.frustumCulled = false
    this.leftOrbMesh.visible = false
    this.leftOrbMesh.renderOrder = 2
    this.compositeScene.add(this.leftOrbMesh)

    this.rightOrbMat = createEnergyOrbMaterial(1)
    this.rightOrbMesh = new THREE.Mesh(this.quadGeometry, this.rightOrbMat)
    this.rightOrbMesh.frustumCulled = false
    this.rightOrbMesh.visible = false
    this.rightOrbMesh.renderOrder = 2
    this.compositeScene.add(this.rightOrbMesh)

    this.hollowPurple = new HollowPurpleEffect(this.compositeScene, this.quadGeometry)
    this.crowFlock = new CrowFlockEffect()

    this.domainScene = new THREE.Scene()
    this.domainVoidMaterial = createDomainVoidMaterial()
    this.domainShrineMaterial = createDomainShrineMaterial()
    this.domainQuad = new THREE.Mesh(this.quadGeometry, this.domainVoidMaterial)
    this.domainQuad.frustumCulled = false
    this.domainScene.add(this.domainQuad)

    this.domainRenderTarget = new THREE.WebGLRenderTarget(DOMAIN_RT_WIDTH, DOMAIN_RT_HEIGHT, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    })

    const composerTarget = new THREE.WebGLRenderTarget(
      Math.round(width * dpr),
      Math.round(height * dpr),
      {
        type: this.renderer.capabilities.isWebGL2
          ? THREE.HalfFloatType
          : THREE.UnsignedByteType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      },
    )

    this.composer = new EffectComposer(this.renderer, composerTarget)
    this.composer.setPixelRatio(dpr)
    this.composer.setSize(width, height)

    const renderPass = new RenderPass(this.compositeScene, this.orthoCamera)
    this.composer.addPass(renderPass)

    const crowRenderPass = new RenderPass(this.crowFlock.scene, this.crowFlock.camera)
    crowRenderPass.clear = false
    crowRenderPass.clearDepth = true
    this.composer.addPass(crowRenderPass)

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      this.bloomStrength,
      0.42,
      1.02,
    )
    this.composer.addPass(this.bloomPass)

    this.impactPass = new ShaderPass(ImpactShader)
    this.impactPass.renderToScreen = true
    this.composer.addPass(this.impactPass)

    const placeholderVideo = document.createElement('video')
    this.videoTexture = new THREE.VideoTexture(placeholderVideo)
    this.videoTexture.colorSpace = THREE.SRGBColorSpace
    this.videoTexture.minFilter = THREE.LinearFilter
    this.videoTexture.magFilter = THREE.LinearFilter
    this.videoTexture.generateMipmaps = false

    void this.probeOptionalVideoDomain('/domains/void.mp4', (loaded) => {
      this.voidVideoDomain = loaded
    })
    void this.probeOptionalVideoDomain('/domains/shrine.mp4', (loaded) => {
      this.shrineVideoDomain = loaded
    })
  }

  private async probeOptionalVideoDomain(
    url: string,
    onLoaded: (entry: OptionalVideoDomain) => void,
  ): Promise<void> {
    try {
      const response = await fetch(url, { method: 'HEAD' })
      if (!response.ok || this.disposed) {
        return
      }
      const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
      if (!contentType.includes('video/')) {
        return
      }

      const video = document.createElement('video')
      video.src = url
      video.loop = true
      video.muted = true
      video.playsInline = true
      video.crossOrigin = 'anonymous'

      await new Promise<void>((resolve, reject) => {
        const onCanPlay = (): void => {
          cleanup()
          resolve()
        }
        const onError = (): void => {
          cleanup()
          reject(new Error('Failed to load optional domain video.'))
        }
        const cleanup = (): void => {
          video.removeEventListener('canplay', onCanPlay)
          video.removeEventListener('error', onError)
        }
        video.addEventListener('canplay', onCanPlay)
        video.addEventListener('error', onError)
        video.load()
      })

      if (this.disposed) {
        video.pause()
        video.removeAttribute('src')
        return
      }

      await video.play()
      const texture = new THREE.VideoTexture(video)
      texture.colorSpace = THREE.SRGBColorSpace
      texture.minFilter = THREE.LinearFilter
      texture.magFilter = THREE.LinearFilter
      texture.generateMipmaps = false
      onLoaded({ video, texture, ready: true })
    } catch {
      return
    }
  }

  setBloomStrength(strength: number): void {
    this.bloomStrength = Math.max(0, Math.min(1.5, strength))
    this.bloomPass.strength = this.bloomStrength
  }

  setRimIntensity(intensity: number): void {
    this.rimIntensity = Math.max(0, Math.min(2.5, intensity))
  }

  setOrbAnchor(anchor: OrbAnchor): void {
    this.orbAnchor = anchor
  }

  setOrbScale(scale: number): void {
    this.orbScale = Math.max(0.5, Math.min(1.8, scale))
  }

  setCheekLightIntensity(intensity: number): void {
    this.cheekLightIntensity = Math.max(0, Math.min(2.0, intensity))
  }

  setMaxDpr(maxDpr: number): void {
    this.maxDpr = Math.max(0.5, Math.min(2.0, maxDpr))
    this.resize(this.width, this.height)
  }

  setMirrorOutput(mirror: boolean): void {
    this.mirrorOutput = mirror
  }

  triggerHollowPurple(nowMs: number, hands: SmoothedHand[]): boolean {
    const leftHand = hands.find((h) => h.slot === 'left') ?? null
    const rightHand = hands.find((h) => h.slot === 'right') ?? null
    if (leftHand) {
      const pt = this.orbAnchor === 'index' ? leftHand.indexTip : leftHand.palmCenter
      this.leftOrbUv.set(pt.x, 1 - pt.y)
    }
    if (rightHand) {
      const pt = this.orbAnchor === 'index' ? rightHand.indexTip : rightHand.palmCenter
      this.rightOrbUv.set(pt.x, 1 - pt.y)
    }
    return this.hollowPurple.trigger(
      nowMs,
      leftHand !== null,
      rightHand !== null,
      this.leftOrbUv,
      this.rightOrbUv,
      hands,
    )
  }

  triggerCrowToggle(nowMs: number, liveBox: SilhouetteBox | null): boolean {
    return this.crowFlock.triggerToggle(nowMs, liveBox)
  }

  setCrowCount(count: number): void {
    this.crowFlock.setCrowCount(count)
    this.crowCountSetting = this.crowFlock.getCrowCount()
  }

  getCrowState(): {
    state: CrowTransitionState
    progress: number
    activeCrows: number
    crowCountSetting: number
  } {
    return {
      state: this.crowState,
      progress: this.crowProgress,
      activeCrows: this.activeCrowCount,
      crowCountSetting: this.crowCountSetting,
    }
  }

  resetEffects(): void {
    this.hollowPurple.reset()
    this.crowFlock.reset()
    this.leftOrbOpacity = 0
    this.rightOrbOpacity = 0
    this.leftOrbScaleLerp = 0.35
    this.rightOrbScaleLerp = 0.35
    this.leftOrbMesh.visible = false
    this.rightOrbMesh.visible = false
    this.hpStage = 'IDLE'
    this.hpProgress = 0
    this.crowState = 'VISIBLE'
    this.crowProgress = 0
    this.activeCrowCount = 0
    this.domainProgress = 0
    this.displayDomain = 'NONE'
    this.lastDomain = 'NONE'
    this.impactStartMs = -10000
  }

  getHollowPurpleState(): { stage: HollowPurpleStage; progress: number } {
    return {
      stage: this.hpStage,
      progress: this.hpProgress,
    }
  }

  uploadCleanPlate(canvas: HTMLCanvasElement): void {
    if (this.plateTexture) {
      this.plateTexture.dispose()
    }
    this.plateTexture = new THREE.CanvasTexture(canvas)
    this.plateTexture.colorSpace = THREE.SRGBColorSpace
    this.plateTexture.minFilter = THREE.LinearFilter
    this.plateTexture.magFilter = THREE.LinearFilter
    this.plateTexture.generateMipmaps = false
    this.plateTexture.needsUpdate = true
    this.compositeMaterial.uniforms.uPlateTex.value = this.plateTexture
    this.compositeMaterial.uniforms.uHasPlate.value = 1
  }

  clearCleanPlate(): void {
    if (this.plateTexture) {
      this.plateTexture.dispose()
      this.plateTexture = null
    }
    this.compositeMaterial.uniforms.uPlateTex.value = null
    this.compositeMaterial.uniforms.uHasPlate.value = 0
  }

  resize(width: number, height: number): void {
    if (width <= 0 || height <= 0) {
      return
    }
    this.width = width
    this.height = height
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr)
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(width, height, false)
    this.composer.setPixelRatio(dpr)
    this.composer.setSize(width, height)
    this.bloomPass.setSize(width, height)
    this.crowFlock.camera.aspect = width / height
    this.crowFlock.camera.updateProjectionMatrix()
  }

  render(input: CompositorFrameInput): void {
    if (this.disposed) {
      return
    }

    const elapsedSec = (input.nowMs - this.startTimeMs) * 0.001

    if (input.videoReady && input.video.videoWidth > 0 && input.video.videoHeight > 0) {
      if (this.videoTexture.image !== input.video) {
        this.videoTexture.image = input.video
      }
      this.videoTexture.needsUpdate = true

      const targetAspect = this.width / Math.max(this.height, 1)
      const videoAspect = input.video.videoWidth / input.video.videoHeight
      let uScale = 1
      let vScale = 1
      let uOffset = 0
      let vOffset = 0

      if (videoAspect > targetAspect) {
        uScale = targetAspect / videoAspect
        uOffset = (1 - uScale) * 0.5
      } else if (videoAspect < targetAspect) {
        vScale = videoAspect / targetAspect
        vOffset = (1 - vScale) * 0.5
      }

      this.compositeMaterial.uniforms.uVideoTex.value = this.videoTexture
      this.compositeMaterial.uniforms.uVideoUvTransform.value.set(
        uOffset,
        vOffset,
        uScale,
        vScale,
      )
    }

    this.compositeMaterial.uniforms.uMirrored.value = input.mirrored ? 1 : 0

    if (input.hasMask && input.maskWidth > 0 && input.maskHeight > 0) {
      this.uploadMaskTexture(input.maskData, input.maskWidth, input.maskHeight)
      this.compositeMaterial.uniforms.uMaskTex.value = this.maskTexture
      this.compositeMaterial.uniforms.uHasMask.value = 1
    } else {
      this.compositeMaterial.uniforms.uHasMask.value = 0
    }

    this.updateOriginUv(input.hands)
    this.updateDomainAnimation(input.activeDomain, input.nowMs, input.dtMs)

    if (this.domainProgress > 0.001 && this.displayDomain !== 'NONE') {
      const videoOverride =
        this.displayDomain === 'DOMAIN_VOID' ? this.voidVideoDomain : this.shrineVideoDomain
      if (videoOverride && videoOverride.ready) {
        videoOverride.texture.needsUpdate = true
        this.compositeMaterial.uniforms.uDomainTex.value = videoOverride.texture
        this.compositeMaterial.uniforms.uDomainIsVideo.value = 1
      } else {
        const shaderMat =
          this.displayDomain === 'DOMAIN_VOID'
            ? this.domainVoidMaterial
            : this.domainShrineMaterial
        shaderMat.uniforms.uTime.value = elapsedSec
        shaderMat.uniforms.uResolution.value.set(DOMAIN_RT_WIDTH, DOMAIN_RT_HEIGHT)
        this.domainQuad.material = shaderMat

        const prevTarget = this.renderer.getRenderTarget()
        this.renderer.setRenderTarget(this.domainRenderTarget)
        this.renderer.render(this.domainScene, this.orthoCamera)
        this.renderer.setRenderTarget(prevTarget)

        this.compositeMaterial.uniforms.uDomainTex.value = this.domainRenderTarget.texture
        this.compositeMaterial.uniforms.uDomainIsVideo.value = 0
      }
      this.compositeMaterial.uniforms.uDomainActive.value = 1
      this.compositeMaterial.uniforms.uDomainMode.value =
        this.displayDomain === 'DOMAIN_VOID' ? 0 : 1
    } else {
      this.compositeMaterial.uniforms.uDomainActive.value = 0
    }

    const leftHand = input.hands.find((h) => h.slot === 'left') ?? null
    const rightHand = input.hands.find((h) => h.slot === 'right') ?? null
    if (leftHand) {
      const pt = this.orbAnchor === 'index' ? leftHand.indexTip : leftHand.palmCenter
      this.leftOrbUv.set(pt.x, 1 - pt.y)
    } else {
      this.leftOrbUv.copy(DEFAULT_LEFT_FALLBACK_UV)
    }
    if (rightHand) {
      const pt = this.orbAnchor === 'index' ? rightHand.indexTip : rightHand.palmCenter
      this.rightOrbUv.set(pt.x, 1 - pt.y)
    } else {
      this.rightOrbUv.copy(DEFAULT_RIGHT_FALLBACK_UV)
    }

    const aspect = this.width / Math.max(this.height, 1)
    const hpEffects = this.hollowPurple.update({
      nowMs: input.nowMs,
      dtMs: input.dtMs,
      aspect,
      orbScale: this.orbScale,
      orbAnchor: this.orbAnchor,
      width: this.width,
      height: this.height,
      hands: input.hands,
      hasLeftHand: leftHand !== null,
      hasRightHand: rightHand !== null,
      leftUv: this.leftOrbUv,
      rightUv: this.rightOrbUv,
    })

    this.hpStage = hpEffects.stage
    this.hpProgress = hpEffects.progress

    this.updateHandOrbs(
      input.leftEffect,
      input.rightEffect,
      hpEffects.suppressHandOrbs,
      input.dtMs,
      elapsedSec,
      aspect,
    )

    if (hpEffects.active) {
      this.compositeMaterial.uniforms.uBlueOrbUv.value.copy(hpEffects.convergeBlueUv)
      this.compositeMaterial.uniforms.uBlueOrbStrength.value = hpEffects.convergeOrbOpacity
      this.compositeMaterial.uniforms.uRedOrbUv.value.copy(hpEffects.convergeRedUv)
      this.compositeMaterial.uniforms.uRedOrbStrength.value = hpEffects.convergeOrbOpacity
      this.compositeMaterial.uniforms.uPurpleOrbUv.value.copy(hpEffects.midpointUv)
      this.compositeMaterial.uniforms.uPurpleOrbStrength.value =
        hpEffects.purpleLightStrength
    } else {
      let blueStrength = 0
      let redStrength = 0
      const blueUv = this.compositeMaterial.uniforms.uBlueOrbUv.value as THREE.Vector2
      const redUv = this.compositeMaterial.uniforms.uRedOrbUv.value as THREE.Vector2

      if (input.leftEffect === 'BLUE' || (this.leftOrbOpacity > 0.01 && this.leftOrbMat.uniforms.uMode.value < 0.5)) {
        blueUv.copy(this.leftOrbUv)
        blueStrength = Math.max(blueStrength, this.leftOrbOpacity)
      }
      if (input.rightEffect === 'BLUE' || (this.rightOrbOpacity > 0.01 && this.rightOrbMat.uniforms.uMode.value < 0.5)) {
        blueUv.copy(this.rightOrbUv)
        blueStrength = Math.max(blueStrength, this.rightOrbOpacity)
      }
      if (input.leftEffect === 'RED' || (this.leftOrbOpacity > 0.01 && this.leftOrbMat.uniforms.uMode.value > 0.5)) {
        redUv.copy(this.leftOrbUv)
        redStrength = Math.max(redStrength, this.leftOrbOpacity)
      }
      if (input.rightEffect === 'RED' || (this.rightOrbOpacity > 0.01 && this.rightOrbMat.uniforms.uMode.value > 0.5)) {
        redUv.copy(this.rightOrbUv)
        redStrength = Math.max(redStrength, this.rightOrbOpacity)
      }

      this.compositeMaterial.uniforms.uBlueOrbStrength.value = blueStrength
      this.compositeMaterial.uniforms.uRedOrbStrength.value = redStrength
      this.compositeMaterial.uniforms.uPurpleOrbStrength.value = 0
    }

    const crowOut = this.crowFlock.update(input.nowMs, input.liveBox)
    this.crowState = crowOut.state
    this.crowProgress = crowOut.progress
    this.activeCrowCount = crowOut.activeCrows

    this.compositeMaterial.uniforms.uCheekLightIntensity.value =
      this.cheekLightIntensity
    this.compositeMaterial.uniforms.uDomainProgress.value = this.domainProgress
    this.compositeMaterial.uniforms.uOriginUv.value.copy(this.originUv)
    this.compositeMaterial.uniforms.uResolution.value.set(this.width, this.height)
    this.compositeMaterial.uniforms.uTime.value = elapsedSec
    this.compositeMaterial.uniforms.uRimIntensity.value = this.rimIntensity
    this.compositeMaterial.uniforms.uDissolve.value = crowOut.dissolve

    this.updateImpactUniforms(input.nowMs, elapsedSec, hpEffects, crowOut)
    this.composer.render()
  }

  private updateHandOrbs(
    leftEffect: HandEffect,
    rightEffect: HandEffect,
    suppress: boolean,
    dtMs: number,
    elapsedSec: number,
    aspect: number,
  ): void {
    const invAspect = 1 / Math.max(aspect, 0.1)
    const rate = Math.min(1, dtMs * 0.016)

    const leftActive = !suppress && leftEffect !== 'NONE'
    const rightActive = !suppress && rightEffect !== 'NONE'

    if (leftActive) {
      this.leftOrbMat.uniforms.uMode.value = leftEffect === 'BLUE' ? 0 : 1
    }
    if (rightActive) {
      this.rightOrbMat.uniforms.uMode.value = rightEffect === 'BLUE' ? 0 : 1
    }

    this.leftOrbOpacity += ((leftActive ? 1 : 0) - this.leftOrbOpacity) * rate
    this.rightOrbOpacity += ((rightActive ? 1 : 0) - this.rightOrbOpacity) * rate
    this.leftOrbScaleLerp += ((leftActive ? 1 : 0.35) - this.leftOrbScaleLerp) * rate
    this.rightOrbScaleLerp += ((rightActive ? 1 : 0.35) - this.rightOrbScaleLerp) * rate

    if (this.leftOrbOpacity > 0.01 && !suppress) {
      const r = 0.125 * this.orbScale * this.leftOrbScaleLerp
      this.leftOrbMesh.position.set(this.leftOrbUv.x * 2 - 1, this.leftOrbUv.y * 2 - 1, 0)
      this.leftOrbMesh.scale.set(r * invAspect, r, 1)
      this.leftOrbMesh.visible = true
      this.leftOrbMat.uniforms.uTime.value = elapsedSec
      this.leftOrbMat.uniforms.uOpacity.value = this.leftOrbOpacity
      this.leftOrbMat.uniforms.uPulse.value = 0.5 + 0.5 * Math.sin(elapsedSec * 7.0)
    } else {
      this.leftOrbMesh.visible = false
    }

    if (this.rightOrbOpacity > 0.01 && !suppress) {
      const r = 0.125 * this.orbScale * this.rightOrbScaleLerp
      this.rightOrbMesh.position.set(this.rightOrbUv.x * 2 - 1, this.rightOrbUv.y * 2 - 1, 0)
      this.rightOrbMesh.scale.set(r * invAspect, r, 1)
      this.rightOrbMesh.visible = true
      this.rightOrbMat.uniforms.uTime.value = elapsedSec
      this.rightOrbMat.uniforms.uOpacity.value = this.rightOrbOpacity
      this.rightOrbMat.uniforms.uPulse.value = 0.5 + 0.5 * Math.sin(elapsedSec * 7.0)
    } else {
      this.rightOrbMesh.visible = false
    }
  }

  private uploadMaskTexture(maskFloat: Float32Array, w: number, h: number): void {
    const size = w * h
    if (
      !this.maskTexture ||
      this.maskTexWidth !== w ||
      this.maskTexHeight !== h ||
      this.maskBytes.length !== size
    ) {
      if (this.maskTexture) {
        this.maskTexture.dispose()
      }
      this.maskBytes = new Uint8Array(size)
      this.maskTexWidth = w
      this.maskTexHeight = h
      this.maskTexture = new THREE.DataTexture(
        this.maskBytes,
        w,
        h,
        THREE.RedFormat,
        THREE.UnsignedByteType,
      )
      this.maskTexture.minFilter = THREE.LinearFilter
      this.maskTexture.magFilter = THREE.LinearFilter
      this.maskTexture.wrapS = THREE.ClampToEdgeWrapping
      this.maskTexture.wrapT = THREE.ClampToEdgeWrapping
      this.maskTexture.flipY = false
      this.maskTexture.unpackAlignment = 1
      this.maskTexture.generateMipmaps = false
    }

    const bytes = this.maskBytes
    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * w
      const dstRow = y * w
      for (let x = 0; x < w; x++) {
        const v = maskFloat[srcRow + x]
        bytes[dstRow + x] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0
      }
    }
    this.maskTexture.needsUpdate = true
  }

  private updateOriginUv(hands: SmoothedHand[]): void {
    if (hands.length >= 2) {
      const cx = (hands[0].palmCenter.x + hands[1].palmCenter.x) * 0.5
      const cy = 1 - (hands[0].palmCenter.y + hands[1].palmCenter.y) * 0.5
      this.originUv.set(cx, cy)
    } else if (hands.length === 1) {
      this.originUv.set(hands[0].palmCenter.x, 1 - hands[0].palmCenter.y)
    } else if (this.lastDomain === 'NONE') {
      this.originUv.set(0.5, 0.5)
    }
  }

  private updateDomainAnimation(
    activeDomain: ActiveDomain,
    nowMs: number,
    dtMs: number,
  ): void {
    if (activeDomain !== this.lastDomain) {
      if (activeDomain !== 'NONE') {
        this.displayDomain = activeDomain
        this.impactStartMs = nowMs
      }
      this.lastDomain = activeDomain
    }

    if (activeDomain !== 'NONE') {
      this.domainProgress = Math.min(1, this.domainProgress + dtMs / 520)
    } else {
      this.domainProgress = Math.max(0, this.domainProgress - dtMs / 320)
      if (this.domainProgress <= 0.001) {
        this.displayDomain = 'NONE'
      }
    }
  }

  private updateImpactUniforms(
    nowMs: number,
    elapsedSec: number,
    hpEffects: ReturnType<HollowPurpleEffect['update']>,
    crowOut: ReturnType<CrowFlockEffect['update']>,
  ): void {
    const sinceImpact = nowMs - this.impactStartMs
    const impactActive = sinceImpact >= 0 && sinceImpact <= IMPACT_DURATION_MS
    const punchActive = sinceImpact >= 0 && sinceImpact <= PUNCH_DURATION_MS

    const domainImpact = impactActive
      ? 1 - (sinceImpact / IMPACT_DURATION_MS) * 0.25
      : 0

    let domainZoom = 1
    let domainChromatic = 0
    let domainShakeX = 0
    let domainShakeY = 0

    if (punchActive) {
      const t = sinceImpact / PUNCH_DURATION_MS
      const decay = 1 - t
      const punchCurve = Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5) * decay
      domainZoom = 1 + 0.065 * punchCurve
      domainChromatic = 0.015 * decay * decay
      domainShakeX = Math.sin(nowMs * 0.27) * 0.011 * decay * decay
      domainShakeY = Math.cos(nowMs * 0.34) * 0.009 * decay * decay
    }

    this.impactPass.uniforms.uImpact.value = Math.max(domainImpact, hpEffects.impact)
    this.impactPass.uniforms.uChromatic.value = Math.max(
      domainChromatic,
      hpEffects.chromatic,
    )
    this.impactPass.uniforms.uInkVignette.value = crowOut.inkVignette
    this.impactPass.uniforms.uOutputFlipX.value = this.mirrorOutput ? 0 : 1
    this.impactPass.uniforms.uShakeOffset.value.set(
      domainShakeX + hpEffects.shakeX + crowOut.shakeX,
      domainShakeY + hpEffects.shakeY + crowOut.shakeY,
    )
    this.impactPass.uniforms.uZoom.value = Math.max(domainZoom, hpEffects.zoom)
    this.impactPass.uniforms.uOriginUv.value.copy(
      hpEffects.active ? hpEffects.midpointUv : this.originUv,
    )
    this.impactPass.uniforms.uTime.value = elapsedSec
    this.impactPass.uniforms.uResolution.value.set(this.width, this.height)
  }

  dispose(): void {
    this.disposed = true

    if (this.voidVideoDomain) {
      this.voidVideoDomain.video.pause()
      this.voidVideoDomain.video.removeAttribute('src')
      this.voidVideoDomain.texture.dispose()
    }
    if (this.shrineVideoDomain) {
      this.shrineVideoDomain.video.pause()
      this.shrineVideoDomain.video.removeAttribute('src')
      this.shrineVideoDomain.texture.dispose()
    }

    this.videoTexture.dispose()
    if (this.plateTexture) {
      this.plateTexture.dispose()
    }
    if (this.maskTexture) {
      this.maskTexture.dispose()
    }

    this.hollowPurple.dispose()
    this.crowFlock.dispose()
    this.leftOrbMat.dispose()
    this.rightOrbMat.dispose()
    this.domainRenderTarget.dispose()
    this.domainVoidMaterial.dispose()
    this.domainShrineMaterial.dispose()
    this.compositeMaterial.dispose()
    this.quadGeometry.dispose()
    this.composer.dispose()
    this.renderer.dispose()
  }
}
