import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import { TIME_PRESETS, assetUrl } from '../game/assets';
import {
  BRIDGE_SPAN,
  GUARDRAIL_OFFSET,
  ROAD_HALF_WIDTH,
  TRACK_MAX_S,
  TRACK_MIN_S,
  TRACK_SAMPLES,
  TUNNEL_SPAN,
  bixbyCoveFactor,
  sampleTrack,
  tunnelHeadlandFactor,
} from '../game/track';
import { sim, useGameStore } from '../game/store';

function seededRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Create composite 2048px Highway 1 road diffuse + tire-rut roughness maps
function buildHighwayTextures(
  asphaltDiff: THREE.Texture,
  asphaltRough: THREE.Texture,
  asphaltNor: THREE.Texture,
  maxAniso: number
) {
  const size = 1024;

  // Diffuse canvas: weathered asphalt + California double-yellow center + dashed white lanes + edge lines
  const dCanvas = document.createElement('canvas');
  dCanvas.width = size;
  dCanvas.height = size;
  const dCtx = dCanvas.getContext('2d')!;
  dCtx.fillStyle = '#26282e';
  dCtx.fillRect(0, 0, size, size);
  if (asphaltDiff.image) {
    dCtx.globalAlpha = 0.85;
    dCtx.drawImage(asphaltDiff.image as CanvasImageSource, 0, 0, size, size);
    dCtx.globalAlpha = 1.0;
  }
  // Slightly darken center & wheel tracks for authentic California oil/rubber wear
  const lanesX = [0.18, 0.39, 0.61, 0.82];
  for (const lx of lanesX) {
    for (const off of [-0.042, 0.042]) {
      const grad = dCtx.createLinearGradient((lx + off - 0.025) * size, 0, (lx + off + 0.025) * size, 0);
      grad.addColorStop(0, 'rgba(10,12,15,0)');
      grad.addColorStop(0.5, 'rgba(10,12,15,0.38)');
      grad.addColorStop(1, 'rgba(10,12,15,0)');
      dCtx.fillStyle = grad;
      dCtx.fillRect((lx + off - 0.025) * size, 0, 0.05 * size, size);
    }
  }
  // Outer gravel-dust edge shading
  const leftEdge = dCtx.createLinearGradient(0, 0, size * 0.08, 0);
  leftEdge.addColorStop(0, 'rgba(116,96,74,0.65)');
  leftEdge.addColorStop(1, 'rgba(116,96,74,0)');
  dCtx.fillStyle = leftEdge;
  dCtx.fillRect(0, 0, size * 0.08, size);
  const rightEdge = dCtx.createLinearGradient(size * 0.92, 0, size, 0);
  rightEdge.addColorStop(0, 'rgba(116,96,74,0)');
  rightEdge.addColorStop(1, 'rgba(116,96,74,0.65)');
  dCtx.fillStyle = rightEdge;
  dCtx.fillRect(size * 0.92, 0, size * 0.08, size);

  // Double yellow solid centerline
  dCtx.fillStyle = '#e7b329';
  dCtx.fillRect(size * 0.486, 0, size * 0.011, size);
  dCtx.fillRect(size * 0.503, 0, size * 0.011, size);
  // Subtle white shoulder lines
  dCtx.fillStyle = 'rgba(235, 238, 242, 0.88)';
  dCtx.fillRect(size * 0.068, 0, size * 0.012, size);
  dCtx.fillRect(size * 0.92, 0, size * 0.012, size);
  // Dashed white lane dividers
  dCtx.fillStyle = 'rgba(238, 240, 245, 0.82)';
  for (let y = 0; y < size; y += 256) {
    dCtx.fillRect(size * 0.281, y + 20, size * 0.01, 112);
    dCtx.fillRect(size * 0.709, y + 20, size * 0.01, 112);
  }

  // Roughness canvas: base asphalt + glossy low-roughness tire-rut strips for sunset & neon light ribbons!
  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#b4b4b4';
  rCtx.fillRect(0, 0, size, size);
  if (asphaltRough.image) {
    rCtx.globalAlpha = 0.65;
    rCtx.drawImage(asphaltRough.image as CanvasImageSource, 0, 0, size, size);
    rCtx.globalAlpha = 1.0;
  }
  for (const lx of lanesX) {
    for (const off of [-0.042, 0.042]) {
      const grad = rCtx.createLinearGradient((lx + off - 0.036) * size, 0, (lx + off + 0.036) * size, 0);
      grad.addColorStop(0, 'rgba(38,38,38,0)');
      grad.addColorStop(0.5, 'rgba(38,38,38,0.82)');
      grad.addColorStop(1, 'rgba(38,38,38,0)');
      rCtx.fillStyle = grad;
      rCtx.fillRect((lx + off - 0.036) * size, 0, 0.072 * size, size);
    }
  }

  const diffTex = new THREE.CanvasTexture(dCanvas);
  diffTex.colorSpace = THREE.SRGBColorSpace;
  diffTex.wrapS = THREE.ClampToEdgeWrapping;
  diffTex.wrapT = THREE.RepeatWrapping;
  diffTex.anisotropy = maxAniso;

  const roughTex = new THREE.CanvasTexture(rCanvas);
  roughTex.wrapS = THREE.ClampToEdgeWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;
  roughTex.anisotropy = maxAniso;

  const norTex = asphaltNor.clone();
  norTex.needsUpdate = true;
  norTex.wrapS = THREE.RepeatWrapping;
  norTex.wrapT = THREE.RepeatWrapping;
  norTex.repeat.set(1, 1);
  norTex.anisotropy = maxAniso;

  return { diffTex, roughTex, norTex };
}

// Create world-space triplanar cliff + golden California coastal grass shader material
function createTriplanarTerrainMaterial(
  cliffDiff: THREE.Texture,
  coastDiff: THREE.Texture,
  maxAniso: number
): THREE.MeshStandardMaterial {
  cliffDiff.wrapS = cliffDiff.wrapT = THREE.RepeatWrapping;
  cliffDiff.anisotropy = maxAniso;
  coastDiff.wrapS = coastDiff.wrapT = THREE.RepeatWrapping;
  coastDiff.anisotropy = maxAniso;

  const mat = new THREE.MeshStandardMaterial({
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.FrontSide,
    envMapIntensity: 0.65,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCliffMap = { value: cliffDiff };
    shader.uniforms.uGrassMap = { value: coastDiff };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTriWorldPos;
        varying vec3 vTriWorldNorm;
      `
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vTriWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTriWorldNorm = normalize(mat3(modelMatrix) * objectNormal);
      `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D uCliffMap;
        uniform sampler2D uGrassMap;
        varying vec3 vTriWorldPos;
        varying vec3 vTriWorldNorm;

        vec3 triSample(sampler2D tex, vec3 p, vec3 n, float scale) {
          vec3 w = pow(abs(n), vec3(4.0));
          w /= max(0.0001, w.x + w.y + w.z);
          vec3 xCol = texture2D(tex, p.zy * scale).rgb;
          vec3 yCol = texture2D(tex, p.xz * scale).rgb;
          vec3 zCol = texture2D(tex, p.xy * scale).rgb;
          return xCol * w.x + yCol * w.y + zCol * w.z;
        }
      `
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec3 wn = normalize(vTriWorldNorm);
        vec3 cliffCol = triSample(uCliffMap, vTriWorldPos, wn, 0.044);
        vec3 grassCol = triSample(uGrassMap, vTriWorldPos, wn, 0.052);
        // Subtle geological rock strata & macro darkening so Big Sur cliffs feel dramatic
        float strata = 0.84 + 0.22 * sin(vTriWorldPos.y * 0.55 + vTriWorldPos.z * 0.03);
        float macro = 0.80 + 0.26 * sin(vTriWorldPos.z * 0.014 + vTriWorldPos.y * 0.032);
        vec3 graniteRock = cliffCol * vec3(0.54, 0.48, 0.43) * strata;
        vec3 coastalScrub = grassCol * vec3(0.30, 0.36, 0.22);
        float slopeGrass = smoothstep(0.60, 0.88, wn.y);
        // Darker wet sea-spray granite band close to Pacific surf
        float seaWet = 1.0 - smoothstep(1.0, 10.0, vTriWorldPos.y);
        vec3 baseTerrain = mix(graniteRock, coastalScrub, slopeGrass) * macro;
        baseTerrain *= mix(1.0, 0.50, seaWet);
        diffuseColor.rgb *= baseTerrain;
      `
      );
  };
  return mat;
}

// Shared exact elevation math used identically by BOTH terrain mesh AND tree/bush/sign placement
function terrainHeightAt(sp: { s: number; point: THREE.Vector3 }, off: number): number {
  const cove = bixbyCoveFactor(sp.s);
  const head = tunnelHeadlandFactor(sp.s);
  const noise1 = Math.sin(sp.s * 0.024) * 6.5 + Math.cos(sp.s * 0.011) * 9.5;
  const noise2 = Math.sin(sp.s * 0.068 + off * 0.08) * 3.8;
  const ridge = Math.sin(sp.s * 0.038 + off * 0.04) * Math.cos(off * 0.055) * 7.0;

  let wy = sp.point.y;
  if (off < -9.05) {
    if (off >= -12.0) wy = sp.point.y - 0.18;
    else if (off >= -18.0) wy = sp.point.y - 4.6 + noise2 * 0.35;
    else if (off >= -36.0) {
      const t = (off + 18.0) / -18.0;
      wy = THREE.MathUtils.lerp(sp.point.y - 4.6, 5.2 + noise1 * 0.35, t);
    } else if (off >= -65.0) {
      const t = (off + 36.0) / -29.0;
      wy = THREE.MathUtils.lerp(5.2 + noise1 * 0.35, -3.5, t);
    } else {
      wy = -14.0;
    }
    if (cove > 0) {
      wy -= cove * (off >= -18.0 ? 38.0 : 20.0);
    }
    if (head > 0 && off > -52 && off < -10) {
      wy += head * 34;
    }
  } else if (off > 9.05) {
    if (off <= 12.2) wy = sp.point.y - 0.10;
    else if (off <= 24.0) {
      const t = (off - 12.2) / 11.8;
      wy = sp.point.y + t * (9.5 + Math.abs(noise2) * 0.8) + head * 24 * t;
    } else if (off <= 50.0) {
      const t = (off - 24.0) / 26.0;
      wy = sp.point.y + 9.5 + t * (26.0 + Math.abs(noise1) * 1.1) + ridge * 0.6 + head * 26;
    } else if (off <= 90.0) {
      const t = (off - 50.0) / 40.0;
      wy = sp.point.y + 35.5 + t * (34.0 + Math.abs(noise1) * 1.6) + ridge;
    } else {
      const t = Math.min(1.5, (off - 90.0) / 55.0);
      wy = sp.point.y + 69.5 + t * 44.0 + noise1 * 1.9 + ridge * 1.1;
    }
    // True deep open canyon cove behind Bixby Creek Bridge (drops east walls back cleanly!)
    if (cove > 0) {
      const eastDrop = off < 55 ? 64.0 : off < 95 ? 52.0 : 34.0;
      wy -= cove * eastDrop;
    }
  } else {
    wy = sp.point.y - 0.28 - cove * 46.0;
  }
  return wy;
}

// Build seamless road + shoulder + cliff + ocean bluff geometry from spline
function buildRoadAndTerrainGeometries() {
  const step = 2; // every 2nd sample (~8m) gives ultra-smooth curves with crisp draw perf
  const pts = [];
  for (let i = 0; i < TRACK_SAMPLES.length; i += step) {
    pts.push(TRACK_SAMPLES[i]);
  }
  const n = pts.length;

  // 1) Asphalt ribbon geometry
  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUv: number[] = [];
  const roadIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    const sp = pts[i];
    const v = sp.s / 24.0;
    const pL = sp.point.clone().addScaledVector(sp.right, -ROAD_HALF_WIDTH).addScaledVector(sp.up, 0.02);
    const pR = sp.point.clone().addScaledVector(sp.right, ROAD_HALF_WIDTH).addScaledVector(sp.up, 0.02);
    roadPos.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
    roadNorm.push(sp.up.x, sp.up.y, sp.up.z, sp.up.x, sp.up.y, sp.up.z);
    roadUv.push(0, v, 1, v);
    if (i < n - 1) {
      const b = i * 2;
      roadIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
  roadGeo.setIndex(roadIdx);

  // 2) Seamless coastal terrain cross-section anchored EXACTLY to road edges!
  const profileOffsets = [-115, -65, -36, -18, -12.0, -9.05, 9.05, 12.2, 24, 50, 90, 145];
  const cols = profileOffsets.length;
  const terrPos: number[] = [];
  const terrUv: number[] = [];
  const terrIdx: number[] = [];

  for (let i = 0; i < n; i++) {
    const sp = pts[i];
    for (let c = 0; c < cols; c++) {
      const off = profileOffsets[c];
      const wx = sp.point.x + sp.right.x * off;
      const wz = sp.point.z + sp.right.z * off;
      const wy = terrainHeightAt(sp, off);
      terrPos.push(wx, wy, wz);
      terrUv.push(c / (cols - 1), sp.s / 25);
    }

    if (i < n - 1) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        terrIdx.push(a, b, d, b, e, d);
      }
    }
  }

  const terrGeo = new THREE.BufferGeometry();
  terrGeo.setAttribute('position', new THREE.Float32BufferAttribute(terrPos, 3));
  terrGeo.setAttribute('uv', new THREE.Float32BufferAttribute(terrUv, 2));
  terrGeo.setIndex(terrIdx);
  terrGeo.computeVertexNormals();

  // 3) W-beam Guardrail continuous ribbons (embedded on shoulders, gap only on Bixby concrete bridge parapet)
  const railPos: number[] = [];
  const railIdx: number[] = [];
  let rVert = 0;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (a.isBridge || b.isBridge) continue;
      const off = side * (GUARDRAIL_OFFSET + 0.12);
      const aBot = a.point.clone().addScaledVector(a.right, off).addScaledVector(a.up, 0.36);
      const aTop = a.point.clone().addScaledVector(a.right, off).addScaledVector(a.up, 0.84);
      const bBot = b.point.clone().addScaledVector(b.right, off).addScaledVector(b.up, 0.36);
      const bTop = b.point.clone().addScaledVector(b.right, off).addScaledVector(b.up, 0.84);
      railPos.push(
        aBot.x, aBot.y, aBot.z,
        aTop.x, aTop.y, aTop.z,
        bBot.x, bBot.y, bBot.z,
        bTop.x, bTop.y, bTop.z
      );
      if (side === -1) {
        railIdx.push(rVert, rVert + 1, rVert + 2, rVert + 1, rVert + 3, rVert + 2);
      } else {
        railIdx.push(rVert, rVert + 2, rVert + 1, rVert + 1, rVert + 2, rVert + 3);
      }
      rVert += 4;
    }
  }
  const railGeo = new THREE.BufferGeometry();
  railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
  railGeo.setIndex(railIdx);
  railGeo.computeVertexNormals();

  return { roadGeo, terrGeo, railGeo };
}

// Authentic Bixby Creek Open-Spandrel Concrete Parabolic Arch Bridge
function BixbyBridge({ neonStrength }: { neonStrength: number }) {
  const { archGeo, pillars, parapets, deckUnderGeo, neonStrips } = useMemo(() => {
    const startS = BRIDGE_SPAN.start;
    const endS = BRIDGE_SPAN.end;
    const spanLen = endS - startS;
    const centerS = (startS + endS) * 0.5;
    const centerSamp = sampleTrack(centerS);
    const sA = sampleTrack(startS);
    const sB = sampleTrack(endS);
    const deckY = centerSamp.point.y;

    // Two parabolic concrete arch ribs springing cleanly from canyon walls at y=5 up to deckY-1.6
    const ribPtsL: THREE.Vector3[] = [];
    const ribPtsR: THREE.Vector3[] = [];
    const archSteps = 32;
    const halfWidth = 7.4;
    for (let i = 0; i <= archSteps; i++) {
      const t = i / archSteps; // 0..1
      const s = startS + 14 + t * (spanLen - 28);
      const sp = sampleTrack(s);
      const u = t * 2 - 1; // -1..+1
      const archY = 4.0 + (1 - u * u) * (deckY - 6.0);
      ribPtsL.push(new THREE.Vector3(sp.point.x + sp.right.x * -halfWidth, archY, sp.point.z + sp.right.z * -halfWidth));
      ribPtsR.push(new THREE.Vector3(sp.point.x + sp.right.x * halfWidth, archY, sp.point.z + sp.right.z * halfWidth));
    }

    // Spandrel columns connecting arch ribs up to highway deck
    const pillarList: { pos: [number, number, number]; h: number; quat: THREE.Quaternion }[] = [];
    for (let i = 2; i < archSteps - 1; i += 2) {
      const t = i / archSteps;
      const s = startS + 14 + t * (spanLen - 28);
      const sp = sampleTrack(s);
      const u = t * 2 - 1;
      const archY = 4.0 + (1 - u * u) * (deckY - 6.0);
      const h = Math.max(1.2, sp.point.y - archY);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      for (const side of [-1, 1]) {
        const px = sp.point.x + sp.right.x * side * halfWidth;
        const pz = sp.point.z + sp.right.z * side * halfWidth;
        pillarList.push({ pos: [px, archY + h * 0.5, pz], h, quat: q });
      }
    }

    // Massive concrete Art-Deco abutment towers at both ends grounded deep into cliffs
    const qA = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sA.tangent.clone().setY(0).normalize());
    const qB = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sB.tangent.clone().setY(0).normalize());

    // Side parapet walls along bridge deck
    const parapetList: { pos: [number, number, number]; len: number; quat: THREE.Quaternion; side: number }[] = [];
    const stripList: { pos: [number, number, number]; len: number; quat: THREE.Quaternion; side: number }[] = [];
    for (let s = startS; s < endS; s += 20) {
      const sp = sampleTrack(s + 10);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      for (const side of [-1, 1]) {
        const off = side * (ROAD_HALF_WIDTH + 0.55);
        parapetList.push({
          pos: [sp.point.x + sp.right.x * off, sp.point.y + 0.72, sp.point.z + sp.right.z * off],
          len: 20.6,
          quat: q,
          side,
        });
        stripList.push({
          pos: [sp.point.x + sp.right.x * (off - side * 0.42), sp.point.y + 1.25, sp.point.z + sp.right.z * (off - side * 0.42)],
          len: 20.4,
          quat: q,
          side,
        });
      }
    }

    // Bridge concrete under-deck slab
    const deckPos: number[] = [];
    const deckIdx: number[] = [];
    let dStep = 0;
    for (let s = startS; s <= endS; s += 8) {
      const sp = sampleTrack(s);
      const pL = sp.point.clone().addScaledVector(sp.right, -(ROAD_HALF_WIDTH + 1.0)).add(new THREE.Vector3(0, -1.1, 0));
      const pR = sp.point.clone().addScaledVector(sp.right, ROAD_HALF_WIDTH + 1.0).add(new THREE.Vector3(0, -1.1, 0));
      deckPos.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
      if (dStep > 0) {
        const b = (dStep - 1) * 2;
        deckIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
      dStep++;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();

    // Combine rib tubes
    const curveL = new THREE.CatmullRomCurve3(ribPtsL);
    const curveR = new THREE.CatmullRomCurve3(ribPtsR);
    return {
      archGeo: [new THREE.TubeGeometry(curveL, 36, 1.55, 8, false), new THREE.TubeGeometry(curveR, 36, 1.55, 8, false)],
      pillars: [
        ...pillarList,
        // Towering Art-Deco concrete pylons grounded past sea level
        { pos: [sA.point.x + sA.right.x * -9.6, sA.point.y * 0.55, sA.point.z + sA.right.z * -9.6] as [number, number, number], h: sA.point.y * 1.1 + 10, quat: qA },
        { pos: [sA.point.x + sA.right.x * 9.6, sA.point.y * 0.55, sA.point.z + sA.right.z * 9.6] as [number, number, number], h: sA.point.y * 1.1 + 10, quat: qA },
        { pos: [sB.point.x + sB.right.x * -9.6, sB.point.y * 0.55, sB.point.z + sB.right.z * -9.6] as [number, number, number], h: sB.point.y * 1.1 + 10, quat: qB },
        { pos: [sB.point.x + sB.right.x * 9.6, sB.point.y * 0.55, sB.point.z + sB.right.z * 9.6] as [number, number, number], h: sB.point.y * 1.1 + 10, quat: qB },
      ],
      parapets: parapetList,
      deckUnderGeo: dGeo,
      neonStrips: stripList,
    };
  }, []);

  const concreteMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#c9c2b5',
        roughness: 0.88,
        metalness: 0.04,
      }),
    []
  );

  return (
    <group name="bixby-creek-bridge">
      <mesh geometry={archGeo[0]} material={concreteMat} castShadow receiveShadow />
      <mesh geometry={archGeo[1]} material={concreteMat} castShadow receiveShadow />
      <mesh geometry={deckUnderGeo} material={concreteMat} receiveShadow />

      {pillars.map((p, idx) => (
        <mesh
          key={`p-${idx}`}
          position={p.pos}
          quaternion={p.quat}
          material={concreteMat}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[idx >= pillars.length - 4 ? 4.4 : 1.7, p.h, idx >= pillars.length - 4 ? 5.6 : 1.85]} />
        </mesh>
      ))}

      {parapets.map((p, idx) => (
        <mesh key={`par-${idx}`} position={p.pos} quaternion={p.quat} material={concreteMat} receiveShadow castShadow>
          <boxGeometry args={[0.95, 1.45, p.len]} />
        </mesh>
      ))}

      {neonStrength > 0.05 &&
        neonStrips.map((st, idx) => (
          <mesh key={`ns-${idx}`} position={st.pos} quaternion={st.quat}>
            <boxGeometry args={[0.16, 0.14, st.len]} />
            <meshBasicMaterial
              color={st.side === -1 ? '#29f0ff' : '#ff479d'}
              toneMapped={false}
            />
          </mesh>
        ))}
    </group>
  );
}

// Big Sur Granite Rock Tunnel with concrete portals & sodium overhead lights
function RockTunnel() {
  const { segments, lights } = useMemo(() => {
    const segs: { pos: [number, number, number]; quat: THREE.Quaternion; isPortal: boolean }[] = [];
    const lamps: [number, number, number][] = [];
    for (let s = TUNNEL_SPAN.start; s < TUNNEL_SPAN.end; s += 16) {
      const sp = sampleTrack(s + 8);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      segs.push({
        pos: [sp.point.x, sp.point.y, sp.point.z],
        quat: q,
        isPortal: s === TUNNEL_SPAN.start || s + 16 >= TUNNEL_SPAN.end,
      });
      if ((s - TUNNEL_SPAN.start) % 32 === 0) {
        lamps.push([sp.point.x, sp.point.y + 7.6, sp.point.z]);
      }
    }
    return { segments: segs, lights: lamps };
  }, []);

  return (
    <group name="big-sur-tunnel">
      {segments.map((seg, i) => (
        <group key={i} position={seg.pos} quaternion={seg.quat}>
          {/* Concrete tunnel arch vault */}
          <mesh position={[0, 0.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[10.8, 10.8, 17.5, 22, 1, true, 0, Math.PI]} />
            <meshStandardMaterial color={seg.isPortal ? '#8d887e' : '#32353b'} roughness={0.94} metalness={0.02} side={THREE.DoubleSide} />
          </mesh>
          {/* Side portal granite cap */}
          {seg.isPortal && (
            <mesh position={[0, 9.2, 0]}>
              <boxGeometry args={[26, 7.0, 2.2]} />
              <meshStandardMaterial color="#878074" roughness={0.95} metalness={0} />
            </mesh>
          )}
          {/* Amber sodium lamp bar */}
          <mesh position={[0, 7.9, 0]}>
            <boxGeometry args={[2.8, 0.18, 0.55]} />
            <meshBasicMaterial color="#ffb74d" toneMapped={false} />
          </mesh>
        </group>
      ))}
      {lights.map((pos, i) => (
        <pointLight key={i} position={pos} color="#ffad42" intensity={34} distance={42} decay={1.6} />
      ))}
    </group>
  );
}

// Create perturbed organic rock or foliage geometry (zero smooth eggs or pancakes!)
function createPerturbedGeo(radius: number, detail: number, amp: number, flattenY = 1.0, seed = 1): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n =
      Math.sin(x * 2.7 + seed) * Math.cos(z * 2.9 - seed * 0.7) * 0.55 +
      Math.sin(y * 4.1 + x * 1.9 + seed * 1.3) * 0.3 +
      Math.cos(z * 5.3 - y * 2.2) * 0.15;
    const s = 1 + n * amp;
    // Flatten underside slightly on rock stacks for realistic geological ledges
    const yScale = flattenY * (y < -0.2 * radius ? 0.7 : 1.0);
    pos.setXYZ(i, x * s, y * s * yScale, z * s);
  }
  geo.computeVertexNormals();
  return geo;
}

// Sculpted organic Monterey Cypress Trees, craggy sea stacks, scrub shrubs & neon coastal lamps
function CoastalPropsAndTrees({
  neonStrength,
  terrainMat,
}: {
  neonStrength: number;
  terrainMat: THREE.MeshStandardMaterial;
}) {
  const { gltfCone } = { gltfCone: useGLTF(assetUrl('assets/traffic/cone.glb')) };
  const coneGeo = useMemo(() => {
    let found: THREE.BufferGeometry | null = null;
    gltfCone.scene.traverse((c) => {
      if (!found && (c as THREE.Mesh).isMesh) found = (c as THREE.Mesh).geometry;
    });
    return found || new THREE.ConeGeometry(0.28, 0.72, 10);
  }, [gltfCone]);

  const foliageGeo = useMemo(() => createPerturbedGeo(1.0, 2, 0.24, 0.58, 3.1), []);
  const bushGeo = useMemo(() => createPerturbedGeo(1.0, 1, 0.28, 0.65, 8.7), []);
  const seaStackGeo = useMemo(() => createPerturbedGeo(1.0, 2, 0.34, 1.0, 14.2), []);

  const {
    posts,
    reflectors,
    trunks,
    canopies,
    canopyColors,
    bushes,
    bushColors,
    rocks,
    chevrons,
    lampPoles,
    lampHeads,
  } = useMemo(() => {
    const postList: THREE.Matrix4[] = [];
    const reflList: THREE.Matrix4[] = [];
    const trunkList: THREE.Matrix4[] = [];
    const canopyList: THREE.Matrix4[] = [];
    const cColors: THREE.Color[] = [];
    const bushList: THREE.Matrix4[] = [];
    const bColors: THREE.Color[] = [];
    const rockList: THREE.Matrix4[] = [];
    const chevList: THREE.Matrix4[] = [];
    const lpList: THREE.Matrix4[] = [];
    const lhList: THREE.Matrix4[] = [];

    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const upVec = new THREE.Vector3(0, 1, 0);

    const cypressPalette = ['#1d2c1b', '#263823', '#2e4228', '#192617', '#334729'].map((h) => new THREE.Color(h));

    // Guardrail I-beam posts & delineator reflectors embedded 1.2m into gravel shoulder
    for (let s = TRACK_MIN_S; s < TRACK_MAX_S; s += 16) {
      const sp = sampleTrack(s);
      if (sp.isBridge) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      for (const side of [-1, 1]) {
        const off = side * (GUARDRAIL_OFFSET + 0.16);
        pos.copy(sp.point).addScaledVector(sp.right, off).addScaledVector(sp.up, 0.02);
        m.compose(pos, q, scl.set(1, 1, 1));
        postList.push(m.clone());

        pos.copy(sp.point).addScaledVector(sp.right, off - side * 0.08).addScaledVector(sp.up, 0.94);
        m.compose(pos, q, scl.set(1, 1, 1));
        reflList.push(m.clone());
      }
    }

    // Coastal streetlamp poles for Twilight Neon reflection streaks
    for (let s = TRACK_MIN_S + 80; s < TRACK_MAX_S - 80; s += 56) {
      const sp = sampleTrack(s);
      if (sp.isTunnel) continue;
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      for (const side of [-1, 1]) {
        const off = side * (ROAD_HALF_WIDTH + 1.05);
        pos.copy(sp.point).addScaledVector(sp.right, off).addScaledVector(sp.up, 3.6);
        m.compose(pos, q, scl.set(1, 1, 1));
        lpList.push(m.clone());
        pos.copy(sp.point).addScaledVector(sp.right, off - side * 1.35).addScaledVector(sp.up, 7.15);
        m.compose(pos, q, scl.set(1, 1, 1));
        lhList.push(m.clone());
      }
    }

    // Monterey Cypress grounded trees using EXACT shared terrainHeightAt()
    for (let i = 0; i < 165; i++) {
      const s = TRACK_MIN_S + 60 + i * 33 + seededRand(i * 3.1) * 16;
      if (s > BRIDGE_SPAN.start - 36 && s < BRIDGE_SPAN.end + 36) continue;
      if (s > TUNNEL_SPAN.start - 12 && s < TUNNEL_SPAN.end + 12) continue;
      const sp = sampleTrack(s);
      const eastSide = seededRand(i * 7.7) > 0.22;
      const d = eastSide
        ? 14.2 + seededRand(i * 11.3) * 38
        : -(14.8 + seededRand(i * 13.7) * 13);
      const baseX = sp.point.x + sp.right.x * d;
      const baseZ = sp.point.z + sp.right.z * d;
      const baseY = terrainHeightAt(sp, d);
      if (baseY < 5) continue;

      const treeScale = 0.9 + seededRand(i * 5.3) * 0.85;
      // Trunk deeply rooted -1.6m below terrain slope so it never floats on steep cliffs
      const tilt = new THREE.Euler(seededRand(i) * 0.1 - 0.05, seededRand(i * 2.1) * Math.PI * 2, -0.14 - seededRand(i * 4.7) * 0.1);
      quat.setFromEuler(tilt);
      pos.set(baseX, baseY + 1.8 * treeScale, baseZ);
      m.compose(pos, quat, scl.set(treeScale, treeScale * 1.15, treeScale));
      trunkList.push(m.clone());

      // 6 tightly overlapping irregular matte foliage clumps wrapping top of trunk (no floating gaps!)
      const crownX = baseX + 0.35 * treeScale;
      const crownY = baseY + 3.6 * treeScale;
      const crownZ = baseZ;
      for (let c = 0; c < 6; c++) {
        const ang = (c / 6) * Math.PI * 2 + seededRand(i * 13 + c) * 0.7;
        const rad = c === 0 ? 0.25 : (1.15 + seededRand(i * 19 + c) * 1.2) * treeScale;
        const cx = crownX + Math.cos(ang) * rad;
        const cy = crownY + (c === 0 ? 1.55 : (seededRand(i * 23 + c) * 1.35)) * treeScale;
        const cz = crownZ + Math.sin(ang) * rad;
        const sx = (1.55 + seededRand(i * 31 + c) * 1.15) * treeScale;
        const sy = (1.05 + seededRand(i * 37 + c) * 0.55) * treeScale;
        const sz = (1.45 + seededRand(i * 41 + c) * 1.0) * treeScale;
        quat.setFromAxisAngle(upVec, seededRand(i * 43 + c) * Math.PI * 2);
        pos.set(cx, cy, cz);
        m.compose(pos, quat, scl.set(sx, sy, sz));
        canopyList.push(m.clone());
        cColors.push(cypressPalette[(i + c) % cypressPalette.length]);
      }
    }

    // 180 grounded coastal chaparral scrub bushes hugging road shoulder verge (zero floating cliff dots!)
    for (let i = 0; i < 180; i++) {
      const s = TRACK_MIN_S + 40 + i * 30 + seededRand(i * 6.7) * 20;
      if (s > BRIDGE_SPAN.start - 20 && s < BRIDGE_SPAN.end + 20) continue;
      if (s > TUNNEL_SPAN.start && s < TUNNEL_SPAN.end) continue;
      const sp = sampleTrack(s);
      const east = seededRand(i * 5.1) > 0.35;
      const d = east ? 10.6 + seededRand(i * 9.2) * 2.1 : -(10.8 + seededRand(i * 11.9) * 1.6);
      const by = terrainHeightAt(sp, d);
      if (by < 4) continue;
      const sc = 0.68 + seededRand(i * 3.9) * 0.72;
      quat.setFromAxisAngle(upVec, seededRand(i * 2.7) * Math.PI * 2);
      pos.set(sp.point.x + sp.right.x * d, by + sc * 0.15, sp.point.z + sp.right.z * d);
      m.compose(pos, quat, scl.set(sc * 1.35, sc * 0.72, sc * 1.2));
      bushList.push(m.clone());
      bColors.push(cypressPalette[(i * 2) % cypressPalette.length]);
    }

    // Craggy stratified granite Sea Stacks jutting from Pacific surf (keep Bixby Bridge arch view unobstructed!)
    for (let i = 0; i < 42; i++) {
      const s = -100 + i * 128 + seededRand(i * 9.3) * 55;
      if (s > BRIDGE_SPAN.start - 140 && s < BRIDGE_SPAN.end + 140) continue;
      const sp = sampleTrack(s);
      const d = -(78 + seededRand(i * 17.2) * 155);
      const rx = sp.point.x + sp.right.x * d;
      const rz = sp.point.z + sp.right.z * d;
      const h = 9 + seededRand(i * 5.9) * 20;
      const w = 11 + seededRand(i * 4.1) * 18;
      quat.setFromEuler(new THREE.Euler((seededRand(i) - 0.5) * 0.2, seededRand(i * 8.1) * Math.PI, (seededRand(i + 3) - 0.5) * 0.18));
      pos.set(rx, h * 0.20 - 2.4, rz);
      m.compose(pos, quat, scl.set(w, h * 0.62, w * (0.65 + seededRand(i) * 0.6)));
      rockList.push(m.clone());
    }

    // Reflective yellow chevron curve markers on high-curvature outer shoulders
    for (let s = 120; s < TRACK_MAX_S - 200; s += 26) {
      const sp = sampleTrack(s);
      if (sp.isBridge || sp.isTunnel || Math.abs(sp.curvature) < 0.0014) continue;
      const outerSide = sp.curvature > 0 ? -1 : 1;
      pos.copy(sp.point).addScaledVector(sp.right, outerSide * (GUARDRAIL_OFFSET + 0.6)).addScaledVector(sp.up, 1.45);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize());
      m.compose(pos, q, scl.set(1, 1, 1));
      chevList.push(m.clone());
    }

    return {
      posts: postList,
      reflectors: reflList,
      trunks: trunkList,
      canopies: canopyList,
      canopyColors: cColors,
      bushes: bushList,
      bushColors: bColors,
      rocks: rockList,
      chevrons: chevList,
      lampPoles: lpList,
      lampHeads: lhList,
    };
  }, []);

  const postRef = useRef<THREE.InstancedMesh>(null);
  const reflRef = useRef<THREE.InstancedMesh>(null);
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const canopyRef = useRef<THREE.InstancedMesh>(null);
  const bushRef = useRef<THREE.InstancedMesh>(null);
  const rockRef = useRef<THREE.InstancedMesh>(null);
  const chevRef = useRef<THREE.InstancedMesh>(null);
  const coneRef = useRef<THREE.InstancedMesh>(null);
  const lpRef = useRef<THREE.InstancedMesh>(null);
  const lhRef = useRef<THREE.InstancedMesh>(null);

  const chevronTex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f2b814';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#121316';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(32, 16);
    ctx.lineTo(86, 64);
    ctx.lineTo(32, 112);
    ctx.stroke();
    return new THREE.CanvasTexture(c);
  }, []);

  useEffect(() => {
    const apply = (ref: React.RefObject<THREE.InstancedMesh | null>, list: THREE.Matrix4[], colors?: THREE.Color[]) => {
      if (!ref.current) return;
      list.forEach((mat4, i) => {
        ref.current!.setMatrixAt(i, mat4);
        if (colors && colors[i]) ref.current!.setColorAt(i, colors[i]);
      });
      ref.current.instanceMatrix.needsUpdate = true;
      if (colors && ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    };
    apply(postRef, posts);
    apply(reflRef, reflectors);
    apply(trunkRef, trunks);
    apply(canopyRef, canopies, canopyColors);
    apply(bushRef, bushes, bushColors);
    apply(rockRef, rocks);
    apply(chevRef, chevrons);
    apply(lpRef, lampPoles);
    apply(lhRef, lampHeads);
  }, [posts, reflectors, trunks, canopies, canopyColors, bushes, bushColors, rocks, chevrons, lampPoles, lampHeads]);

  // Update destructible cones & bollards live from sim.props
  const _dummy = useMemo(() => new THREE.Object3D(), []);
  const _samp = useMemo(
    () => ({
      s: 0,
      point: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
      curvature: 0,
      curvatureY: 0,
      bankAngle: 0,
      isBridge: false,
      isTunnel: false,
    }),
    []
  );

  useFrame(() => {
    if (!coneRef.current) return;
    for (let i = 0; i < sim.props.length; i++) {
      const p = sim.props[i];
      if (!p.knocked) {
        sampleTrack(p.s, _samp);
        _dummy.position.set(
          _samp.point.x + _samp.right.x * p.d,
          _samp.point.y + 0.02,
          _samp.point.z + _samp.right.z * p.d
        );
        _dummy.rotation.set(0, 0, 0);
      } else {
        _dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
        _dummy.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
      }
      const sc = p.kind === 'bollard' ? 1.25 : 1.05;
      _dummy.scale.set(sc, sc * (p.kind === 'bollard' ? 1.5 : 1.0), sc);
      _dummy.updateMatrix();
      coneRef.current.setMatrixAt(i, _dummy.matrix);
    }
    coneRef.current.instanceMatrix.needsUpdate = true;
  });

  // California Highway 1 wooden milepost & green landmark signs
  const signPositions = useMemo(() => {
    return [140, 1280, 2740, 4120].map((s, idx) => {
      const sp = sampleTrack(s);
      const labels = ['CA-1 · BIG SUR', 'BIXBY BRIDGE →', 'BIG SUR TUNNEL', 'MALIBU 1 KM'];
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 192;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#0e5b3b';
      ctx.fillRect(0, 0, 512, 192);
      ctx.strokeStyle = '#f2f4f2';
      ctx.lineWidth = 10;
      ctx.strokeRect(12, 12, 488, 168);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 48px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[idx], 256, 96);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return {
        pos: [
          sp.point.x + sp.right.x * 11.4,
          sp.point.y + 4.0,
          sp.point.z + sp.right.z * 11.4,
        ] as [number, number, number],
        quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), sp.tangent.clone().setY(0).normalize()),
        tex,
      };
    });
  }, []);

  return (
    <group>
      {/* Embedded steel guardrail I-beam posts */}
      <instancedMesh ref={postRef} args={[undefined, undefined, posts.length]} receiveShadow>
        <boxGeometry args={[0.16, 2.0, 0.16]} />
        <meshStandardMaterial color="#4e545c" metalness={0.5} roughness={0.58} />
      </instancedMesh>

      {/* Reflective delineator tabs (glow cyan at twilight!) */}
      <instancedMesh ref={reflRef} args={[undefined, undefined, reflectors.length]}>
        <boxGeometry args={[0.14, 0.18, 0.08]} />
        <meshBasicMaterial
          color={neonStrength > 0.3 ? '#39f3ff' : '#ffd068'}
          toneMapped={false}
        />
      </instancedMesh>

      {/* Monterey Cypress bent bark trunks deeply rooted in terrain */}
      <instancedMesh ref={trunkRef} args={[undefined, undefined, trunks.length]} castShadow receiveShadow>
        <cylinderGeometry args={[0.20, 0.42, 6.2, 7]} />
        <meshStandardMaterial color="#423225" roughness={0.96} metalness={0} />
      </instancedMesh>

      {/* Organic irregular multi-clump Monterey Cypress crowns (multi-shade matte olive) */}
      <instancedMesh ref={canopyRef} args={[foliageGeo, undefined, canopies.length]} castShadow receiveShadow>
        <meshStandardMaterial color="#ffffff" roughness={0.94} metalness={0} envMapIntensity={0.35} />
      </instancedMesh>

      {/* Coastal chaparral scrub shrubs */}
      <instancedMesh ref={bushRef} args={[bushGeo, undefined, bushes.length]} receiveShadow>
        <meshStandardMaterial color="#ffffff" roughness={0.95} metalness={0} envMapIntensity={0.3} />
      </instancedMesh>

      {/* Craggy Stratified Sea Stacks using Triplanar Granite Material */}
      <instancedMesh ref={rockRef} args={[seaStackGeo, terrainMat, rocks.length]} receiveShadow castShadow />

      {/* Reflective curve chevron signs */}
      <instancedMesh ref={chevRef} args={[undefined, undefined, chevrons.length]}>
        <boxGeometry args={[0.95, 1.05, 0.1]} />
        <meshBasicMaterial map={chevronTex} />
      </instancedMesh>

      {/* Coastal Highway Neon Streetlamp Poles (visible in twilight neon mode) */}
      <instancedMesh ref={lpRef} args={[undefined, undefined, lampPoles.length]} visible={neonStrength > 0.3}>
        <cylinderGeometry args={[0.11, 0.16, 7.6, 8]} />
        <meshStandardMaterial color="#232834" metalness={0.75} roughness={0.42} />
      </instancedMesh>
      <instancedMesh ref={lhRef} args={[undefined, undefined, lampHeads.length]} visible={neonStrength > 0.3}>
        <boxGeometry args={[2.2, 0.18, 0.38]} />
        <meshBasicMaterial color={[0.35, 2.2, 2.6]} toneMapped={false} />
      </instancedMesh>

      {/* Destructible roadside cones / bollards */}
      <instancedMesh ref={coneRef} args={[coneGeo, undefined, sim.props.length]} castShadow>
        <meshStandardMaterial color="#ff5d14" roughness={0.55} metalness={0.05} />
      </instancedMesh>

      {/* California wooden-post highway landmark signs */}
      {signPositions.map((sg, i) => (
        <group key={i} position={sg.pos} quaternion={sg.quat}>
          <mesh position={[-1.4, -2.2, 0]}>
            <boxGeometry args={[0.22, 4.4, 0.22]} />
            <meshStandardMaterial color="#5c4632" roughness={0.95} />
          </mesh>
          <mesh position={[1.4, -2.2, 0]}>
            <boxGeometry args={[0.22, 4.4, 0.22]} />
            <meshStandardMaterial color="#5c4632" roughness={0.95} />
          </mesh>
          <mesh>
            <boxGeometry args={[4.4, 1.65, 0.12]} />
            <meshStandardMaterial map={sg.tex} roughness={0.42} metalness={0.1} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function CoastalWorld() {
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const preset = TIME_PRESETS[timeOfDay];
  const { gl } = useThree();
  const maxAniso = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);

  const textures = useTexture({
    asphaltDiff: assetUrl('assets/textures/asphalt_diff.jpg'),
    asphaltNor: assetUrl('assets/textures/asphalt_nor.jpg'),
    asphaltRough: assetUrl('assets/textures/asphalt_rough.jpg'),
    cliffDiff: assetUrl('assets/textures/cliff_diff.jpg'),
    coastDiff: assetUrl('assets/textures/coast_diff.jpg'),
  });

  const roadMaps = useMemo(
    () => buildHighwayTextures(textures.asphaltDiff, textures.asphaltRough, textures.asphaltNor, maxAniso),
    [textures.asphaltDiff, textures.asphaltRough, textures.asphaltNor, maxAniso]
  );

  const terrainMat = useMemo(
    () => createTriplanarTerrainMaterial(textures.cliffDiff, textures.coastDiff, maxAniso),
    [textures.cliffDiff, textures.coastDiff, maxAniso]
  );

  const { roadGeo, terrGeo, railGeo } = useMemo(() => buildRoadAndTerrainGeometries(), []);

  const roadRoughness = preset.asphaltWetness > 0.7 ? 0.44 : preset.asphaltWetness > 0.25 ? 0.58 : 0.76;
  const roadEnvIntensity = preset.asphaltWetness > 0.7 ? 0.92 : preset.asphaltWetness > 0.25 ? 1.0 : 0.6;

  return (
    <group name="coastal-world">
      {/* Main Highway 1 Asphalt with max anisotropy & low-roughness tire-rut specular bands */}
      <mesh geometry={roadGeo} receiveShadow>
        <meshStandardMaterial
          map={roadMaps.diffTex}
          normalMap={roadMaps.norTex}
          normalScale={new THREE.Vector2(0.75, 0.75)}
          roughnessMap={roadMaps.roughTex}
          roughness={roadRoughness}
          metalness={preset.asphaltWetness > 0.7 ? 0.16 : 0.08}
          envMapIntensity={roadEnvIntensity}
        />
      </mesh>

      {/* Seamless Unified Shoulder / Cliff / Ocean Bluff Terrain with Triplanar Shader */}
      <mesh geometry={terrGeo} material={terrainMat} receiveShadow castShadow />

      {/* Weathered Galvanized W-Beam Steel Guardrails (no white bloom blow-out!) */}
      <mesh geometry={railGeo} castShadow receiveShadow>
        <meshStandardMaterial color="#6b727c" metalness={0.40} roughness={0.58} envMapIntensity={0.65} side={THREE.DoubleSide} />
      </mesh>

      {/* Iconic Bixby Creek Open-Spandrel Arch Bridge */}
      <BixbyBridge neonStrength={preset.neonStrength} />

      {/* Big Sur Granite Rock Tunnel */}
      <RockTunnel />

      {/* Guardrail posts, organic Monterey Cypress, scrub, triplanar sea stacks, cones, neon lamps */}
      <CoastalPropsAndTrees neonStrength={preset.neonStrength} terrainMat={terrainMat} />
    </group>
  );
}
