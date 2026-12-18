import * as THREE from 'three'

export const DOMAIN_VOID_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

export const DOMAIN_VOID_FRAGMENT = `
precision highp float;

uniform float uTime;
uniform vec2 uResolution;
varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    value += amp * noise(p);
    p = rot * p * 2.05;
    amp *= 0.5;
  }
  return value;
}

float starLayer(vec2 uv, float scale, float speed, float density) {
  vec2 p = uv * scale + vec2(uTime * speed, -uTime * speed * 0.35);
  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;
  float rnd = hash21(id);
  if (rnd < density) {
    return 0.0;
  }
  vec2 offset = vec2(fract(rnd * 31.7) - 0.5, fract(rnd * 79.3) - 0.5) * 0.68;
  float d = length(gv - offset);
  float twinkle = 0.65 + 0.35 * sin(uTime * (2.0 + rnd * 4.0) + rnd * 6.2831);
  float core = smoothstep(0.075, 0.0, d) * twinkle;
  return core;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 centered = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 parallax = vec2(sin(uTime * 0.14), cos(uTime * 0.11)) * 0.03;
  vec2 p = centered + parallax;

  float r = length(p);
  float angle = atan(p.y, p.x);

  float swirl = angle + 2.4 / (r + 0.32) - uTime * 0.24;
  vec2 swirlCoord = vec2(cos(swirl), sin(swirl)) * r * 3.4;
  float nebula = fbm(swirlCoord + vec2(uTime * 0.06, -uTime * 0.04));

  vec3 deepSpace = vec3(0.008, 0.011, 0.032);
  vec3 indigoNebula = vec3(0.06, 0.08, 0.28);
  vec3 cyanArcColor = vec3(0.14, 0.88, 1.35);
  vec3 violetColor = vec3(0.55, 0.24, 1.15);

  vec3 col = mix(deepSpace, indigoNebula, smoothstep(0.2, 0.85, nebula) * 0.72);

  float causticWave = sin(swirl * 3.0 + fbm(p * 4.5 + uTime * 0.15) * 5.2);
  float causticArc = smoothstep(0.86, 0.99, causticWave) * smoothstep(1.15, 0.14, r);
  col += cyanArcColor * causticArc * 0.48;

  float ring1 = exp(-abs(r - 0.32 - 0.012 * sin(angle * 4.0 + uTime)) * 28.0);
  float ring2 = exp(-abs(r - 0.54 + 0.018 * cos(angle * 3.0 - uTime * 0.7)) * 22.0);
  col += cyanArcColor * ring1 * 0.75;
  col += violetColor * ring2 * 0.45;

  float eventHorizon = smoothstep(0.19, 0.08, r);
  col = mix(col, vec3(0.002, 0.003, 0.008), eventHorizon);

  float horizonRim = exp(-abs(r - 0.185) * 42.0);
  col += vec3(0.32, 0.95, 1.45) * horizonRim * 1.15;

  float s1 = starLayer(p, 16.0, 0.03, 0.84);
  float s2 = starLayer(p + 13.7, 28.0, 0.06, 0.88);
  float s3 = starLayer(p + 41.2, 44.0, 0.09, 0.92);

  col += vec3(0.75, 0.92, 1.25) * s1 * 0.85;
  col += vec3(0.45, 0.78, 1.2) * s2 * 0.65;
  col += vec3(0.78, 0.55, 1.15) * s3 * 0.5;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`

export function createDomainVoidMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(960, 540) },
    },
    vertexShader: DOMAIN_VOID_VERTEX,
    fragmentShader: DOMAIN_VOID_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  })
}
