import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import {
  Bloom,
  BrightnessContrast,
  ChromaticAberration,
  EffectComposer,
  HueSaturation,
  ToneMapping,
  Vignette,
} from '@react-three/postprocessing';
import { BlendFunction, ToneMappingMode } from 'postprocessing';
import { TIME_PRESETS, assetUrl } from '../types/contracts';
import { sim, useGameStore } from '../store/gameStore';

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
  uniform vec3 uFogColor;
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
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = rot * p * 2.06 + vec2(17.1, 9.3);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, -0.18, 1.0);

    // Rich Rayleigh atmospheric gradient (horizon -> mid -> zenith)
    float t1 = smoothstep(-0.02, 0.22, h);
    float t2 = smoothstep(0.16, 0.80, h);
    vec3 col = mix(uHorizon, uMid, t1);
    col = mix(col, uZenith, t2);

    // Blend bottom hemisphere seamlessly into fog/horizon
    if (dir.y < 0.0) {
      vec3 below = mix(uHorizon, uFogColor * 0.82, smoothstep(0.0, -0.18, dir.y));
      col = mix(uHorizon, below, smoothstep(0.0, -0.22, dir.y));
    }

    // Mie solar forward-scattering aura + crisp sun disc strictly West (-X) (balanced to preserve Pier contrast)
    vec3 sun = normalize(uSunDir);
    float sunDot = max(0.0, dot(dir, sun));
    float mieBroad = pow(sunDot, 4.5) * 0.26;
    float mieHalo = pow(sunDot, 22.0) * 0.34;
    float mieTight = pow(sunDot, 110.0) * 0.40;
    float sunDisc = smoothstep(0.9976, 0.9994, sunDot) * 1.60;

    col += uGlow * mieBroad * (1.0 - smoothstep(0.50, 0.96, h));
    col += mix(uGlow, uSunDisc, 0.65) * mieHalo * (1.0 - smoothstep(0.45, 0.9, h));
    col += uSunDisc * (mieTight + sunDisc);

    // Multi-layered 3D-lit coastal cirrus & cumulus clouds with backlit Mie silver-lining
    if (dir.y > 0.02) {
      vec2 baseUv = dir.xz / (dir.y + 0.13);
      vec2 sunStep = normalize(sun.xz + vec2(1e-5)) * 0.095;

      // High-altitude wispy cirrus streaks
      vec2 cirrusUv = baseUv * vec2(1.05, 1.9) + vec2(uTime * 0.0055, uTime * 0.002);
      float cw = fbm(cirrusUv * 0.65 + 4.2);
      float cirrus = fbm(cirrusUv + vec2(cw * 0.7, -cw * 0.4));
      float cirrusMask = smoothstep(0.52, 0.84, cirrus)
        * smoothstep(0.04, 0.22, dir.y)
        * (1.0 - smoothstep(0.62, 0.96, dir.y));
      vec3 cirrusCol = mix(uCloudTint * 0.92, uSunDisc * 1.15, pow(sunDot, 3.0) * 0.72);
      col = mix(col, cirrusCol, cirrusMask * 0.36);

      // Sculpted coastal cumulus layer with directional self-shadowing + golden silver-lining
      vec2 cumUv = baseUv * 1.55 + vec2(uTime * 0.009, uTime * 0.0032);
      float warp = fbm(cumUv * 0.55 - vec2(2.3, 5.1));
      vec2 wUv = cumUv + vec2(warp * 0.48, warp * 0.26);
      float density = fbm(wUv);
      float densitySun = fbm(wUv + sunStep);
      float cumMask = smoothstep(0.48, 0.78, density)
        * smoothstep(0.03, 0.14, dir.y)
        * (1.0 - smoothstep(0.52, 0.92, dir.y));

      // Self-shadow thickness gradient toward western sun
      float litSlope = clamp((density - densitySun) * 3.8 + 0.55, 0.15, 1.35);
      vec3 shadowCol = mix(uMid * 0.58, uZenith * 0.62, 0.45);
      vec3 litCol = mix(uCloudTint, uSunDisc, pow(sunDot, 2.2) * 0.55);
      vec3 cloudCol = mix(shadowCol, litCol, smoothstep(0.18, 1.05, litSlope));

      // Crisp backlit golden silver-lining along thin sunlit cloud rims
      float rim = smoothstep(0.44, 0.58, density) * (1.0 - smoothstep(0.58, 0.80, density));
      float silver = rim * pow(sunDot, 4.0) * 1.55;
      cloudCol += uSunDisc * silver;

      col = mix(col, cloudCol, cumMask * 0.68);
    }

    // Horizon aerial haze band fusing sky directly into fog & distant Pacific Ocean
    float horizonBand = exp(-pow(dir.y * 8.5, 2.0));
    col = mix(col, mix(uHorizon, uFogColor, 0.48), horizonBand * 0.42);

    // Subtle twilight neon magenta/cyan atmospheric horizon glow
    if (uNeon > 0.05) {
      float neonBand = exp(-pow((dir.y - 0.035) * 11.0, 2.0));
      col += vec3(0.46, 0.07, 0.30) * neonBand * uNeon * 0.62;
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

function detectSoftwareWebGL(gl: THREE.WebGLRenderer): boolean {
  try {
    const ctx = gl.getContext();
    const ext = ctx.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /swiftshader|llvmpipe|software|mesa offscreen/i.test(renderer);
  } catch {
    return false;
  }
}

export function SkyAndLighting() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const { gl, scene } = useThree();
  const isSoftwareGL = useMemo(() => detectSoftwareWebGL(gl), [gl]);
  const shadowSize = isSoftwareGL ? 1024 : 2048;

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
          uFogColor: { value: new THREE.Color(preset.fogColor) },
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
    skyMat.uniforms.uFogColor.value.set(preset.fogColor);
    skyMat.uniforms.uGlow.value.set(preset.skyGlow);
    skyMat.uniforms.uCloudTint.value.set(preset.cloudTint);
    skyMat.uniforms.uSunDir.value.set(...preset.sunDir).normalize();
    skyMat.uniforms.uSunDisc.value.set(preset.sunDiscColor);
    skyMat.uniforms.uNeon.value = preset.neonStrength;

    gl.toneMappingExposure = preset.exposure;
    scene.fog = new THREE.FogExp2(preset.fogColor, preset.fogDensity);
    scene.background = new THREE.Color(preset.skyHorizon);
  }, [preset, skyMat, gl, scene]);

  useFrame((_, dt) => {
    skyMat.uniforms.uTime.value += Math.min(dt, 0.05);

    const px = sim.worldPos[0];
    const py = sim.worldPos[1];
    const pz = sim.worldPos[2];

    if (skyRef.current) {
      skyRef.current.position.set(px, py * 0.15, pz);
    }

    // Tight dynamic shadow camera follows player for razor-sharp shadows on cars, palms & buildings
    if (sunRef.current) {
      const sd = preset.sunDir;
      sunRef.current.position.set(px + sd[0] * 105, py + sd[1] * 105, pz + sd[2] * 105);
      sunRef.current.target.position.set(px, py, pz);
      sunRef.current.target.updateMatrixWorld();
    }
    if (rimRef.current) {
      rimRef.current.position.set(px + 65, py + 38, pz + 45);
      rimRef.current.target.position.set(px, py, pz);
      rimRef.current.target.updateMatrixWorld();
    }

    // Police strobe PointLights strictly intensity = 0 whenever wantedStars === 0
    if (policeLightRed.current && policeLightBlue.current) {
      const wantedActive = sim.wantedStars > 0 && sim.nearestPoliceActive[0];
      if (wantedActive) {
        const s0 = sim.nearestPoliceStrobe[0];
        const pos0 = sim.nearestPolicePos[0];
        policeLightRed.current.position.set(pos0[0] - 0.6, pos0[1] + 0.5, pos0[2]);
        policeLightRed.current.intensity = s0 > 0 ? (preset.neonStrength > 0.3 ? 44 : 26) : 1.5;

        const p1Active = sim.nearestPoliceActive[1];
        const pos1 = p1Active ? sim.nearestPolicePos[1] : pos0;
        const s1 = p1Active ? sim.nearestPoliceStrobe[1] : -s0;
        policeLightBlue.current.position.set(pos1[0] + 0.6, pos1[1] + 0.5, pos1[2]);
        policeLightBlue.current.intensity = s1 > 0 ? (preset.neonStrength > 0.3 ? 48 : 28) : 1.5;
      } else {
        policeLightRed.current.intensity = 0;
        policeLightBlue.current.intensity = 0;
      }
    }

    // Speed-driven subtle chromatic aberration for nitro sensation
    const speedRatio = Math.max(0, (sim.speed - 52) / 55);
    const caAmt = 0.00018 + speedRatio * 0.00095 + (sim.isNitro ? 0.0013 : 0);
    caOffset.set(caAmt, caAmt * 0.6);
  });

  return (
    <>
      <mesh ref={skyRef} name="ca-sky-dome" material={skyMat} frustumCulled={false}>
        <sphereGeometry args={[3200, 48, 28]} />
      </mesh>

      <Environment
        key={timeOfDay}
        files={assetUrl(preset.hdri)}
        environmentIntensity={preset.envIntensity}
        resolution={256}
        frames={1}
      >
        {/* Tuned studio/horizon Lightformer reflection bands per time of day for Forza clearcoat liquid sheen */}
        {timeOfDay === 'sunset' && (
          <>
            <Lightformer
              form="rect"
              intensity={4.5}
              color="#ffae5c"
              position={[-20, 2.8, -2]}
              rotation={[0, Math.PI / 2, 0]}
              scale={[36, 4.4, 1]}
            />
            <Lightformer
              form="ring"
              intensity={6.2}
              color="#ffe5ad"
              position={[-22, 4.2, -4]}
              rotation={[0, Math.PI / 2, 0]}
              scale={6.5}
            />
            <Lightformer
              form="rect"
              intensity={1.75}
              color="#5874c4"
              position={[0, 18, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={[34, 34, 1]}
            />
            <Lightformer
              form="rect"
              intensity={1.85}
              color="#b56ba4"
              position={[18, 6, 5]}
              rotation={[0, -Math.PI / 2.2, 0]}
              scale={[28, 3.8, 1]}
            />
            <Lightformer
              form="rect"
              intensity={0.38}
              color="#1e1c20"
              position={[0, -10, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[44, 44, 1]}
            />
          </>
        )}

        {timeOfDay === 'noon' && (
          <>
            <Lightformer
              form="rect"
              intensity={2.4}
              color="#85c4fc"
              position={[0, 19, 0]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={[36, 36, 1]}
            />
            <Lightformer
              form="rect"
              intensity={5.8}
              color="#fffaf0"
              position={[-14, 15, -5]}
              rotation={[Math.PI / 3.2, Math.PI / 3.4, 0]}
              scale={[22, 4.5, 1]}
            />
            <Lightformer
              form="rect"
              intensity={1.9}
              color="#63b8e0"
              position={[-22, 2.0, 0]}
              rotation={[0, Math.PI / 2, 0]}
              scale={[38, 3.5, 1]}
            />
            <Lightformer
              form="rect"
              intensity={0.55}
              color="#6c6352"
              position={[0, -10, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[44, 44, 1]}
            />
          </>
        )}

        {timeOfDay === 'neon' && (
          <>
            <Lightformer
              form="rect"
              intensity={4.8}
              color="#ff3b9a"
              position={[-14, 4, -8]}
              rotation={[0, Math.PI / 3, 0]}
              scale={[26, 2.6, 1]}
            />
            <Lightformer
              form="rect"
              intensity={4.4}
              color="#22f0ff"
              position={[14, 5, 4]}
              rotation={[0, -Math.PI / 3, 0]}
              scale={[26, 2.4, 1]}
            />
            <Lightformer
              form="ring"
              intensity={2.8}
              color="#ff77cc"
              position={[0, 13, -16]}
              rotation={[Math.PI / 2.2, 0, 0]}
              scale={15}
            />
            <Lightformer
              form="rect"
              intensity={0.32}
              color="#100d1f"
              position={[0, -10, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              scale={[44, 44, 1]}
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
        shadow-mapSize={[shadowSize, shadowSize]}
        shadow-camera-left={-52}
        shadow-camera-right={52}
        shadow-camera-top={52}
        shadow-camera-bottom={-52}
        shadow-camera-near={10}
        shadow-camera-far={250}
        shadow-bias={-0.0003}
        shadow-normalBias={0.035}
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
        distance={38}
        decay={1.6}
      />
      <pointLight
        ref={policeLightBlue}
        color="#00b0ff"
        intensity={0}
        distance={40}
        decay={1.6}
      />

      <EffectComposer multisampling={isSoftwareGL ? 0 : 4}>
        <Bloom
          mipmapBlur
          levels={isSoftwareGL ? 3 : 5}
          luminanceThreshold={timeOfDay === 'sunset' ? preset.bloomThreshold + 0.1 : preset.bloomThreshold}
          intensity={timeOfDay === 'sunset' ? 0.22 : preset.bloomIntensity}
          radius={0.58}
        />
        <ChromaticAberration
          blendFunction={BlendFunction.NORMAL}
          offset={caOffset}
          radialModulation={false}
          modulationOffset={0.2}
        />
        <BrightnessContrast brightness={0.01} contrast={0.08} />
        <HueSaturation hue={0} saturation={0.1} />
        <Vignette eskil={false} offset={0.22} darkness={timeOfDay === 'neon' ? 0.48 : 0.34} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </>
  );
}
