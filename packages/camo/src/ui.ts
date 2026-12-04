// The pattern pane: a card on the left with the selected mech's pattern settings. It takes
// the same calls as a lil-gui folder (add, name, onChange, setValue, updateDisplay), so the
// settings are declared the same way: a number with a range is a slider, a list of
// options is a menu and a function is a button.

// Field-manual look: off-white paper, black rules and hard shadows, condensed bold
// gothic titles, bold gothic labels and monospaced text and figures.
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/noto-sans-jp/700.css';

const css = `
.pane { --ink: #1b1b19; --paper: #efece3; --grey: #a9a69c; --mute: #4a4943;
  position: fixed; top: 24px; left: 24px; width: 280px; padding: 18px 18px 16px; box-sizing: border-box;
  max-height: calc(100% - 52px); overflow-y: auto;
  font: 12px/1.45 'IBM Plex Mono', ui-monospace, monospace; color: var(--ink);
  background: var(--paper); border: 2px solid var(--ink); box-shadow: 2px 2px 0 var(--ink);
  user-select: none; -webkit-user-select: none;
  opacity: 0; transform: translateX(-12px); pointer-events: none; transition: opacity 0.25s ease, transform 0.25s ease; z-index: 10; }
.pane.shown { opacity: 1; transform: none; pointer-events: auto; }
.pane h2 { margin: 0; padding-bottom: 6px; border-bottom: 2px solid var(--ink);
  font: 700 34px/0.95 'Barlow Condensed', 'Arial Narrow', sans-serif; text-transform: uppercase; letter-spacing: 0.01em; }
.pane .about { margin: 10px 0 14px; color: var(--mute); font-size: 11px; }
.pane .swatch { display: block; width: 100%; aspect-ratio: 1; margin: 0 0 16px; box-sizing: border-box; border: 2px solid var(--ink); background: var(--grey); }
.pane label { display: block; margin: 0 0 12px; }
.pane .row { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 5px;
  font: 700 12px/1 'Barlow', 'Helvetica Neue', sans-serif; text-transform: uppercase; letter-spacing: 0.06em; }
.pane .value { font: 12px/1 'IBM Plex Mono', ui-monospace, monospace; letter-spacing: 0; font-variant-numeric: tabular-nums; }
.pane input[type=range] { -webkit-appearance: none; appearance: none; display: block; width: 100%; height: 20px; margin: 0; background: none; cursor: pointer;
  --fill: 50%; }
.pane input[type=range]::-webkit-slider-runnable-track { height: 6px;
  background: linear-gradient(to right, var(--ink) var(--fill), var(--grey) var(--fill)); }
.pane input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 10px; height: 18px; margin-top: -6px; border-radius: 0;
  background: var(--ink); border: 2px solid var(--paper); }
.pane input[type=range]:focus-visible { outline: none; }
.pane input[type=range]:focus-visible::-webkit-slider-thumb { outline: 2px solid var(--ink); outline-offset: 1px; }
.pane select { width: 100%; padding: 6px 28px 6px 8px; font: 12px 'IBM Plex Mono', ui-monospace, monospace; color: var(--ink);
  border: 2px solid var(--ink); border-radius: 0; -webkit-appearance: none; appearance: none; cursor: pointer;
  background: var(--paper) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0h10L5 6z' fill='%231b1b19'/%3E%3C/svg%3E") no-repeat right 10px center; }
/* No browser-blue focus ring. Chrome counts a click on a menu as keyboard focus, so a menu
   shows focus by darkening its paper instead; the button gets an ink ring from the keyboard. */
.pane select:focus, .pane button:focus { outline: none; }
.pane select:focus { background-color: #e1ddd1; }
.pane button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.pane .buttons { display: flex; gap: 10px; margin-top: 6px; }
.pane button { flex: 1; padding: 8px 12px; font: 700 13px/1 'Barlow', 'Helvetica Neue', sans-serif; text-transform: uppercase; letter-spacing: 0.08em;
  color: var(--paper); background: var(--ink); border: 2px solid var(--ink); border-radius: 3px; box-shadow: 3px 3px 0 var(--grey); cursor: pointer; }
.pane button:hover { background: #33332f; }
.pane button:active { transform: translate(2px, 2px); box-shadow: 1px 1px 0 var(--grey); }
.bar { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); display: flex; align-items: stretch; gap: 10px; z-index: 10; }
.hint { display: flex; align-items: center; padding: 6px 12px; white-space: nowrap;
  font: 11px 'IBM Plex Mono', ui-monospace, monospace; text-transform: uppercase; letter-spacing: 0.04em; color: #1b1b19;
  background: #efece3; border: 2px solid #1b1b19; box-shadow: 2px 2px 0 #1b1b19; pointer-events: none; transition: opacity 0.3s; }
.bar button { display: none; align-items: center; gap: 8px; padding: 6px 12px; cursor: pointer;
  font: 700 13px/1 'Barlow', 'Helvetica Neue', sans-serif; text-transform: uppercase; letter-spacing: 0.08em; color: #1b1b19;
  background: #efece3; border: 2px solid #1b1b19; border-radius: 3px; box-shadow: 2px 2px 0 #1b1b19; }
.bar.nav { left: calc(50% + 148px); } /* under the selected mech, which sits right of the pane */
.bar.nav button { display: flex; }
.bar button:hover { background: #fff; }
.bar button:active { transform: translate(2px, 2px); box-shadow: none; }
.bar button:focus { outline: none; }
.bar button:focus-visible { outline: 2px solid #1b1b19; outline-offset: 2px; }
.bar svg { width: 14px; height: 10px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: square; }
.bar svg.grid { fill: currentColor; stroke: none; } /* ALL: the grid of six it goes back to */
.tag { position: fixed; left: 0; top: 0; z-index: 5; pointer-events: none; color: #1b1b19; white-space: nowrap;
  display: grid; justify-items: center; transition: opacity 0.3s; will-change: transform; transform-origin: 0 0; }
.tag .lines { display: contents; }
.tag .no { order: 1; padding: 1px 5px; font: 10px/1.3 'IBM Plex Mono', ui-monospace, monospace; letter-spacing: 0.06em; color: #efece3; background: #1b1b19; }
.tag .name { order: 2; margin-top: 3px; font: 700 22px/0.9 'Barlow Condensed', 'Arial Narrow', sans-serif; text-transform: uppercase; letter-spacing: 0.02em; }
.tag .kana { order: 3; margin-top: 2px; font: 700 11px/1.2 'Noto Sans JP', 'Hiragino Kaku Gothic ProN', sans-serif; letter-spacing: 0.08em; }
.tag .aka { order: 3; display: none; }
/* The selected mech's treatment: big, beside it, the katakana running down the left. The three
   lines are trimmed to their ink (text-box) so the gaps between them are exactly even. */
.tag.big { display: flex; align-items: flex-start; gap: 14px; }
.tag.big .lines { display: grid; justify-items: start; row-gap: 12px; }
.tag.big .no { margin: 0; font-size: 13px; line-height: 1; padding: 4px 8px; }
.tag.big .name { margin: 0; width: min-content; white-space: normal; font-size: clamp(34px, 4.6vw, 84px); line-height: 0.88;
  text-box: trim-both cap alphabetic; }
.tag.big .aka { display: block; margin: 0; font: 12px/1 'IBM Plex Mono', ui-monospace, monospace; letter-spacing: 0.04em; text-box: trim-both cap alphabetic; }
.tag.big .kana { order: 0; margin: 0; writing-mode: vertical-rl; font-size: clamp(18px, 2vw, 30px); line-height: 1; letter-spacing: 0.12em;
  padding: 0 10px 0 0; border-right: 2px solid #1b1b19; }
.tag.gone { opacity: 0; }
/* Upright phones: the pane is a sheet along the bottom, folded to its title until opened, with
   PREV, ALL and NEXT riding on top of it and the mech's label across the top of the screen. */
.pane .more, .bar .back, .bar.nav .back { display: none; }
body.phone .pane { top: auto; left: 0; right: 0; bottom: 0; width: auto; padding: 0 16px calc(16px + env(safe-area-inset-bottom));
  max-height: calc(var(--peek, 56px) + env(safe-area-inset-bottom)); overflow: hidden; overscroll-behavior: contain; touch-action: pan-y;
  border-width: 2px 0 0; box-shadow: 0 -2px 0 rgba(27, 27, 25, 0.12);
  display: grid; grid-template-columns: 1fr 92px; column-gap: 14px; align-content: start;
  transform: translateY(16px); transition: opacity 0.25s ease, transform 0.25s ease, max-height 0.3s ease; }
body.phone .pane.shown { transform: none; }
body.phone .pane.open { max-height: 58dvh; overflow-y: auto; }
:is(body.phone, body.squat) .pane > * { grid-column: 1 / -1; }
:is(body.phone, body.squat) .pane .head { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 12px; height: 54px;
  margin: 0 -16px 0; padding: 0 16px; background: var(--paper); box-shadow: 0 -4px 0 var(--paper); cursor: pointer; touch-action: none; }
:is(body.phone, body.squat) .pane h2 { flex: 1; min-width: 0; padding: 0; border: 0; font-size: 26px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
:is(body.phone, body.squat) .pane .more { display: flex; align-items: center; gap: 8px; flex: none; padding: 7px 10px; box-shadow: none; border-radius: 3px;
  color: var(--ink); background: none; font-size: 12px; }
:is(body.phone, body.squat) .pane .more svg { width: 12px; height: 8px; fill: none; stroke: currentColor; stroke-width: 2; transition: transform 0.3s ease; }
:is(body.phone, body.squat) .pane.open .more svg { transform: rotate(180deg); }
:is(body.phone, body.squat) .pane.open .head { background: linear-gradient(var(--ink), var(--ink)) 16px 100% / calc(100% - 32px) 2px no-repeat var(--paper); }
:is(body.phone, body.squat) .pane .about { grid-column: 1; margin: 12px 0 14px; }
:is(body.phone, body.squat) .pane .swatch { grid-column: 2; margin: 12px 0 14px; }
:is(body.phone, body.squat) .pane label { margin-bottom: 14px; }
body.phone .bar.nav { left: 12px; right: 12px; bottom: calc(var(--sheet, 56px) + 12px); transform: none; justify-content: space-between; transition: bottom 0.3s ease; }
:is(body.phone, body.squat) .bar.nav .hint { display: none; }
:is(body.phone, body.squat) .bar.nav .back { display: flex; }
:is(body.phone, body.squat) .bar.nav button { min-height: 40px; padding: 0 14px; }
/* Phones on their side: the pane is a sheet down the right, folded to a strip with its title
   running down it until opened; the label goes top left, PREV, ALL and NEXT stack under it,
   and the mech is framed between them and the sheet. */
body.squat .pane { top: 0; bottom: 0; left: auto; right: 0; max-height: none; width: calc(52px + env(safe-area-inset-right));
  padding: 0 calc(16px + env(safe-area-inset-right)) 16px 16px; overflow: hidden; overscroll-behavior: contain; touch-action: pan-y;
  border-width: 0 0 0 2px; box-shadow: -2px 0 0 rgba(27, 27, 25, 0.12);
  display: grid; grid-template-columns: 1fr 80px; column-gap: 12px; align-content: start;
  transform: translateX(16px); transition: opacity 0.25s ease, transform 0.25s ease, width 0.3s ease; }
body.squat .pane.shown { transform: none; }
body.squat .pane.open { width: calc(min(42vw, 340px) + env(safe-area-inset-right)); overflow-y: auto; }
body.squat .pane .head { margin-right: calc(-16px - env(safe-area-inset-right)); padding-right: calc(16px + env(safe-area-inset-right)); }
body.squat .pane h2 { font-size: 24px; }
body.squat .pane .more { font-size: 0; gap: 0; padding: 8px; }
body.squat .pane .more svg { transform: rotate(-90deg); }
body.squat .pane.open .more svg { transform: rotate(90deg); }
body.squat .pane:not(.open) { grid-template-columns: 100%; }
body.squat .pane:not(.open) .head { flex-direction: column; justify-content: flex-start; height: 100dvh; padding-top: 12px; padding-bottom: 16px; box-sizing: border-box; }
body.squat .pane:not(.open) .more { order: -1; }
body.squat .pane:not(.open) h2 { flex: 1; min-height: 0; writing-mode: vertical-rl; }
body.squat .bar.nav { left: calc(16px + env(safe-area-inset-left)); right: auto; bottom: 12px; transform: none; flex-direction: column; gap: 8px; width: 104px; }
body.squat .bar.nav button { justify-content: center; min-height: 36px; }
body.phone .tag.big { display: grid; justify-items: start; row-gap: 7px; }
body.phone .tag.big .lines { display: contents; }
body.phone .tag.big .no { order: 1; }
body.phone .tag.big .name { order: 2; width: auto; white-space: nowrap; font-size: 44px; }
body.phone .tag.big .kana { order: 3; writing-mode: horizontal-tb; font-size: 14px; letter-spacing: 0.1em; padding: 0; border: 0; }
body.phone .tag.big .aka { order: 4; }
body[data-thumbnail] .pane, body[data-thumbnail] .bar, body[data-thumbnail] .tag { display: none !important; }
@media (prefers-reduced-motion: reduce) { .pane, body.phone .pane, body.squat .pane, body.phone .bar.nav { transition: none; } }
`;
document.head.append(Object.assign(document.createElement('style'), { textContent: css }));

type Obj = Record<string, any>;
export interface Control {
  name(label: string): Control;
  onChange(fn: (v: any) => void): Control;
  setValue(v: any): Control;
  updateDisplay(): Control;
}

// "dotSpacing" → "dot spacing"
const words = (key: string) => key.replace(/([A-Z])/g, ' $1').toLowerCase();
const decimals = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

export class Pane {
  readonly domElement = document.createElement('section');
  /** A square of the pattern, under the note; drawn by whoever owns the pane. */
  readonly swatch = document.createElement('canvas');
  private buttons: HTMLElement | null = null;

  constructor(title: string, about = '') {
    this.domElement.className = 'pane';
    this.domElement.setAttribute('aria-label', `${title} settings`);
    const h = document.createElement('h2');
    h.textContent = title;
    const p = document.createElement('p');
    p.className = 'about';
    p.textContent = about;
    this.swatch.className = 'swatch';
    this.swatch.width = this.swatch.height = 256;
    this.swatch.setAttribute('role', 'img');
    this.swatch.setAttribute('aria-label', `${title} swatch`);
    // The title's row: just the title on a desktop; on an upright phone, where the pane is a
    // sheet, also the handle that opens and folds it (a tap, or a swipe up or down, or across on its side).
    const head = document.createElement('div');
    head.className = 'head';
    const more = document.createElement('button');
    more.className = 'more';
    more.innerHTML = 'Pattern<svg viewBox="0 0 12 8" aria-hidden="true"><path d="M1 7l5-5 5 5"/></svg>';
    more.setAttribute('aria-label', `${title} settings`);
    head.append(h, more);
    let x0 = 0, y0 = 0;
    head.addEventListener('pointerdown', (e) => { x0 = e.clientX; y0 = e.clientY; });
    head.addEventListener('pointerup', (e) => {
      const dx = e.clientX - x0, dy = e.clientY - y0, d = Math.abs(dx) > Math.abs(dy) ? dx : dy; // up or left opens it
      this.onFold?.(Math.abs(d) > 20 ? d < 0 : !this.domElement.classList.contains('open'));
    });
    more.addEventListener('click', (e) => { if (!e.detail) this.onFold?.(!this.domElement.classList.contains('open')); }); // from the keyboard
    this.domElement.append(head, p, this.swatch);
    document.body.append(this.domElement);
  }
  /** Asks for the sheet to be opened (true) or folded; whoever owns the panes decides. */
  onFold?: (open: boolean) => void;
  fold(open: boolean) {
    this.domElement.classList.toggle('open', open);
    if (!open) this.domElement.scrollTop = 0;
    this.more().setAttribute('aria-expanded', String(open));
  }
  private more() { return this.domElement.querySelector<HTMLElement>('.more')!; }

  show(on = true) {
    this.domElement.classList.toggle('shown', on);
    this.domElement.inert = !on;
    return this;
  }
  hide() { return this.show(false); }

  add(obj: Obj, prop: string, a?: number | string[], b?: number, c?: number): Control {
    if (typeof obj[prop] === 'function') return this.button(obj, prop);
    if (Array.isArray(a)) return this.menu(obj, prop, a);
    return this.slider(obj, prop, a as number, b!, c ?? 0.01);
  }

  private control(label: HTMLElement, text: HTMLElement, read: () => void, input: HTMLElement, set: (v: any) => void, obj: Obj, prop: string) {
    let change = (_: any) => {};
    const control: Control = {
      name: (l) => { text.textContent = l; return control; },
      onChange: (fn) => { change = fn; return control; },
      setValue: (v) => { obj[prop] = v; read(); change(v); return control; },
      updateDisplay: () => { read(); return control; },
    };
    input.addEventListener('input', () => { set(input); change(obj[prop]); read(); });
    text.textContent = words(prop);
    read();
    this.domElement.insertBefore(label, this.buttons);
    return control;
  }

  private slider(obj: Obj, prop: string, min: number, max: number, step: number) {
    const label = document.createElement('label');
    const row = document.createElement('div');
    row.className = 'row';
    const text = document.createElement('span'), value = document.createElement('span');
    value.className = 'value';
    row.append(text, value);
    const input = Object.assign(document.createElement('input'), { type: 'range', min, max, step });
    label.append(row, input);
    const read = () => {
      input.value = String(obj[prop]);
      value.textContent = Number(obj[prop]).toFixed(decimals(step));
      input.style.setProperty('--fill', `${((obj[prop] - min) / (max - min)) * 100}%`);
    };
    return this.control(label, text, read, input, () => { obj[prop] = Number(input.value); }, obj, prop);
  }

  private menu(obj: Obj, prop: string, options: string[]) {
    const label = document.createElement('label');
    const row = document.createElement('div');
    row.className = 'row';
    const text = document.createElement('span');
    row.append(text);
    const input = document.createElement('select');
    for (const o of options) input.append(new Option(o, o));
    label.append(row, input);
    return this.control(label, text, () => { input.value = obj[prop]; }, input, () => { obj[prop] = input.value; }, obj, prop);
  }

  private button(obj: Obj, prop: string): Control {
    if (!this.buttons) {
      this.buttons = document.createElement('div');
      this.buttons.className = 'buttons';
      this.domElement.append(this.buttons);
    }
    const b = document.createElement('button');
    b.textContent = words(prop);
    b.addEventListener('click', () => obj[prop]());
    this.buttons.append(b);
    const control: Control = {
      name: (l) => { b.textContent = l; return control; },
      onChange: () => control, setValue: () => control, updateDisplay: () => control,
    };
    return control;
  }
}

/** The bar along the bottom: a line of help, and PREV and NEXT on either side while `nav` is on. */
export function hint(prev: () => void, next: () => void, back: () => void) {
  const bar = document.createElement('div');
  bar.className = 'bar';
  const el = document.createElement('div');
  el.className = 'hint';
  el.setAttribute('aria-live', 'polite');
  const arrow = (d: string) => `<svg viewBox="0 0 14 10" aria-hidden="true"><path d="${d}"/></svg>`;
  const button = (html: string, label: string, go: () => void) => {
    const b = document.createElement('button');
    b.innerHTML = html;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', go);
    return b;
  };
  bar.append(
    button(`${arrow('M13 5H2M5 1L1 5l4 4')}Prev`, 'Previous mech', prev),
    el,
    Object.assign(button(`<svg class="grid" viewBox="0 0 14 10" aria-hidden="true"><path d="M0 0h3.4v3.4H0zM5.3 0h3.4v3.4H5.3zM10.6 0H14v3.4h-3.4zM0 6.6h3.4V10H0zM5.3 6.6h3.4V10H5.3zM10.6 6.6H14V10h-3.4z"/></svg>All`, 'Back to all the mechs', back), { className: 'back' }),
    button(`Next${arrow('M1 5h11M9 1l4 4-4 4')}`, 'Next mech', next),
  );
  document.body.append(bar);
  return {
    say: (text: string) => { el.textContent = text; el.style.opacity = text ? '1' : '0'; },
    nav: (on: boolean) => bar.classList.toggle('nav', on),
  };
}

export interface Mecha { no: string; name: string; kana: string; aka: string }
/** A floating label for a mech: model number, name, katakana and nickname. */
export function tag(m: Mecha) {
  const el = document.createElement('div');
  el.className = 'tag';
  const part = (cls: string, text: string) => Object.assign(document.createElement('span'), { className: cls, textContent: text });
  const lines = part('lines', '');
  lines.append(part('no', m.no), part('name', m.name), part('aka', m.aka));
  el.append(part('kana', m.kana), lines);
  document.body.append(el);
  return el;
}
