// Packs a scan (OBJ, glTF or GLB, Draco or not) into a light GLB for the sketch with gltfpack:
// simplified to a triangle budget, positions/normals/UVs quantized, meshopt compressed.
// gltfpack's simplifier keeps thin, noisy scan geometry (the raven skull's) in one piece,
// where Blender's decimate and gltf-transform's simplify shattered it.
//
//   node packages/boxmaker/scripts/pack.mjs <in> <out.glb> <triangles> [--bone] [--crease deg] [--error e] [--aggressive]
//
//   --bone      replace every material with the plain bone one the specimens use
//   --crease    crease angle for normals made where the scan has none (default 180, smooth all over like the old Blender shade_smooth)
//   --error     gltfpack's simplification error limit, 0–1 (default 0.02); raise it if the
//               budget isn't reached
//   --aggressive  reach the budget whatever the error (gltfpack -sa); check the result
//   --keep-emissive  keep the source's emission (only for something that really glows, a lamp)
//
// Every model must answer to the scene's one light, so the pack always strips
// KHR_materials_unlit (three loads it as MeshBasicMaterial, and gltfpack drops the normals of
// unlit meshes), zeroes emission (Sketchfab uploads often feed the colour map into emission
// too, which makes the piece glow evenly), and makes sure every mesh leaves with normals.
//
// PLY and USD sources go through Blender first, exported at full resolution (no decimation):
// convert_item.py with a huge face limit for USD, a plain import/export for PLY.
//
// gltf-transform does the steps gltfpack can't: Draco decoding, centring the model on its
// origin (the swarm's collision boxes assume that), the bone material, and 512px WebP
// textures (gltfpack's node build has no WebP encoder). Then gltfpack does the rest.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import draco3d from 'draco3d';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { center, dedup, metalRough, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const { values: opt, positionals: [src, out, budget] } = parseArgs({
  allowPositionals: true,
  options: { bone: { type: 'boolean' }, 'keep-emissive': { type: 'boolean' }, crease: { type: 'string', default: '180' }, error: { type: 'string', default: '0.02' }, aggressive: { type: 'boolean' } },
});
if (!src || !out || !budget) {
  console.error('usage: node pack.mjs <in> <out.glb> <triangles> [--bone] [--crease deg] [--error e] [--aggressive]');
  process.exit(1);
}
const gltfpack = createRequire(import.meta.url).resolve('gltfpack/cli.js');
const pack = (...args) => execFileSync(process.execPath, [gltfpack, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.decoder': MeshoptDecoder,
  'draco3d.decoder': await draco3d.createDecoderModule(),
});
const tris = (doc) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);

const work = mkdtempSync(join(tmpdir(), 'boxmaker-pack-'));
try {
  // gltf-transform can't read OBJ, so gltfpack converts it first, as it is (no quantizing).
  let from = src;
  if (/\.obj$/i.test(src)) pack('-i', src, '-o', (from = join(work, 'obj.glb')), '-noq');

  const doc = await io.read(from);
  doc.getRoot().listExtensionsUsed().filter((e) => e.extensionName === 'KHR_draco_mesh_compression').forEach((e) => e.dispose());
  if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === 'KHR_materials_pbrSpecularGlossiness')) await doc.transform(metalRough());
  // Lit by the scene: no unlit materials, no emission (see the header).
  for (const m of doc.getRoot().listMaterials()) {
    m.setExtension('KHR_materials_unlit', null);
    if (!opt['keep-emissive']) m.setEmissiveFactor([0, 0, 0]).setEmissiveTexture(null).setExtension('KHR_materials_emissive_strength', null);
  }
  doc.getRoot().listExtensionsUsed().filter((e) => e.extensionName === 'KHR_materials_unlit' || (!opt['keep-emissive'] && e.extensionName === 'KHR_materials_emissive_strength')).forEach((e) => e.dispose());
  await doc.transform(prune(), dedup(), center({ pivot: 'center' }));
  if (opt.bone) {
    const bone = doc.createMaterial('bone').setBaseColorFactor([0.8, 0.74, 0.62, 1]).setRoughnessFactor(0.62).setMetallicFactor(0);
    for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) p.setMaterial(bone);
    await doc.transform(prune());
  }
  if (doc.getRoot().listTextures().length)
    await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 82, resize: [512, 512] }));
  const before = tris(doc);
  const mid = join(work, 'mid.glb');
  await io.write(mid, doc);

  // Simplify first, then make any missing normals: normals made from the full scan split it
  // along every crease, and the simplifier won't collapse across those seams. -sp lets it
  // collapse across UV seams too: textured scans are cut into hundreds of UV islands, and
  // without it they stop at four or five times the budget.
  const simple = join(work, 'simple.glb');
  pack('-i', mid, '-o', simple, '-si', String(Math.min(1, Number(budget) / before)), '-se', opt.error, '-sp', ...(opt.aggressive ? ['-sa'] : []), '-noq');
  // -vpn: normalized integer positions. three's WebGPU renderer reads gltfpack's default plain
  // integer positions as uint in the shader, and the render pipelines fail to build.
  pack('-i', simple, '-o', out, '-gn', opt.crease, '-vpn', '-cc');
  const done = await io.read(out);
  const after = tris(done);
  // Check what left: every primitive has normals, nothing is unlit.
  const bad = done.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).filter((p) => !p.getAttribute('NORMAL') || p.getMaterial()?.getExtension('KHR_materials_unlit'));
  if (bad.length) throw new Error(`${out}: ${bad.length} primitive(s) without normals or still unlit`);
  console.log(`${out.split('/').pop()}  ${Math.round(before)} -> ${Math.round(after)} tris, ${(statSync(src).size / 1e6).toFixed(1)} MB -> ${(statSync(out).size / 1e3).toFixed(0)} KB`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
