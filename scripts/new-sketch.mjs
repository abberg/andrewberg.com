// Starts a new WebGPU sketch from templates/webgpu-sketch: npm run new-sketch my-sketch "My sketch"
import { cp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { root, sketches } from './lib.mjs';
const [id, title = id?.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase())] = process.argv.slice(2);
if (!/^[a-z0-9][a-z0-9_-]*$/.test(id ?? '')) throw new Error('Usage: npm run new-sketch my-sketch "My sketch" (lowercase letters, digits, - and _)');
const directory = resolve(root, 'packages', id);
if (await stat(directory).catch(() => null)) throw new Error(`packages/${id} already exists`);
// The next number in the gallery, and the next free pair of ports.
const order = Math.max(0, ...(await sketches()).map(item => item.order ?? 0)) + 1;
let port = 5200;
for (const name of await readdir(resolve(root, 'packages'))) {
  const config = await readFile(resolve(root, 'packages', name, 'vite.config.ts'), 'utf8').catch(() => '');
  for (const [, used] of config.matchAll(/port: (\d+)/g)) port = Math.max(port, Number(used) + 1);
}
await cp(resolve(root, 'templates/webgpu-sketch'), directory, { recursive: true, filter: source => !/node_modules|dist$/.test(source) });
const edit = async (file, change) => writeFile(resolve(directory, file), change(await readFile(resolve(directory, file), 'utf8')));
await edit('package.json', text => text.replace('__ID__', id));
await edit('vite.config.ts', text => text.replace('__ID__', id).replace('__PORT__', port).replace('__PREVIEW_PORT__', port + 1));
await edit('index.html', text => text.replace('__TITLE__', () => title.replace(/&/g, '&amp;').replace(/</g, '&lt;')));
await edit('sketch.json', text => JSON.stringify({ ...JSON.parse(text), title, order }, null, 2) + '\n');
console.log(`Made packages/${id}: "${title}", number ${order}, on port ${port}.\nNext: npm install, then npm run dev --workspace=${id}`);
