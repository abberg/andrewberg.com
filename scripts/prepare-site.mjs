import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sketches, root, sitePublic, buildSketch } from './lib.mjs';
// Umami Cloud analytics, counted on andrewberg.com and www.andrewberg.com only. The site layout carries the same tag; the thumbnail capture builds sketches without it.
const analytics = '<script defer src="https://cloud.umami.is/script.js" data-website-id="be3df51d-7ca9-434d-871f-c770156324b4" data-domains="andrewberg.com,www.andrewberg.com"></script>';
async function addAnalytics(id) {
  const file = resolve(sitePublic, 'sketches', id, 'index.html');
  const html = await readFile(file, 'utf8');
  if (html.includes('cloud.umami.is')) return;
  if (!html.includes('</head>')) throw new Error(`No </head> in ${file}`);
  await writeFile(file, html.replace('</head>', `  ${analytics}\n  </head>`));
}
const items = await sketches();
await rm(resolve(sitePublic, 'sketches'), { recursive: true, force: true });
for (const item of items) {
  await buildSketch(item);
  await addAnalytics(item.id);
  // A sketch with "listed": false is built and served but stays out of the gallery, so it needs no thumbnail.
  if (item.listed === false) continue;
  try { await access(resolve(sitePublic, 'thumbnails', `${item.id}.png`)); }
  catch { throw new Error(`Missing thumbnail for ${item.id}: run npm run thumbnails ${item.id} and commit it`); }
}
const data = items.filter(item => item.listed !== false).map(({ directory, thumbnail, ...item }) => ({ ...item, href: `/sketches/${item.id}/`, image: `/thumbnails/${item.id}.png` }));
await mkdir(resolve(root, 'apps/site/src/data'), { recursive: true });
await writeFile(resolve(root, 'apps/site/src/data/sketches.json'), JSON.stringify(data, null, 2) + '\n');
