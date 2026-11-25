"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Component, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { SceneId } from "@vowverse/contracts";
import {
  getScene,
  resolveDecoderConfig,
  resolveSceneModelUrl,
} from "@vowverse/scenes";

export interface SceneCanvasProps {
  sceneId: SceneId;
  accentColor: string;
  goldColor: string;
  primaryColor: string;
  dpr?: [number, number];
  antialias?: boolean;
  envIntensity?: number;
  enableGlb?: boolean;
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

/**
 * Generates a zero-dependency procedural studio environment map via
 * RoomEnvironment + PMREMGenerator so brushed gold, brass, and sculpted
 * lotus/mandap meshes render with crisp specular reflections.
 */
function StudioEnvironment({ intensity = 0.9 }: { intensity?: number }) {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const rt = pmrem.fromScene(room, 0.04);
    const prevEnv = scene.environment;
    const prevIntensity = scene.environmentIntensity;

    scene.environment = rt.texture;
    scene.environmentIntensity = intensity;

    return () => {
      scene.environment = prevEnv;
      scene.environmentIntensity = prevIntensity;
      rt.dispose();
      room.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, intensity]);

  return null;
}

/** Soft radial contact grounding plane so hero models never look detached. */
function ContactGroundDisc({ color }: { color: string }) {
  const texture = useMemo(() => {
    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const grad = ctx.createRadialGradient(
        size / 2,
        size / 2,
        4,
        size / 2,
        size / 2,
        size / 2,
      );
      grad.addColorStop(0, "rgba(0, 0, 0, 0.52)");
      grad.addColorStop(0.55, "rgba(0, 0, 0, 0.2)");
      grad.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, []);

  useEffect(() => {
    return () => texture.dispose();
  }, [texture]);

  return (
    <mesh
      position={[0, -0.82, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={0}
    >
      <planeGeometry args={[2.3, 2.3]} />
      <meshBasicMaterial
        map={texture}
        color={color}
        transparent
        opacity={0.7}
        depthWrite={false}
      />
    </mesh>
  );
}

/** Dynamically re-tints named material slots inside a loaded GLB to match the active theme. */
function applyThemeToGltfScene(
  root: THREE.Object3D,
  colors: { primaryColor: string; accentColor: string; goldColor: string },
) {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
      if (mat.name === "vv_gold") {
        mat.color.set(colors.goldColor);
        mat.metalness = 0.88;
        mat.roughness = 0.22;
      } else if (mat.name === "vv_accent") {
        mat.color.set(colors.accentColor);
        mat.metalness = 0.22;
        mat.roughness = 0.42;
      } else if (mat.name === "vv_primary") {
        mat.color.set(colors.primaryColor);
        mat.metalness = 0.28;
        mat.roughness = 0.46;
      } else if (mat.name === "vv_flame_outer") {
        mat.color.set(colors.accentColor);
        mat.emissive.set(colors.accentColor);
        mat.emissiveIntensity = 1.65;
      }
      mat.needsUpdate = true;
    }
  });
}

function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry?.dispose();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      m?.dispose();
    }
  });
}

/**
 * Loads a local or CDN-hosted GLB using GLTFLoader configured with Draco,
 * Meshopt, and KTX2 decoders. Normalizes bounds, applies theme palette tints,
 * and falls back seamlessly to the procedural PBR composite mesh while loading
 * or if asset loading fails.
 */
function GltfSceneModel({
  sceneId,
  primaryColor,
  accentColor,
  goldColor,
  onFallback,
}: {
  sceneId: SceneId;
  primaryColor: string;
  accentColor: string;
  goldColor: string;
  onFallback: () => void;
}) {
  const { gl } = useThree();
  const meta = getScene(sceneId);
  const modelUrl = resolveSceneModelUrl(
    meta,
    process.env.NEXT_PUBLIC_SCENE_CDN_URL,
  );
  const [loadedRoot, setLoadedRoot] = useState<THREE.Group | null>(null);
  const containerRef = useRef<THREE.Group>(null);
  const flameLightRef = useRef<THREE.PointLight>(null);

  useEffect(() => {
    let cancelled = false;

    const decoders = resolveDecoderConfig({
      dracoDecoderPath: process.env.NEXT_PUBLIC_DRACO_DECODER_URL,
      ktx2TranscoderPath: process.env.NEXT_PUBLIC_KTX2_TRANSCODER_URL,
    });

    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(decoders.dracoDecoderPath);

    const ktx2Loader = new KTX2Loader();
    ktx2Loader.setTranscoderPath(decoders.ktx2TranscoderPath);
    ktx2Loader.detectSupport(gl);

    const loader = new GLTFLoader();
    loader.setDRACOLoader(dracoLoader);
    loader.setKTX2Loader(ktx2Loader);
    loader.setMeshoptDecoder(MeshoptDecoder);

    let activeModel: THREE.Group | null = null;

    loader.load(
      modelUrl,
      (gltf) => {
        if (cancelled) {
          disposeObject3D(gltf.scene);
          return;
        }
        const root = gltf.scene;
        _box.setFromObject(root);
        _box.getSize(_size);
        _box.getCenter(_center);

        const maxDim = Math.max(_size.x, _size.y, _size.z) || 1;
        const scale = meta.targetScale / maxDim;
        root.scale.setScalar(scale);
        root.position.set(
          -_center.x * scale,
          -_box.min.y * scale - 0.78,
          -_center.z * scale,
        );

        applyThemeToGltfScene(root, { primaryColor, accentColor, goldColor });
        activeModel = root;
        setLoadedRoot(root);
      },
      undefined,
      () => {
        if (!cancelled) onFallback();
      },
    );

    return () => {
      cancelled = true;
      dracoLoader.dispose();
      ktx2Loader.dispose();
      if (activeModel) {
        disposeObject3D(activeModel);
      }
      setLoadedRoot(null);
    };
    // Theme updates are handled in the separate effect below without reloading GLB
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, modelUrl, meta.targetScale]);

  useEffect(() => {
    if (loadedRoot) {
      applyThemeToGltfScene(loadedRoot, { primaryColor, accentColor, goldColor });
    }
  }, [loadedRoot, primaryColor, accentColor, goldColor]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (!loadedRoot || !containerRef.current) return;

    if (sceneId === "diya-mandap") {
      const flicker = 1 + Math.sin(t * 7.2) * 0.06 + Math.sin(t * 17.5) * 0.03;
      const flame = loadedRoot.getObjectByName("vv_flame");
      if (flame) flame.scale.set(1, flicker, 1);
      const halo = loadedRoot.getObjectByName("vv_halo");
      if (halo) halo.rotation.z = t * 0.14;
      containerRef.current.rotation.y = Math.sin(t * 0.32) * 0.18;
      if (flameLightRef.current) flameLightRef.current.intensity = 5.5 * flicker;
    } else if (sceneId === "lotus-pavilion") {
      containerRef.current.rotation.y = t * 0.22;
      containerRef.current.position.y = Math.sin(t * 1.35) * 0.055;
      if (flameLightRef.current) flameLightRef.current.intensity = 4.5;
    } else {
      containerRef.current.rotation.y = Math.sin(t * 0.42) * 0.22;
      const sway = loadedRoot.getObjectByName("vv_sway");
      if (sway) sway.rotation.z = Math.sin(t * 1.8) * 0.07;
      if (flameLightRef.current) flameLightRef.current.intensity = 4.8;
    }
  });

  if (!loadedRoot) {
    return (
      <ProceduralFallbackScene
        sceneId={sceneId}
        primaryColor={primaryColor}
        accentColor={accentColor}
        goldColor={goldColor}
      />
    );
  }

  return (
    <group ref={containerRef}>
      <primitive object={loadedRoot} />
      <pointLight
        ref={flameLightRef}
        position={[0, 0.45, 0.35]}
        color={sceneId === "lotus-pavilion" ? goldColor : accentColor}
        intensity={5}
        distance={5.5}
      />
    </group>
  );
}

/* ---------- Procedural Composite PBR Fallback Meshes ---------- */

function DiyaMandapProcedural({
  accentColor,
  goldColor,
  primaryColor,
}: {
  accentColor: string;
  goldColor: string;
  primaryColor: string;
}) {
  const flame = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Group>(null);
  const light = useRef<THREE.PointLight>(null);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const flicker = 1 + Math.sin(t * 7) * 0.06 + Math.sin(t * 17) * 0.03;
    if (flame.current) flame.current.scale.set(1, flicker, 1);
    if (halo.current) halo.current.rotation.z = t * 0.14;
    if (light.current) light.current.intensity = 5.8 * flicker;
  });

  return (
    <group position={[0, -0.36, 0]}>
      <mesh position={[0, -0.34, 0]}>
        <cylinderGeometry args={[0.38, 0.46, 0.14, 32]} />
        <meshStandardMaterial color={goldColor} roughness={0.24} metalness={0.88} />
      </mesh>
      <mesh rotation={[Math.PI, 0, 0]}>
        <sphereGeometry args={[0.72, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color="#a95528" roughness={0.62} metalness={0.18} />
      </mesh>
      <mesh position={[0, 0.01, 0]}>
        <cylinderGeometry args={[0.58, 0.54, 0.04, 32]} />
        <meshStandardMaterial color={primaryColor} roughness={0.45} metalness={0.28} />
      </mesh>
      <mesh position={[0, 0.03, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.73, 0.038, 16, 48]} />
        <meshStandardMaterial color={goldColor} roughness={0.24} metalness={0.88} />
      </mesh>
      <group ref={halo} position={[0, 0.54, -0.3]}>
        <mesh>
          <torusGeometry args={[0.9, 0.02, 12, 64]} />
          <meshStandardMaterial color={goldColor} roughness={0.22} metalness={0.9} />
        </mesh>
        <mesh>
          <torusGeometry args={[0.74, 0.012, 10, 48]} />
          <meshStandardMaterial color={goldColor} roughness={0.26} metalness={0.86} />
        </mesh>
      </group>
      <mesh ref={flame} position={[0, 0.34, 0]}>
        <coneGeometry args={[0.13, 0.48, 24]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={1.6}
          roughness={0.2}
        />
      </mesh>
      <pointLight ref={light} position={[0, 0.65, 0.15]} color={accentColor} distance={5} />
    </group>
  );
}

function LotusPavilionProcedural({
  primaryColor,
  accentColor,
  goldColor,
}: {
  primaryColor: string;
  accentColor: string;
  goldColor: string;
}) {
  const group = useRef<THREE.Group>(null);
  const petals = useMemo(
    () => Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4),
    [],
  );

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (group.current) {
      group.current.rotation.y = t * 0.22;
      group.current.position.y = Math.sin(t * 1.4) * 0.055 - 0.12;
    }
  });

  return (
    <group ref={group}>
      <mesh position={[0, -0.22, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.88, 0.016, 10, 48]} />
        <meshStandardMaterial color={goldColor} roughness={0.26} metalness={0.86} />
      </mesh>
      {petals.map((angle, idx) => (
        <group key={idx} rotation={[0, angle, 0]}>
          <mesh position={[0, 0.04, 0.48]} rotation={[0.88, 0, 0]}>
            <coneGeometry args={[0.24, 0.72, 16]} />
            <meshStandardMaterial
              color={idx % 2 === 0 ? primaryColor : accentColor}
              roughness={0.44}
              metalness={0.26}
            />
          </mesh>
          <mesh position={[0, 0.16, 0.28]} rotation={[0.45, 0, 0]}>
            <coneGeometry args={[0.16, 0.52, 14]} />
            <meshStandardMaterial color={goldColor} roughness={0.26} metalness={0.82} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 0.08, 0]}>
        <sphereGeometry args={[0.22, 24, 16]} />
        <meshStandardMaterial color={goldColor} roughness={0.22} metalness={0.88} />
      </mesh>
      <pointLight position={[0, 0.9, 0.4]} color={goldColor} intensity={5} distance={5} />
    </group>
  );
}

function MarigoldArchProcedural({
  primaryColor,
  accentColor,
  goldColor,
}: {
  primaryColor: string;
  accentColor: string;
  goldColor: string;
}) {
  const group = useRef<THREE.Group>(null);
  const beads = useMemo(() => {
    const items: Array<[number, number, number]> = [];
    for (let i = 0; i <= 10; i++) {
      const a = (i / 10) * Math.PI;
      items.push([Math.cos(a) * 0.85, Math.sin(a) * 0.85 - 0.02, 0.04]);
    }
    return items;
  }, []);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (group.current) {
      group.current.rotation.y = Math.sin(t * 0.45) * 0.22;
    }
  });

  return (
    <group ref={group} position={[0, -0.18, 0]}>
      <mesh position={[0, -0.62, 0]}>
        <boxGeometry args={[1.95, 0.1, 0.36]} />
        <meshStandardMaterial color={goldColor} roughness={0.28} metalness={0.84} />
      </mesh>
      {[-0.82, 0.82].map((x) => (
        <mesh key={x} position={[x, -0.32, 0]}>
          <cylinderGeometry args={[0.075, 0.09, 0.62, 16]} />
          <meshStandardMaterial color={primaryColor} roughness={0.48} metalness={0.24} />
        </mesh>
      ))}
      <mesh position={[0, -0.02, 0]}>
        <torusGeometry args={[0.85, 0.048, 16, 48, Math.PI]} />
        <meshStandardMaterial color={goldColor} roughness={0.24} metalness={0.88} />
      </mesh>
      {beads.map(([x, y, z], idx) => (
        <mesh key={idx} position={[x, y, z]}>
          <dodecahedronGeometry args={[0.092, 1]} />
          <meshStandardMaterial
            color={idx % 2 === 0 ? accentColor : goldColor}
            roughness={0.46}
            metalness={0.2}
          />
        </mesh>
      ))}
      <pointLight position={[0, 0.5, 0.7]} color={accentColor} intensity={5} distance={5} />
    </group>
  );
}

function ProceduralFallbackScene({
  sceneId,
  primaryColor,
  accentColor,
  goldColor,
}: {
  sceneId: SceneId;
  primaryColor: string;
  accentColor: string;
  goldColor: string;
}) {
  if (sceneId === "lotus-pavilion") {
    return (
      <LotusPavilionProcedural
        primaryColor={primaryColor}
        accentColor={accentColor}
        goldColor={goldColor}
      />
    );
  }
  if (sceneId === "marigold-arch") {
    return (
      <MarigoldArchProcedural
        primaryColor={primaryColor}
        accentColor={accentColor}
        goldColor={goldColor}
      />
    );
  }
  return (
    <DiyaMandapProcedural
      primaryColor={primaryColor}
      accentColor={accentColor}
      goldColor={goldColor}
    />
  );
}

class CanvasErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function DiyaCanvas({
  sceneId,
  accentColor,
  goldColor,
  primaryColor,
  dpr = [1, 1.75],
  antialias = true,
  envIntensity = 0.9,
  enableGlb = true,
}: SceneCanvasProps) {
  const [glbFailed, setGlbFailed] = useState(false);

  useEffect(() => {
    setGlbFailed(false);
  }, [sceneId]);

  const procedural = (
    <ProceduralFallbackScene
      sceneId={sceneId}
      primaryColor={primaryColor}
      accentColor={accentColor}
      goldColor={goldColor}
    />
  );

  return (
    <CanvasErrorBoundary fallback={null}>
      <Canvas
        style={{ position: "absolute", inset: 0 }}
        dpr={dpr}
        camera={{ position: [0, 0.52, 2.75], fov: 38 }}
        gl={{
          antialias,
          alpha: true,
          powerPreference: "high-performance",
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
          outputColorSpace: THREE.SRGBColorSpace,
        }}
      >
        <StudioEnvironment intensity={envIntensity} />
        <hemisphereLight args={["#dbe7ff", "#3a1e14", 0.55]} />
        <directionalLight position={[2.4, 3.2, 2.2]} intensity={1.15} color="#fff2dc" />
        <directionalLight position={[-2.2, 1.4, -1.8]} intensity={0.45} color="#c7d8ff" />

        {enableGlb && !glbFailed ? (
          <GltfSceneModel
            sceneId={sceneId}
            primaryColor={primaryColor}
            accentColor={accentColor}
            goldColor={goldColor}
            onFallback={() => setGlbFailed(true)}
          />
        ) : (
          procedural
        )}

        <ContactGroundDisc color="#120906" />
      </Canvas>
    </CanvasErrorBoundary>
  );
}
