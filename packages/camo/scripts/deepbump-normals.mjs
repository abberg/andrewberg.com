// A second set of normal maps, guessed by DeepBump (a neural net: colour image → normals)
// from the 4x upscaled textures that scripts/normals.mjs leaves in textures-4x/.
//
//   node scripts/deepbump-normals.mjs            (all models)
//   node scripts/deepbump-normals.mjs 016_0      (one)
//
// Needs scripts/deepbump/ (local only): the DeepBump release unzipped there, and a Python
// venv with its dependencies (numpy, onnxruntime 1.21.0, imageio).
//
// DeepBump reads the shading painted into these textures as dents and bulges, which makes
// the plates lumpy. Two things take that out and leave the fine relief (panel lines,
// rivets, plate edges): subtracting a blur of the normal's slope, which removes anything
// wider than a few pixels, and then dropping what little slope is left on the plates
// (a soft threshold), so they come out flat. DeepBump's own output is kept in
// textures-4x/<model>-deepbump/, so this cleaning can be retuned without running it again.
// Output: public/votoms-ats/normals-deepbump/<model>/<texture name>.avif. AVIF keeps full
// colour resolution (4:4:4), which a normal map needs: at quality 50 the maps are about 40% of
// the size of the WebP (quality 92, 4:2:0) they replace and closer to the uncompressed normals
// (2.9° mean error on the relief against WebP's 3.7°).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, '../public/votoms-ats');
const WORK = path.resolve(HERE, '../textures-4x');
const PYTHON = path.join(HERE, 'deepbump/venv/bin/python');
const CLI = path.join(HERE, 'deepbump/DeepBump-8/cli.py');
const BROAD = 5; // pixels: slopes wider than this are painted shading, not relief
const FLAT = 0.035; // slope below this is plate, flattened
const GAIN = 2.2; // what is left is gentle: steepen it
const only = process.argv.slice(2);

let count = 0, bytes = 0;
for (const id of fs.readdirSync(WORK).filter((d) => !d.includes('-') && fs.statSync(path.join(WORK, d)).isDirectory())) {
  if (only.length && !only.includes(id)) continue;
  const dir = path.join(ROOT, 'normals-deepbump', id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const file of fs.readdirSync(path.join(WORK, id)).filter((f) => f.endsWith('.png'))) {
    const raw = path.join(WORK, `${id}-deepbump`, file);
    fs.mkdirSync(path.dirname(raw), { recursive: true });
    if (!fs.existsSync(raw)) execFileSync(PYTHON, [CLI, path.join(WORK, id, file), raw, 'color_to_normals', '--color_to_normals-overlap', 'LARGE'], { stdio: 'ignore' });
    const image = sharp(raw).removeAlpha().toColourspace('srgb');
    const { data, info } = await image.clone().raw().toBuffer({ resolveWithObject: true });
    const broad = await image.clone().blur(BROAD).raw().toBuffer();
    const out = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i += 3) {
      let x = (data[i] - broad[i]) / 127.5, y = (data[i + 1] - broad[i + 1]) / 127.5;
      const slope = Math.hypot(x, y), kept = Math.min(Math.max(slope - FLAT, 0) * GAIN, 0.95) / Math.max(slope, 1e-6);
      x *= kept; y *= kept;
      const z = Math.sqrt(1 - x * x - y * y);
      out[i] = Math.round((x * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((y * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((z * 0.5 + 0.5) * 255);
    }
    const target = path.join(dir, file.replace(/\.png$/, '.avif'));
    await sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).avif({ quality: 50, effort: 6, chromaSubsampling: '4:4:4' }).toFile(target);
    count++; bytes += fs.statSync(target).size;
  }
  console.log(id, 'done');
}
console.log(`${count} normal maps, ${(bytes / 1e6).toFixed(1)} MB`);
