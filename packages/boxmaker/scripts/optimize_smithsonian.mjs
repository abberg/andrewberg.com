// Superseded by pack.mjs (gltfpack) for new scans. Kept to show how the existing assets were made.
// Packs the Smithsonian Open Access (CC0) scans Andrew picked for the swarm. Their "low
// resolution" GLBs are 100–150k triangles with 2–4K textures; this cuts each to about 20k
// triangles and 512px WebP textures, then meshopt-compresses it like the other debris.
//
//   node packages/boxmaker/scripts/optimize_smithsonian.mjs <dir of downloaded .glb>
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync } from 'node:fs';
import sharp from 'sharp';
import draco3d from 'draco3d';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, flatten, metalRough, join as joinPrims, prune, quantize, reorder, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2];
const out = join(here, '..', 'public', 'models', 'debris');
const TRIS = 20000;
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'draco3d.decoder': await draco3d.createDecoderModule(),
});
const tris = (doc) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);

for (const f of readdirSync(src).filter((f) => f.endsWith('.glb'))) {
  const doc = await io.read(join(src, f));
  doc.getRoot().listExtensionsUsed().filter((e) => e.extensionName === 'KHR_draco_mesh_compression').forEach((e) => e.dispose());
  const before = tris(doc);
  await doc.transform(metalRough(), prune(), dedup(), flatten(), joinPrims({ keepNamed: false }), weld());
  await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: Math.min(1, TRIS / tris(doc)), error: Number(process.env.ERR ?? 0.01) }));
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 82, resize: [512, 512] }),
    reorder({ encoder: MeshoptEncoder }),
    quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/, quantizeNormal: 12 }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const to = join(out, basename(f));
  await io.write(to, doc);
  console.log(`${basename(f)}  ${Math.round(before)} -> ${Math.round(tris(doc))} tris, ${(statSync(join(src, f)).size / 1e6).toFixed(1)} MB -> ${(statSync(to).size / 1e6).toFixed(2)} MB`);
}
