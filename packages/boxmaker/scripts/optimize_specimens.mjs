// Superseded by pack.mjs (gltfpack) for new scans. Kept to show how the existing assets were made.
// Packs the museum specimens (written by convert_specimen.py) the same way optimize.mjs packs
// the rest: welded, normals quantized, meshopt compressed.
//
//   node packages/boxmaker/scripts/optimize_specimens.mjs <dir with the Blender GLBs>
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { statSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, simplify, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const here = dirname(fileURLToPath(import.meta.url));
const src = process.argv[2];
const out = join(here, '..', 'public', 'models', 'specimens');
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
// Blender's collapse stalls on the skull scan, so meshopt finishes the job (ratio of triangles kept).
const keep = { ravenskull: 0.3, gullwing: 1 };
for (const name of ['ravenskull', 'gullwing']) {
  const from = join(src, `${name}.glb`), to = join(out, `${name}.glb`);
  const document = await io.read(from);
  await document.transform(prune(), dedup(), weld(),
    ...(keep[name] < 1 ? [simplify({ simplifier: MeshoptSimplifier, ratio: keep[name], error: 0.01 })] : []),
    reorder({ encoder: MeshoptEncoder }),
    quantize({ pattern: /^NORMAL$/, quantizeNormal: 12 }));
  document.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(to, document);
  console.log(`${name}  ${(statSync(from).size / 1e6).toFixed(2)} MB -> ${(statSync(to).size / 1e6).toFixed(2)} MB`);
}
