import { ShaderMaterial, Vector3 } from 'three';

/** Linear-light RGB of a black body at `kelvin`, normalised to unit luminance. */
export function cctToLinearRgb(kelvin: number): [number, number, number] {
  // Tanner Helland's fit to the Planckian locus, in sRGB 0-255.
  const t = Math.min(Math.max(kelvin, 1000), 12000) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g =
    t <= 66
      ? 99.4708025861 * Math.log(t) - 161.1195681661
      : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const lin = (c: number) => {
    const s = Math.min(Math.max(c, 0), 255) / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const rgb: [number, number, number] = [lin(r), lin(g), lin(b)];
  const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return [rgb[0] / y, rgb[1] / y, rgb[2] / y];
}

export interface BacklightSettings {
  /** Absorption coefficient of the filament, mm⁻¹ (`ln 100 / TD`). */
  alpha: number;
  /** LED colour temperature in kelvin. */
  cct: number;
  /** Brightness of the thinnest region before tone mapping (1 ≈ white). */
  intensity: number;
  /** Thinnest relief (mm); normalises exposure so it reaches `intensity`. */
  referenceThickness: number;
}

export const DEFAULT_BACKLIGHT: BacklightSettings = {
  alpha: Math.log(100) / 3,
  cct: 2700,
  intensity: 1.4,
  referenceThickness: 0.8,
};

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

// Light behind the print passes through the local thickness (Beer-Lambert).
// A faint front-lit term keeps the silhouette readable where little light passes.
const fragmentShader = /* glsl */ `
  uniform float uAlpha;
  uniform float uGain;
  uniform vec3 uLight;
  varying float vThickness;
  varying vec3 vViewPos;

  void main() {
    float transmitted = exp(-uAlpha * max(vThickness, 0.0)) * uGain;
    vec3 n = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
    float facing = abs(n.z);
    vec3 front = vec3(0.92, 0.9, 0.86) * (0.25 + 0.75 * facing) * 0.025;
    gl_FragColor = vec4(uLight * transmitted + front, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createBacklightMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uAlpha: { value: DEFAULT_BACKLIGHT.alpha },
      uGain: { value: 1 },
      uLight: { value: new Vector3(1, 1, 1) },
    },
    vertexShader,
    fragmentShader,
  });
}

export function applyBacklight(material: ShaderMaterial, s: BacklightSettings): void {
  const u = material.uniforms;
  u.uAlpha!.value = s.alpha;
  u.uGain!.value = s.intensity / Math.exp(-s.alpha * s.referenceThickness);
  (u.uLight!.value as Vector3).set(...cctToLinearRgb(s.cct));
}
