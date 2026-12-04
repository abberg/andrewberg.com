// Builds a normal map for every texture in the Votoms models, from the linework only.
//
//   node scripts/normals.mjs            (all models)
//   node scripts/normals.mjs 016_0      (one)
//
// The PS2 textures are tiny (mostly 128 px) with shading and highlights painted in, which a
// plain bump map reads as dents. So: upscale the colour 4x, find the pixels that are darker
// than their surroundings (panel lines, rivets, vents: fine dark detail, not broad shading),
// treat those as recessed, soften slightly, and convert that height to a normal map.
// Output: public/votoms-ats/normals/<model>/<texture name>.webp, same UVs as the original.
//
// The 4x upscale is done by Upscayl's Real-ESRGAN (digital-art model, for hand-painted
// textures with hard lines) when the app is installed; the results are kept in
// textures-4x/<model>/ (local only, not committed) and reused. Without it, Lanczos.
// Only the colour is upscaled: the alpha channel is the reflectivity mask and is left out.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../public/votoms-ats');
const SCALE = 4;
const WORK = path.resolve(import.meta.dirname, '../textures-4x');
const UPSCAYL = '/Applications/Upscayl.app/Contents/Resources';
const MODEL = 'digital-art-4x';
const LINE_DEPTH = 0.6; // how deep the lines cut, in the normal's slope
const only = process.argv.slice(2);

function images(file) {
  const glb = fs.readFileSync(file);
  const jsonLength = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength));
  const bin = glb.subarray(20 + jsonLength + 8);
  return json.images.map((image) => {
    const view = json.bufferViews[image.bufferView];
    return { name: image.name, data: bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength) };
  });
}

// One-channel raw pixels out of a sharp pipeline (sharp widens grey to RGB unless told not to).
async function grey1(pipeline) {
  const { data, info } = await pipeline.toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 1) throw new Error(`expected 1 channel, got ${info.channels}`);
  return data;
}

async function normalMap(lumRaw, width, height) {
  // Luminance, and the same blurred wide: the surroundings each pixel is compared with.
  const grey = sharp(lumRaw, { raw: { width, height, channels: 1 } });
  const lum = await grey1(grey.clone().blur(SCALE * 0.2));
  const around = await grey1(grey.clone().blur(SCALE * 2.5));
  // Height: 1 on the surface, falling to 0 where a pixel is clearly darker than around it.
  const heightMap = Buffer.alloc(width * height);
  for (let i = 0; i < lum.length; i++) {
    const darker = (around[i] - lum[i]) / Math.max(around[i], 40); // relative, so it works in shadow
    const t = Math.min(Math.max((darker - 0.07) / 0.22, 0), 1);
    heightMap[i] = 255 * (1 - t * t * (3 - 2 * t));
  }
  // The median drops specks of leftover grain; the blur rounds the lines' walls.
  const h = await grey1(sharp(heightMap, { raw: { width, height, channels: 1 } }).median(5).blur(SCALE * 0.22));
  // Sobel slope to a tangent-space normal (x right, y up the image, z out). Textures repeat.
  const at = (x, y) => h[((y + height) % height) * width + ((x + width) % width)] / 255;
  const out = Buffer.alloc(width * height * 3);
  const strength = LINE_DEPTH * SCALE;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
    const nx = -dx * strength, ny = dy * strength; // image y runs down
    const l = Math.hypot(nx, ny, 1), i = (y * width + x) * 3;
    out[i] = Math.round((nx / l * 0.5 + 0.5) * 255);
    out[i + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
    out[i + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
  }
  return sharp(out, { raw: { width, height, channels: 3 } }).webp({ quality: 92 });
}

let count = 0, bytes = 0;
for (const file of fs.readdirSync(path.join(ROOT, 'models')).filter((f) => f.endsWith('.glb'))) {
  const id = path.basename(file, '.glb');
  if (only.length && !only.includes(id)) continue;
  const dir = path.join(ROOT, 'normals', id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const textures = images(path.join(ROOT, 'models', file));
  // AI upscale, once: write the colour of each texture out, run the folder through Upscayl.
  const big = path.join(WORK, id), small = path.join(WORK, `${id}-original`);
  if (fs.existsSync(`${UPSCAYL}/bin/upscayl-bin`) && !textures.every(({ name }) => fs.existsSync(path.join(big, `${name}.png`)))) {
    fs.mkdirSync(small, { recursive: true });
    fs.mkdirSync(big, { recursive: true });
    for (const { name, data } of textures) await sharp(data).removeAlpha().toColourspace('srgb').png().toFile(path.join(small, `${name}.png`));
    execFileSync(`${UPSCAYL}/bin/upscayl-bin`, ['-i', small, '-o', big, '-m', `${UPSCAYL}/models`, '-n', MODEL, '-s', String(SCALE), '-f', 'png'], { stdio: 'ignore' });
  }
  for (const { name, data } of textures) {
    const meta = await sharp(data).metadata();
    const width = meta.width * SCALE, height = meta.height * SCALE;
    const ai = path.join(big, `${name}.png`);
    const source = fs.existsSync(ai) ? sharp(ai).resize(width, height, { fit: 'fill' }) : sharp(data).resize(width, height, { kernel: 'lanczos3' });
    // Alpha is the reflectivity mask: not used. A light median takes out the dither grain.
    const colour = await source.removeAlpha().greyscale().toColourspace('b-w').median(3).raw().toBuffer({ resolveWithObject: true });
    if (colour.info.channels !== 1) throw new Error(`${name}: expected 1 channel, got ${colour.info.channels}`);
    const target = path.join(dir, `${name}.webp`);
    await (await normalMap(colour.data, width, height)).toFile(target);
    count++; bytes += fs.statSync(target).size;
  }
  console.log(id, 'done');
}
console.log(`${count} normal maps, ${(bytes / 1e6).toFixed(1)} MB`);
