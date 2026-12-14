import * as THREE from 'three/webgpu';

// Loading a heavy WebGPU sketch without the page freezing, stalling or running a phone out of memory.
// The loading screen itself is in index.html, where it shows before this code has arrived, and where
// it reports anything that breaks. In order, a sketch calls:
//
//   guard(renderer)            after making the renderer: init, and say so if the graphics fail
//   loadModels(loader, urls)   fetch everything, counting bytes                    (bar 5% to 80%)
//   status(text, share)        its own setting up; await nextPaint() to show it    (bar 80% to 84%)
//   prepare(renderer, ...)     textures, then shaders                              (bar 84% to 97%)
//   frameDrawn()               after every frame: the screen goes once two are drawn

// Building shaders, three.js pauses after every little step for the browser to catch up: at once with
// scheduler.yield, but without it (Safari) only on the next frame, which adds up to many seconds. A
// message to ourselves comes back just as promptly.
const tasks = ((globalThis as any).scheduler ??= {}) as { yield?: () => Promise<void> };
if (!tasks.yield) {
  const { port1, port2 } = new MessageChannel(), waiting: (() => void)[] = [];
  port1.onmessage = () => waiting.shift()?.();
  tasks.yield = () => new Promise((done) => { waiting.push(done); port2.postMessage(0); });
}

/** The site's thumbnail capture opens the sketch with ?thumbnail: no loading screen, and a fixed picture. */
export const thumbnail = new URLSearchParams(location.search).has('thumbnail');
if (thumbnail) document.body.dataset.thumbnail = '';

const screenEl = document.getElementById('loading')!;

/** What it's doing now, and how far along the whole load is (0 to 1). */
export function status(text: string, share: number) {
  if (screenEl.classList.contains('failed')) return; // index.html is showing what went wrong
  document.getElementById('status')!.textContent = text;
  screenEl.querySelector('i')!.style.transform = `scaleX(${share})`;
  screenEl.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  if (import.meta.env.DEV) console.log(`${(performance.now() / 1000).toFixed(2)}s`, text);
}

/** Stop and say what went wrong, with a button to try again. Uncaught errors get here by themselves. */
export const fail = (what: string, why = '') => (window as any).loadingFailed(what, why);

/** Lets the browser paint the status before the next long step. */
export const nextPaint = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));

/** Start the renderer, and say so if it can't start or the graphics go away later (a phone out of memory). */
export async function guard(renderer: THREE.WebGPURenderer) {
  await renderer.init().catch((e) => {
    fail('This sketch needs WebGPU or WebGL 2, which this browser isn’t offering.', e.message);
    throw e;
  });
  const lost = renderer.onDeviceLost;
  renderer.onDeviceLost = (info) => {
    lost.call(renderer, info);
    fail('The graphics stopped working, probably for lack of memory.', info.message);
  };
}

/** Load every url with a three.js loader (GLTFLoader, say), in order, showing the progress. */
export async function loadModels<T>(loader: THREE.Loader<T>, urls: string[], what = 'models'): Promise<T[]> {
  // Progress by bytes: a file counts its own size once its response says it, and until then the
  // average of those that have, so the bar doesn't jump back as sizes arrive.
  const files = urls.map(() => ({ loaded: 0, total: 0, done: false }));
  const show = () => {
    const known = files.filter((f) => f.total > 0), ready = files.filter((f) => f.done).length;
    const average = known.length ? known.reduce((a, f) => a + f.total, 0) / known.length : 1;
    let loaded = 0, total = 0;
    for (const f of files) {
      const size = f.total || average;
      total += size;
      loaded += f.done ? size : Math.min(f.loaded, size);
    }
    // Bytes in, then each file decoded (the slow part on a fast connection).
    status(`Loading ${what}: ${ready} of ${files.length}`, 0.05 + (0.6 * loaded) / total + (0.15 * ready) / files.length);
  };
  if (files.length) show();
  return Promise.all(urls.map(async (url, i) => {
    const loaded = await loader.loadAsync(url, (e) => {
      files[i].loaded = e.loaded;
      if (e.lengthComputable) files[i].total = e.total;
      show();
    });
    files[i].done = true;
    show();
    return loaded;
  }));
}

/**
 * Do the slow graphics work before the first frame, a little at a time: call it once the scene is built.
 *
 * Pass the PassNodes that draw the scene (what pass(scene, camera) returns), or the camera if the sketch
 * draws straight to the screen with renderer.render(scene, camera). It matters: shaders are built for
 * the image they draw into (its outputs, format and antialiasing). renderer.compileAsync(scene, camera)
 * builds them for the screen, so a scene drawn through a pass would build them all again on its first
 * frame, with the page frozen.
 *
 * Give `more` any loaded textures the scene's materials don't hold directly, such as those inside TSL nodes.
 */
export async function prepare(renderer: THREE.WebGPURenderer, scene: THREE.Scene, draws: THREE.PassNode[] | THREE.Camera, more: THREE.Texture[] = []) {
  await uploadTextures(renderer, scene, more);

  // Things out of view are skipped as a frame would skip them, and then stall the first frame they're in.
  const culled: THREE.Object3D[] = [];
  scene.traverse((o) => { if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
  const passes = Array.isArray(draws) ? draws : [null];
  const compile = renderer.compileAsync;
  let at = 0;
  // PassNode.compileAsync takes no progress callback, but the renderer's own, which it calls, does.
  renderer.compileAsync = (what, camera, target) => compile.call(renderer, what, camera, target, (e: ProgressEvent) =>
    status(`Preparing shaders: ${e.loaded} of ${e.total}`, 0.89 + (0.08 * (at + e.loaded / e.total)) / passes.length));
  status('Preparing shaders', 0.89);
  await nextPaint();
  try {
    for (const p of passes) {
      await (p ? p.compileAsync(renderer) : renderer.compileAsync(scene, draws as THREE.Camera));
      at++;
    }
  } finally {
    renderer.compileAsync = compile;
    for (const o of culled) o.frustumCulled = true;
  }
  // Shadow maps and post-processing still build their shaders on the first frame.
  status('Almost there', 0.97);
  await nextPaint();
}

/**
 * Hand the GPU every loaded picture, a few at a time, letting each go from memory once it's there: the
 * two together are more than a phone can hold. On a phone's small screen they go at half size.
 * So don't set needsUpdate on these textures afterwards: their pictures are gone.
 */
async function uploadTextures(renderer: THREE.WebGPURenderer, scene: THREE.Scene, more: THREE.Texture[]) {
  const pictures = new Map<THREE.Texture['source'], Set<THREE.Texture>>(); // several textures can share one
  const add = (t: THREE.Texture) => {
    if (!t?.isTexture || !(t.image instanceof ImageBitmap)) return;
    if (!pictures.has(t.source)) pictures.set(t.source, new Set());
    pictures.get(t.source)!.add(t);
  };
  more.forEach(add);
  scene.traverse((o) => {
    for (const m of [(o as THREE.Mesh).material ?? []].flat()) Object.values(m).forEach((v) => add(v as THREE.Texture));
  });
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
  let n = 0, since = performance.now();
  for (const [source, textures] of pictures) {
    const full = source.data as ImageBitmap;
    if (phone && Math.max(full.width, full.height) > 256) {
      source.data = await createImageBitmap(full, 0, 0, full.width, full.height, {
        resizeWidth: Math.max(1, full.width >> 1), resizeHeight: Math.max(1, full.height >> 1), resizeQuality: 'high',
        premultiplyAlpha: 'none', colorSpaceConversion: 'none',
      });
      full.close();
    }
    for (const t of textures) renderer.initTexture(t);
    (source.data as ImageBitmap).close();
    n++;
    if (performance.now() - since > 30) {
      status(`Loading textures: ${n} of ${pictures.size}`, 0.84 + (0.05 * n) / pictures.size);
      await nextPaint();
      since = performance.now();
    }
  }
}

let frames = 0;
/** Call after drawing each frame: the loading screen fades once two are drawn, and the thumbnail is ready at three. */
export function frameDrawn() {
  if (frames > 2) return;
  frames++;
  if (frames === 2 && !screenEl.classList.contains('failed')) screenEl.classList.add('done');
  if (frames === 3) document.documentElement.dataset.thumbnailReady = 'true';
}
