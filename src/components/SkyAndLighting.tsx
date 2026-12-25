import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import {
  Bloom,
  ChromaticAberration,
  EffectComposer,
  ToneMapping,
  Vignette,
} from '@react-three/postprocessing';
import { BlendFunction, ToneMappingMode } from 'postprocessing';
import { TIME_PRESETS, assetUrl } from '../game/assets';
import { sim, useGameStore } from '../game/store';

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uGlow;
  uniform vec3 uCloudTint;
  uniform vec3 uSunDir;
  uniform vec3 uSunDisc;
  uniform float uTime;
  uniform float uNeon;
  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.07 + vec2(17.1, 9.3);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, -0.15, 1.0);

    // Horizon -> mid -> zenith atmospheric gradient
    float t1 = smoothstep(-0.02, 0.24, h);
    float t2 = smoothstep(0.18, 0.78, h);
    vec3 col = mix(uHorizon, uMid, t1);
    col = mix(col, uZenith, t2);

    // Subtle below-horizon bleed so ocean & sky blend effortlessly
    if (dir.y < 0.0) {
      col = mix(uHorizon, uMid * 0.45, smoothstep(0.0, -0.25, dir.y));
    }

    // Mie solar scattering halo + soft disc
    vec3 sun = normalize(uSunDir);
    float sunDot = max(0.0, dot(dir, sun));
    float mieWide = pow(sunDot, 5.0) * 0.48;
    float mieTight = pow(sunDot, 42.0) * 0.75;
    float sunDisc = smoothstep(0.9968, 0.9992, sunDot) * 2.4;

    col += uGlow * mieWide * (1.0 - smoothstep(0.55, 0.98, h));
    col += uSunDisc * (mieTight + sunDisc);

    // Wispy high-altitude coastal clouds
    if (dir.y > 0.03) {
      vec2 cloudUv = dir.xz / (dir.y + 0.14) * 1.45 + vec2(uTime * 0.008, uTime * 0.003);
      float c = fbm(cloudUv);
      float cloudMask = smoothstep(0.46, 0.80, c) * smoothstep(0.03, 0.18, dir.y) * (1.0 - smoothstep(0.58, 0.95, dir.y));
      float lit = 0.55 + 0.7 * pow(sunDot, 3.0);
      col = mix(col, uCloudTint * lit, cloudMask * 0.52);
    }

    // Twilight neon horizon magenta/cyan subtle band
    if (uNeon > 0.05) {
      float band = exp(-pow((dir.y - 0.04) * 10.0, 2.0));
      col += vec3(0.45, 0.06, 0.28) * band * uNeon * 0.65;
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function SkyAndLighting() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const { gl, scene } = useThree();

  const sunRef = useRef<THREE.DirectionalLight>(null);
  const rimRef = useRef<THREE.DirectionalLight>(null);
  const skyRef = useRef<THREE.Mesh>(null);
  const policeLightRed = useRef<THREE.PointLight>(null);
  const policeLightBlue = useRef<THREE.PointLight>(null);
  const caOffset = useMemo(() => new THREE.Vector2(0.0002, 0.0002), []);

  const skyMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uZenith: { value: new THREE.Color(preset.skyZenith) },
          uMid: { value: new THREE.Color(preset.skyMid) },
          uHorizon: { value: new THREE.Color(preset.skyHorizon) },
          uGlow: { value: new THREE.Color(preset.skyGlow) },
          uCloudTint: { value: new THREE.Color(preset.cloudTint) },
          uSunDir: { value: new THREE.Vector3(...preset.sunDir).normalize() },
          uSunDisc: { value: new THREE.Color(preset.sunDiscColor) },
          uTime: { value: 0 },
          uNeon: { value: preset.neonStrength },
        },
      }),
    []
  );

  useEffect(() => {
    skyMat.uniforms.uZenith.value.set(preset.skyZenith);
    skyMat.uniforms.uMid.value.set(preset.skyMid);
    skyMat.uniforms.uHorizon.value.set(preset.skyHorizon);
    skyMat.uniforms.uGlow.value.set(preset.skyGlow);
    skyMat.uniforms.uCloudTint.value.set(preset.cloudTint);
    skyMat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
    skyMat.uniforms.uSunDisc.value.set(preset.sunDiscColor);
    skyMat.uniforms.uNeon.value = preset.neonStrength;

    gl.toneMappingExposure = preset.exposure;
    scene.fog = new THREE.FogExp2(preset.fogColor, preset.fogDensity);
    scene.background = new THREE.Color(preset.skyHorizon);
  }, [preset, skyMat, gl, scene]);

  useFrame((state, dt) => {
    skyMat.uniforms.uTime.value += Math.min(dt, 0.05);

    const px = sim.worldPos[0];
    const py = sim.worldPos[1];
    const pz = sim.worldPos[2];

    if (skyRef.current) {
      skyRef.current.position.set(px, py * 0.15, pz);
    }

    // Dynamic shadow camera follows player for razor-sharp shadows across all 5 km
    if (sunRef.current) {
      const sd = preset.sunDir;
      sunRef.current.position.set(px + sd[0] * 110, py + sd[1] * 110, pz + sd[2] * 110);
      sunRef.current.target.position.set(px, py, pz);
      sunRef.current.target.updateMatrixWorld();
    }
    if (rimRef.current) {
      rimRef.current.position.set(px + 65, py + 38, pz + 45);
      rimRef.current.target.position.set(px, py, pz);
      rimRef.current.target.updateMatrixWorld();
    }

    // Two live dynamic police strobe PointLights sweeping across car paint, asphalt & guardrails
    const t = state.clock.elapsedTime;
    const p0Active = sim.nearestPoliceActive[0];
    const p1Active = sim.nearestPoliceActive[1];
    if (policeLightRed.current && policeLightBlue.current) {
      if (p0Active) {
        const s0 = sim.nearestPoliceStrobe[0];
        const pos0 = sim.nearestPolicePos[0];
        policeLightRed.current.position.set(pos0[0] - 0.6, pos0[1] + 0.5, pos0[2]);
        policeLightRed.current.intensity = s0 > 0 ? (preset.neonStrength > 0.3 ? 42 : 24) : 1.5;

        const pos1 = p1Active ? sim.nearestPolicePos[1] : pos0;
        const s1 = p1Active ? sim.nearestPoliceStrobe[1] : -s0;
        policeLightBlue.current.position.set(pos1[0] + 0.6, pos1[1] + 0.5, pos1[2]);
        policeLightBlue.current.intensity = s1 > 0 ? (preset.neonStrength > 0.3 ? 46 : 26) : 1.5;
      } else {
        void t;
        policeLightRed.current.intensity = 0;
        policeLightBlue.current.intensity = 0;
      }
    }

    // Speed-driven chromatic aberration for visceral Nitro feel
    const speedRatio = Math.max(0, (sim.speed - 52) / 55);
    const caAmt = 0.00018 + speedRatio * 0.001 + (sim.isNitro ? 0.0014 : 0);
    caOffset.set(caAmt, caAmt * 0.6);
  });

  return (
    <>
      <mesh ref={skyRef} material={skyMat} frustumCulled={false}>
        <sphereGeometry args={[3200, 48, 28]} />
      </mesh>

      <Environment
        files={assetUrl(preset.hdri)}
        environmentIntensity={preset.envIntensity}
        resolution={256}
        frames={timeOfDay === 'neon' ? 1 : 1}
      >
        {/* Inject crisp Vice-City neon light ribbons into IBL in Twilight Neon mode */}
        {timeOfDay === 'neon' && (
          <>
            <Lightformer
              form="rect"
              intensity={4.2}
              color="#ff3b9a"
              position={[-12, 4, -8]}
              rotation={[0, Math.PI / 3, 0]}
              scale={[22, 2.2, 1]}
            />
            <Lightformer
              form="rect"
              intensity={3.8}
              color="#22f0ff"
              position={[12, 5, 4]}
              rotation={[0, -Math.PI / 3, 0]}
              scale={[24, 2.0, 1]}
            />
            <Lightformer
              form="ring"
              intensity={2.4}
              color="#ff77cc"
              position={[0, 12, -16]}
              rotation={[Math.PI / 2.2, 0, 0]}
              scale={14}
            />
          </>
        )}
      </Environment>

      <hemisphereLight args={[preset.hemiSky, preset.hemiGround, preset.hemiIntensity]} />

      <directionalLight
        ref={sunRef}
        color={preset.sunColor}
        intensity={preset.sunIntensity}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-65}
        shadow-camera-right={65}
        shadow-camera-top={65}
        shadow-camera-bottom={-65}
        shadow-camera-near={10}
        shadow-camera-far={260}
        shadow-bias={-0.0004}
        shadow-normalBias={0.04}
      />

      <directionalLight
        ref={rimRef}
        color={preset.rimColor}
        intensity={preset.rimIntensity}
      />

      <pointLight
        ref={policeLightRed}
        color="#ff1744"
        intensity={0}
        distance={36}
        decay={1.6}
      />
      <pointLight
        ref={policeLightBlue}
        color="#00b0ff"
        intensity={0}
        distance={38}
        decay={1.6}
      />

      <EffectComposer multisampling={4}>
        <Bloom
          mipmapBlur
          luminanceThreshold={preset.bloomThreshold}
          intensity={preset.bloomIntensity}
          radius={0.62}
        />
        <ChromaticAberration
          blendFunction={BlendFunction.NORMAL}
          offset={caOffset}
          radialModulation={false}
          modulationOffset={0.2}
        />
        <Vignette eskil={false} offset={0.22} darkness={timeOfDay === 'neon' ? 0.48 : 0.36} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </>
  );
}
