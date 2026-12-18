import * as THREE from 'three'
import type { CrowTransitionState } from '../../engine/types'
import { FALLBACK_TORSO_BOX, type SilhouetteBox } from '../../vision/maskBuffer'

export const MAX_CROWS = 220
export const DEFAULT_CROW_COUNT = 120
export const MIN_CROW_COUNT = 50
export const HERO_CROW_COUNT = 4
export const MAX_FEATHERS = 72

const DISAPPEAR_DURATION_MS = 750
const RESPAWN_DURATION_MS = 850
const CAMERA_Z = 5.0
const CAMERA_FOV_DEG = 45
const HALF_VIEW_H = Math.tan((CAMERA_FOV_DEG * 0.5 * Math.PI) / 180) * CAMERA_Z
const HALF_VIEW_W = HALF_VIEW_H * (16 / 9)

const CROW_VERTEX = `
attribute float aWingSide;
attribute float aSpan;

attribute float aPhase;
attribute float aFlapSpeed;
attribute float aScale;
attribute float aTint;
attribute float aHero;

uniform float uTime;

varying vec3 vNormalWorld;
varying vec3 vViewPos;
varying vec3 vLocalPos;
varying float vTint;
varying float vHero;

void main() {
  vec3 pos = position;

  float flapWave = sin(uTime * aFlapSpeed + aPhase - aSpan * 0.72);
  float absSide = abs(aWingSide);
  pos.y += absSide * flapWave * aSpan * 0.44;
  pos.x -= aWingSide * abs(flapWave) * aSpan * 0.14;
  pos.z -= absSide * cos(uTime * aFlapSpeed + aPhase) * aSpan * 0.06;

  pos *= aScale;
  vLocalPos = position;
  vTint = aTint;
  vHero = aHero;

  vec3 objNorm = normal;
  objNorm.y += absSide * 0.25;
  objNorm = normalize(objNorm);

  vec4 worldPos = vec4(pos, 1.0);
  vec3 worldNorm = objNorm;

  #ifdef USE_INSTANCING
    worldPos = instanceMatrix * worldPos;
    mat3 instMat = mat3(instanceMatrix);
    worldNorm = normalize(instMat * worldNorm);
  #endif

  vec4 mvPosition = modelViewMatrix * worldPos;
  vNormalWorld = normalize(normalMatrix * worldNorm);
  vViewPos = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
}
`

const CROW_FRAGMENT = `
precision highp float;

uniform float uOpacity;

varying vec3 vNormalWorld;
varying vec3 vViewPos;
varying vec3 vLocalPos;
varying float vTint;
varying float vHero;

void main() {
  if (uOpacity <= 0.01) {
    discard;
  }

  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewPos);

  vec3 baseObsidian = mix(vec3(0.016, 0.018, 0.032), vec3(0.055, 0.062, 0.098), vTint);
  float topSheen = clamp(dot(N, normalize(vec3(0.0, 0.85, 0.52))), 0.0, 1.0);
  float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.3);
  vec3 slateHighlight = vec3(0.14, 0.18, 0.28) * (topSheen * 0.52 + rim * 0.82);

  vec3 col = baseObsidian + slateHighlight;

  if (vHero > 0.5) {
    float dEyeR = length(vLocalPos - vec3(0.045, 0.078, 0.365));
    float dEyeL = length(vLocalPos - vec3(-0.045, 0.078, 0.365));
    float dEye = min(dEyeR, dEyeL);
    float eyePin = smoothstep(0.034, 0.008, dEye);
    col = mix(col, vec3(2.95, 0.14, 0.18), eyePin);
  }

  gl_FragColor = vec4(col, uOpacity);
}
`

const FEATHER_VERTEX = `
attribute float aPhase;
attribute float aTint;

uniform float uTime;

varying vec2 vUv;
varying float vTint;

void main() {
  vUv = uv;
  vTint = aTint;

  vec3 pos = position;
  float bend = sin(uTime * 8.0 + aPhase) * 0.08 * (uv.y - 0.5);
  pos.z += bend;

  vec4 worldPos = vec4(pos, 1.0);
  #ifdef USE_INSTANCING
    worldPos = instanceMatrix * worldPos;
  #endif

  gl_Position = projectionMatrix * modelViewMatrix * worldPos;
}
`

const FEATHER_FRAGMENT = `
precision highp float;

uniform float uOpacity;

varying vec2 vUv;
varying float vTint;

void main() {
  if (uOpacity <= 0.01) {
    discard;
  }

  vec2 p = vUv - 0.5;
  float shape = abs(p.x) * 2.8 + abs(p.y) * 1.45;
  if (shape > 0.72) {
    discard;
  }

  float edge = smoothstep(0.72, 0.35, shape);
  vec3 col = mix(vec3(0.018, 0.02, 0.035), vec3(0.11, 0.13, 0.2), vTint * 0.7 + edge * 0.3);
  gl_FragColor = vec4(col, edge * uOpacity);
}
`

interface CrowSeed {
  spawnOffsetX: number
  spawnOffsetY: number
  spawnOffsetZ: number
  outDirX: number
  outDirY: number
  outDirZ: number
  swirlFreq: number
  swirlAmp: number
  offscreenX: number
  offscreenY: number
  offscreenZ: number
  heroSide: number
  heroSweepY: number
  heroTimingBias: number
}

interface FeatherSeed {
  offsetX: number
  offsetY: number
  offsetZ: number
  velX: number
  velY: number
  velZ: number
  spinSpeed: number
  phase: number
}

export interface CrowUpdateResult {
  state: CrowTransitionState
  progress: number
  dissolve: number
  inkVignette: number
  shakeX: number
  shakeY: number
  activeCrows: number
}

function easeOutCubic(t: number): number {
  const inv = 1 - t
  return 1 - inv * inv * inv
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) * 0.5
}

function buildCrowGeometry(): THREE.BufferGeometry {
  const vertices: number[] = []
  const wingSides: number[] = []
  const spans: number[] = []
  const indices: number[] = []

  const addVertex = (x: number, y: number, z: number, wingSide: number, span: number): number => {
    const idx = vertices.length / 3
    vertices.push(x, y, z)
    wingSides.push(wingSide)
    spans.push(span)
    return idx
  }

  const beak = addVertex(0, 0.02, 0.58, 0, 0)
  const headTop = addVertex(0, 0.11, 0.36, 0, 0)
  const headL = addVertex(-0.075, 0.06, 0.34, 0, 0)
  const headR = addVertex(0.075, 0.06, 0.34, 0, 0)
  const chest = addVertex(0, -0.08, 0.22, 0, 0)
  const back = addVertex(0, 0.09, 0.04, 0, 0)
  const shoulderL = addVertex(-0.09, 0.04, 0.14, 0, 0)
  const shoulderR = addVertex(0.09, 0.04, 0.14, 0, 0)
  const tailRoot = addVertex(0, 0.02, -0.24, 0, 0)
  const tailL = addVertex(-0.18, 0.05, -0.64, 0, 0)
  const tailC = addVertex(0, 0.02, -0.68, 0, 0)
  const tailR = addVertex(0.18, 0.05, -0.64, 0, 0)

  const wingL_midLead = addVertex(-0.5, 0.08, 0.22, -1, 0.48)
  const wingL_midTrail = addVertex(-0.46, 0.02, -0.18, -1, 0.45)
  const wingL_tip = addVertex(-1.08, 0.12, -0.08, -1, 1.0)
  const wingL_tipTrail = addVertex(-0.92, 0.04, -0.34, -1, 0.88)

  const wingR_midLead = addVertex(0.5, 0.08, 0.22, 1, 0.48)
  const wingR_midTrail = addVertex(0.46, 0.02, -0.18, 1, 0.45)
  const wingR_tip = addVertex(1.08, 0.12, -0.08, 1, 1.0)
  const wingR_tipTrail = addVertex(0.92, 0.04, -0.34, 1, 0.88)

  indices.push(
    beak, headTop, headL,
    beak, headR, headTop,
    beak, headL, chest,
    beak, chest, headR,
    headTop, back, headL,
    headTop, headR, back,
    headL, back, shoulderL,
    headR, shoulderR, back,
    headL, shoulderL, chest,
    headR, chest, shoulderR,
    back, tailRoot, shoulderL,
    back, shoulderR, tailRoot,
    chest, shoulderL, tailRoot,
    chest, tailRoot, shoulderR,
    tailRoot, tailL, tailC,
    tailRoot, tailC, tailR,

    shoulderL, wingL_midLead, wingL_midTrail,
    shoulderL, wingL_midTrail, tailRoot,
    wingL_midLead, wingL_tip, wingL_tipTrail,
    wingL_midLead, wingL_tipTrail, wingL_midTrail,

    shoulderR, wingR_midTrail, wingR_midLead,
    shoulderR, tailRoot, wingR_midTrail,
    wingR_midLead, wingR_tipTrail, wingR_tip,
    wingR_midLead, wingR_midTrail, wingR_tipTrail,
  )

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('aWingSide', new THREE.Float32BufferAttribute(wingSides, 1))
  geometry.setAttribute('aSpan', new THREE.Float32BufferAttribute(spans, 1))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export class CrowFlockEffect {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera

  private readonly crowMesh: THREE.InstancedMesh
  private readonly crowMaterial: THREE.ShaderMaterial
  private readonly featherMesh: THREE.InstancedMesh
  private readonly featherMaterial: THREE.ShaderMaterial

  private readonly crowSeeds: CrowSeed[] = []
  private readonly featherSeeds: FeatherSeed[] = []
  private readonly dummy = new THREE.Object3D()

  private state: CrowTransitionState = 'VISIBLE'
  private stateStartMs = 0
  private activeCrowCount = DEFAULT_CROW_COUNT
  private cachedBox: SilhouetteBox = { ...FALLBACK_TORSO_BOX }

  constructor() {
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV_DEG, 16 / 9, 0.1, 40)
    this.camera.position.set(0, 0, CAMERA_Z)
    this.camera.lookAt(0, 0, 0)

    const crowGeometry = buildCrowGeometry()

    const phases = new Float32Array(MAX_CROWS)
    const flapSpeeds = new Float32Array(MAX_CROWS)
    const scales = new Float32Array(MAX_CROWS)
    const tints = new Float32Array(MAX_CROWS)
    const heroes = new Float32Array(MAX_CROWS)

    for (let i = 0; i < MAX_CROWS; i++) {
      const isHero = i < HERO_CROW_COUNT
      phases[i] = Math.random() * Math.PI * 2
      flapSpeeds[i] = isHero ? 15.5 + Math.random() * 3.0 : 12.5 + Math.random() * 7.5
      scales[i] = isHero ? 0.42 + Math.random() * 0.08 : 0.18 + Math.random() * 0.17
      tints[i] = Math.random()
      heroes[i] = isHero ? 1 : 0

      const angle = Math.random() * Math.PI * 2
      const upBias = 0.25 + Math.random() * 0.75
      const radialSpeed = 1.6 + Math.random() * 2.8

      const edgeSide = i % 4
      let offX = (Math.random() - 0.5) * HALF_VIEW_W * 2.6
      let offY = (Math.random() - 0.5) * HALF_VIEW_H * 2.6
      if (edgeSide === 0) offX = -HALF_VIEW_W * (1.25 + Math.random() * 0.5)
      else if (edgeSide === 1) offX = HALF_VIEW_W * (1.25 + Math.random() * 0.5)
      else if (edgeSide === 2) offY = HALF_VIEW_H * (1.25 + Math.random() * 0.5)
      else offY = -HALF_VIEW_H * (1.25 + Math.random() * 0.5)

      this.crowSeeds.push({
        spawnOffsetX: Math.random() - 0.5,
        spawnOffsetY: Math.random() - 0.5,
        spawnOffsetZ: (Math.random() - 0.5) * 0.85,
        outDirX: Math.cos(angle) * radialSpeed,
        outDirY: Math.sin(angle) * radialSpeed * 0.7 + upBias,
        outDirZ: (Math.random() - 0.35) * 3.2,
        swirlFreq: 4.5 + Math.random() * 4.5,
        swirlAmp: 0.28 + Math.random() * 0.55,
        offscreenX: offX,
        offscreenY: offY,
        offscreenZ: (Math.random() - 0.5) * 2.5,
        heroSide: i % 2 === 0 ? -1 : 1,
        heroSweepY: -0.35 + (i / Math.max(1, HERO_CROW_COUNT - 1)) * 0.7,
        heroTimingBias: (i - 1.5) * 0.035,
      })
    }

    crowGeometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1))
    crowGeometry.setAttribute('aFlapSpeed', new THREE.InstancedBufferAttribute(flapSpeeds, 1))
    crowGeometry.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1))
    crowGeometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 1))
    crowGeometry.setAttribute('aHero', new THREE.InstancedBufferAttribute(heroes, 1))

    this.crowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexShader: CROW_VERTEX,
      fragmentShader: CROW_FRAGMENT,
      transparent: true,
      depthTest: true,
      depthWrite: true,
      side: THREE.DoubleSide,
    })

    this.crowMesh = new THREE.InstancedMesh(crowGeometry, this.crowMaterial, MAX_CROWS)
    this.crowMesh.count = this.activeCrowCount
    this.crowMesh.frustumCulled = false
    this.crowMesh.visible = false
    this.scene.add(this.crowMesh)

    const featherGeo = new THREE.PlaneGeometry(0.14, 0.26)
    const fPhases = new Float32Array(MAX_FEATHERS)
    const fTints = new Float32Array(MAX_FEATHERS)

    for (let i = 0; i < MAX_FEATHERS; i++) {
      const ph = Math.random() * Math.PI * 2
      fPhases[i] = ph
      fTints[i] = Math.random()
      this.featherSeeds.push({
        offsetX: Math.random() - 0.5,
        offsetY: Math.random() - 0.5,
        offsetZ: (Math.random() - 0.5) * 1.4,
        velX: (Math.random() - 0.5) * 2.4,
        velY: -0.7 - Math.random() * 1.5,
        velZ: (Math.random() - 0.25) * 2.0,
        spinSpeed: (Math.random() - 0.5) * 9.0,
        phase: ph,
      })
    }

    featherGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(fPhases, 1))
    featherGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(fTints, 1))

    this.featherMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      vertexShader: FEATHER_VERTEX,
      fragmentShader: FEATHER_FRAGMENT,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    this.featherMesh = new THREE.InstancedMesh(featherGeo, this.featherMaterial, MAX_FEATHERS)
    this.featherMesh.count = MAX_FEATHERS
    this.featherMesh.frustumCulled = false
    this.featherMesh.visible = false
    this.scene.add(this.featherMesh)
  }

  getState(): CrowTransitionState {
    return this.state
  }

  getCrowCount(): number {
    return this.activeCrowCount
  }

  setCrowCount(count: number): void {
    const clamped = Math.max(MIN_CROW_COUNT, Math.min(MAX_CROWS, Math.round(count)))
    this.activeCrowCount = clamped
    this.crowMesh.count = clamped
  }

  triggerToggle(nowMs: number, liveBox: SilhouetteBox | null): boolean {
    if (this.state === 'DISAPPEARING' || this.state === 'RESPAWNING') {
      return false
    }

    if (liveBox) {
      this.cachedBox = { ...liveBox }
    }

    if (this.state === 'VISIBLE') {
      this.state = 'DISAPPEARING'
      this.stateStartMs = nowMs
      return true
    }

    if (this.state === 'HIDDEN') {
      this.state = 'RESPAWNING'
      this.stateStartMs = nowMs
      return true
    }

    return false
  }

  reset(): void {
    this.state = 'VISIBLE'
    this.crowMesh.visible = false
    this.featherMesh.visible = false
  }

  update(nowMs: number, liveBox: SilhouetteBox | null): CrowUpdateResult {
    const elapsedSec = nowMs * 0.001

    if (this.state === 'VISIBLE') {
      if (liveBox) {
        this.cachedBox = { ...liveBox }
      }
      this.crowMesh.visible = false
      this.featherMesh.visible = false
      return {
        state: 'VISIBLE',
        progress: 0,
        dissolve: 0,
        inkVignette: 0,
        shakeX: 0,
        shakeY: 0,
        activeCrows: 0,
      }
    }

    if (this.state === 'HIDDEN') {
      if (liveBox) {
        this.cachedBox = { ...liveBox }
      }
      this.crowMesh.visible = false
      this.featherMesh.visible = false
      return {
        state: 'HIDDEN',
        progress: 1,
        dissolve: 1,
        inkVignette: 0,
        shakeX: 0,
        shakeY: 0,
        activeCrows: 0,
      }
    }

    if (this.state === 'DISAPPEARING') {
      const elapsedMs = nowMs - this.stateStartMs
      if (elapsedMs >= DISAPPEAR_DURATION_MS) {
        this.state = 'HIDDEN'
        this.crowMesh.visible = false
        this.featherMesh.visible = false
        return {
          state: 'HIDDEN',
          progress: 1,
          dissolve: 1,
          inkVignette: 0,
          shakeX: 0,
          shakeY: 0,
          activeCrows: 0,
        }
      }

      const p = elapsedMs / DISAPPEAR_DURATION_MS
      const dissolve = easeInOutQuad(Math.min(1, p * 1.15))
      const opacity = p < 0.72 ? 1 : Math.max(0, 1 - (p - 0.72) / 0.28)

      this.updateDisappearFlock(p, elapsedSec, opacity)

      const vigCurve = Math.sin(Math.min(1, p * 1.15) * Math.PI)
      const inkVignette = vigCurve * 0.65
      const shakeDecay = Math.max(0, 1 - p * 1.25)
      const shakeX = Math.sin(nowMs * 0.31) * 0.0065 * shakeDecay
      const shakeY = Math.cos(nowMs * 0.39) * 0.005 * shakeDecay

      return {
        state: 'DISAPPEARING',
        progress: p,
        dissolve,
        inkVignette,
        shakeX,
        shakeY,
        activeCrows: this.activeCrowCount,
      }
    }

    if (liveBox) {
      this.cachedBox = { ...liveBox }
    }

    const elapsedMs = nowMs - this.stateStartMs
    if (elapsedMs >= RESPAWN_DURATION_MS) {
      this.state = 'VISIBLE'
      this.crowMesh.visible = false
      this.featherMesh.visible = false
      return {
        state: 'VISIBLE',
        progress: 0,
        dissolve: 0,
        inkVignette: 0,
        shakeX: 0,
        shakeY: 0,
        activeCrows: 0,
      }
    }

    const p = elapsedMs / RESPAWN_DURATION_MS
    const dissolve = Math.max(0, 1 - easeInOutQuad(Math.min(1, Math.max(0, (p - 0.14) / 0.78))))
    const opacity = p > 0.78 ? Math.max(0, 1 - (p - 0.78) / 0.22) : Math.min(1, p * 4.5)

    this.updateRespawnFlock(p, elapsedSec, opacity)

    const vigCurve = Math.sin(Math.min(1, p) * Math.PI)
    const inkVignette = vigCurve * 0.45

    return {
      state: 'RESPAWNING',
      progress: p,
      dissolve,
      inkVignette,
      shakeX: 0,
      shakeY: 0,
      activeCrows: this.activeCrowCount,
    }
  }

  private boxToWorld(box: SilhouetteBox): {
    cx: number
    cy: number
    w: number
    h: number
  } {
    const cx = (box.centerX - 0.5) * 2 * HALF_VIEW_W
    const cy = (0.5 - box.centerY) * 2 * HALF_VIEW_H
    const w = Math.max(0.6, (box.maxX - box.minX) * 2 * HALF_VIEW_W)
    const h = Math.max(0.8, (box.maxY - box.minY) * 2 * HALF_VIEW_H)
    return { cx, cy, w, h }
  }

  private updateDisappearFlock(p: number, elapsedSec: number, opacity: number): void {
    const target = this.boxToWorld(this.cachedBox)
    const move = easeOutCubic(p)

    this.crowMesh.visible = true
    this.crowMaterial.uniforms.uTime.value = elapsedSec
    this.crowMaterial.uniforms.uOpacity.value = opacity

    for (let i = 0; i < this.activeCrowCount; i++) {
      const s = this.crowSeeds[i]

      if (i < HERO_CROW_COUNT) {
        const heroT = Math.max(0, Math.min(1, (p - (0.08 + s.heroTimingBias)) / 0.55))
        const sweep = easeInOutQuad(heroT)
        const startX = target.cx + s.heroSide * 0.35
        const endX = -s.heroSide * HALF_VIEW_W * 1.45
        const x = startX + (endX - startX) * sweep
        const y = target.cy * 0.5 + s.heroSweepY + Math.sin(heroT * Math.PI) * 0.32
        const z = 0.4 + Math.sin(heroT * Math.PI) * 3.45

        const dirX = endX - startX
        this.dummy.position.set(x, y, z)
        this.dummy.rotation.set(
          Math.sin(heroT * Math.PI) * -0.18,
          Math.atan2(dirX, 1.4),
          s.heroSide * 0.22,
        )
        this.dummy.updateMatrix()
        this.crowMesh.setMatrixAt(i, this.dummy.matrix)
        continue
      }

      const sx = target.cx + s.spawnOffsetX * target.w * 0.85
      const sy = target.cy + s.spawnOffsetY * target.h * 0.85
      const sz = s.spawnOffsetZ

      const swirlX = Math.cos(p * s.swirlFreq + i) * s.swirlAmp * move
      const swirlY = Math.sin(p * s.swirlFreq + i) * s.swirlAmp * move

      const x = sx + s.outDirX * move * 1.65 + swirlX
      const y = sy + s.outDirY * move * 1.45 + swirlY
      const z = sz + s.outDirZ * move

      this.dummy.position.set(x, y, z)
      this.dummy.rotation.set(
        -s.outDirY * 0.16,
        Math.atan2(s.outDirX + swirlX, Math.max(0.2, s.outDirZ + 1.2)),
        Math.sin(p * s.swirlFreq + i) * 0.35,
      )
      this.dummy.updateMatrix()
      this.crowMesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.crowMesh.instanceMatrix.needsUpdate = true

    this.featherMesh.visible = true
    this.featherMaterial.uniforms.uTime.value = elapsedSec
    this.featherMaterial.uniforms.uOpacity.value = opacity * 0.9

    for (let i = 0; i < MAX_FEATHERS; i++) {
      const f = this.featherSeeds[i]
      const x =
        target.cx +
        f.offsetX * target.w +
        f.velX * move * 1.25 +
        Math.sin(elapsedSec * 5.0 + f.phase) * 0.24
      const y = target.cy + f.offsetY * target.h + f.velY * move * 1.1
      const z = f.offsetZ + f.velZ * move
      this.dummy.position.set(x, y, z)
      this.dummy.rotation.set(
        elapsedSec * f.spinSpeed,
        elapsedSec * f.spinSpeed * 0.7,
        f.phase + move * 3.0,
      )
      this.dummy.updateMatrix()
      this.featherMesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.featherMesh.instanceMatrix.needsUpdate = true
  }

  private updateRespawnFlock(p: number, elapsedSec: number, opacity: number): void {
    const target = this.boxToWorld(this.cachedBox)
    const converge = easeInOutQuad(p)

    this.crowMesh.visible = true
    this.crowMaterial.uniforms.uTime.value = elapsedSec
    this.crowMaterial.uniforms.uOpacity.value = opacity

    for (let i = 0; i < this.activeCrowCount; i++) {
      const s = this.crowSeeds[i]

      if (i < HERO_CROW_COUNT) {
        const heroT = Math.max(0, Math.min(1, (p - (0.14 + s.heroTimingBias)) / 0.56))
        const sweep = easeInOutQuad(heroT)
        const startX = -s.heroSide * HALF_VIEW_W * 1.45
        const endX = target.cx + s.heroSide * 0.45
        const x = startX + (endX - startX) * sweep
        const y = target.cy * 0.7 + s.heroSweepY + Math.sin(heroT * Math.PI) * 0.26
        const z = 0.2 + Math.sin(heroT * Math.PI) * 3.4

        const dirX = endX - startX
        this.dummy.position.set(x, y, z)
        this.dummy.rotation.set(
          Math.sin(heroT * Math.PI) * 0.14,
          Math.atan2(dirX, 1.3),
          -s.heroSide * 0.2,
        )
        this.dummy.updateMatrix()
        this.crowMesh.setMatrixAt(i, this.dummy.matrix)
        continue
      }

      const destX = target.cx + s.spawnOffsetX * target.w * 0.75
      const destY = target.cy + s.spawnOffsetY * target.h * 0.75
      const destZ = s.spawnOffsetZ * 0.5

      const spiralFade = (1 - converge) * s.swirlAmp * 1.6
      const swirlX = Math.cos(p * s.swirlFreq + i) * spiralFade
      const swirlY = Math.sin(p * s.swirlFreq + i) * spiralFade

      const x = s.offscreenX + (destX - s.offscreenX) * converge + swirlX
      const y = s.offscreenY + (destY - s.offscreenY) * converge + swirlY
      const z = s.offscreenZ + (destZ - s.offscreenZ) * converge

      const vx = destX - s.offscreenX
      const vy = destY - s.offscreenY
      this.dummy.position.set(x, y, z)
      this.dummy.rotation.set(
        -vy * 0.08,
        Math.atan2(vx, 1.8),
        Math.sin(p * s.swirlFreq + i) * 0.3,
      )
      this.dummy.updateMatrix()
      this.crowMesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.crowMesh.instanceMatrix.needsUpdate = true

    this.featherMesh.visible = true
    this.featherMaterial.uniforms.uTime.value = elapsedSec
    this.featherMaterial.uniforms.uOpacity.value = opacity * 0.85

    for (let i = 0; i < MAX_FEATHERS; i++) {
      const f = this.featherSeeds[i]
      const scatter = 1 - converge
      const x =
        target.cx +
        f.offsetX * target.w +
        f.velX * scatter * 1.3 +
        Math.sin(elapsedSec * 5.0 + f.phase) * 0.2
      const y = target.cy + f.offsetY * target.h - f.velY * scatter * 0.75
      const z = f.offsetZ * scatter
      this.dummy.position.set(x, y, z)
      this.dummy.rotation.set(
        elapsedSec * f.spinSpeed,
        elapsedSec * f.spinSpeed * 0.6,
        f.phase + converge * 2.5,
      )
      this.dummy.updateMatrix()
      this.featherMesh.setMatrixAt(i, this.dummy.matrix)
    }
    this.featherMesh.instanceMatrix.needsUpdate = true
  }

  dispose(): void {
    this.crowMesh.geometry.dispose()
    this.crowMaterial.dispose()
    this.featherMesh.geometry.dispose()
    this.featherMaterial.dispose()
  }
}
