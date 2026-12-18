import * as THREE from 'three'
import type { HollowPurpleStage } from '../../engine/types'
import { createEnergyOrbMaterial } from '../shaders/energyOrb'

const CONVERGE_END_MS = 350
const SNAP_END_MS = 430
const BLAST_END_MS = 1650
const TOTAL_DURATION_MS = 2150

const ARC_COUNT = 8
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

  float jitter = (noise(vec2(angle * 5.0, uTime * 16.0)) - 0.5) * 0.035;
  float radius = uProgress * 1.65;
  float primaryRing = exp(-abs(dist + jitter - radius) * 44.0);
  float secondaryRing = exp(-abs(dist - radius * 0.72) * 32.0) * 0.5;

  vec3 violet = vec3(1.55, 0.32, 2.85);
  vec3 whiteHot = vec3(3.1, 2.2, 3.8);
  vec3 col = violet * secondaryRing + mix(violet, whiteHot, primaryRing) * primaryRing * 1.4;

  float alpha = clamp((primaryRing + secondaryRing) * uOpacity, 0.0, 1.0);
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
  float tipFade = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.72, vUv.x);

  vec3 violet = vec3(1.35, 0.28, 2.85);
  vec3 whiteHot = vec3(3.4, 2.6, 4.2);
  vec3 col = mix(violet, whiteHot, core) * (halo * 0.8 + core * 1.65);

  float alpha = clamp(halo * tipFade * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}
`

export interface HollowPurpleUpdateInput {
  nowMs: number
  aspect: number
  orbScale: number
  width: number
  height: number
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

function easeInCubic(t: number): number {
  return t * t * t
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
  private readonly lightningMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>

  private readonly blueMat: THREE.ShaderMaterial
  private readonly redMat: THREE.ShaderMaterial
  private readonly purpleMat: THREE.ShaderMaterial
  private readonly shockwaveMat: THREE.ShaderMaterial
  private readonly lightningMat: THREE.ShaderMaterial

  private readonly lightningPositions: Float32Array
  private readonly lightningUvs: Float32Array
  private readonly arcPointsX = new Float32Array(ARC_POINTS)
  private readonly arcPointsY = new Float32Array(ARC_POINTS)

  private stage: HollowPurpleStage = 'IDLE'
  private startTimeMs = 0
  private lastLightningGenMs = -10000

  private readonly startBlueUv = new THREE.Vector2(0.3, 0.52)
  private readonly startRedUv = new THREE.Vector2(0.7, 0.52)
  private readonly curBlueUv = new THREE.Vector2(0.3, 0.52)
  private readonly curRedUv = new THREE.Vector2(0.7, 0.52)
  private readonly midpointUv = new THREE.Vector2(0.5, 0.52)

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

    this.lightningMesh = new THREE.Mesh(lightningGeom, this.lightningMat)
    this.lightningMesh.frustumCulled = false
    this.lightningMesh.visible = false
    this.lightningMesh.renderOrder = 4

    scene.add(this.shockwaveMesh)
    scene.add(this.blueMesh)
    scene.add(this.redMesh)
    scene.add(this.purpleMesh)
    scene.add(this.lightningMesh)
  }

  get active(): boolean {
    return this.stage !== 'IDLE'
  }

  trigger(
    nowMs: number,
    hasLeftHand: boolean,
    hasRightHand: boolean,
    leftUv: THREE.Vector2,
    rightUv: THREE.Vector2,
  ): boolean {
    if (this.stage !== 'IDLE') {
      return false
    }

    this.stage = 'CONVERGING'
    this.startTimeMs = nowMs
    this.lastLightningGenMs = -10000

    if (hasLeftHand && hasRightHand) {
      this.startBlueUv.copy(leftUv)
      this.startRedUv.copy(rightUv)
      this.midpointUv.set((leftUv.x + rightUv.x) * 0.5, (leftUv.y + rightUv.y) * 0.5)
    } else {
      this.startBlueUv.set(0.3, 0.52)
      this.startRedUv.set(0.7, 0.52)
      this.midpointUv.set(0.5, 0.52)
    }

    return true
  }

  reset(): void {
    this.stage = 'IDLE'
    this.blueMesh.visible = false
    this.redMesh.visible = false
    this.purpleMesh.visible = false
    this.shockwaveMesh.visible = false
    this.lightningMesh.visible = false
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

    const elapsedMs = input.nowMs - this.startTimeMs
    if (elapsedMs >= TOTAL_DURATION_MS) {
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

    if (input.hasLeftHand && input.hasRightHand && elapsedMs < SNAP_END_MS) {
      this.midpointUv.set(
        (input.leftUv.x + input.rightUv.x) * 0.5,
        (input.leftUv.y + input.rightUv.y) * 0.5,
      )
    }

    const elapsedSec = elapsedMs * 0.001
    const overallProgress = Math.min(1, elapsedMs / TOTAL_DURATION_MS)
    const invAspect = 1 / Math.max(input.aspect, 0.1)

    this.blueMesh.visible = false
    this.redMesh.visible = false
    this.purpleMesh.visible = false
    this.shockwaveMesh.visible = false
    this.lightningMesh.visible = false

    let convergeOrbOpacity = 0
    let purpleLightStrength = 0
    let impact = 0
    let zoom = 1
    let chromatic = 0
    let shakeX = 0
    let shakeY = 0

    if (elapsedMs < CONVERGE_END_MS) {
      this.stage = 'CONVERGING'
      const p = elapsedMs / CONVERGE_END_MS
      const shrink = 1 - easeInCubic(p)
      const angleOffset = p * Math.PI * 2.5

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
      convergeOrbOpacity = 1

      const orbRadius = 0.17 * input.orbScale * (1 - p * 0.25)
      this.placeBillboard(this.blueMesh, curBlueX, curBlueY, orbRadius, invAspect)
      this.placeBillboard(this.redMesh, curRedX, curRedY, orbRadius, invAspect)
      this.blueMesh.visible = true
      this.redMesh.visible = true
      this.blueMat.uniforms.uTime.value = elapsedSec
      this.blueMat.uniforms.uOpacity.value = 1
      this.blueMat.uniforms.uPulse.value = p
      this.redMat.uniforms.uTime.value = elapsedSec
      this.redMat.uniforms.uOpacity.value = 1
      this.redMat.uniforms.uPulse.value = p

      purpleLightStrength = p * 0.45
      zoom = 1 + p * 0.02
      chromatic = p * 0.004
    } else if (elapsedMs < SNAP_END_MS) {
      this.stage = 'SNAP'
      const p = (elapsedMs - CONVERGE_END_MS) / (SNAP_END_MS - CONVERGE_END_MS)
      const snapRadius = 0.24 * input.orbScale * (0.85 + p * 0.4)
      this.placeBillboard(
        this.purpleMesh,
        this.midpointUv.x,
        this.midpointUv.y,
        snapRadius,
        invAspect,
      )
      this.purpleMesh.visible = true
      this.purpleMat.uniforms.uTime.value = elapsedSec
      this.purpleMat.uniforms.uOpacity.value = 1
      this.purpleMat.uniforms.uPulse.value = 1

      purpleLightStrength = 1.35
      impact = 1 - p * 0.15
      zoom = 1 + 0.08 * Math.sin(p * Math.PI * 0.5)
      chromatic = 0.024
      shakeX = Math.sin(input.nowMs * 0.45) * 0.015
      shakeY = Math.cos(input.nowMs * 0.52) * 0.012
    } else if (elapsedMs < BLAST_END_MS) {
      this.stage = 'BLAST'
      const p = (elapsedMs - SNAP_END_MS) / (BLAST_END_MS - SNAP_END_MS)
      const surge = easeOutCubic(Math.min(1, p * 1.45))
      const blastRadius = (0.22 + surge * 0.48) * input.orbScale

      this.placeBillboard(
        this.purpleMesh,
        this.midpointUv.x,
        this.midpointUv.y,
        blastRadius,
        invAspect,
      )
      this.purpleMesh.visible = true
      this.purpleMat.uniforms.uTime.value = elapsedSec
      this.purpleMat.uniforms.uOpacity.value = 1
      this.purpleMat.uniforms.uPulse.value = 1 - p * 0.4

      this.shockwaveMesh.visible = true
      this.shockwaveMat.uniforms.uProgress.value = easeOutCubic(p)
      this.shockwaveMat.uniforms.uOpacity.value = Math.max(0, 1 - p * 0.85)
      this.shockwaveMat.uniforms.uOriginUv.value.copy(this.midpointUv)
      this.shockwaveMat.uniforms.uResolution.value.set(input.width, input.height)
      this.shockwaveMat.uniforms.uTime.value = elapsedSec

      if (input.nowMs - this.lastLightningGenMs >= LIGHTNING_REGEN_MS) {
        this.lastLightningGenMs = input.nowMs
        this.regenerateLightningRibbons(blastRadius * 1.75, invAspect)
      }
      this.lightningMesh.visible = true
      this.lightningMat.uniforms.uOpacity.value = Math.max(0, 1 - p * 0.5)

      const decay = 1 - p
      purpleLightStrength = 1.25 * (0.45 + 0.55 * decay)
      zoom = 1 + 0.08 * decay * decay
      chromatic = 0.022 * decay * decay
      shakeX = Math.sin(input.nowMs * 0.36) * 0.018 * decay * decay
      shakeY = Math.cos(input.nowMs * 0.43) * 0.014 * decay * decay
    } else {
      this.stage = 'DISSIPATE'
      const p = (elapsedMs - BLAST_END_MS) / (TOTAL_DURATION_MS - BLAST_END_MS)
      const fade = 1 - easeOutCubic(p)
      const radius = 0.7 * input.orbScale * (1 - p * 0.28)

      this.placeBillboard(
        this.purpleMesh,
        this.midpointUv.x,
        this.midpointUv.y,
        radius,
        invAspect,
      )
      this.purpleMesh.visible = fade > 0.01
      this.purpleMat.uniforms.uTime.value = elapsedSec
      this.purpleMat.uniforms.uOpacity.value = fade
      this.purpleMat.uniforms.uPulse.value = fade

      if (fade > 0.15) {
        if (input.nowMs - this.lastLightningGenMs >= LIGHTNING_REGEN_MS) {
          this.lastLightningGenMs = input.nowMs
          this.regenerateLightningRibbons(radius * 1.4, invAspect)
        }
        this.lightningMesh.visible = true
        this.lightningMat.uniforms.uOpacity.value = fade * 0.65
      }

      purpleLightStrength = 0.55 * fade
    }

    return {
      stage: this.stage,
      progress: overallProgress,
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

  private regenerateLightningRibbons(maxRadius: number, invAspect: number): void {
    const aspect = 1 / invAspect
    const originX = this.midpointUv.x * 2 - 1
    const originY = this.midpointUv.y * 2 - 1
    const baseHalfWidth = 0.017

    let posOffset = 0
    let uvOffset = 0

    for (let arc = 0; arc < ARC_COUNT; arc++) {
      const baseAngle =
        (arc / ARC_COUNT) * Math.PI * 2 + (Math.random() - 0.5) * 0.55
      const reach = maxRadius * (0.7 + Math.random() * 0.95)
      const endX = originX + Math.cos(baseAngle) * reach * invAspect
      const endY = originY + Math.sin(baseAngle) * reach

      this.arcPointsX[0] = originX
      this.arcPointsY[0] = originY
      this.arcPointsX[ARC_SEGMENTS] = endX
      this.arcPointsY[ARC_SEGMENTS] = endY

      this.subdivideBolt(0, ARC_SEGMENTS, 0.22 * reach, aspect, invAspect)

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
    this.lightningMat.dispose()
    this.lightningMesh.geometry.dispose()
  }
}
