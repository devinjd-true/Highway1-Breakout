import React, { Component, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { assetUrl, type EnvManifest, type EnvManifestItem } from '../types/contracts';
import { useGameStore } from '../store/gameStore';

interface ErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}
interface ErrorBoundaryState {
  hasError: boolean;
}

export class EnvErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(err: unknown) {
    console.warn('[envLoader] GLB fallback activated:', err);
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

let cachedEnvPromise: Promise<EnvManifestItem[]> | null = null;
let cachedEnvList: EnvManifestItem[] | null = null;

function fetchEnvManifestOnce(): Promise<EnvManifestItem[]> {
  if (cachedEnvList) return Promise.resolve(cachedEnvList);
  if (!cachedEnvPromise) {
    cachedEnvPromise = fetch(assetUrl('assets/env-manifest.json'))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<EnvManifest>;
      })
      .then((data) => {
        const assets = Array.isArray(data.assets) ? data.assets : [];
        cachedEnvList = assets;
        const st = useGameStore.getState();
        if (st.envManifest.length === 0 && assets.length > 0) {
          st.setEnvManifest(assets);
        }
        return assets;
      })
      .catch(() => {
        cachedEnvList = [];
        return [];
      });
  }
  return cachedEnvPromise;
}

/**
 * Resolves an EnvManifestItem by id from the Zustand store, falling back to a single
 * shared fetch of assets/env-manifest.json if loadManifests() has not resolved yet.
 */
export function useEnvManifestItem(id: string): EnvManifestItem | undefined {
  const storeList = useGameStore((s) => s.envManifest);
  const [localList, setLocalList] = useState<EnvManifestItem[]>(cachedEnvList ?? []);

  useEffect(() => {
    if (storeList.length > 0) return;
    let alive = true;
    fetchEnvManifestOnce().then((assets) => {
      if (alive) setLocalList(assets);
    });
    return () => {
      alive = false;
    };
  }, [storeList.length]);

  const list = storeList.length > 0 ? storeList : localList;
  return useMemo(() => list.find((item) => item.id === id), [list, id]);
}

export interface InstancedPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
}

/**
 * Extracts all child mesh parts from a GLB scene with root-relative transforms baked
 * into cloned BufferGeometries so multi-part Blender assets can be drawn via InstancedMesh.
 */
export function extractInstancedParts(scene: THREE.Object3D, castShadow = true): InstancedPart[] {
  const parts: InstancedPart[] = [];
  scene.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  const rel = new THREE.Matrix4();

  scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry.clone();
    rel.multiplyMatrices(invRoot, obj.matrixWorld);
    geom.applyMatrix4(rel);
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const clonedMat = mat.clone();
    if (clonedMat instanceof THREE.MeshStandardMaterial) {
      clonedMat.envMapIntensity = Math.min(clonedMat.envMapIntensity ?? 1, 0.55);
      // Avoid pitch-black or plastic sheen on terrain botanicals/rocks
      if (clonedMat.roughness < 0.72 && !/lamp|glass|metal|reflect/i.test(clonedMat.name)) {
        clonedMat.roughness = Math.max(clonedMat.roughness, 0.82);
      }
    }
    parts.push({ geometry: geom, material: clonedMat, castShadow });
  });

  return parts;
}

/**
 * Safely renders a GLB-backed 3D component inside its own ErrorBoundary and Suspense.
 * Falls back cleanly to `fallback` while loading, if absent from env-manifest, or on error.
 */
export function SafeEnvAsset({
  id,
  fallback,
  children,
}: {
  id: string;
  fallback: ReactNode;
  children: (item: EnvManifestItem) => ReactNode;
}) {
  const item = useEnvManifestItem(id);
  if (!item) return <>{fallback}</>;
  return (
    <EnvErrorBoundary fallback={fallback}>
      <Suspense fallback={fallback}>{children(item)}</Suspense>
    </EnvErrorBoundary>
  );
}

/**
 * Convenience wrapper that fetches a GLB via useGLTF and hands the cloned root scene
 * plus original scene to a render callback (used for landmarks/animated nodes/buildings).
 */
export function useClonedEnvGLB(modelPath: string): {
  gltfScene: THREE.Group;
  clone: THREE.Group;
  bounds: THREE.Box3;
  size: THREE.Vector3;
} {
  const { scene } = useGLTF(assetUrl(modelPath));
  return useMemo(() => {
    const clone = scene.clone(true);
    clone.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(clone);
    const size = new THREE.Vector3();
    bounds.getSize(size);
    return { gltfScene: scene, clone, bounds, size };
  }, [scene]);
}
