import * as THREE from 'three'

export const COMPOSITE_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

export const COMPOSITE_FRAGMENT = `
precision highp float;

uniform sampler2D uVideoTex;
uniform vec4 uVideoUvTransform;
uniform float uMirrored;
uniform sampler2D uMaskTex;
uniform float uHasMask;
uniform sampler2D uPlateTex;
uniform float uHasPlate;
uniform sampler2D uDomainTex;
uniform float uDomainActive;
uniform float uDomainMode;
uniform float uDomainProgress;
uniform vec2 uOriginUv;
uniform vec2 uResolution;
uniform float uTime;
uniform float uRimIntensity;
uniform float uDissolve;

uniform vec2 uBlueOrbUv;
uniform float uBlueOrbStrength;
uniform vec2 uRedOrbUv;
uniform float uRedOrbStrength;
uniform vec2 uPurpleOrbUv;
uniform float uPurpleOrbStrength;
uniform float uCheekLightIntensity;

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

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    value += amp * noise(p);
    p = rot * p * 2.04;
    amp *= 0.5;
  }
  return value;
}

vec2 toVideoUv(vec2 screenUv) {
  float mx = uMirrored > 0.5 ? 1.0 - screenUv.x : screenUv.x;
  return vec2(
    uVideoUvTransform.x + mx * uVideoUvTransform.z,
    uVideoUvTransform.y + screenUv.y * uVideoUvTransform.w
  );
}

vec3 computeOrbLightCast(float aspect, float personAlpha, float edgeGrad) {
  if (uCheekLightIntensity <= 0.001) {
    return vec3(0.0);
  }

  float silhouetteWeight = uHasMask > 0.5
    ? personAlpha * (0.58 + 0.72 * edgeGrad)
    : 0.45;

  vec3 totalLight = vec3(0.0);

  if (uBlueOrbStrength > 0.001) {
    float dBlue = length((vUv - uBlueOrbUv) * vec2(aspect, 1.0));
    float falloffBlue = exp(-dBlue * 3.35) * uBlueOrbStrength;
    totalLight += vec3(0.12, 0.78, 1.45) * falloffBlue;
  }

  if (uRedOrbStrength > 0.001) {
    float dRed = length((vUv - uRedOrbUv) * vec2(aspect, 1.0));
    float falloffRed = exp(-dRed * 3.35) * uRedOrbStrength;
    totalLight += vec3(1.45, 0.16, 0.22) * falloffRed;
  }

  if (uPurpleOrbStrength > 0.001) {
    float dPurple = length((vUv - uPurpleOrbUv) * vec2(aspect, 1.0));
    float falloffPurple = (0.28 + 0.82 * exp(-dPurple * 1.95)) * uPurpleOrbStrength;
    totalLight += vec3(0.88, 0.26, 1.55) * falloffPurple;
  }

  return totalLight * silhouetteWeight * uCheekLightIntensity;
}

void main() {
  vec2 videoUv = toVideoUv(vUv);
  vec3 liveColor = texture2D(uVideoTex, videoUv).rgb;

  float personAlpha = 1.0;
  float edgeGrad = 0.0;

  if (uHasMask > 0.5) {
    float mCenter = texture2D(uMaskTex, vUv).r;
    personAlpha = smoothstep(0.32, 0.72, mCenter);

    vec2 px = vec2(2.2, 2.2) / uResolution;
    float mL = texture2D(uMaskTex, clamp(vUv - vec2(px.x, 0.0), 0.0, 1.0)).r;
    float mR = texture2D(uMaskTex, clamp(vUv + vec2(px.x, 0.0), 0.0, 1.0)).r;
    float mU = texture2D(uMaskTex, clamp(vUv + vec2(0.0, px.y), 0.0, 1.0)).r;
    float mD = texture2D(uMaskTex, clamp(vUv - vec2(0.0, px.y), 0.0, 1.0)).r;

    float gX = mR - mL;
    float gY = mU - mD;
    float rawGrad = sqrt(gX * gX + gY * gY);
    edgeGrad = smoothstep(0.06, 0.48, rawGrad) * smoothstep(0.08, 0.55, mCenter);
  }

  float dissolve = clamp(uDissolve, 0.0, 1.0);
  float visibilityScale = 1.0 - dissolve;
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  vec3 orbLight = computeOrbLightCast(aspect, personAlpha, edgeGrad) * visibilityScale;
  vec3 litLiveColor = liveColor + orbLight * (1.0 - liveColor * 0.35);

  float dissolveMask = 1.0;
  float inkBorder = 0.0;
  if (dissolve > 0.001) {
    vec2 nCoord = vUv * vec2(aspect, 1.0);
    float f = fbm(nCoord * 6.5 + vec2(0.0, -uTime * 0.25));
    float grain = noise(nCoord * 28.0 + vec2(uTime * 0.7, -uTime * 1.1));
    float n = f * 0.72 + grain * 0.28;
    float thresh = dissolve * 1.18 - 0.09;
    dissolveMask = smoothstep(thresh - 0.085, thresh + 0.045, n) * (1.0 - smoothstep(0.95, 1.0, dissolve));

    float edgeFactor = smoothstep(0.0, 0.45, dissolveMask) * (1.0 - smoothstep(0.45, 0.96, dissolveMask));
    float speckle = step(0.58, hash21(floor(vUv * uResolution * 0.4)));
    inkBorder = clamp(edgeFactor * (0.75 + 0.65 * speckle), 0.0, 1.0);
  }

  vec3 subjectBase = mix(litLiveColor, vec3(0.014, 0.014, 0.022), inkBorder);
  vec3 plateColor = uHasPlate > 0.5
    ? texture2D(uPlateTex, vUv).rgb
    : liveColor * 0.2;

  if (uDomainProgress <= 0.001) {
    if (dissolve <= 0.001) {
      gl_FragColor = vec4(litLiveColor, 1.0);
      return;
    }
    vec3 roomBackdrop = uHasPlate > 0.5
      ? mix(litLiveColor, plateColor, smoothstep(0.0, 0.35, dissolve))
      : mix(litLiveColor, plateColor, dissolve);
    float subjectAlpha = personAlpha * dissolveMask;
    vec3 outColor = mix(roomBackdrop, subjectBase, subjectAlpha);
    gl_FragColor = vec4(outColor, 1.0);
    return;
  }

  vec2 delta = (vUv - uOriginUv) * vec2(aspect, 1.0);
  float dist = length(delta);
  float angle = atan(delta.y, delta.x);

  float jitter = (noise(vec2(angle * 4.5, uTime * 9.0)) - 0.5) * 0.045;
  float frontier = uDomainProgress * 1.92;
  float reveal = 1.0 - smoothstep(frontier - 0.03, frontier + 0.03, dist + jitter);

  vec3 domainBg = uDomainActive > 0.5
    ? texture2D(uDomainTex, vUv).rgb
    : plateColor;

  vec3 rimTint = uDomainMode < 0.5
    ? vec3(0.2, 0.92, 1.55)
    : vec3(1.55, 0.34, 0.16);

  vec3 subjectColor = subjectBase + rimTint * edgeGrad * uRimIntensity * reveal * visibilityScale;
  float effectivePersonAlpha = personAlpha * dissolveMask;

  vec3 domainComposite = mix(domainBg, subjectColor, effectivePersonAlpha);
  vec3 nonDomainFeed = dissolve > 0.001
    ? mix(plateColor, subjectBase, effectivePersonAlpha)
    : litLiveColor;
  vec3 finalColor = mix(nonDomainFeed, domainComposite, reveal);

  float ringBand = exp(-abs(dist + jitter - frontier) * 58.0);
  float ringActive = smoothstep(0.0, 0.06, uDomainProgress) * (1.0 - smoothstep(0.92, 1.0, uDomainProgress));
  vec3 ringColor = uDomainMode < 0.5
    ? vec3(0.32, 1.15, 1.85)
    : vec3(1.75, 0.38, 0.18);
  finalColor += ringColor * ringBand * ringActive * 1.35;

  gl_FragColor = vec4(finalColor, 1.0);
}
`

export function createCompositeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uVideoTex: { value: null },
      uVideoUvTransform: { value: new THREE.Vector4(0, 0, 1, 1) },
      uMirrored: { value: 1 },
      uMaskTex: { value: null },
      uHasMask: { value: 0 },
      uPlateTex: { value: null },
      uHasPlate: { value: 0 },
      uDomainTex: { value: null },
      uDomainActive: { value: 0 },
      uDomainMode: { value: 0 },
      uDomainProgress: { value: 0 },
      uOriginUv: { value: new THREE.Vector2(0.5, 0.5) },
      uResolution: { value: new THREE.Vector2(1280, 720) },
      uTime: { value: 0 },
      uRimIntensity: { value: 1.0 },
      uDissolve: { value: 0 },
      uBlueOrbUv: { value: new THREE.Vector2(0.26, 0.44) },
      uBlueOrbStrength: { value: 0 },
      uRedOrbUv: { value: new THREE.Vector2(0.74, 0.44) },
      uRedOrbStrength: { value: 0 },
      uPurpleOrbUv: { value: new THREE.Vector2(0.5, 0.5) },
      uPurpleOrbStrength: { value: 0 },
      uCheekLightIntensity: { value: 1.0 },
    },
    vertexShader: COMPOSITE_VERTEX,
    fragmentShader: COMPOSITE_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  })
}
