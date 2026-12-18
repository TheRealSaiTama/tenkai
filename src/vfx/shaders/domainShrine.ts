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
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    value += amp * noise(p);
    p = rot * p * 2.02;
    amp *= 0.5;
  }
  return value;
}

float boxMask(vec2 p, vec2 center, vec2 halfSize) {
  vec2 d = abs(p - center) - halfSize;
  return 1.0 - smoothstep(-0.003, 0.003, max(d.x, d.y));
}

float toriiDetailed(vec2 p, vec2 baseCenter, float scale) {
  vec2 q = (p - baseCenter) / scale;
  float pillarLean = abs(q.y) * 0.06;
  float leftPillar = boxMask(vec2(q.x + pillarLean * sign(q.x), q.y), vec2(-0.145, 0.16), vec2(0.021, 0.175));
  float rightPillar = boxMask(vec2(q.x + pillarLean * sign(q.x), q.y), vec2(0.145, 0.16), vec2(0.021, 0.175));
  float baseL = boxMask(q, vec2(-0.155, 0.02), vec2(0.032, 0.024));
  float baseR = boxMask(q, vec2(0.155, 0.02), vec2(0.032, 0.024));

  float lowerBeam = boxMask(q, vec2(0.0, 0.245), vec2(0.225, 0.015));
  float archLift = pow(clamp(abs(q.x) * 3.7, 0.0, 1.0), 2.0) * 0.036;
  float topBeam = boxMask(q - vec2(0.0, archLift), vec2(0.0, 0.32), vec2(0.275, 0.022));
  float topCap = boxMask(q - vec2(0.0, archLift * 1.05), vec2(0.0, 0.338), vec2(0.285, 0.009));
  float strut = boxMask(q, vec2(0.0, 0.282), vec2(0.018, 0.034));
  float tablet = boxMask(q, vec2(0.0, 0.285), vec2(0.028, 0.025));

  float allParts = leftPillar + rightPillar + baseL + baseR + lowerBeam + topBeam + topCap + strut + tablet;
  return clamp(allParts, 0.0, 1.0);
}

float shrineRoof(vec2 p, vec2 baseCenter, float scale) {
  vec2 q = (p - baseCenter) / scale;
  float body = boxMask(q, vec2(0.0, 0.09), vec2(0.14, 0.09));
  float eaveCurve1 = pow(clamp(abs(q.x) * 2.6, 0.0, 1.0), 2.0) * 0.035;
  float roof1 = boxMask(q - vec2(0.0, eaveCurve1), vec2(0.0, 0.19), vec2(0.25, 0.022));
  float upperBody = boxMask(q, vec2(0.0, 0.25), vec2(0.095, 0.055));
  float eaveCurve2 = pow(clamp(abs(q.x) * 3.2, 0.0, 1.0), 2.0) * 0.032;
  float roof2 = boxMask(q - vec2(0.0, eaveCurve2), vec2(0.0, 0.315), vec2(0.195, 0.02));
  float spire = boxMask(q, vec2(0.0, 0.38), vec2(0.012, 0.06));
  return clamp(body + roof1 + upperBody + roof2 + spire, 0.0, 1.0);
}

float emberLayer(vec2 uv, float scale, float speed, float density) {
  vec2 p = uv * scale;
  p.y -= uTime * speed;
  p.x += sin(uTime * 1.1 + p.y * 0.5) * 0.48;
  vec2 id = floor(p);
  vec2 gv = fract(p) - 0.5;
  float rnd = hash21(id);
  if (rnd < density) {
    return 0.0;
  }
  vec2 jitter = vec2(fract(rnd * 19.3) - 0.5, fract(rnd * 53.7) - 0.5) * 0.58;
  float d = length(gv - jitter);
  float pulse = 0.55 + 0.45 * sin(uTime * 3.8 + rnd * 6.2831);
  return (smoothstep(0.11, 0.0, d) + exp(-d * 18.0) * 0.4) * pulse;
}

float slashFlash(vec2 p) {
  float bucket = floor(uTime * 1.6);
  float phase = fract(uTime * 1.6);
  float trigger = step(0.62, hash21(vec2(bucket, 7.1)));
  if (trigger < 0.5 || phase > 0.24) {
    return 0.0;
  }
  float fade = sin((phase / 0.24) * 3.14159);
  float angle = (hash21(vec2(bucket, 19.3)) - 0.5) * 1.6 + 0.45;
  vec2 center = vec2((hash21(vec2(bucket, 31.7)) - 0.5) * 1.2, (hash21(vec2(bucket, 43.1)) - 0.2) * 0.55);
  vec2 d = p - center;
  vec2 dir = vec2(cos(angle), sin(angle));
  float along = dot(d, dir);
  float perp = abs(d.x * (-dir.y) + d.y * dir.x);
  float lenMask = smoothstep(0.55, 0.05, abs(along));
  float line = exp(-perp * 150.0) * lenMask;
  return line * fade * 1.6;
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);

  float horizonY = -0.22;
  bool isWater = p.y < horizonY;
  vec2 sampleP = p;
  float ripple = 0.0;

  if (isWater) {
    float waterDepth = horizonY - p.y;
    ripple = (noise(vec2(p.x * 16.0, waterDepth * 42.0 - uTime * 2.4)) - 0.5) * (0.018 + waterDepth * 0.05);
    sampleP.y = horizonY + waterDepth + ripple * 0.45;
    sampleP.x += ripple * 1.2;
  }

  vec3 nightSky = vec3(0.012, 0.003, 0.006);
  vec3 stormCrimson = vec3(0.28, 0.014, 0.032);
  vec3 brightBlood = vec3(0.95, 0.07, 0.11);

  float cloudA = fbm(vec2(sampleP.x * 2.1 + uTime * 0.04, sampleP.y * 2.8 - uTime * 0.06));
  float cloudB = fbm(vec2(sampleP.x * 4.4 - uTime * 0.07, sampleP.y * 5.2 + uTime * 0.04));
  float skyGlow = smoothstep(0.58, horizonY - 0.05, sampleP.y);

  vec3 col = mix(nightSky, stormCrimson, skyGlow * (0.55 + 0.65 * cloudA));
  col += vec3(0.18, 0.01, 0.025) * smoothstep(0.45, 0.85, cloudB) * skyGlow;

  vec2 moonCenter = vec2(0.0, 0.11);
  float moonDist = length(sampleP - moonCenter);
  float moonPulse = 1.0 + 0.03 * sin(uTime * 1.4);
  float moonDisc = smoothstep(0.29 * moonPulse, 0.275 * moonPulse, moonDist);
  float moonCrater = fbm(sampleP * 9.5 + 3.1);
  float moonHalo = exp(-moonDist * 3.1) * 0.65;
  float moonCorona = exp(-abs(moonDist - 0.282 * moonPulse) * 45.0) * 1.15;

  col += brightBlood * moonDisc * (0.65 + 0.35 * moonCrater);
  col += vec3(0.75, 0.04, 0.08) * moonHalo;
  col += vec3(1.45, 0.22, 0.14) * moonCorona;

  float moonCloudOcclude = smoothstep(0.48, 0.85, cloudB) * 0.65;
  col = mix(col, nightSky * 1.8, moonCloudOcclude * moonDisc);

  float distantShrine = shrineRoof(sampleP, vec2(0.0, horizonY - 0.02), 1.15);
  col = mix(col, vec3(0.012, 0.003, 0.005), distantShrine * 0.94);

  float midMist = fbm(vec2(sampleP.x * 3.2 - uTime * 0.1, sampleP.y * 5.0 - uTime * 0.12));
  float mistBand = exp(-abs(sampleP.y - horizonY - 0.05) * 6.5) * midMist;
  col += vec3(0.62, 0.04, 0.06) * mistBand * 0.85;

  float toriiL = toriiDetailed(sampleP, vec2(-0.58, horizonY - 0.03), 0.72);
  float toriiR = toriiDetailed(sampleP, vec2(0.58, horizonY - 0.03), 0.72);
  float toriiCenter = toriiDetailed(sampleP, vec2(0.0, horizonY - 0.04), 1.08);
  float allGates = clamp(toriiL + toriiR + toriiCenter, 0.0, 1.0);
  col = mix(col, vec3(0.006, 0.002, 0.004), allGates * 0.97);

  if (isWater) {
    float waterDepth = horizonY - p.y;
    col *= 0.42 + 0.18 * (1.0 - smoothstep(0.0, 0.3, waterDepth));
    float specular = smoothstep(0.01, 0.028, abs(ripple)) * exp(-abs(p.x) * 2.8);
    col += vec3(1.15, 0.14, 0.12) * specular * 0.75;
    float horizonLine = exp(-waterDepth * 90.0);
    col += vec3(0.85, 0.09, 0.11) * horizonLine * 0.65;
  }

  col += vec3(1.85, 0.35, 0.25) * slashFlash(p);

  float embers1 = emberLayer(p, 14.0, 0.38, 0.85);
  float embers2 = emberLayer(p + 17.3, 24.0, 0.62, 0.89);
  col += vec3(1.35, 0.24, 0.08) * embers1 * 0.95;
  col += vec3(1.65, 0.58, 0.14) * embers2 * 0.85;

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
