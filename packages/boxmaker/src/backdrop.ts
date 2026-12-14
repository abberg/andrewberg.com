import * as THREE from 'three/webgpu';

// The papered back of the box, after the way Joseph Cornell lined his: a night sky with a big worn
// moon, strips of old printed tables down the side, and in the narrow compartment a star chart.
// Drawn here from scratch, on a canvas. The other designs are a star map, and plain ruled paper.
// split is where the box's partition stands (0 to 1 across).
export const DESIGNS = { 'Moon chart': 'moon', 'Star map': 'stars', 'Plain paper': 'paper' } as const;
export type Design = (typeof DESIGNS)[keyof typeof DESIGNS];

export function backdrop(width: number, height: number, split: number, design: Design) {
  const W = 1536, H = Math.round((W * height) / width), c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  // Its own random stream, so the scene's stays as it was and the paper is always the same.
  let s = 1942;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const range = (a: number, b: number) => a + rand() * (b - a);
  const blot = (x: number, y: number, r: number, color: string, a: number) => {
    const f = g.createRadialGradient(x, y, 0, x, y, r);
    f.addColorStop(0, color); f.addColorStop(1, color + '00');
    g.globalAlpha = a; g.fillStyle = f;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
    g.globalAlpha = 1;
  };
  const ring = (x: number, y: number, r: number, from = 0, to = Math.PI * 2) => { g.beginPath(); g.arc(x, y, r, from, to); g.stroke(); };

  // A piece of old paper with a torn edge, browned and foxed; inside draws what's printed on it.
  const paper = (x: number, y: number, w: number, h: number, tone: string, inside: () => void) => {
    g.save();
    g.beginPath();
    const edge = (x0: number, y0: number, x1: number, y1: number) => {
      for (let i = 0; i <= 40; i++) g.lineTo(x0 + ((x1 - x0) * i) / 40 + range(-3, 3), y0 + ((y1 - y0) * i) / 40 + range(-3, 3));
    };
    edge(x, y, x + w, y); edge(x + w, y, x + w, y + h); edge(x + w, y + h, x, y + h); edge(x, y + h, x, y);
    g.closePath();
    g.shadowColor = '#000000aa'; g.shadowBlur = 14; g.shadowOffsetY = 3;
    g.fillStyle = tone; g.fill();
    g.shadowColor = 'transparent';
    g.clip();
    inside();
    for (let i = 0; i < 26; i++) blot(range(x, x + w), range(y, y + h), range(20, 150), rand() < 0.6 ? '#a9783c' : '#6f4a24', range(0.06, 0.2));
    for (let i = 0; i < 90; i++) blot(range(x, x + w), range(y, y + h), range(2, 7), '#6b3f1c', range(0.15, 0.5));
    g.restore();
  };

  // Night, unevenly painted.
  g.fillStyle = '#1d2a3d'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 160; i++) blot(range(0, W), range(0, H), range(60, 260), rand() < 0.5 ? '#3a5474' : '#0d121c', range(0.1, 0.3));
  for (let i = 0; i < 420; i++) {
    g.globalAlpha = range(0.3, 1); g.fillStyle = '#efe6cf';
    g.beginPath(); g.arc(range(0, W), range(0, H), rand() < 0.06 ? range(3, 5) : range(0.8, 2.2), 0, 7); g.fill();
  }
  g.globalAlpha = 1;

  // The moon, with orbits ruled round it.
  const strip = W * 0.14, sx = split * W, slip = W * 0.04;
  const moon = () => {
    const mx = (strip + sx - slip) / 2, my = H * 0.5, mr = Math.min(H * 0.37, (sx - slip - strip) * 0.47);
    g.strokeStyle = '#e0cd9c'; g.lineWidth = 2.5; g.globalAlpha = 0.7;
    for (const k of [1.1, 1.24, 1.42]) ring(mx, my, mr * k);
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2, r0 = mr * 1.1, r1 = mr * (i % 6 ? 1.13 : 1.18);
      g.beginPath(); g.moveTo(mx + Math.cos(a) * r0, my + Math.sin(a) * r0); g.lineTo(mx + Math.cos(a) * r1, my + Math.sin(a) * r1); g.stroke();
    }
    g.globalAlpha = 1;
    // Its face: ochre worn through to blue-grey, from layered noise.
    const grid = Float32Array.from({ length: 64 * 64 }, rand);
    const noise = (x: number, y: number) => {
      const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
      const q = (m: number, n: number) => grid[(m & 63) + (n & 63) * 64];
      return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b;
    };
    const fbm = (x: number, y: number) => { let t = 0, k = 0.5; for (let o = 0; o < 6; o++, k /= 2, x = x * 2.03 + 11, y = y * 2.03 + 7) t += k * noise(x, y); return t; };
    const n = Math.ceil(mr * 2), face = document.createElement('canvas');
    face.width = face.height = n;
    const f = face.getContext('2d')!, px = f.createImageData(n, n);
    const pale = [240, 212, 152], ochre = [205, 152, 80], sea = [176, 164, 138], deep = [116, 108, 92];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const u = (x / n) * 2 - 1, v = (y / n) * 2 - 1, d = Math.hypot(u, v);
      if (d > 1) continue;
      const w = fbm(u * 2 + 20, v * 2 + 5), big = fbm(u * 2.1 + w * 1.6 + 3, v * 2.1 + w * 1.6 + 31), fine = fbm(u * 11 + 40, v * 11 + 9);
      const m = THREE.MathUtils.smoothstep(big + (fine - 0.5) * 0.45 + u * 0.03 + v * 0.06, 0.46, 0.66);
      const k = THREE.MathUtils.clamp((fine - 0.3) * 2.4, 0, 1), limb = 1 - 0.45 * d ** 6, i = (x + y * n) * 4;
      for (let c = 0; c < 3; c++) px.data[i + c] = ((ochre[c] + (pale[c] - ochre[c]) * k) * (1 - m) + (deep[c] + (sea[c] - deep[c]) * k) * m) * limb;
      px.data[i + 3] = 255 * Math.min(1, (1 - d) * mr * 0.7);
    }
    f.putImageData(px, 0, 0);
    g.drawImage(face, mx - mr, my - mr, mr * 2, mr * 2);
    for (let i = 0; i < 40; i++) { // craters
      const a = range(0, 6.3), d = mr * Math.sqrt(rand()) * 0.9, x = mx + Math.cos(a) * d, y = my + Math.sin(a) * d, r = range(4, 18);
      g.globalAlpha = 0.4; g.lineWidth = 2;
      g.strokeStyle = '#fbe9bd'; ring(x, y, r, 0.6, 3.6); g.strokeStyle = '#4a3419'; ring(x, y, r, 3.7, 6.7);
    }
    g.globalAlpha = 1;
  };

  // A map of the night sky across the whole back, with made-up constellations.
  const starMap = () => {
    const cx = W * 0.5, cy = H * 0.5;
    g.strokeStyle = '#cdb98a'; g.fillStyle = '#f4e6bd'; g.lineWidth = 2; g.globalAlpha = 0.45;
    for (let k = 1; k < 8; k++) ring(cx, cy, k * H * 0.14);
    for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * H * 0.14, cy + Math.sin(a) * H * 0.14); g.lineTo(cx + Math.cos(a) * W, cy + Math.sin(a) * W); g.stroke(); }
    g.lineWidth = 3; g.beginPath(); g.ellipse(cx + W * 0.04, cy + H * 0.05, W * 0.4, H * 0.3, -0.3, 0, 7); g.stroke();
    for (let n = 0; n < 15; n++) {
      let x = W * (0.1 + 0.2 * (n % 5)) + range(-50, 50), y = H * (0.2 + 0.3 * Math.floor(n / 5)) + range(-50, 50), dir = range(0, 6.3);
      for (let k = 0; k < 6; k++) {
        g.globalAlpha = 1; g.beginPath(); g.arc(x, y, range(4, 9), 0, 7); g.fill();
        if (k === 5) break;
        dir += range(-1.2, 1.2);
        const d = range(45, 95), nx = x + Math.cos(dir) * d, ny = y + Math.sin(dir) * d;
        g.globalAlpha = 0.75; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
        x = nx; y = ny;
      }
    }
    g.globalAlpha = 1;
  };

  // Printed tables down the left, and a narrower strip against the partition.
  const table = (x: number, w: number, cols: number) => {
    g.fillStyle = '#33281c'; g.strokeStyle = '#33281c'; g.lineWidth = 1.5; g.textAlign = 'center';
    const cw = (w - 24) / cols;
    for (let k = 0; k <= cols; k++) { g.beginPath(); g.moveTo(x + 12 + k * cw, 34); g.lineTo(x + 12 + k * cw, H - 30); g.stroke(); }
    for (const y of [34, 84, H - 30]) { g.beginPath(); g.moveTo(x + 12, y); g.lineTo(x + w - 12, y); g.stroke(); }
    g.font = '17px Georgia, serif';
    for (let y = 108, row = 1; y < H - 40; y += 23, row++) for (let k = 0; k < cols; k++)
      g.fillText(k === 0 ? String(row) : `${Math.floor(range(0, 24))} ${String(Math.floor(range(0, 60))).padStart(2, '0')}`, x + 12 + (k + 0.5) * cw, y);
    g.font = 'italic 22px Georgia, serif';
    ['☽', 'h m', 'h m'].slice(0, cols).forEach((t, k) => g.fillText(t, x + 12 + (k + 0.5) * cw, 67));
  };
  if (design === 'stars') starMap();
  else if (design === 'paper') {
    paper(-20, -20, W + 40, H + 40, '#e6d8b3', () => {
      g.strokeStyle = '#5b7f93'; g.lineWidth = 1.5; g.globalAlpha = 0.5;
      for (let x = 0; x < W; x += 38) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
      for (let y = 0; y < H; y += 38) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      g.strokeStyle = '#a5483a'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(114, 0); g.lineTo(114, H); g.stroke();
      g.globalAlpha = 1;
    });
  } else {
    moon();
    paper(-10, -10, strip + 10, H + 20, '#e6d8b3', () => table(0, strip, 3));
    paper(sx - slip, -10, slip * 2, H + 20, '#dccb9f', () => table(sx - slip, slip, 1));
    // The star chart, in the narrow compartment.
    const rx = sx + W * 0.012;
    paper(rx, -10, W - rx + 10, H + 20, '#e6d8b3', () => {
      const cx = (rx + W) / 2, cy = H * 0.4, r = (W - rx) * 0.43;
      g.strokeStyle = '#2f4a63'; g.fillStyle = '#2f4a63';
      g.globalAlpha = 0.22; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); g.globalAlpha = 0.85;
      g.lineWidth = 4; ring(cx, cy, r); g.lineWidth = 1.5; ring(cx, cy, r * 1.05);
      for (const k of [0.25, 0.5, 0.75]) ring(cx, cy, r * k);
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); g.stroke(); }
      g.lineWidth = 2.5; ring(cx + r * 0.2, cy - r * 0.1, r * 0.62);
      for (let n = 0; n < 7; n++) { // made-up constellations
        let a = range(0, 6.3), d = r * range(0.25, 0.8), x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
        for (let k = 0; k < 5; k++) {
          g.beginPath(); g.arc(x, y, range(3, 7), 0, 7); g.fill();
          const nx = x + range(-60, 60), ny = y + range(-60, 60);
          if (Math.hypot(nx - cx, ny - cy) > r * 0.94) break;
          g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
          x = nx; y = ny;
        }
      }
      // The moon's phases in a row beneath: crescent, half, full, half, crescent.
      for (let k = 0; k < 5; k++) {
        const x = cx + (k - 2) * r * 0.42, y = H * 0.79, q = r * 0.15, left = k > 2;
        g.fillStyle = '#26323f'; g.beginPath(); g.arc(x, y, q, 0, 7); g.fill();
        g.fillStyle = '#f2e2b6'; g.beginPath();
        if (k === 2) g.arc(x, y, q * 0.9, 0, 7);
        else {
          g.arc(x, y, q * 0.9, -Math.PI / 2, Math.PI / 2, left);
          g.ellipse(x, y, q * (k % 4 ? 0.01 : 0.6), q * 0.9, 0, Math.PI / 2, -Math.PI / 2, !left);
        }
        g.fill();
      }
      g.globalAlpha = 1;
    });
  }

  // Age over everything: grime in the corners, and a few scratches.
  const dark = g.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.62);
  dark.addColorStop(0, '#00000000'); dark.addColorStop(1, '#0d070370');
  g.fillStyle = dark; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#f0e2bd'; g.lineWidth = 1;
  for (let i = 0; i < 30; i++) { g.globalAlpha = range(0.08, 0.25); const x = range(0, W), y = range(0, H); g.beginPath(); g.moveTo(x, y); g.lineTo(x + range(-30, 30), y + range(20, 120)); g.stroke(); }
  g.globalAlpha = 1;

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}
