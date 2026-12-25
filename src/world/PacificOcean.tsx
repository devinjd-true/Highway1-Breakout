import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TIME_PRESETS } from '../types/contracts';
import { sim, useGameStore } from '../store/gameStore';

const OCEAN_VERT = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    // Gerstner-inspired swell displacement
    float p1 = wp.x * 0.036 + wp.z * 0.022 + uTime * 1.05;
    float p2 = wp.x * -0.024 + wp.z * 0.048 - uTime * 0.88;
    float p3 = wp.x * 0.082 - wp.z * 0.064 + uTime * 1.55;
    float w1 = sin(p1) * 0.62;
    float w2 = sin(p2) * 0.38;
    float w3 = sin(p3) * 0.16;
    float h = w1 + w2 + w3;
    wp.x += cos(p1) * 0.32 + cos(p3) * 0.10;
    wp.z += cos(p2) * 0.24;
    wp.y += h;
    vWaveHeight = h;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const OCEAN_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSpecColor;
  uniform vec3 uFoamColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uFogColor;
  uniform vec3 uSunDir;
  uniform float uFogDensity;
  uniform float uNeon;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  float hash2(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x),
      mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  // 6-octave domain-warped Gerstner-style wave height with distance anti-aliasing
  float waveSample(vec2 p, float t, float d1, float d2) {
    vec2 warp = vec2(
      sin(p.y * 0.032 + t * 0.45),
      cos(p.x * 0.028 - t * 0.38)
    ) * 4.5;
    vec2 pw = p + warp;

    float v = 0.0;
    v += sin(dot(pw, vec2(0.048, 0.026)) + t * 0.92) * 0.44;
    v += sin(dot(pw, vec2(-0.034, 0.068)) - t * 0.80) * 0.36;
    v += sin(dot(pw, vec2(0.095, -0.072)) + t * 1.38) * 0.24 * d1;
    v += sin(dot(p,  vec2(-0.145, -0.118)) + t * 1.82) * 0.15 * d1;
    v += sin(dot(pw, vec2(0.245, 0.175)) + t * 2.25) * 0.085 * d2;
    v += sin(dot(p,  vec2(-0.340, 0.265)) - t * 2.68) * 0.052 * d2;
    return v;
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    float dist = length(cameraPosition - vWorldPos);
    float d1 = exp(-dist * 0.0018);
    float d2 = exp(-dist * 0.0046);

    float e = mix(1.0, 2.8, smoothstep(80.0, 900.0, dist));
    float h0 = waveSample(xz, uTime, d1, d2);
    float hx = waveSample(xz + vec2(e, 0.0), uTime, d1, d2);
    float hz = waveSample(xz + vec2(0.0, e), uTime, d1, d2);
    vec3 N = normalize(vec3(-(hx - h0) * (0.58 / e), 1.0, -(hz - h0) * (0.58 / e)));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    // Physical Schlick Fresnel
    float ndv = max(0.0, dot(N, V));
    float fresnel = clamp(0.04 + 0.72 * pow(1.0 - ndv, 4.2), 0.0, 0.76);

    // Deep sapphire Pacific -> coastal turquoise shallows
    float shallowFactor = smoothstep(-280.0, -28.0, vWorldPos.x);
    vec3 waterBase = mix(uDeepColor, uShallowColor, shallowFactor * 0.75 + clamp(vWaveHeight * 0.16, 0.0, 0.18));

    // Subsurface scattering (SSS): turquoise-emerald glow through backlit wave crests toward the western sun
    vec3 sssDir = normalize(L + N * 0.55);
    float sssForward = pow(clamp(dot(V, -sssDir), 0.0, 1.0), 3.2);
    float crest = smoothstep(-0.15, 0.92, vWaveHeight + h0 * 0.35);
    vec3 sssTint = mix(vec3(0.04, 0.48, 0.56), vec3(0.10, 0.72, 0.76), shallowFactor);
    sssTint = mix(sssTint, vec3(0.28, 0.18, 0.56), uNeon * 0.65);
    vec3 sss = sssTint * (sssForward * 0.68 + 0.14) * crest * (0.6 + 0.4 * shallowFactor);
    waterBase += sss;

    // Sky reflection blend
    vec3 reflDir = reflect(-V, N);
    float sunRefl = pow(max(0.0, dot(reflDir, L)), 6.0);
    vec3 reflSky = mix(uHorizonColor * 0.78, uSpecColor * 1.15, sunRefl);
    vec3 color = mix(waterBase, reflSky, fresnel);

    // Crisp sparkling sunset / neon solar glitter highway (softened broad wash to avoid white cove glare)
    float glintNoise = noise2(xz * 0.36 + vec2(uTime * 1.5, -uTime * 1.0));
    float specPinpoint = pow(max(0.0, dot(N, H)), 440.0) * (1.8 + glintNoise * 1.1);
    float specTight = pow(max(0.0, dot(N, H)), 140.0) * 0.62;
    float specBroad = pow(max(0.0, dot(N, H)), 32.0) * 0.18;
    color += uSpecColor * (specPinpoint + specTight + specBroad);

    // Fine organic lacy shoreline surf breaks (zero thick white streaks under Bixby!)
    float shoreZone = smoothstep(-64.0, -32.0, vWorldPos.x) * (1.0 - smoothstep(-15.0, -1.0, vWorldPos.x));
    float surfWarp = noise2(vec2(vWorldPos.z * 0.06, vWorldPos.x * 0.04)) * 4.5;
    float surfWaveA = 0.5 + 0.5 * sin(vWorldPos.x * 0.38 - uTime * 1.45 + surfWarp);
    float surfWaveB = 0.5 + 0.5 * sin(vWorldPos.x * 0.56 - uTime * 1.9 + surfWarp * 1.4);
    float laceNoise = noise2(vec2(vWorldPos.x * 0.28 - uTime * 0.42, vWorldPos.z * 0.18));
    float breakLines = smoothstep(0.76, 0.96, surfWaveA * 0.6 + surfWaveB * 0.4) * smoothstep(0.46, 0.84, laceNoise);
    float shoreEdge = smoothstep(-25.0, -12.0, vWorldPos.x) * smoothstep(0.52, 0.86, laceNoise);
    float foam = clamp((breakLines * 0.45 + shoreEdge * 0.42) * shoreZone, 0.0, 0.36);
    color = mix(color, uFoamColor, foam);

    // Smooth exponential atmospheric haze horizon fusion (zero hard sea-sky cut line)
    vec3 hazeCol = mix(uHorizonColor, uFogColor, 0.35);
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity * 0.92, 1.65));
    fogFactor = max(fogFactor, smoothstep(680.0, 2150.0, dist));
    color = mix(color, hazeCol, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(color, 1.0);
  }
`;

export function PacificOcean() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const meshRef = useRef<THREE.Mesh>(null);

  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: OCEAN_VERT,
        fragmentShader: OCEAN_FRAG,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uDeepColor: { value: new THREE.Color(preset.oceanDeep) },
          uShallowColor: { value: new THREE.Color(preset.oceanShallow) },
          uSpecColor: { value: new THREE.Color(preset.oceanSpecular) },
          uFoamColor: { value: new THREE.Color(preset.oceanFoam) },
          uHorizonColor: { value: new THREE.Color(preset.skyHorizon) },
          uFogColor: { value: new THREE.Color(preset.fogColor) },
          uSunDir: { value: new THREE.Vector3(...preset.sunDir).normalize() },
          uFogDensity: { value: preset.fogDensity },
          uNeon: { value: preset.neonStrength },
        },
      }),
    []
  );

  useEffect(() => {
    mat.uniforms.uDeepColor.value.set(preset.oceanDeep);
    mat.uniforms.uShallowColor.value.set(preset.oceanShallow);
    mat.uniforms.uSpecColor.value.set(preset.oceanSpecular);
    mat.uniforms.uFoamColor.value.set(preset.oceanFoam);
    mat.uniforms.uHorizonColor.value.set(preset.skyHorizon);
    mat.uniforms.uFogColor.value.set(preset.fogColor);
    mat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
    mat.uniforms.uFogDensity.value = preset.fogDensity;
    mat.uniforms.uNeon.value = preset.neonStrength;
  }, [preset, mat]);

  useFrame((_, dt) => {
    mat.uniforms.uTime.value += Math.min(dt, 0.05);
    if (meshRef.current) {
      meshRef.current.position.z = sim.worldPos[2] - 200;
    }
  });

  return (
    <mesh
      ref={meshRef}
      name="pacific-ocean"
      rotation={[-Math.PI / 2, 0, 0]}
      position={[-1400, 0, -2400]}
      material={mat}
      receiveShadow={false}
    >
      <planeGeometry args={[6400, 7600, 72, 72]} />
    </mesh>
  );
}
