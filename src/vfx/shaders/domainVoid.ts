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
  for (int i = 0; i < 5; i++) {
    value += amp * noise(p);
    p = rot * p * 2.03;
    amp *= 0.5;
  }
  return value;
}

float warpStreaks(vec2 p, float angle, float r, float scale, float speed) {
  float sector = floor(angle * scale);
  float rnd = hash21(vec2(sector, scale));
  if (rnd < 0.58) {
    return 0.0;
  }
  float angleCenter = (sector + 0.5) / scale;
  float angularDist = abs(angle - angleCenter) * scale;
  float lineMask = smoothstep(0.24, 0.02, angularDist);
  float radialPhase = fract(r * 1.45 - uTime * speed + rnd * 13.7);
  float streak = smoothstep(0.0, 0.35, radialPhase) * smoothstep(0.95, 0.35, radialPhase);
  float distFade = smoothstep(0.16, 0.32, r) * smoothstep(1.25, 0.4, r);
  return lineMask * streak * distFade * (0.4 + 0.6 * rnd);
}

float starField(vec2 uv, float scale, float speed, float density) {
  vec2 p = uv * scale + vec2(uTime * speed, -uTime * speed * 0.25);
  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;
  float rnd = hash21(id);
  if (rnd < density) {
    return 0.0;
  }
  vec2 off = vec2(fract(rnd * 37.3) - 0.5, fract(rnd * 91.7) - 0.5) * 0.65;
  float d = length(gv - off);
  float twinkle = 0.55 + 0.45 * sin(uTime * (2.5 + rnd * 4.5) + rnd * 6.2831);
  return (smoothstep(0.08, 0.0, d) + exp(-d * 22.0) * 0.45) * twinkle;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 baseP = (vUv - 0.5) * vec2(aspect, 1.0);
  vec2 center = vec2(sin(uTime * 0.18) * 0.02, 0.04 + cos(uTime * 0.14) * 0.015);
  vec2 p = baseP - center;

  float r = length(p);
  float angle = atan(p.y, p.x);

  float lensWarp = 0.11 / (r + 0.16);
  float swirl = angle + lensWarp - uTime * 0.28;
  vec2 nebulaCoord = vec2(cos(swirl), sin(swirl)) * (r * 2.8 + 0.25);

  float nebA = fbm(nebulaCoord + vec2(uTime * 0.05, -uTime * 0.04));
  float nebB = fbm(nebulaCoord * 1.9 - vec2(uTime * 0.08, uTime * 0.06) + nebA * 1.4);

  vec3 abyss = vec3(0.004, 0.006, 0.018);
  vec3 deepIndigo = vec3(0.035, 0.055, 0.22);
  vec3 violetNebula = vec3(0.28, 0.11, 0.68);
  vec3 electricCyan = vec3(0.18, 0.92, 1.55);
  vec3 whiteCore = vec3(1.55, 2.05, 2.6);

  vec3 col = mix(abyss, deepIndigo, smoothstep(0.22, 0.82, nebA));
  col = mix(col, violetNebula * 0.55, smoothstep(0.45, 0.88, nebB) * smoothstep(1.15, 0.2, r));

  vec2 diskRot = mat2(0.95, -0.31, 0.31, 0.95) * p;
  vec2 diskPlane = vec2(diskRot.x, diskRot.y * 3.1);
  float diskR = length(diskPlane);
  float diskAngle = atan(diskPlane.y, diskPlane.x);
  float diskNoise = fbm(vec2(diskR * 6.5 - uTime * 0.4, diskAngle * 2.5 + uTime * 0.9));
  float accretionBand = exp(-abs(diskR - 0.36) * 14.0) * (0.45 + 0.9 * diskNoise);
  float innerDisk = exp(-abs(diskR - 0.26) * 24.0) * (0.5 + 0.8 * diskNoise);

  col += electricCyan * accretionBand * 0.95;
  col += whiteCore * innerDisk * 0.72;

  float causticWave = sin(swirl * 4.0 + nebB * 6.5);
  float causticArc = smoothstep(0.84, 0.99, causticWave) * smoothstep(1.1, 0.2, r);
  col += electricCyan * causticArc * 0.45;

  float w1 = warpStreaks(p, angle, r, 14.0, 0.68);
  float w2 = warpStreaks(p, angle + 0.15, r, 24.0, 0.92);
  col += electricCyan * w1 * 1.1;
  col += vec3(0.72, 0.58, 1.45) * w2 * 0.85;

  float s1 = starField(baseP, 14.0, 0.025, 0.83);
  float s2 = starField(baseP + 19.4, 26.0, 0.055, 0.88);
  float s3 = starField(baseP + 47.1, 42.0, 0.085, 0.91);
  col += vec3(0.75, 0.95, 1.35) * s1 * 0.85;
  col += vec3(0.38, 0.75, 1.25) * s2 * 0.65;
  col += vec3(0.82, 0.52, 1.25) * s3 * 0.55;

  float horizonRadius = 0.165;
  float blackHole = smoothstep(horizonRadius + 0.02, horizonRadius - 0.03, r);
  col = mix(col, vec3(0.001, 0.002, 0.006), blackHole);

  float photonRing = exp(-abs(r - horizonRadius) * 48.0);
  float photonFlare = 0.75 + 0.25 * sin(angle * 3.0 - uTime * 2.6 + nebA * 4.0);
  col += whiteCore * photonRing * photonFlare * 1.15;

  float outerCorona = exp(-abs(r - (horizonRadius + 0.05)) * 16.0) * 0.55;
  col += electricCyan * outerCorona;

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
