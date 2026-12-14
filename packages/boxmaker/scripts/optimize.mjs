// Packs the GLBs the Blender scripts write (tmp/simready/*.glb, glb/*.glb) into the ones the
// sketch loads (public/models), the way packages/walk does: normals and UVs quantized,
// textures as WebP, everything compressed with meshopt.
//
//   node packages/boxmaker/scripts/optimize.mjs
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, statSync } from 'node:fs';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', '..', '..', 'tmp', 'simready');
const out = join(here, '..', 'public', 'models');
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const jobs = [
  [join(src, 'fr3-full.glb'), join(out, 'fr3.glb')], // the arm at full detail
  [join(src, 'hand.glb'), join(out, 'hand.glb')],
  ...readdirSync(join(src, 'glb')).filter((f) => f.endsWith('.glb'))
    .map((f) => [join(src, 'glb', f), join(out, 'debris', f)]),
];
for (const [from, to] of jobs) {
  const document = await io.read(from);
  await document.transform(
    prune(), // drops the arm's empty flange node (link8); src/arm.ts puts it back
    dedup(),
    weld(), // join corners only where every attribute matches, so authored normals survive
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 85 }),
    reorder({ encoder: MeshoptEncoder }),
    // Positions stay as floats: quantizing them put spikes in the arm's shells.
    quantize({ pattern: /^(NORMAL|TEXCOORD)(_\d+)?$/, quantizeNormal: 12 }),
  );
  document.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(to, document);
  console.log(`${to.split('/public/')[1]}  ${(statSync(from).size / 1e6).toFixed(2)} MB -> ${(statSync(to).size / 1e6).toFixed(2)} MB`);
}
