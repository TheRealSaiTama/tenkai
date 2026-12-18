import * as THREE from 'three'
import type { HandSlot, HollowPurpleStage, OrbAnchor, SmoothedHand } from '../../engine/types'
import { createEnergyOrbMaterial } from '../shaders/energyOrb'

const CONVERGE_END_MS = 780
const SNAP_END_MS = 900
const MIN_CARRY_GUARD_MS = 220
const MAX_CARRY_TIMEOUT_MS = 15000
const BLAST_DURATION_MS = 1050
const DISSIPATE_DURATION_MS = 450

const FLICK_SPEED_THRESHOLD = 0.85
const TIP_FLICK_SPEED_THRESHOLD = 0.72
const REL_FLICK_SPEED_THRESHOLD = 0.6
const FORWARD_THRUST_THRESHOLD = -0.35

const ARC_COUNT = 12
const ARC_SEGMENTS = 16
const ARC_POINTS = ARC_SEGMENTS + 1
const LIGHTNING_REGEN_MS = 32

const SHOCKWAVE_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const SHOCKWAVE_FRAGMENT = `
precision highp float;

uniform float uProgress;
uniform float uOpacity;
uniform vec2 uOriginUv;
uniform vec2 uResolution;
uniform float uTime;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  if (uOpacity <= 0.001) {
    discard;
  }

  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 delta = (vUv - uOriginUv) * vec2(aspect, 1.0);
  float dist = length(delta);
  float angle = atan(delta.y, delta.x);

  float jitter = (noise(vec2(angle * 6.0, uTime * 18.0)) - 0.5) * 0.04;
  float radius = uProgress * 1.75;
  float primaryRing = exp(-abs(dist + jitter - radius) * 42.0);
  float secondaryRing = exp(-abs(dist - radius * 0.68) * 30.0) * 0.55;
  float innerPulse = exp(-abs(dist - radius * 0.38) * 26.0) * 0.35;

  vec3 violet = vec3(1.65, 0.34, 3.0);
  vec3 whiteHot = vec3(3.3, 2.4, 4.0);
  vec3 col = violet * (secondaryRing + innerPulse)
    + mix(violet, whiteHot, primaryRing) * primaryRing * 1.5;

  float alpha = clamp((primaryRing + secondaryRing + innerPulse) * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}
`

const LIGHTNING_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const LIGHTNING_FRAGMENT = `
precision highp float;

uniform float uOpacity;
varying vec2 vUv;

void main() {
  if (uOpacity <= 0.001) {
    discard;
  }
  float crossDist = abs(vUv.y - 0.5) * 2.0;
  float core = exp(-crossDist * 4.2);
  float halo = smoothstep(1.0, 0.0, crossDist);
  float tipFade = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.7, vUv.x);

  vec3 violet = vec3(1.45, 0.3, 3.0);
  vec3 whiteHot = vec3(3.5, 2.7, 4.4);
  vec3 col = mix(violet, whiteHot, core) * (halo * 0.85 + core * 1.75);

  float alpha = clamp(halo * tipFade * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}
`

const TRAIL_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const TRAIL_FRAGMENT = `
precision highp float;

uniform vec2 uStartUv;
uniform vec2 uEndUv;
uniform vec2 uResolution;
uniform float uTime;
uniform float uOpacity;
uniform float uWidth;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  if (uOpacity <= 0.001) {
    discard;
  }

  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 aspectVec = vec2(aspect, 1.0);
  vec2 a = uStartUv * aspectVec;
  vec2 b = uEndUv * aspectVec;
  vec2 p = vUv * aspectVec;

  vec2 ab = b - a;
  float segLen = length(ab);
  if (segLen <= 0.005) {
    discard;
  }

  vec2 dir = ab / segLen;
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 rel = p - a;
  float along = clamp(dot(rel, dir) / segLen, 0.0, 1.0);
  float lateral = abs(dot(rel, perp));

  float taper = mix(0.28, 1.35, pow(along, 0.72));
  float n = noise(vec2(along * 8.0 - uTime * 14.0, dot(rel, perp) * 24.0 + uTime * 5.0));
  float widthHere = uWidth * taper * (0.78 + n * 0.55);

  float core = exp(-lateral / max(0.002, widthHere * 0.24));
  float sheath = exp(-lateral / max(0.004, widthHere));
  float endFade = smoothstep(0.0, 0.14, along) * smoothstep(1.0, 0.86, along);

  vec3 violet = vec3(1.5, 0.28, 2.95);
  vec3 magenta = vec3(2.2, 0.48, 3.3);
  vec3 whiteHot = vec3(3.6, 2.9, 4.5);

  vec3 col = mix(violet, magenta, n) * sheath * 1.15 + whiteHot * core * 1.65;
  float alpha = clamp((sheath * 0.78 + core * 0.95) * endFade * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}
`

export interface HollowPurpleUpdateInput {
  nowMs: number
  dtMs: number
  aspect: number
  orbScale: number
  orbAnchor: OrbAnchor
  width: number
  height: number
  hands: SmoothedHand[]
  hasLeftHand: boolean
  hasRightHand: boolean
  leftUv: THREE.Vector2
  rightUv: THREE.Vector2
}

export interface HollowPurpleFrameEffects {
  stage: HollowPurpleStage
  progress: number
  active: boolean
  suppressHandOrbs: boolean
  midpointUv: THREE.Vector2
  convergeBlueUv: THREE.Vector2
  convergeRedUv: THREE.Vector2
  convergeOrbOpacity: number
  purpleLightStrength: number
  impact: number
  zoom: number
  chromatic: number
  shakeX: number
  shakeY: number
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) * 0.5
}

function easeOutCubic(t: number): number {
  const inv = 1 - t
  return 1 - inv * inv * inv
}

export class HollowPurpleEffect {
  private readonly blueMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly redMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly purpleMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly shockwaveMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly trailMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private readonly lightningMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>

  private readonly blueMat: THREE.ShaderMaterial
  private readonly redMat: THREE.ShaderMaterial
  private readonly purpleMat: THREE.ShaderMaterial
  private readonly shockwaveMat: THREE.ShaderMaterial
  private readonly trailMat: THREE.ShaderMaterial
  private readonly lightningMat: THREE.ShaderMaterial

  private readonly lightningPositions: Float32Array
  private readonly lightningUvs: Float32Array
  private readonly arcPointsX = new Float32Array(ARC_POINTS)
  private readonly arcPointsY = new Float32Array(ARC_POINTS)

  private stage: HollowPurpleStage = 'IDLE'
  private startTimeMs = 0
  private carryStartMs = 0
  private blastStartMs = 0
  private lastLightningGenMs = -10000

  private carrySlot: HandSlot = 'right'
  private hasPrevCarrySample = false
  private prevCarryPalmX = 0.5
  private prevCarryPalmY = 0.5
  private prevCarryTipX = 0.5
  private prevCarryTipY = 0.5
  private prevCarryTipZ = 0
  private prevRelTipX = 0
  private prevRelTipY = 0
  private prevPinchRatio = 1
  private prevExtRatio = 1.6
  private coilCharge = 0
  private emaVx = 0
  private emaVy = 0
  private tipEmaVx = 0
  private tipEmaVy = 0
  private tipEmaVz = 0
  private relTipSpeedEma = 0

  private readonly startBlueUv = new THREE.Vector2(0.28, 0.52)
  private readonly startRedUv = new THREE.Vector2(0.72, 0.52)
  private readonly curBlueUv = new THREE.Vector2(0.28, 0.52)
  private readonly curRedUv = new THREE.Vector2(0.72, 0.52)
  private readonly midpointUv = new THREE.Vector2(0.5, 0.52)
  private readonly carryUv = new THREE.Vector2(0.5, 0.52)
  private readonly launchUv = new THREE.Vector2(0.5, 0.52)
  private readonly throwDir = new THREE.Vector2(0, 0)
  private throwSpeed = 0
  private isForwardShot = true

  constructor(scene: THREE.Scene, quadGeometry: THREE.PlaneGeometry) {
    this.blueMat = createEnergyOrbMaterial(0)
    this.redMat = createEnergyOrbMaterial(1)
    this.purpleMat = createEnergyOrbMaterial(2)

    this.blueMesh = new THREE.Mesh(quadGeometry, this.blueMat)
    this.blueMesh.frustumCulled = false
    this.blueMesh.visible = false
    this.blueMesh.renderOrder = 2

    this.redMesh = new THREE.Mesh(quadGeometry, this.redMat)
    this.redMesh.frustumCulled = false
    this.redMesh.visible = false
    this.redMesh.renderOrder = 2

    this.purpleMesh = new THREE.Mesh(quadGeometry, this.purpleMat)
    this.purpleMesh.frustumCulled = false
    this.purpleMesh.visible = false
    this.purpleMesh.renderOrder = 3

    this.shockwaveMat = new THREE.ShaderMaterial({
      uniforms: {
        uProgress: { value: 0 },
        uOpacity: { value: 0 },
        uOriginUv: { value: new THREE.Vector2(0.5, 0.5) },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uTime: { value: 0 },
      },
      vertexShader: SHOCKWAVE_VERTEX,
      fragmentShader: SHOCKWAVE_FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    })
    this.shockwaveMesh = new THREE.Mesh(quadGeometry, this.shockwaveMat)
    this.shockwaveMesh.frustumCulled = false
    this.shockwaveMesh.visible = false
    this.shockwaveMesh.renderOrder = 1

    const totalVerts = ARC_COUNT * ARC_POINTS * 2
    const totalIndices = ARC_COUNT * ARC_SEGMENTS * 6
    this.lightningPositions = new Float32Array(totalVerts * 3)
    this.lightningUvs = new Float32Array(totalVerts * 2)
    const indices = new Uint16Array(totalIndices)

    let idxOffset = 0
    for (let arc = 0; arc < ARC_COUNT; arc++) {
      const baseVert = arc * ARC_POINTS * 2
      for (let seg = 0; seg < ARC_SEGMENTS; seg++) {
        const v0 = baseVert + seg * 2
        const v1 = v0 + 1
        const v2 = v0 + 2
        const v3 = v0 + 3
        indices[idxOffset++] = v0
        indices[idxOffset++] = v2
        indices[idxOffset++] = v1
        indices[idxOffset++] = v1
        indices[idxOffset++] = v2
        indices[idxOffset++] = v3
      }
    }

    const lightningGeom = new THREE.BufferGeometry()
    lightningGeom.setAttribute(
      'position',
      new THREE.BufferAttribute(this.lightningPositions, 3),
    )
    lightningGeom.setAttribute('uv', new THREE.BufferAttribute(this.lightningUvs, 2))
    lightningGeom.setIndex(new THREE.BufferAttribute(indices, 1))

    this.lightningMat = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0 },
      },
      vertexShader: LIGHTNING_VERTEX,
      fragmentShader: LIGHTNING_FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    this.trailMat = new THREE.ShaderMaterial({
      uniforms: {
        uStartUv: { value: new THREE.Vector2(0.5, 0.5) },
        uEndUv: { value: new THREE.Vector2(0.5, 0.5) },
        uResolution: { value: new THREE.Vector2(1280, 720) },
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uWidth: { value: 0.045 },
      },
      vertexShader: TRAIL_VERTEX,
      fragmentShader: TRAIL_FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    })
    this.trailMesh = new THREE.Mesh(quadGeometry, this.trailMat)
    this.trailMesh.frustumCulled = false
    this.trailMesh.visible = false
    this.trailMesh.renderOrder = 2

    this.lightningMesh = new THREE.Mesh(lightningGeom, this.lightningMat)
    this.lightningMesh.frustumCulled = false
    this.lightningMesh.visible = false
    this.lightningMesh.renderOrder = 4

    scene.add(this.shockwaveMesh)
    scene.add(this.trailMesh)
    scene.add(this.blueMesh)
    scene.add(this.redMesh)
    scene.add(this.purpleMesh)
    scene.add(this.lightningMesh)
  }

  get active(): boolean {
    return this.stage !== 'IDLE'
  }

  getCurrentStage(): HollowPurpleStage {
    return this.stage
  }

  trigger(
    nowMs: number,
    hasLeftHand: boolean,
    hasRightHand: boolean,
    leftUv: THREE.Vector2,
    rightUv: THREE.Vector2,
    hands: SmoothedHand[] = [],
  ): boolean {
    if (this.stage === 'CARRYING') {
      this.launchFromHands(nowMs, hands, false)
      return true
    }

    if (this.stage !== 'IDLE') {
      return false
    }

    this.stage = 'CONVERGING'
    this.startTimeMs = nowMs
    this.lastLightningGenMs = -10000
    this.hasPrevCarrySample = false
    this.coilCharge = 0
    this.emaVx = 0
    this.emaVy = 0
    this.tipEmaVx = 0
    this.tipEmaVy = 0
    this.tipEmaVz = 0
    this.relTipSpeedEma = 0

    if (hasLeftHand && hasRightHand) {
      this.startBlueUv.copy(leftUv)
      this.startRedUv.copy(rightUv)
      this.midpointUv.set((leftUv.x + rightUv.x) * 0.5, (leftUv.y + rightUv.y) * 0.5)
    } else if (hasLeftHand) {
      this.startBlueUv.copy(leftUv)
      this.startRedUv.set(0.72, leftUv.y)
      this.midpointUv.copy(leftUv)
    } else if (hasRightHand) {
      this.startBlueUv.set(0.28, rightUv.y)
      this.startRedUv.copy(rightUv)
      this.midpointUv.copy(rightUv)
    } else {
      this.startBlueUv.set(0.28, 0.52)
      this.startRedUv.set(0.72, 0.52)
      this.midpointUv.set(0.5, 0.52)
    }

    this.carryUv.copy(this.midpointUv)
    return true
  }

  reset(): void {
    this.stage = 'IDLE'
    this.hasPrevCarrySample = false
    this.coilCharge = 0
    this.emaVx = 0
    this.emaVy = 0
    this.tipEmaVx = 0
    this.tipEmaVy = 0
    this.tipEmaVz = 0
    this.relTipSpeedEma = 0
    this.blueMesh.visible = false
    this.redMesh.visible = false
    this.purpleMesh.visible = false
    this.shockwaveMesh.visible = false
    this.trailMesh.visible = false
    this.lightningMesh.visible = false
  }

  private pickCarryHand(hands: SmoothedHand[]): SmoothedHand | null {
    if (hands.length === 0) {
      return null
    }
    if (hands.length === 1) {
      this.carrySlot = hands[0].slot
      return hands[0]
    }
    const existing = hands.find((h) => h.slot === this.carrySlot)
    return existing ?? hands[hands.length - 1]
  }

  private launchFromHands(
    nowMs: number,
    hands: SmoothedHand[],
    useVelocity: boolean,
  ): void {
    this.stage = 'BLAST'
    this.blastStartMs = nowMs
    this.launchUv.copy(this.carryUv)

    const hand = this.pickCarryHand(hands)
    const tipSpeed2D = Math.hypot(this.tipEmaVx, this.tipEmaVy)
    const palmSpeed2D = Math.hypot(this.emaVx, this.emaVy)

    let aimX = 0
    let aimY = 0
    let aimLen = 0
    if (hand) {
      const tip = hand.landmarks[12] ?? hand.indexTip
      const fingerX =
        ((hand.indexTip.x + tip.x) * 0.5 - hand.wrist.x)
      const fingerY =
        -(((hand.indexTip.y + tip.y) * 0.5) - hand.wrist.y)
      aimX = fingerX
      aimY = fingerY
      aimLen = Math.hypot(aimX, aimY)
    }

    if (useVelocity && (tipSpeed2D >= TIP_FLICK_SPEED_THRESHOLD || palmSpeed2D >= FLICK_SPEED_THRESHOLD)) {
      const vx = tipSpeed2D >= palmSpeed2D ? this.tipEmaVx : this.emaVx
      const vy = tipSpeed2D >= palmSpeed2D ? this.tipEmaVy : this.emaVy
      const sp = Math.hypot(vx, vy)
      this.isForwardShot = false
      let dirX = vx / sp
      let dirY = vy / sp
      if (aimLen > 0.05) {
        dirX = dirX * 0.72 + (aimX / aimLen) * 0.28
        dirY = dirY * 0.72 + (aimY / aimLen) * 0.28
        const norm = Math.max(1e-5, Math.hypot(dirX, dirY))
        dirX /= norm
        dirY /= norm
      }
      this.throwDir.set(dirX, dirY)
      this.throwSpeed = Math.min(2.65, Math.max(1.55, sp * 0.92))
      return
    }

    if (hand && aimLen > 0.05) {
      const isStrongUpOrSide = Math.abs(aimX) > Math.abs(aimY) * 0.65 || aimY > 0.04
      if (!useVelocity || isStrongUpOrSide) {
        this.isForwardShot = false
        this.throwDir.set(aimX / aimLen, aimY / aimLen)
        this.throwSpeed = 2.05
        return
      }
      this.isForwardShot = true
      this.throwDir.set((aimX / aimLen) * 0.48, (aimY / aimLen) * 0.48)
      this.throwSpeed = 0.68
      return
    }

    this.isForwardShot = true
    this.throwDir.set(0, 0.06)
    this.throwSpeed = 0.42
  }

  update(input: HollowPurpleUpdateInput): HollowPurpleFrameEffects {
    if (this.stage === 'IDLE') {
      return {
        stage: 'IDLE',
        progress: 0,
        active: false,
        suppressHandOrbs: false,
        midpointUv: this.midpointUv,
        convergeBlueUv: this.curBlueUv,
        convergeRedUv: this.curRedUv,
        convergeOrbOpacity: 0,
        purpleLightStrength: 0,
        impact: 0,
        zoom: 1,
        chromatic: 0,
        shakeX: 0,
        shakeY: 0,
      }
    }

    const elapsedSec = (input.nowMs - this.startTimeMs) * 0.001
    const invAspect = 1 / Math.max(input.aspect, 0.1)

    this.blueMesh.visible = false
    this.redMesh.visible = false
    this.purpleMesh.visible = false
    this.shockwaveMesh.visible = false
    this.trailMesh.visible = false
    this.lightningMesh.visible = false

    let convergeOrbOpacity = 0
    let purpleLightStrength = 0
    let impact = 0
    let zoom = 1
    let chromatic = 0
    let shakeX = 0
    let shakeY = 0
    let activeProgress = 0

    if (this.stage === 'CONVERGING' || this.stage === 'SNAP') {
      if (input.hasLeftHand && input.hasRightHand) {
        this.midpointUv.set(
          (input.leftUv.x + input.rightUv.x) * 0.5,
          (input.leftUv.y + input.rightUv.y) * 0.5,
        )
      } else if (input.hasLeftHand) {
        this.midpointUv.copy(input.leftUv)
      } else if (input.hasRightHand) {
        this.midpointUv.copy(input.rightUv)
      }

      const elapsedMs = input.nowMs - this.startTimeMs

      if (elapsedMs < CONVERGE_END_MS) {
        this.stage = 'CONVERGING'
        const p = elapsedMs / CONVERGE_END_MS
        activeProgress = p * 0.3
        const shrink = 1 - easeInOutCubic(p)
        const angleOffset = p * Math.PI * 3.8

        const dxBlue = this.startBlueUv.x - this.midpointUv.x
        const dyBlue = this.startBlueUv.y - this.midpointUv.y
        const cosA = Math.cos(angleOffset)
        const sinA = Math.sin(angleOffset)

        const curBlueX = this.midpointUv.x + (dxBlue * cosA - dyBlue * sinA) * shrink
        const curBlueY = this.midpointUv.y + (dxBlue * sinA + dyBlue * cosA) * shrink

        const dxRed = this.startRedUv.x - this.midpointUv.x
        const dyRed = this.startRedUv.y - this.midpointUv.y
        const curRedX = this.midpointUv.x + (dxRed * cosA - dyRed * sinA) * shrink
        const curRedY = this.midpointUv.y + (dxRed * sinA + dyRed * cosA) * shrink

        this.curBlueUv.set(curBlueX, curBlueY)
        this.curRedUv.set(curRedX, curRedY)
        convergeOrbOpacity = 1 - Math.max(0, (p - 0.85) / 0.15) * 0.5

        const orbRadius = 0.13 * input.orbScale * (1.05 - p * 0.25)
        this.placeBillboard(this.blueMesh, curBlueX, curBlueY, orbRadius, invAspect)
        this.placeBillboard(this.redMesh, curRedX, curRedY, orbRadius, invAspect)
        this.blueMesh.visible = true
        this.redMesh.visible = true
        this.blueMat.uniforms.uTime.value = elapsedSec * 1.4
        this.blueMat.uniforms.uOpacity.value = 1
        this.blueMat.uniforms.uPulse.value = p
        this.redMat.uniforms.uTime.value = elapsedSec * 1.4
        this.redMat.uniforms.uOpacity.value = 1
        this.redMat.uniforms.uPulse.value = p

        if (p > 0.52) {
          const sparkP = (p - 0.52) / 0.48
          const coreSize = 0.15 * input.orbScale * sparkP
          this.placeBillboard(
            this.purpleMesh,
            this.midpointUv.x,
            this.midpointUv.y,
            coreSize,
            invAspect,
          )
          this.purpleMesh.visible = true
          this.purpleMat.uniforms.uTime.value = elapsedSec * 1.8
          this.purpleMat.uniforms.uOpacity.value = sparkP * 0.9
          this.purpleMat.uniforms.uPulse.value = sparkP

          if (input.nowMs - this.lastLightningGenMs >= LIGHTNING_REGEN_MS) {
            this.lastLightningGenMs = input.nowMs
            this.regenerateLightningRibbons(
              this.midpointUv,
              0.16 * sparkP + 0.06,
              invAspect,
              6,
            )
          }
          this.lightningMesh.visible = true
          this.lightningMat.uniforms.uOpacity.value = sparkP * 0.75
        }

        purpleLightStrength = p * 0.55
        zoom = 1 + p * 0.02
        chromatic = p * 0.004
      } else if (elapsedMs < SNAP_END_MS) {
        this.stage = 'SNAP'
        const p = (elapsedMs - CONVERGE_END_MS) / (SNAP_END_MS - CONVERGE_END_MS)
        activeProgress = 0.3 + p * 0.1
        const snapRadius = 0.2 * input.orbScale * (0.85 + p * 0.3)
        this.placeBillboard(
          this.purpleMesh,
          this.midpointUv.x,
          this.midpointUv.y,
          snapRadius,
          invAspect,
        )
        this.purpleMesh.visible = true
        this.purpleMat.uniforms.uTime.value = elapsedSec * 1.8
        this.purpleMat.uniforms.uOpacity.value = 1
        this.purpleMat.uniforms.uPulse.value = 1
        this.carryUv.copy(this.midpointUv)

        purpleLightStrength = 1.15
        impact = 1 - p * 0.15
        zoom = 1 + 0.065 * Math.sin(p * Math.PI * 0.5)
        chromatic = 0.02
        shakeX = Math.sin(input.nowMs * 0.45) * 0.012
        shakeY = Math.cos(input.nowMs * 0.52) * 0.01
      } else {
        this.stage = 'CARRYING'
        this.carryStartMs = input.nowMs
        this.hasPrevCarrySample = false
        this.coilCharge = 0
        this.emaVx = 0
        this.emaVy = 0
        this.tipEmaVx = 0
        this.tipEmaVy = 0
        this.tipEmaVz = 0
        this.relTipSpeedEma = 0
        if (input.hands.length === 1) {
          this.carrySlot = input.hands[0].slot
        } else if (input.hands.length >= 2) {
          const d0 = Math.hypot(
            input.hands[0].palmCenter.x - this.midpointUv.x,
            1 - input.hands[0].palmCenter.y - this.midpointUv.y,
          )
          const d1 = Math.hypot(
            input.hands[1].palmCenter.x - this.midpointUv.x,
            1 - input.hands[1].palmCenter.y - this.midpointUv.y,
          )
          this.carrySlot = d0 <= d1 ? input.hands[0].slot : input.hands[1].slot
        }
      }
    }

    if (this.stage === 'CARRYING') {
      const carryElapsedMs = input.nowMs - this.carryStartMs
      activeProgress = 0.45

      const carryHand = this.pickCarryHand(input.hands)
      if (carryHand) {
        const thumbTip = carryHand.landmarks[4] ?? carryHand.indexTip
        const middleTip = carryHand.landmarks[12] ?? carryHand.indexTip
        const palmScale = Math.max(
          1e-4,
          Math.hypot(
            carryHand.landmarks[9].x - carryHand.wrist.x,
            carryHand.landmarks[9].y - carryHand.wrist.y,
          ),
        )

        const pinchDist = Math.min(
          Math.hypot(thumbTip.x - carryHand.indexTip.x, thumbTip.y - carryHand.indexTip.y),
          Math.hypot(thumbTip.x - middleTip.x, thumbTip.y - middleTip.y),
        )
        const pinchRatio = pinchDist / palmScale
        const extDist = Math.max(
          Math.hypot(carryHand.indexTip.x - carryHand.wrist.x, carryHand.indexTip.y - carryHand.wrist.y),
          Math.hypot(middleTip.x - carryHand.wrist.x, middleTip.y - carryHand.wrist.y),
        )
        const extRatio = extDist / palmScale

        const coiledNow = pinchRatio < 0.65 || extRatio < 1.38
        if (coiledNow) {
          this.coilCharge = Math.min(1, this.coilCharge + input.dtMs * 0.0045)
        } else {
          this.coilCharge = Math.max(0, this.coilCharge - input.dtMs * 0.0022)
        }

        const anchorPt =
          input.orbAnchor === 'index' ? carryHand.indexTip : carryHand.palmCenter
        const pinchMidX = (thumbTip.x + carryHand.indexTip.x) * 0.5
        const pinchMidY = (thumbTip.y + carryHand.indexTip.y) * 0.5
        const blendToFingers = this.coilCharge * 0.72
        const targetX = anchorPt.x + (pinchMidX - anchorPt.x) * blendToFingers
        const targetY = 1 - (anchorPt.y + (pinchMidY - anchorPt.y) * blendToFingers)

        const trackLerp = Math.min(1, input.dtMs * 0.032)
        this.carryUv.x += (targetX - this.carryUv.x) * trackLerp
        this.carryUv.y += (targetY - this.carryUv.y) * trackLerp

        const palmX = carryHand.palmCenter.x
        const palmY = 1 - carryHand.palmCenter.y
        const tipX = (carryHand.indexTip.x + middleTip.x) * 0.5
        const tipY = 1 - (carryHand.indexTip.y + middleTip.y) * 0.5
        const tipZ = (carryHand.indexTip.z + middleTip.z) * 0.5
        const relTipX = (tipX - palmX) / palmScale
        const relTipY = (tipY - palmY) / palmScale

        let snapReleased = false
        if (this.hasPrevCarrySample && input.dtMs > 0) {
          const dtSec = Math.max(0.004, input.dtMs * 0.001)
          const ivx = (palmX - this.prevCarryPalmX) / dtSec
          const ivy = (palmY - this.prevCarryPalmY) / dtSec
          const tvx = (tipX - this.prevCarryTipX) / dtSec
          const tvy = (tipY - this.prevCarryTipY) / dtSec
          const tvz = (tipZ - this.prevCarryTipZ) / dtSec
          const relSpeed = Math.hypot(relTipX - this.prevRelTipX, relTipY - this.prevRelTipY) / dtSec

          this.emaVx = this.emaVx * 0.45 + ivx * 0.55
          this.emaVy = this.emaVy * 0.45 + ivy * 0.55
          this.tipEmaVx = this.tipEmaVx * 0.35 + tvx * 0.65
          this.tipEmaVy = this.tipEmaVy * 0.35 + tvy * 0.65
          this.tipEmaVz = this.tipEmaVz * 0.4 + tvz * 0.6
          this.relTipSpeedEma = this.relTipSpeedEma * 0.35 + relSpeed * 0.65

          const pinchOpenRate = (pinchRatio - this.prevPinchRatio) / dtSec
          const extOpenRate = (extRatio - this.prevExtRatio) / dtSec
          if (
            this.coilCharge > 0.2 &&
            extRatio > 1.44 &&
            (pinchOpenRate > 1.35 || extOpenRate > 1.45 || this.relTipSpeedEma > REL_FLICK_SPEED_THRESHOLD)
          ) {
            snapReleased = true
          }
        }

        this.prevCarryPalmX = palmX
        this.prevCarryPalmY = palmY
        this.prevCarryTipX = tipX
        this.prevCarryTipY = tipY
        this.prevCarryTipZ = tipZ
        this.prevRelTipX = relTipX
        this.prevRelTipY = relTipY
        this.prevPinchRatio = pinchRatio
        this.prevExtRatio = extRatio
        this.hasPrevCarrySample = true

        if (carryElapsedMs >= MIN_CARRY_GUARD_MS) {
          const tipSpeed2D = Math.hypot(this.tipEmaVx, this.tipEmaVy)
          const palmSpeed2D = Math.hypot(this.emaVx, this.emaVy)
          const tipWhip = this.relTipSpeedEma >= REL_FLICK_SPEED_THRESHOLD && extRatio > 1.35
          if (
            snapReleased ||
            tipSpeed2D >= TIP_FLICK_SPEED_THRESHOLD ||
            palmSpeed2D >= FLICK_SPEED_THRESHOLD ||
            tipWhip ||
            (extRatio > 1.44 && this.tipEmaVz <= FORWARD_THRUST_THRESHOLD)
          ) {
            this.launchFromHands(input.nowMs, input.hands, true)
          }
        }
      } else {
        this.hasPrevCarrySample = false
      }

      if (this.stage === 'CARRYING' && carryElapsedMs >= MAX_CARRY_TIMEOUT_MS) {
        this.launchFromHands(input.nowMs, input.hands, false)
      }

      if (this.stage === 'CARRYING') {
        const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * (11.0 + this.coilCharge * 10.0))
        const coilShrink = 1 - this.coilCharge * 0.24
        const carryRadius = 0.145 * input.orbScale * coilShrink * (0.95 + 0.08 * pulse)
        this.placeBillboard(
          this.purpleMesh,
          this.carryUv.x,
          this.carryUv.y,
          carryRadius,
          invAspect,
        )
        this.purpleMesh.visible = true
        this.purpleMat.uniforms.uTime.value = elapsedSec * (1.6 + this.coilCharge * 1.2)
        this.purpleMat.uniforms.uOpacity.value = 1
        this.purpleMat.uniforms.uPulse.value = 0.65 + 0.35 * pulse + this.coilCharge * 0.45

        if (input.nowMs - this.lastLightningGenMs >= LIGHTNING_REGEN_MS) {
          this.lastLightningGenMs = input.nowMs
          this.regenerateLightningRibbons(
            this.carryUv,
            carryRadius * (1.45 - this.coilCharge * 0.3),
            invAspect,
            7 + Math.round(this.coilCharge * 3),
          )
        }
        this.lightningMesh.visible = true
        this.lightningMat.uniforms.uOpacity.value = 0.85 + this.coilCharge * 0.15

        this.midpointUv.copy(this.carryUv)
        purpleLightStrength = 0.68 + this.coilCharge * 0.32
      }
    }

    if (this.stage === 'BLAST') {
      const blastElapsedMs = input.nowMs - this.blastStartMs
      if (blastElapsedMs >= BLAST_DURATION_MS) {
        this.stage = 'DISSIPATE'
      } else {
        const p = blastElapsedMs / BLAST_DURATION_MS
        activeProgress = 0.5 + p * 0.38
        const surge = 1 - Math.pow(1 - Math.min(1, p * 1.1), 3.6)
        const totalDist = this.throwSpeed * 1.05
        const curX = this.launchUv.x + this.throwDir.x * totalDist * surge
        const curY = this.launchUv.y + this.throwDir.y * totalDist * surge
        this.midpointUv.set(curX, curY)

        const launchPop = p < 0.08 ? 1 - (p / 0.08) * 0.18 : 1
        const radiusBase = this.isForwardShot
          ? (0.18 + easeOutCubic(p) * 0.72) * launchPop
          : (0.16 + easeOutCubic(p) * 0.36) * launchPop
        const blastRadius = radiusBase * input.orbScale

        this.placeBillboard(this.purpleMesh, curX, curY, blastRadius, invAspect)
        this.purpleMesh.visible = true
        this.purpleMat.uniforms.uTime.value = elapsedSec * 2.1
        this.purpleMat.uniforms.uOpacity.value = 1
        this.purpleMat.uniforms.uPulse.value = 1.2 - p * 0.45

        const tailT = Math.max(0, p - 0.38) / 0.62
        const tailStartX = this.launchUv.x + (curX - this.launchUv.x) * tailT * 0.55
        const tailStartY = this.launchUv.y + (curY - this.launchUv.y) * tailT * 0.55
        const trailLen = Math.hypot(curX - tailStartX, curY - tailStartY)
        if (trailLen > 0.015) {
          this.trailMesh.visible = true
          this.trailMat.uniforms.uStartUv.value.set(tailStartX, tailStartY)
          this.trailMat.uniforms.uEndUv.value.set(curX, curY)
          this.trailMat.uniforms.uResolution.value.set(input.width, input.height)
          this.trailMat.uniforms.uTime.value = elapsedSec
          this.trailMat.uniforms.uOpacity.value = Math.max(0, 1 - p * 0.72)
          this.trailMat.uniforms.uWidth.value = Math.min(0.095, blastRadius * 0.38)
        }

        this.shockwaveMesh.visible = true
        this.shockwaveMat.uniforms.uProgress.value = easeOutCubic(p)
        this.shockwaveMat.uniforms.uOpacity.value = Math.max(0, 1 - p * 0.85)
        this.shockwaveMat.uniforms.uOriginUv.value.copy(this.launchUv)
        this.shockwaveMat.uniforms.uResolution.value.set(input.width, input.height)
        this.shockwaveMat.uniforms.uTime.value = elapsedSec

        if (input.nowMs - this.lastLightningGenMs >= LIGHTNING_REGEN_MS) {
          this.lastLightningGenMs = input.nowMs
          this.regenerateLightningRibbons(
            this.midpointUv,
            blastRadius * 1.9,
            invAspect,
            ARC_COUNT,
            -this.throwDir.x,
            -this.throwDir.y,
            this.isForwardShot ? 0 : 0.45,
          )
        }
        this.lightningMesh.visible = true
        this.lightningMat.uniforms.uOpacity.value = Math.max(0, 1 - p * 0.45)

        const decay = 1 - p
        if (blastElapsedMs < 75) {
          impact = (1 - blastElapsedMs / 75) * 0.85
        }
        purpleLightStrength = 1.2 * (0.35 + 0.65 * decay)
        zoom = 1 + 0.09 * decay * decay
        chromatic = 0.024 * decay * decay
        shakeX = Math.sin(input.nowMs * 0.38) * 0.017 * decay * decay
        shakeY = Math.cos(input.nowMs * 0.45) * 0.014 * decay * decay
      }
    }

    if (this.stage === 'DISSIPATE') {
      const dissElapsedMs = input.nowMs - (this.blastStartMs + BLAST_DURATION_MS)
      if (dissElapsedMs >= DISSIPATE_DURATION_MS) {
        this.reset()
        return {
          stage: 'IDLE',
          progress: 0,
          active: false,
          suppressHandOrbs: false,
          midpointUv: this.midpointUv,
          convergeBlueUv: this.curBlueUv,
          convergeRedUv: this.curRedUv,
          convergeOrbOpacity: 0,
          purpleLightStrength: 0,
          impact: 0,
          zoom: 1,
          chromatic: 0,
          shakeX: 0,
          shakeY: 0,
        }
      }

      const p = dissElapsedMs / DISSIPATE_DURATION_MS
      activeProgress = 0.88 + p * 0.12
      const fade = 1 - easeOutCubic(p)
      const radius = (this.isForwardShot ? 0.85 : 0.5) * input.orbScale * (1 - p * 0.3)

      this.placeBillboard(
        this.purpleMesh,
        this.midpointUv.x,
        this.midpointUv.y,
        radius,
        invAspect,
      )
      this.purpleMesh.visible = fade > 0.01
      this.purpleMat.uniforms.uTime.value = elapsedSec * 1.5
      this.purpleMat.uniforms.uOpacity.value = fade
      this.purpleMat.uniforms.uPulse.value = fade

      if (fade > 0.15) {
        if (input.nowMs - this.lastLightningGenMs >= LIGHTNING_REGEN_MS) {
          this.lastLightningGenMs = input.nowMs
          this.regenerateLightningRibbons(this.midpointUv, radius * 1.4, invAspect, 8)
        }
        this.lightningMesh.visible = true
        this.lightningMat.uniforms.uOpacity.value = fade * 0.65
      }

      purpleLightStrength = 0.45 * fade
    }

    return {
      stage: this.stage,
      progress: activeProgress,
      active: true,
      suppressHandOrbs: true,
      midpointUv: this.midpointUv,
      convergeBlueUv: this.curBlueUv,
      convergeRedUv: this.curRedUv,
      convergeOrbOpacity,
      purpleLightStrength,
      impact,
      zoom,
      chromatic,
      shakeX,
      shakeY,
    }
  }

  private placeBillboard(
    mesh: THREE.Mesh,
    uvX: number,
    uvY: number,
    radius: number,
    invAspect: number,
  ): void {
    mesh.position.set(uvX * 2 - 1, uvY * 2 - 1, 0)
    mesh.scale.set(radius * invAspect, radius, 1)
  }

  private regenerateLightningRibbons(
    centerUv: THREE.Vector2,
    maxRadius: number,
    invAspect: number,
    activeCount: number,
    wakeX = 0,
    wakeY = 0,
    wakeBias = 0,
  ): void {
    const aspect = 1 / invAspect
    const originX = centerUv.x * 2 - 1
    const originY = centerUv.y * 2 - 1
    const baseHalfWidth = 0.017
    const count = Math.min(ARC_COUNT, activeCount)
    const wakeAngle = Math.atan2(wakeY, wakeX)

    let posOffset = 0
    let uvOffset = 0

    for (let arc = 0; arc < ARC_COUNT; arc++) {
      if (arc >= count) {
        for (let i = 0; i < ARC_POINTS; i++) {
          this.lightningPositions[posOffset++] = originX
          this.lightningPositions[posOffset++] = originY
          this.lightningPositions[posOffset++] = 0
          this.lightningPositions[posOffset++] = originX
          this.lightningPositions[posOffset++] = originY
          this.lightningPositions[posOffset++] = 0
          this.lightningUvs[uvOffset++] = 0
          this.lightningUvs[uvOffset++] = 0
          this.lightningUvs[uvOffset++] = 0
          this.lightningUvs[uvOffset++] = 0
        }
        continue
      }

      const uniformAngle = (arc / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.55
      const tailAngle = wakeAngle + (Math.random() - 0.5) * 1.1
      const baseAngle =
        wakeBias > 0 && arc % 2 === 0 ? tailAngle : uniformAngle
      const reach =
        maxRadius *
        (wakeBias > 0 && arc % 2 === 0
          ? 1.15 + Math.random() * 1.1
          : 0.7 + Math.random() * 0.95)
      const endX = originX + Math.cos(baseAngle) * reach * invAspect
      const endY = originY + Math.sin(baseAngle) * reach

      this.arcPointsX[0] = originX
      this.arcPointsY[0] = originY
      this.arcPointsX[ARC_SEGMENTS] = endX
      this.arcPointsY[ARC_SEGMENTS] = endY

      this.subdivideBolt(0, ARC_SEGMENTS, 0.24 * reach, aspect, invAspect)

      for (let i = 0; i < ARC_POINTS; i++) {
        const px = this.arcPointsX[i]
        const py = this.arcPointsY[i]

        const prevIdx = i > 0 ? i - 1 : 0
        const nextIdx = i < ARC_SEGMENTS ? i + 1 : ARC_SEGMENTS
        const tx = (this.arcPointsX[nextIdx] - this.arcPointsX[prevIdx]) * aspect
        const ty = this.arcPointsY[nextIdx] - this.arcPointsY[prevIdx]
        const len = Math.max(Math.sqrt(tx * tx + ty * ty), 1e-5)

        const nx = (-ty / len) * invAspect
        const ny = tx / len
        const t = i / ARC_SEGMENTS
        const taper = (1 - t * 0.65) * baseHalfWidth

        this.lightningPositions[posOffset++] = px - nx * taper
        this.lightningPositions[posOffset++] = py - ny * taper
        this.lightningPositions[posOffset++] = 0

        this.lightningPositions[posOffset++] = px + nx * taper
        this.lightningPositions[posOffset++] = py + ny * taper
        this.lightningPositions[posOffset++] = 0

        this.lightningUvs[uvOffset++] = t
        this.lightningUvs[uvOffset++] = 0

        this.lightningUvs[uvOffset++] = t
        this.lightningUvs[uvOffset++] = 1
      }
    }

    const posAttr = this.lightningMesh.geometry.getAttribute('position') as THREE.BufferAttribute
    const uvAttr = this.lightningMesh.geometry.getAttribute('uv') as THREE.BufferAttribute
    posAttr.needsUpdate = true
    uvAttr.needsUpdate = true
  }

  private subdivideBolt(
    startIdx: number,
    endIdx: number,
    dispScale: number,
    aspect: number,
    invAspect: number,
  ): void {
    if (endIdx - startIdx <= 1) {
      return
    }
    const midIdx = (startIdx + endIdx) >> 1
    const ax = this.arcPointsX[startIdx]
    const ay = this.arcPointsY[startIdx]
    const bx = this.arcPointsX[endIdx]
    const by = this.arcPointsY[endIdx]

    const dx = (bx - ax) * aspect
    const dy = by - ay
    const len = Math.max(Math.sqrt(dx * dx + dy * dy), 1e-5)
    const perpX = (-dy / len) * invAspect
    const perpY = dx / len
    const offset = (Math.random() - 0.5) * dispScale

    this.arcPointsX[midIdx] = (ax + bx) * 0.5 + perpX * offset
    this.arcPointsY[midIdx] = (ay + by) * 0.5 + perpY * offset

    this.subdivideBolt(startIdx, midIdx, dispScale * 0.56, aspect, invAspect)
    this.subdivideBolt(midIdx, endIdx, dispScale * 0.56, aspect, invAspect)
  }

  dispose(): void {
    this.blueMat.dispose()
    this.redMat.dispose()
    this.purpleMat.dispose()
    this.shockwaveMat.dispose()
    this.trailMat.dispose()
    this.lightningMat.dispose()
    this.lightningMesh.geometry.dispose()
  }
}
