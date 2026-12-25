import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { TIME_PRESETS } from '../game/assets';
import { sim, useGameStore } from '../game/store';

const OCEAN_VERT = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float w1 = sin(wp.x * 0.042 + uTime * 1.15) * cos(wp.z * 0.036 + uTime * 0.85) * 0.55;
    float w2 = sin(wp.x * 0.095 - wp.z * 0.072 + uTime * 1.75) * 0.25;
    float w3 = cos(wp.z * 0.16 + wp.x * 0.11 - uTime * 2.1) * 0.12;
    float h = w1 + w2 + w3;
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
  uniform vec3 uSunDir;
  uniform float uFogDensity;
  varying vec3 vWorldPos;
  varying float vWaveHeight;

  float hash2(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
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

  float waveSample(vec2 p, float t, float distAtten) {
    float v = 0.0;
    v += sin(dot(p, vec2(0.055, 0.032)) + t * 0.95) * 0.42;
    v += sin(dot(p, vec2(-0.041, 0.072)) - t * 0.82) * 0.34;
    v += sin(dot(p, vec2(0.115, -0.088)) + t * 1.45) * 0.22 * distAtten;
    v += sin(dot(p, vec2(-0.18, -0.145)) + t * 1.9) * 0.14 * distAtten * distAtten;
    return v;
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    float dist = length(cameraPosition - vWorldPos);
    float distAtten = exp(-dist * 0.0024);

    float e = 1.4;
    float h0 = waveSample(xz, uTime, distAtten);
    float hx = waveSample(xz + vec2(e, 0.0), uTime, distAtten);
    float hz = waveSample(xz + vec2(0.0, e), uTime, distAtten);
    vec3 N = normalize(vec3(-(hx - h0) * 0.46, 1.0, -(hz - h0) * 0.46));

    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);
    vec3 H = normalize(L + V);

    float fresnel = pow(1.0 - max(0.0, dot(N, V)), 3.6);
    fresnel = clamp(0.06 + fresnel * 0.56, 0.0, 0.62);

    // Rich deep Pacific navy-sapphire base -> turquoise coastal shallows near cliff base
    float shallowFactor = smoothstep(-210.0, -28.0, vWorldPos.x);
    vec3 waterBase = mix(uDeepColor, uShallowColor, shallowFactor * 0.72 + clamp(vWaveHeight * 0.2, 0.0, 0.16));

    vec3 reflSky = mix(uHorizonColor * 0.72, uSpecColor, pow(max(0.0, dot(reflect(-V, N), L)), 5.0));
    vec3 color = mix(waterBase, reflSky, fresnel);

    // Focused shimmering sunset/neon sun-glitter ribbon along solar azimuth
    float specTight = pow(max(0.0, dot(N, H)), 180.0) * 2.1;
    float specBroad = pow(max(0.0, dot(N, H)), 30.0) * 0.42;
    color += uSpecColor * (specTight + specBroad);

    // Subtle organic 2D noise surf foam hugging ONLY immediate shoreline
    float shoreMask = smoothstep(-48.0, -24.0, vWorldPos.x) * (1.0 - smoothstep(-18.0, -6.0, vWorldPos.x));
    float foamNoise = noise2(vec2(vWorldPos.x * 0.11 - uTime * 0.42, vWorldPos.z * 0.055));
    float foam = smoothstep(0.56, 0.82, foamNoise) * shoreMask * 0.52;
    color = mix(color, uFoamColor, foam);

    // Seamless distant horizon atmospheric haze fade (no hard sea-sky cut line)
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity * 0.85, 1.8));
    fogFactor = max(fogFactor, smoothstep(750.0, 2200.0, dist));
    color = mix(color, uHorizonColor, clamp(fogFactor, 0.0, 1.0));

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
          uSunDir: { value: new THREE.Vector3(...preset.sunDir).normalize() },
          uFogDensity: { value: preset.fogDensity },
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
    mat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
    mat.uniforms.uFogDensity.value = preset.fogDensity;
  }, [preset, mat]);

  useFrame((_, dt) => {
    mat.uniforms.uTime.value += Math.min(dt, 0.05);
    if (meshRef.current) {
      // Keep ocean plane centered relative to player along Z so horizon never ends
      meshRef.current.position.z = sim.worldPos[2] - 200;
    }
  });

  return (
    <mesh
      ref={meshRef}
      rotation={[-Math.PI / 2, 0, 0]}
      position={[-1400, 0, -2400]}
      material={mat}
      receiveShadow={false}
    >
      <planeGeometry args={[6200, 7400, 128, 128]} />
    </mesh>
  );
}
