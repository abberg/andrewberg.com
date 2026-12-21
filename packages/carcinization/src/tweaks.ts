// Only on the dev server, with ?tweak: a small panel to try out the painted ground. What's set is kept for the next
// visit, and can be copied to be made the default in backdrop.ts.
import { GROUND, type Ground } from './backdrop';

const KEPT = 'carcinization-ground';
const STYLE = `
  #tweaks { position: fixed; top: calc(16px + env(safe-area-inset-top)); right: 16px; width: 248px; max-width: calc(100vw - 32px); box-sizing: border-box; padding: 4px 16px; font: 500 13px/1.3 system-ui, sans-serif; color: #14161c; background: #efe8d8; border: 2.5px solid #14161c; border-radius: 14px; }
  #tweaks summary { min-height: 36px; display: flex; align-items: center; justify-content: space-between; font-weight: 600; cursor: pointer; list-style: none; }
  #tweaks summary::-webkit-details-marker { display: none; }
  #tweaks summary::after { content: '+'; font-size: 18px; }
  #tweaks[open] summary::after { content: '–'; }
  #tweaks label { display: grid; grid-template-columns: 1fr auto; align-items: center; row-gap: 4px; margin: 4px 0 12px; }
  #tweaks .value { font-variant-numeric: tabular-nums; }
  #tweaks input[type=range] { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: #b5402a; }
  #tweaks .shade { display: flex; align-items: center; gap: 8px; }
  #tweaks input[type=color] { width: 44px; height: 28px; padding: 0; border: 1.5px solid #14161c; border-radius: 6px; background: none; cursor: pointer; }
  #tweaks .last { display: flex; gap: 8px; margin: 4px 0 12px; }
  #tweaks button { flex: 1; min-height: 36px; font: inherit; font-weight: 600; color: inherit; background: none; border: 1.5px solid #14161c; border-radius: 8px; cursor: pointer; }
  #tweaks button:hover { background: #fffaf0; }
  #tweaks :focus-visible { outline: 2.5px solid #b5402a; outline-offset: 2px; }`;

/** The panel's settings from last time, if there are any. */
export function kept(): Ground {
  try { return { ...GROUND, ...JSON.parse(localStorage.getItem(KEPT) ?? '{}') }; } catch { return { ...GROUND }; }
}

export function tweaks(set: (to: Ground) => void) {
  const now = kept(), panel = document.createElement('details'), style = document.createElement('style'), shows: (() => void)[] = [];
  style.textContent = STYLE;
  document.head.append(style);
  panel.id = 'tweaks';
  panel.open = true;
  panel.innerHTML = '<summary>Background</summary>';
  let asked = 0;
  // A drag sends many changes, but one painting a frame is enough.
  const changed = () => { localStorage.setItem(KEPT, JSON.stringify(now)); cancelAnimationFrame(asked); asked = requestAnimationFrame(() => set(now)); };
  const row = (name: string, type: 'color' | 'range') => {
    const label = document.createElement('label'), text = document.createElement('span'), value = document.createElement('span'), input = document.createElement('input');
    text.textContent = name;
    input.type = type;
    value.className = 'value';
    label.append(text);
    if (type === 'color') { const side = document.createElement('span'); side.className = 'shade'; side.append(value, input); label.append(side); } else label.append(value, input);
    panel.append(label);
    return { value, input };
  };
  const shade = (name: string, key: 'ground' | 'strokes') => {
    const { value, input } = row(name, 'color');
    shows.push(() => { input.value = value.textContent = now[key]; });
    input.oninput = () => { now[key] = value.textContent = input.value; changed(); };
  };
  const slide = (name: string, key: 'opacity' | 'size' | 'density' | 'turn', min: number, max: number, unit = '%') => {
    const { value, input } = row(name, 'range'), per = unit === '%' ? 100 : 1;
    Object.assign(input, { min: `${min}`, max: `${max}`, step: '1' });
    const say = () => { value.textContent = `${input.value}${unit}`; };
    shows.push(() => { input.value = `${Math.round(now[key] * per)}`; say(); });
    input.oninput = () => { now[key] = Number(input.value) / per; say(); changed(); };
  };
  shade('Background color', 'ground');
  shade('Stroke color', 'strokes');
  slide('Stroke opacity', 'opacity', 0, 100);
  slide('Stroke size', 'size', 25, 400);
  slide('Stroke density', 'density', 0, 100);
  slide('Random rotation', 'turn', 0, 90, '°');
  const last = document.createElement('div'), copy = document.createElement('button'), reset = document.createElement('button');
  last.className = 'last';
  copy.type = reset.type = 'button';
  copy.textContent = 'Copy settings';
  reset.textContent = 'Reset';
  copy.onclick = async () => {
    const text = `Background ${now.ground}, strokes ${now.strokes}, opacity ${Math.round(now.opacity * 100)}%, size ${Math.round(now.size * 100)}%, density ${Math.round(now.density * 100)}%, rotation ${Math.round(now.turn)}°`;
    try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy settings'; }, 1500); } catch { prompt('Copy these settings:', text); }
  };
  reset.onclick = () => { Object.assign(now, GROUND); shows.forEach((show) => show()); changed(); };
  last.append(copy, reset);
  panel.append(last);
  shows.forEach((show) => show());
  document.body.append(panel);
}
