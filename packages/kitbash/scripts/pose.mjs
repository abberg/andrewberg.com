// Takes one pose out of the unit's animations, for the sketch's easter egg:
// each bone's translation, rotation and scale at the clip's first frame, by
// bone name, as a small JSON file.
//
// For the Hi-Nu Gundam's still pose o010 (from the c03_002_00 folder):
//   node packages/kitbash/scripts/pose.mjs <folder>/c03_002_00.glb o010 hinu-o010.json
import { writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const [source, clip = 'o010', target = `hinu-${clip}.json`] = process.argv.slice(2);
if (!source) throw new Error('Pass the path of the unit .glb, the clip name and the name to write in public/');
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(source);
const animation = doc.getRoot().listAnimations().find(a => a.getName().endsWith(`/${clip}`) || a.getName() === clip);
if (!animation) throw new Error(`No clip ${clip}`);
const pose = {};
const round = v => Math.round(v * 1e5) / 1e5;
for (const channel of animation.listChannels()) {
  const node = channel.getTargetNode(), path = channel.getTargetPath();
  if (!node || !['translation', 'rotation', 'scale'].includes(path)) continue;
  const output = channel.getSampler().getOutput();
  (pose[node.getName()] ??= {})[path] = output.getElement(0, []).map(round);
}
await writeFile(new URL(`../public/${target}`, import.meta.url).pathname, JSON.stringify(pose));
console.log(`wrote public/${target}: ${Object.keys(pose).length} bones`);
