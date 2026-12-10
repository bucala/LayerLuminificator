import { ShaderMaterial } from 'three';

const vertexShader = /* glsl */ `
  attribute float thickness;
  varying float vThickness;
  varying vec3 vViewPos;
  void main() {
    vThickness = thickness;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

// Viridis polynomial fit (perceptually uniform), flat-shaded with screen-space derivatives.
const fragmentShader = /* glsl */ `
  uniform float uMin;
  uniform float uMax;
  varying float vThickness;
  varying vec3 vViewPos;

  vec3 viridis(float t) {
    const vec3 c0 = vec3(0.2777, 0.0054, 0.3341);
    const vec3 c1 = vec3(0.1051, 1.4046, 1.3846);
    const vec3 c2 = vec3(-0.3309, 0.2148, 0.0951);
    const vec3 c3 = vec3(-4.6342, -5.7991, -19.3324);
    const vec3 c4 = vec3(6.2283, 14.1799, 56.6906);
    const vec3 c5 = vec3(4.7764, -13.7451, -65.3530);
    const vec3 c6 = vec3(-5.4355, 4.6459, 26.3124);
    return c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * (c5 + t * c6)))));
  }

  void main() {
    float t = clamp((vThickness - uMin) / max(uMax - uMin, 1e-6), 0.0, 1.0);
    vec3 n = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
    float light = 0.55 + 0.45 * abs(n.z);
    gl_FragColor = vec4(viridis(t) * light, 1.0);
  }
`;

export function createHeatmapMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uMin: { value: 0 }, uMax: { value: 1 } },
    vertexShader,
    fragmentShader,
  });
}
