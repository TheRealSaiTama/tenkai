import * as THREE from 'three'

export const ENERGY_ORB_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

export const ENERGY_ORB_FRAGMENT = `
precision highp float;

uniform float uTime;
uniform float uMode;
uniform float uOpacity;
uniform float uPulse;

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

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0 || uOpacity <= 0.001) {
    discard;
  }

  float angle = atan(p.y, p.x);
  float edgeFade = smoothstep(1.0, 0.25, r);
  vec3 col = vec3(0.0);

  if (uMode < 0.5) {
    float swirlAngle = angle + 4.2 / (r + 0.25) - uTime * 3.8;
    float curl = fbm(vec2(cos(swirlAngle), sin(swirlAngle)) * (2.6 + r * 3.0) + uTime * 1.4);
    float inwardRings = 0.5 + 0.5 * sin(r * 22.0 + uTime * 11.0 + curl * 3.0);
    float flicker = 0.86 + 0.14 * sin(uTime * 29.0 + curl * 6.0);

    float core = exp(-r * 7.2) * 2.6 * flicker;
    float innerPlasma = exp(-r * 3.6) * (0.65 + 0.75 * curl);
    float ringGlow = exp(-abs(r - 0.42) * 14.0) * inwardRings * 0.9;
    float halo = exp(-r * 2.4) * 0.55;

    vec3 deepCyan = vec3(0.05, 0.58, 1.45);
    vec3 brightCyan = vec3(0.28, 1.15, 2.25);
    vec3 whiteBlue = vec3(1.9, 2.55, 3.2);

    col = deepCyan * halo + brightCyan * (innerPlasma + ringGlow) + whiteBlue * core;
  } else if (uMode < 1.5) {
    float turb = fbm(vec2(cos(angle), sin(angle)) * (2.2 + r * 2.8) - uTime * 1.8);
    float outwardWave = 0.5 + 0.5 * sin(r * 24.0 - uTime * 13.0 + turb * 2.5);
    float compress = exp(-abs(r - fract(uTime * 1.15) * 0.75) * 18.0);

    float core = exp(-r * 7.8) * 2.8 * (0.9 + 0.2 * uPulse);
    float plasma = exp(-r * 3.8) * (0.65 + 0.7 * turb);
    float halo = exp(-r * 2.3) * 0.65;

    vec3 crimson = vec3(1.65, 0.12, 0.18);
    vec3 ember = vec3(2.35, 0.42, 0.16);
    vec3 whiteHot = vec3(3.1, 2.15, 1.95);

    col = crimson * (halo + outwardWave * 0.45 * edgeFade)
      + ember * (plasma + compress * 0.85)
      + whiteHot * core;
  } else {
    float swirl = angle + 3.4 / (r + 0.22) - uTime * 4.5;
    float voidStreak = fbm(vec2(cos(swirl), sin(swirl)) * (3.0 + r * 3.5) + uTime * 2.2);
    float darkFilaments = smoothstep(0.45, 0.82, voidStreak) * smoothstep(0.18, 0.7, r);
    float rimArc = exp(-abs(r - 0.52 - 0.04 * sin(angle * 5.0 + uTime * 12.0)) * 22.0);

    float core = exp(-r * 6.2) * 3.2;
    float shell = exp(-r * 2.9) * (0.85 + 0.8 * voidStreak);
    float outerAura = exp(-r * 1.95) * 0.75;

    vec3 indigoVoid = vec3(0.18, 0.05, 0.55);
    vec3 magentaViolet = vec3(1.85, 0.36, 2.95);
    vec3 whiteViolet = vec3(3.3, 2.35, 3.8);

    col = indigoVoid * outerAura
      + magentaViolet * (shell * (1.0 - darkFilaments * 0.55) + rimArc * 1.4)
      + whiteViolet * core;
  }

  float alpha = clamp(edgeFade * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(col * alpha, alpha);
}
`

export function createEnergyOrbMaterial(mode: 0 | 1 | 2): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMode: { value: mode },
      uOpacity: { value: 0 },
      uPulse: { value: 0 },
    },
    vertexShader: ENERGY_ORB_VERTEX,
    fragmentShader: ENERGY_ORB_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  })
}
