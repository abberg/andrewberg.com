import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { frameDrawn, guard, loadModels, nextPaint, prepare, status, thumbnail } from './loading';

status('Starting up', 0.02);
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
await guard(renderer);

// Files in public/, such as 'models/thing.glb'.
const MODELS: string[] = [];
const models = await loadModels(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), MODELS);

status('Setting up the scene', 0.8);
await nextPaint();
const scene = new THREE.Scene();
scene.background = new THREE.Color('#1c1c1f');
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 1.5, 6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const sun = new THREE.DirectionalLight('#ffffff', 3);
sun.position.set(3, 5, 4);
sun.castShadow = true;
scene.add(sun, new THREE.HemisphereLight('#b8c8ff', '#403830', 1));
for (const m of models) scene.add(m.scene);

// Something to look at until there's a sketch.
const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(0.9, 0.3, 200, 32), new THREE.MeshStandardNodeMaterial({ color: '#c8793a', roughness: 0.4 }));
knot.castShadow = knot.receiveShadow = true;
scene.add(knot);

// The scene is drawn through a pass, for the post-processing.
const scenePass = pass(scene, camera);
const color = scenePass.getTextureNode('output');
const pipeline = new THREE.RenderPipeline(renderer, color.add(bloom(color, 0.2)));

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// Everything slow happens here, behind the loading screen. Without post-processing: prepare(renderer, scene, camera).
await prepare(renderer, scene, [scenePass]);

let last = performance.now();
renderer.setAnimationLoop((now: number) => {
  const dt = Math.min(0.05, Math.max(0, now - last) / 1000); // no leap after a stall
  last = now;
  if (!thumbnail) knot.rotation.y += dt * 0.3;
  controls.update();
  pipeline.render();
  frameDrawn();
});
