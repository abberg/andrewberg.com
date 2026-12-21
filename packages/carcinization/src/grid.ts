// Only for looking them over while working on the rules (?grid, on the dev server): many mechs at once, standing in rows on one sheet, all to the same scale so their sizes can be compared.
import * as THREE from 'three/webgpu';
import { status } from './loading';
import type { Built, Order } from './assemble';
import { meshesOf, type Paints } from './meshes';

/** The room each mech gets, in the scene's units: wide enough for an outstretched claw, tall enough for a fin. */
const CELL = { w: 9.6, h: 12 }, COARSE = 2;
/** The height the sheet is seen from, in radians, and how much nearer each row stands than the one above, so shadows fall clear behind it. */
const UP = 0.1, NEARER = 7;
const rowAt = (r: number) => new THREE.Vector3(0, r * CELL.h - r * NEARER * Math.sin(UP), -r * NEARER * Math.cos(UP));

/** One mech on the sheet: `spot` stands still on the floor, and `mech` turns on it. Both are in drawing units inside. */
export type Placed = { mech: THREE.Group; spot: THREE.Group; strokes?: Float32Array };

/** Builds the mechs in workers, so the page stays smooth, and stands each in its place as it's done. */
export function buildGrid(first: number, paints: Paints, scale: number, aspect: number, brush?: Order['brush']) {
  const [cols, rows] = aspect > 1.65 ? [5, 2] : aspect > 1.2 ? [4, 2] : aspect > 0.6 ? [3, 3] : [2, 4], count = cols * rows;
  const group = new THREE.Group(), mechs: THREE.Group[] = [], start = performance.now(), placed: Placed[] = [], told: ((p: Placed) => void)[] = [];
  // Each row stands on its own strip of floor, seen only by the shadows on it.
  const floor = new THREE.ShadowNodeMaterial({ opacity: 0.42 });
  let turn = START, wanted = START, triangles = 0;
  const stand = (built: Built) => {
    const { seed, strokes } = built, at = seed - first, mech = new THREE.Group();
    mech.name = `seed ${seed}`;
    const parts = meshesOf(built, paints);
    mech.add(...parts);
    for (const { geometry: g } of parts) triangles += (g.index ?? g.attributes.position).count / 3;
    // Centred by its own width, since an arm can reach a long way to one side.
    mech.rotation.y = START;
    const spot = new THREE.Group();
    spot.scale.setScalar(scale);
    spot.add(mech);
    const box = new THREE.Box3().setFromObject(spot), row = rowAt(rows - 1 - Math.floor(at / cols));
    spot.position.set(((at % cols) - (cols - 1) / 2) * CELL.w - (box.min.x + box.max.x) / 2 * 0.7, row.y, row.z);
    mech.rotation.y = turn;
    mechs.push(mech);
    group.add(spot);
    const p = { mech, spot, strokes };
    placed.push(p);
    for (const tell of told) tell(p);
    if (import.meta.env.DEV) console.log(`${seed} standing after ${Math.round(performance.now() - start)} ms${strokes ? `, ${strokes.length / 16} strokes` : ''}${placed.length === count ? `; all ${count}: ${Math.round(triangles / 1000)}k triangles` : ''}`);
  };
  let next = 0;
  const one = new Promise<void>((ready) => told.push(() => ready())), done = new Promise<void>((ready, failed) => {
    const crew = Math.min(count, Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 2)));
    for (let w = 0; w < crew; w++) {
      const worker = new Worker(new URL('./assemble.worker.ts', import.meta.url), { type: 'module' });
      const ask = () => { if (next < count) worker.postMessage({ seed: first + next++, coarse: COARSE, brush } satisfies Order); else worker.terminate(); };
      worker.onmessage = ({ data }: MessageEvent<Built | number>) => {
        if (typeof data === 'number') return;
        stand(data);
        status(`Building the mechs: ${placed.length} of ${count}`, 0.06 + (0.76 * placed.length) / count);
        if (placed.length === count) ready();
        ask();
      };
      worker.onerror = (e) => failed(new Error(e.message || 'A mech could not be built.'));
      ask();
    }
  });
  done.catch((e) => (window as any).loadingFailed('', e.message));
  for (let r = 0; r < rows; r++) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(cols * CELL.w + 12, 12).rotateX(-Math.PI / 2).translate(0, 0, -1), floor);
    strip.position.copy(rowAt(r));
    strip.receiveShadow = true;
    group.add(strip);
  }
  return {
    group, floor, one, done,
    /** Calls back with every mech standing now, and each one after. */
    each(tell: (p: Placed) => void) { placed.forEach(tell); told.push(tell); },
    /** Fits the whole sheet in view, and the sun's shadow to the sheet. */
    frame(camera: THREE.PerspectiveCamera, sun: THREE.DirectionalLight) {
      const w = cols * CELL.w + 2, h = rows * CELL.h + 1.5;
      camera.fov = 4;
      camera.aspect = innerWidth / innerHeight;
      const far = Math.max(h, w / camera.aspect) / 2 / Math.tan((camera.fov * Math.PI) / 360), mid = new THREE.Vector3(0, (rows * CELL.h) / 2 - 0.6, 0);
      camera.position.set(0, Math.sin(UP), Math.cos(UP)).multiplyScalar(far).add(mid);
      camera.lookAt(mid);
      camera.near = far - 60; camera.far = far + 60;
      camera.updateProjectionMatrix();
      sun.position.set(14, 46, 34).add(mid);
      sun.target.position.copy(mid);
      const half = Math.hypot(w, h) / 2;
      Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 130 });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.mapSize.set(4096, 4096);
      sun.shadow.radius = 7;
    },
    /** A drag anywhere turns every mech on its own spot. */
    turnWith(el: HTMLElement) {
      let from: number | undefined;
      el.style.cursor = 'ew-resize';
      el.addEventListener('pointerdown', (e) => { from = e.clientX; el.setPointerCapture(e.pointerId); });
      el.addEventListener('pointermove', (e) => { if (from === undefined) return; wanted += (e.clientX - from) * 0.008; from = e.clientX; });
      for (const end of ['pointerup', 'pointercancel']) el.addEventListener(end, () => { from = undefined; });
    },
    update() {
      if (Math.abs(wanted - turn) < 1e-4) return;
      turn += (wanted - turn) * 0.16;
      for (const m of mechs) m.rotation.y = turn;
    },
  };
}
/** Three-quarter on, the view the mechs were designed in. */
const START = THREE.MathUtils.degToRad(-32);
