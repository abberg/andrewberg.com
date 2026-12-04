// Loader for the Votoms Armored Trooper bundle in public/votoms-ats/
// (six PS2 mechs, skinned glTF in metres, Y up; clips are separate JSON at 30 fps).
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const BASE = new URL('votoms-ats/', new URL(import.meta.env.BASE_URL, location.href));

export interface ModelInfo { file: string; parts: string[]; bones: number; tris: number; size: [number, number, number]; clips: string[] }
export interface Manifest { fps: number; models: Record<string, ModelInfo> }
interface ClipTrack { rt: number[]; rq: number[]; pt?: number[]; pv: number[]; st?: number[]; sv: number[] }
interface ClipData { name: string; fps: number; frames: number; tracks: Record<string, ClipTrack> }
interface Rest { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }

let manifest: Promise<Manifest> | undefined;
const clipData = new Map<string, Promise<ClipData>>();
const loader = new GLTFLoader();

export function loadManifest(): Promise<Manifest> {
  return manifest ??= fetch(new URL('manifest.json', BASE)).then((r) => r.json());
}

// The extracted meshes are inside out: winding and normals agree with each other but face
// inward (the game drew them double-sided, so it never mattered). Reverse both so the
// front faces are the outside and single-sided materials work.
function turnOut(g: THREE.BufferGeometry) {
  const index = g.index;
  if (index) {
    for (let t = 0; t < index.count; t += 3) {
      const b = index.getX(t + 1);
      index.setX(t + 1, index.getX(t + 2));
      index.setX(t + 2, b);
    }
    index.needsUpdate = true;
  }
  const n = g.attributes.normal;
  if (n) {
    for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
    n.needsUpdate = true;
  }
}

export type AT = Awaited<ReturnType<typeof loadAT>>;

export async function loadAT(id: string, onProgress?: (loaded: number, total: number) => void) {
  const info = (await loadManifest()).models[id];
  if (!info) throw new Error(`Unknown AT "${id}"`);
  const gltf = await loader.loadAsync(new URL(info.file, BASE).href, onProgress && ((e) => onProgress(e.loaded, e.total)));
  const scene = gltf.scene;
  const bones = new Map<string, THREE.Bone>();
  const rest = new Map<THREE.Bone, Rest>();
  scene.traverse((o) => {
    if ((o as THREE.Bone).isBone) {
      const b = o as THREE.Bone;
      rest.set(b, { p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() });
      bones.set(b.name, b);
      bones.set(b.userData.name ?? b.name, b); // original game bone name
    }
    if ((o as THREE.Mesh).isMesh) {
      o.frustumCulled = false; // skinned bounds are bind-pose only
      o.castShadow = o.receiveShadow = true;
      turnOut((o as THREE.Mesh).geometry);
    }
  });
  const mixer = new THREE.AnimationMixer(scene);
  const clips = new Map<string, THREE.AnimationClip>();
  let action: THREE.AnimationAction | null = null;

  function buildClip(a: ClipData) {
    const tracks: THREE.KeyframeTrack[] = [];
    const fps = a.fps;
    for (const [name, t] of Object.entries(a.tracks)) {
      const bone = bones.get(name);
      if (!bone) continue;
      // The pauldrons (AT_*_Shoulder) only ever hold one rotation in the clips, and in 150 of
      // the 163 clips that name them it's a quarter turn off the model's own (180° about X
      // against -90°), so every shoulder pad came out rotated. They keep their rest rotation.
      if (!/_Shoulder$/.test(name)) tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.uuid}.quaternion`, t.rt.map((f) => f / fps), t.rq));
      if (t.pt) {
        const r = rest.get(bone)!.p; // position keys are offsets from the rest pose
        tracks.push(new THREE.VectorKeyframeTrack(`${bone.uuid}.position`, t.pt.map((f) => f / fps),
          t.pv.map((x, i) => x + r.getComponent(i % 3))));
      }
      if (t.st) tracks.push(new THREE.VectorKeyframeTrack(`${bone.uuid}.scale`, t.st.map((f) => f / fps), t.sv));
    }
    return new THREE.AnimationClip(a.name, Math.max(a.frames, 1) / fps, tracks);
  }

  async function loadClip(name: string) {
    const have = clips.get(name);
    if (have) return have;
    if (!clipData.has(name)) clipData.set(name, fetch(new URL(`anims/${name}.json`, BASE)).then((r) => {
      if (!r.ok) throw new Error(`Clip "${name}" not found`);
      return r.json();
    }));
    const clip = buildClip(await clipData.get(name)!);
    clips.set(name, clip);
    return clip;
  }

  function restPose() {
    for (const [b, r] of rest) { b.position.copy(r.p); b.quaternion.copy(r.q); b.scale.copy(r.s); }
  }

  async function play(name: string, { loop = true, fade = 0 } = {}) {
    const next = mixer.clipAction(await loadClip(name));
    next.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    next.clampWhenFinished = !loop;
    if (action && action !== next && fade > 0) next.crossFadeFrom(action, fade, false);
    else if (action && action !== next) { action.stop(); restPose(); }
    action = next.play();
    return action;
  }

  function stop() { mixer.stopAllAction(); action = null; restPose(); }

  return { id, info, scene, bones, mixer, clipNames: info.clips, loadClip, play, stop, restPose };
}
