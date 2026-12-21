// The stencils the marks are cut from, drawn once on one sheet: four to a row, in the order of GLYPHS.
import * as THREE from 'three/webgpu';
import { GLYPHS, SHEET, WIDE } from './details';

// Drawn in a box as tall as 1 and as wide as the glyph. Every line breaks where a real stencil needs a bridge.
const LINES: Record<string, number[][]> = {
  0: [[0.1, 0.44, 0.1, 0.2, 0.2, 0.1, 0.42, 0.1, 0.52, 0.2, 0.52, 0.44], [0.1, 0.56, 0.1, 0.8, 0.2, 0.9, 0.42, 0.9, 0.52, 0.8, 0.52, 0.56]],
  1: [[0.16, 0.24, 0.32, 0.1, 0.32, 0.9]],
  2: [[0.1, 0.26, 0.1, 0.2, 0.2, 0.1, 0.42, 0.1, 0.52, 0.2, 0.52, 0.38, 0.36, 0.55], [0.28, 0.63, 0.1, 0.82, 0.1, 0.9, 0.54, 0.9]],
  3: [[0.1, 0.1, 0.52, 0.1, 0.52, 0.4, 0.44, 0.48, 0.24, 0.48], [0.52, 0.58, 0.52, 0.8, 0.42, 0.9, 0.1, 0.9]],
  4: [[0.12, 0.08, 0.12, 0.58, 0.34, 0.58], [0.46, 0.08, 0.46, 0.92]],
  5: [[0.52, 0.1, 0.12, 0.1, 0.12, 0.44, 0.26, 0.44], [0.36, 0.44, 0.42, 0.44, 0.52, 0.54, 0.52, 0.8, 0.42, 0.9, 0.1, 0.9]],
  6: [[0.5, 0.1, 0.2, 0.1, 0.1, 0.2, 0.1, 0.8, 0.2, 0.9, 0.3, 0.9], [0.4, 0.9, 0.42, 0.9, 0.52, 0.8, 0.52, 0.56, 0.42, 0.46, 0.22, 0.46]],
  7: [[0.08, 0.1, 0.52, 0.1, 0.52, 0.22, 0.4, 0.46], [0.36, 0.56, 0.24, 0.92]],
  8: [[0.24, 0.48, 0.1, 0.4, 0.1, 0.2, 0.2, 0.1, 0.42, 0.1, 0.52, 0.2, 0.52, 0.4, 0.38, 0.48], [0.22, 0.54, 0.1, 0.64, 0.1, 0.8, 0.2, 0.9, 0.42, 0.9, 0.52, 0.8, 0.52, 0.64, 0.4, 0.54]],
  9: [[0.12, 0.9, 0.42, 0.9, 0.52, 0.8, 0.52, 0.2, 0.42, 0.1, 0.32, 0.1], [0.22, 0.1, 0.2, 0.1, 0.1, 0.2, 0.1, 0.44, 0.2, 0.54, 0.4, 0.54]],
};
export function stencils() {
  const S = 384, c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = S * SHEET[0]; c.height = S * SHEET[1];
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = g.fillStyle = '#f00'; // red is ink, which wears; white is a hole, which doesn't
  [...GLYPHS].forEach((glyph, i) => {
    g.setTransform(S / WIDE[glyph], 0, 0, S, (i % SHEET[0]) * S, Math.floor(i / SHEET[0]) * S);
    g.lineWidth = 0.19;
    g.lineJoin = 'miter';
    for (const l of LINES[glyph] ?? []) { g.beginPath(); for (let k = 0; k < l.length; k += 2) g.lineTo(l[k], l[k + 1]); g.stroke(); }
    if (glyph === '^') { g.beginPath(); g.moveTo(0.55, 0.06); g.lineTo(1.04, 0.92); g.lineTo(0.06, 0.92); g.fill(); g.fillStyle = '#000'; g.fillRect(0.5, 0.36, 0.1, 0.28); g.fillRect(0.5, 0.71, 0.1, 0.1); g.fillStyle = '#f00'; }
    // Print too small to read is only ever bars.
    if (glyph === '=') for (const [y, w] of [[0.1, 1.2], [0.42, 1.36], [0.74, 0.8]]) g.fillRect(0.06, y, w, 0.17);
    if (glyph === '-') { g.fillRect(0.06, 0.1, 0.5, 0.8); g.fillRect(0.68, 0.1, 0.74, 0.3); g.fillRect(0.68, 0.6, 0.5, 0.3); }
    if (glyph === 'o') { g.fillStyle = '#fff'; g.beginPath(); g.arc(0.5, 0.5, 0.45, 0, 7); g.fill(); g.fillStyle = '#f00'; }
    // Red ink is the blue channel as well: a band all the way across, and broad stripes leaning forward.
    if (glyph === '#') { g.fillStyle = '#f0f'; g.fillRect(0, 0, 2.2, 1); g.fillStyle = '#f00'; }
    if (glyph === '/') { g.fillStyle = '#f0f'; for (let x = -0.6; x < 3.2; x += 0.75) { g.beginPath(); g.moveTo(x, 1); g.lineTo(x + 0.4, 1); g.lineTo(x + 0.8, 0); g.lineTo(x + 0.4, 0); g.fill(); } g.fillStyle = '#f00'; }
    if (glyph === ':') { g.fillRect(0.08, 0.05, 0.34, 0.34); g.fillRect(0.08, 0.6, 0.34, 0.34); }
  });
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 8;
  return t;
}
