import '@fontsource/josefin-sans/600.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { derive } from './grammar';
import { RULES, axiom, info, options } from './house';
import { Model } from './model';
import { LEVELS, PATTERNS, byId, label } from './patterns';

const params = new URLSearchParams(location.search);
const thumbnail = params.has('thumbnail');
if (thumbnail) document.body.dataset.thumbnail = '';
let seed = Number(params.get('seed')) || (thumbnail ? 7 : Math.floor(Math.random() * 1e6));
const MAX = LEVELS.length;
let level = thumbnail ? MAX : Number(params.get('level') ?? MAX);
const off = new Set<string>();
// The plan is grown from the site; ?plan=types picks a plan type instead, as before.
if (params.get('plan') === 'types') options.plan = 'types';

// ── Scene ──────────────────────────────────────────────────────────────────

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// A dark gradient behind the model, lightest just above the middle.
{
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(256, 210, 20, 256, 256, 400);
  grad.addColorStop(0, '#4a494d');
  grad.addColorStop(1, '#18181a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);
  const bg = new THREE.CanvasTexture(c);
  bg.colorSpace = THREE.SRGBColorSpace;
  scene.background = bg;
}

const camera = new THREE.PerspectiveCamera(28, innerWidth / innerHeight, 1, 400);
camera.position.set(40, 44, 62);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(-3, 1, 2);
// ?cam=x,y,z,tx,ty,tz frames a particular view, for elevations.
const cam = params.get('cam')?.split(',').map(Number);
if (cam?.length === 6 && cam.every(Number.isFinite)) {
  camera.position.set(cam[0], cam[1], cam[2]);
  controls.target.set(cam[3], cam[4], cam[5]);
}
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 15;
controls.maxDistance = 140;
// On a phone the lot is framed to fit the screen, centred in the space left between the
// header card and the slider bar, until the person moves the camera themselves.
const narrow = () => innerWidth <= 760 || innerWidth < innerHeight;
let framed = !cam && !params.has('iso');
controls.addEventListener('start', () => (framed = false));
function frame() {
  if (params.has('iso')) {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    return;
  }
  const top = narrow() ? (document.getElementById('ui')?.getBoundingClientRect().bottom ?? 0) : 0;
  const bottom = narrow() ? (document.getElementById('bar')?.getBoundingClientRect().top ?? innerHeight) : innerHeight;
  const band = Math.max(innerHeight * 0.35, bottom - top);
  // Shift the picture so its centre falls in the middle of that band.
  const shift = narrow() ? (top + bottom) / 2 - innerHeight / 2 : 0;
  if (shift) camera.setViewOffset(innerWidth, innerHeight, 0, -shift, innerWidth, innerHeight);
  else camera.clearViewOffset();
  camera.fov = narrow() ? 40 : 28;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  if (!framed) return;
  if (!narrow()) {
    controls.target.set(-3, 1, 2);
    camera.position.set(40, 44, 62);
    controls.maxDistance = 140;
    return;
  }
  // The whole lot, about 22 m from its centre to a corner, fits across and within the band.
  const R = 22;
  const v = THREE.MathUtils.degToRad(camera.fov) / 2;
  const h = Math.atan(Math.tan(v) * camera.aspect);
  const vb = Math.atan(Math.tan(v) * (band / innerHeight));
  const dist = Math.max(R / Math.sin(h), (R * 0.8) / Math.sin(vb)) * 1.02;
  controls.target.set(0, 1, 0);
  camera.position.set(40, 44, 62).normalize().multiplyScalar(dist).add(controls.target);
  controls.maxDistance = Math.max(140, dist * 1.3);
}
frame();
// ?iso frames the whole lot in a near-isometric view (a long lens from far away) on a
// plain ground, for stills; ?iso=hex sets that ground's colour.
if (params.has('iso')) {
  const iso = params.get('iso');
  scene.background = new THREE.Color(/^[0-9a-f]{6}$/i.test(iso ?? '') ? `#${iso}` : '#232325');
  Object.assign(camera, { fov: 3.4, near: 400, far: 1400 });
  camera.updateProjectionMatrix();
  controls.target.set(0, 1.5, 0);
  camera.position.set(1, 1, 1).normalize().multiplyScalar(840).add(controls.target);
  controls.maxDistance = 2000;
}

scene.add(new THREE.HemisphereLight(0xffffff, 0xcfc8ba, 1.6));
const sun = new THREE.DirectionalLight(0xfff6ea, 2.6);
sun.position.set(-18, 34, 26);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
sun.shadow.radius = 3;
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 120 });
scene.add(sun);

const model = new Model();
scene.add(model.group);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
gtao.updateGtaoMaterial({ radius: 1.2, distanceExponent: 1, thickness: 1, scale: 1, samples: 16 });
gtao.blendIntensity = 0.85;
composer.addPass(gtao);
// Leaf billboards stay out of the AO normal pass, which can't see their cut-out shape.
const aoPass = gtao as unknown as { _overrideVisibility: () => void; _visibilityCache: THREE.Object3D[] };
const hideFromAO = aoPass._overrideVisibility.bind(gtao);
aoPass._overrideVisibility = () => {
  hideFromAO();
  for (const p of model.pieces)
    if (p.mesh.userData.billboard && p.mesh.visible) {
      p.mesh.visible = false;
      aoPass._visibilityCache.push(p.mesh);
    }
};
composer.addPass(new OutputPass());

// ── UI ─────────────────────────────────────────────────────────────────────

const ui = document.createElement('div');
ui.id = 'ui';
ui.innerHTML = `
  <header>
    <h1>A Pattern Language</h1>
    <p>A house grown from Christopher Alexander's patterns, each one a rule in a shape grammar.</p>
    <p id="household"></p>
  </header>
  <button id="toggle-list" type="button">Patterns</button>
  <ol id="patterns"></ol>
`;
document.body.appendChild(ui);
const bar = document.createElement('div');
bar.id = 'bar';
bar.innerHTML = `
  <button id="play" type="button" title="Grow from the site">Grow</button>
  <div class="slider">
    <input id="level" type="range" min="0" max="${MAX}" step="1" aria-label="Derivation level">
    <div class="ticks">${['Lot', ...LEVELS].map((l, i) => `<span data-l="${i}">${l}</span>`).join('')}</div>
  </div>
  <button id="reseed" type="button">New house</button>
`;
document.body.appendChild(bar);
const tip = document.createElement('div');
tip.id = 'tip';
document.body.appendChild(tip);

const list = ui.querySelector<HTMLOListElement>('#patterns')!;
const household = ui.querySelector<HTMLParagraphElement>('#household')!;
const rows = new Map<string, HTMLLIElement>();
LEVELS.forEach((name, i) => {
  const h = document.createElement('li');
  h.className = 'group';
  h.dataset.level = String(i + 1);
  h.textContent = `${i + 1} · ${name}`;
  list.appendChild(h);
  for (const p of PATTERNS.filter((p) => p.level === i + 1)) {
    const li = document.createElement('li');
    li.className = 'pattern';
    li.dataset.level = String(p.level);
    // The checkbox shows or hides the pattern; the name selects it and opens its description beneath.
    li.innerHTML = `<div class="row"><input type="checkbox" checked aria-label="Show ${p.name}"><button class="pick" type="button" aria-expanded="false"><span class="num">${p.solar ? '☀' : p.id}</span><span class="name">${p.name}</span></button></div>
      <div class="detail" hidden><p>${p.about}</p><p class="sub">In this house</p><p class="here">${p.here}</p><p class="note"></p></div>`;
    const box = li.querySelector('input')!;
    box.addEventListener('change', () => setOn(p.id, box.checked));
    li.querySelector('.pick')!.addEventListener('click', () => select(selected === p.id ? null : p.id));
    li.addEventListener('pointerenter', () => setHover(p.id));
    li.addEventListener('pointerleave', () => setHover(null));
    rows.set(p.id, li);
    list.appendChild(li);
  }
});
ui.querySelector('#toggle-list')!.addEventListener('click', () => ui.classList.toggle('open'));

const slider = bar.querySelector<HTMLInputElement>('#level')!;
slider.value = String(level);
slider.addEventListener('input', () => {
  const next = Number(slider.value);
  stopPlay();
  const grew = next > level ? next : null;
  level = next;
  build(grew);
});
bar.querySelectorAll<HTMLSpanElement>('.ticks span').forEach((s) =>
  s.addEventListener('click', () => {
    stopPlay();
    const next = Number(s.dataset.l);
    const grew = next > level ? next : null;
    level = next;
    slider.value = String(level);
    build(grew);
  }),
);

let playTimer = 0;
function stopPlay() {
  clearTimeout(playTimer);
  playTimer = 0;
  bar.querySelector('#play')!.textContent = 'Grow';
}
bar.querySelector('#play')!.addEventListener('click', () => {
  if (playTimer) return stopPlay();
  bar.querySelector('#play')!.textContent = 'Stop';
  level = 0;
  slider.value = '0';
  build(null);
  const step = () => {
    if (level >= MAX) return stopPlay();
    level++;
    slider.value = String(level);
    build(level);
    playTimer = window.setTimeout(step, 1500);
  };
  playTimer = window.setTimeout(step, 700);
});
bar.querySelector('#reseed')!.addEventListener('click', () => {
  seed = Math.floor(Math.random() * 1e6);
  const u = new URL(location.href);
  u.searchParams.set('seed', String(seed));
  history.replaceState(null, '', u);
  build(null);
});

function build(grew: number | null) {
  const d = derive(axiom(), RULES, { seed, maxLevel: level, on: (p) => !off.has(p) });
  model.set(d.terminals, grew);
  household.textContent = info.household && level >= 2 ? `A house for ${info.household}.` : '';
  model.highlight(hover ?? selected);
  showNote();
  for (const [, li] of rows) li.classList.toggle('later', Number(li.dataset.level) > level);
  list.querySelectorAll<HTMLLIElement>('.group').forEach((g) => g.classList.toggle('later', Number(g.dataset.level) > level));
  bar.querySelectorAll<HTMLSpanElement>('.ticks span').forEach((s) => s.classList.toggle('on', Number(s.dataset.l) <= level));
}

// ── Selection ──────────────────────────────────────────────────────────────
// Hovering previews a pattern; selecting one (its name in the list, or a click on
// the model) keeps it highlighted and opens its description in the list.

let selected: string | null = null;
// Selecting opens the pattern's description in place, under its name in the list.
function select(p: string | null) {
  selected = p;
  for (const [id, li] of rows) {
    const on = id === p;
    li.classList.toggle('sel', on);
    li.querySelector('.pick')!.setAttribute('aria-expanded', String(on));
    li.querySelector<HTMLDivElement>('.detail')!.hidden = !on;
  }
  model.highlight(hover ?? selected);
  showNote();
  if (p) {
    ui.classList.add('open');
    rows.get(p)!.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function setOn(id: string, on: boolean) {
  if (on) off.delete(id);
  else off.add(id);
  build(null);
}

addEventListener('keydown', (e) => e.key === 'Escape' && select(null));

function showNote() {
  const p = selected ? byId.get(selected) : undefined;
  if (!p) return;
  rows.get(p.id)!.querySelector('.note')!.textContent = p.level > level ? `It grows in at step ${p.level}, ${LEVELS[p.level - 1]}.` : '';
}

// ── Hover ──────────────────────────────────────────────────────────────────

let hover: string | null = null;
function setHover(p: string | null) {
  if (p === hover) return;
  hover = p;
  model.highlight(p ?? selected);
  for (const [id, li] of rows) li.classList.toggle('hot', id === p);
}

const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerDown = false;
let downAt = { x: 0, y: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDown = true;
  downAt = { x: e.clientX, y: e.clientY };
});
addEventListener('pointerup', () => (pointerDown = false));
// A click on the model, not the end of a drag, selects what is under it, or clears.
renderer.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(pointer, camera);
  const hit = ray.intersectObjects(model.pieces.map((p) => p.mesh), false).find((h) => h.instanceId !== undefined);
  const t = hit && model.pieces.find((p) => p.mesh === hit.object)!.terms[hit.instanceId!];
  select(t && byId.has(t.pattern) ? t.pattern : null);
});
renderer.domElement.addEventListener('pointerleave', () => {
  setHover(null);
  tip.style.opacity = '0';
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (pointerDown) return;
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(pointer, camera);
  const hits = ray.intersectObjects(model.pieces.map((p) => p.mesh), false);
  const hit = hits.find((h) => h.instanceId !== undefined);
  if (!hit) {
    setHover(null);
    tip.style.opacity = '0';
    return;
  }
  const piece = model.pieces.find((p) => p.mesh === hit.object)!;
  const t = piece.terms[hit.instanceId!];
  const pending = t.level < 0;
  setHover(t.pattern);
  tip.textContent = pending ? `${label(t.pattern)} · still to come` : label(t.pattern);
  tip.style.opacity = '1';
  tip.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
});

// ── Loop ───────────────────────────────────────────────────────────────────

addEventListener('resize', () => {
  frame();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

build(null);
const timer = new THREE.Timer();
timer.connect(document);
let frames = 0;
renderer.setAnimationLoop((time) => {
  timer.update(time);
  model.tick(timer.getDelta(), camera);
  controls.update();
  composer.render();
  if (++frames === 3) document.documentElement.dataset.thumbnailReady = 'true';
});
