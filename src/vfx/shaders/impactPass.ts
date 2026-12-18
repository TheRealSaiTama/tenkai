import * as THREE from 'three'

export const ImpactShader = {
  uniforms: {
    tDiffuse: { value: null },
    uImpact: { value: 0 },
    uChromatic: { value: 0 },
    uInkVignette: { value: 0 },
    uOutputFlipX: { value: 0 },
    uShakeOffset: { value: new THREE.Vector2(0, 0) },
    uZoom: { value: 1 },
    uOriginUv: { value: new THREE.Vector2(0.5, 0.5) },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
  },
  vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`,
  fragmentShader: `
precision highp float;

uniform sampler2D tDiffuse;
uniform float uImpact;
uniform float uChromatic;
uniform float uInkVignette;
uniform float uOutputFlipX;
uniform vec2 uShakeOffset;
uniform float uZoom;
uniform vec2 uOriginUv;
uniform float uTime;
uniform vec2 uResolution;

varying vec2 vUv;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

void main() {
  vec2 baseUv = uOutputFlipX > 0.5 ? vec2(1.0 - vUv.x, vUv.y) : vUv;
  vec2 zoomedUv = (baseUv - 0.5) / max(uZoom, 1.0) + 0.5 + uShakeOffset;
  vec2 safeUv = clamp(zoomedUv, 0.0, 1.0);

  vec3 color;
  if (uChromatic > 0.0001) {
    vec2 dir = safeUv - uOriginUv;
    float dist = length(dir);
    vec2 shift = (dist > 0.0001 ? dir / dist : vec2(1.0, 0.0)) * uChromatic * (0.4 + dist);
    float r = texture2D(tDiffuse, clamp(safeUv + shift, 0.0, 1.0)).r;
    float g = texture2D(tDiffuse, safeUv).g;
    float b = texture2D(tDiffuse, clamp(safeUv - shift, 0.0, 1.0)).b;
    color = vec3(r, g, b);
  } else {
    color = texture2D(tDiffuse, safeUv).rgb;
  }

  if (uImpact > 0.01) {
    float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
    float bw = smoothstep(0.22, 0.36, lum);

    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 rel = (safeUv - uOriginUv) * vec2(aspect, 1.0);
    float angle = atan(rel.y, rel.x);
    float r = length(rel);

    float rayCell = floor((angle + 3.14159265) * 42.0);
    float raySeed = hash11(rayCell + floor(uTime * 60.0));
    float speedLine = step(0.68, raySeed) * smoothstep(0.12, 0.75, r);

    float flashPattern = mix(bw, 1.0 - bw, speedLine * 0.85);
    color = mix(color, vec3(flashPattern), clamp(uImpact, 0.0, 1.0));
  }

  if (uInkVignette > 0.001) {
    float dEdge = length((safeUv - 0.5) * vec2(1.25, 1.0));
    float vig = smoothstep(0.25, 0.85, dEdge) * clamp(uInkVignette, 0.0, 1.0);
    color = mix(color, vec3(0.01, 0.01, 0.018), vig * 0.78);
  }

  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}
`,
}
