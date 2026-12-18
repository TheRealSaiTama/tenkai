import * as THREE from 'three'

export const DOMAIN_SHRINE_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

export const DOMAIN_SHRINE_FRAGMENT = `
precision highp float;

uniform float uTime;
uniform vec2 uResolution;
varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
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
  for (int i = 0; i < 4; i++) {
    value += amp * noise(p);
    p *= 2.03;
    amp *= 0.5;
  }
  return value;
}

float boxMask(vec2 p, vec2 center, vec2 halfSize) {
  vec2 d = abs(p - center) - halfSize;
  return step(max(d.x, d.y), 0.0);
}

float toriiSilhouette(vec2 p, vec2 baseCenter, float scale) {
  vec2 q = (p - baseCenter) / scale;
  float leftPillar = boxMask(q, vec2(-0.14, 0.14), vec2(0.022, 0.16));
  float rightPillar = boxMask(q, vec2(0.14, 0.14), vec2(0.022, 0.16));
  float lowerBeam = boxMask(q, vec2(0.0, 0.23), vec2(0.21, 0.016));
  float archLift = pow(clamp(abs(q.x) * 3.8, 0.0, 1.0), 2.0) * 0.028;
  float topBeam = boxMask(q - vec2(0.0, archLift), vec2(0.0, 0.295), vec2(0.255, 0.022));
  float centerStrut = boxMask(q, vec2(0.0, 0.262), vec2(0.016, 0.032));
  return clamp(leftPillar + rightPillar + lowerBeam + topBeam + centerStrut, 0.0, 1.0);
}

float emberLayer(vec2 uv, float scale, float speed, float density) {
  vec2 p = uv * scale;
  p.y -= uTime * speed;
  p.x += sin(uTime * 0.9 + p.y * 0.45) * 0.45;
  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;
  float rnd = hash21(id);
  if (rnd < density) {
    return 0.0;
  }
  vec2 jitter = vec2(fract(rnd * 19.3) - 0.5, fract(rnd * 53.7) - 0.5) * 0.55;
  float d = length(gv - jitter);
  float pulse = 0.6 + 0.4 * sin(uTime * 3.5 + rnd * 6.2831);
  return smoothstep(0.1, 0.0, d) * pulse;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);

  vec3 abyss = vec3(0.018, 0.004, 0.008);
  vec3 crimsonFog = vec3(0.26, 0.018, 0.035);
  vec3 emberGlow = vec3(1.15, 0.22, 0.08);

  float horizonGrad = smoothstep(0.55, -0.48, p.y);
  float fogNoise = fbm(vec2(p.x * 2.2 + uTime * 0.04, p.y * 2.8 - uTime * 0.08));

  vec3 col = mix(abyss, crimsonFog, horizonGrad * (0.65 + 0.55 * fogNoise));

  vec2 moonCenter = vec2(0.0, 0.06);
  float moonDist = length(p - moonCenter);
  float moonPulse = 1.0 + 0.06 * sin(uTime * 1.4);
  float moonDisc = smoothstep(0.28 * moonPulse, 0.255 * moonPulse, moonDist);
  float moonHalo = exp(-moonDist * 3.2) * 0.55;
  col += vec3(0.95, 0.08, 0.12) * moonDisc * 0.78;
  col += vec3(0.75, 0.05, 0.08) * moonHalo;

  float mist = fbm(vec2(p.x * 3.5 - uTime * 0.12, p.y * 4.5 - uTime * 0.18));
  float lowMist = smoothstep(0.02, -0.48, p.y) * mist;
  col += vec3(0.45, 0.03, 0.05) * lowMist * 0.75;

  float toriiMain = toriiSilhouette(p, vec2(0.0, -0.46), 1.05);
  float toriiLeft = toriiSilhouette(p, vec2(-0.56, -0.47), 0.62);
  float toriiRight = toriiSilhouette(p, vec2(0.56, -0.47), 0.62);
  float gates = clamp(toriiMain + toriiLeft + toriiRight, 0.0, 1.0);
  col = mix(col, vec3(0.012, 0.004, 0.006), gates * 0.94);

  float groundFloor = smoothstep(-0.41, -0.49, p.y);
  col = mix(col, vec3(0.01, 0.003, 0.005), groundFloor);

  float embers1 = emberLayer(p, 15.0, 0.42, 0.86);
  float embers2 = emberLayer(p + 17.3, 24.0, 0.65, 0.9);
  col += emberGlow * embers1 * 0.95;
  col += vec3(1.35, 0.52, 0.12) * embers2 * 0.75;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`

export function createDomainShrineMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(960, 540) },
    },
    vertexShader: DOMAIN_SHRINE_VERTEX,
    fragmentShader: DOMAIN_SHRINE_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  })
}
