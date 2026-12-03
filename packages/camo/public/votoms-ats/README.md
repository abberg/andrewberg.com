# Votoms Armored Troopers — three.js bundle

Six mechs extracted from the PS2 game, with skeletons and animation clips.

- `models/<id>.glb` — skinned glTF, textures embedded. Units are metres, Y up. IDs: 000_0, 016_0, 017_0, 020_0, 024_0, 043_0.
- `anims/<clip>.json` — animation clips (30 fps). They are **not** inside the GLBs; build them at runtime with the loader.
- `manifest.json` — per model: file, parts, bone count, size, and the list of clips that fit its skeleton.
- `votoms-at.js` — ES module loader. Needs `three` and `three/addons/` resolvable (importmap or bundler).

```js
import { loadAT } from './votoms-ats/votoms-at.js';

const at = await loadAT('000_0');
scene.add(at.scene);
console.log(at.clipNames);              // clips available for this mech
await at.play('A000_00A', { loop: true, fade: 0.2 });

// in the render loop
at.mixer.update(clock.getDelta());
```

`at.bones` maps game bone names (e.g. `AT_Bip`, `AT_R_Hand`, weapon mounts `W0`/`W2`/`W3`/`W4`) to `THREE.Bone`s.
Each mesh part (`a000`, `hand_r`, …) is a named node you can hide with `.visible = false`.

Notes: clip names are the game's internal IDs. Clip sets differ per mech (000_0 and 024_0 have ~150; the others 7–14).
Fingers are not animated. With a bundler, keep `models/`, `anims/` and `manifest.json` next to `votoms-at.js`
as static assets, or pass `{ base: new URL('/assets/votoms-ats/', location.href) }` to `loadAT`.
