// Takes the unit's model from the ACE R extractor's .glb down to what the
// sketch needs: the skinned mesh and its rig in the bind pose. The sketch
// paints everything plastic, so the textures go too, as do the animations,
// which are most of the file.
//
//   node packages/kitbash/scripts/extract.mjs ~/Desktop/model/c10_003_00.glb model.glb
//
// and for the VF-25 and the weapons it brings (from the c19_002_03 folder):
//   node packages/kitbash/scripts/extract.mjs <folder>/c19_002_03.glb vf25.glb
//   node packages/kitbash/scripts/extract.mjs <folder>/w002.glb vf25-gunpod.glb
//   node packages/kitbash/scripts/extract.mjs <folder>/w006.glb vf25-missiles-l.glb
//   node packages/kitbash/scripts/extract.mjs <folder>/w007.glb vf25-missiles-r.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const source = process.argv[2];
const target = process.argv[3] ?? 'model.glb';
if (!source) throw new Error('Pass the path of the unit .glb, and the name to write in public/');
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(source);
for (const animation of doc.getRoot().listAnimations()) {
  for (const sampler of animation.listSamplers()) {
    sampler.getInput()?.dispose();
    sampler.getOutput()?.dispose();
  }
  animation.dispose();
}
for (const texture of doc.getRoot().listTextures()) texture.dispose();
await doc.transform(
  prune(),
  dedup(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(new URL(`../public/${target}`, import.meta.url).pathname, doc);
console.log(`wrote public/${target}`);
