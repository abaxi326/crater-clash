/**
 * Small shared DOM helpers for the live labs (docs/labs/*.ts).
 *
 * Every lab builds the same skeleton:
 *   .lab-head      title + one-line explanation
 *   .lab-controls  toolbar (sliders, selects, toggles, buttons)
 *   .lab-body      canvas (.lab-canvas, devicePixelRatio aware) + .lab-readout panel
 * The portal shell styles .lab-head / .lab-controls / .lab-canvas; the few layout rules the labs
 * need on top of that are injected once below (scoped under .cc-lab) and use the shell's CSS
 * variables when present, with neutral fallbacks so the labs also work standalone.
 */

const STYLE_ID = 'cc-lab-style';

const CSS = `
.cc-lab { display: flex; flex-direction: column; gap: 10px; color: var(--text-body, #dfe6ef); }
.cc-lab .lab-head h4 { margin: 0 0 2px; font-size: 1.02rem; }
.cc-lab .lab-head p { margin: 0; opacity: .8; font-size: .88rem; }
.cc-lab .lab-controls { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; font-size: .82rem; }
.cc-lab .lab-ctl { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.cc-lab .lab-ctl input[type=range] { width: 110px; }
.cc-lab .lab-ctl output { min-width: 3.6em; font-variant-numeric: tabular-nums; opacity: .9; }
.cc-lab .lab-ctl input[type=number] { width: 6.5em; }
.cc-lab .lab-ctl select, .cc-lab .lab-ctl input[type=number], .cc-lab button.lab-btn {
  font: inherit; color: inherit; background: rgba(8,11,21,.8);
  border: 1px solid var(--stroke-strong, rgba(255,255,255,.2)); border-radius: 6px; padding: 3px 8px; }
.cc-lab button.lab-btn { cursor: pointer; }
.cc-lab button.lab-btn:hover { border-color: var(--accent, #ffc457); }
.cc-lab button.lab-btn[aria-pressed=true] { background: var(--accent-soft, rgba(255,196,87,.13)); border-color: var(--accent, #ffc457); }
.cc-lab .lab-body { display: grid; grid-template-columns: minmax(0, 1fr) 250px; gap: 10px; align-items: start; }
@media (max-width: 860px) { .cc-lab .lab-body { grid-template-columns: 1fr; } }
.cc-lab .lab-stage { position: relative; min-width: 0; }
.cc-lab canvas.lab-canvas { display: block; width: 100%; touch-action: none; border-radius: 8px; }
.cc-lab .lab-readout { font: 12px/1.45 var(--font-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
  background: rgba(5,8,16,.7); border: 1px solid var(--stroke, rgba(255,255,255,.12));
  border-radius: 8px; padding: 8px 10px; }
.cc-lab .lab-readout table { width: 100%; border-collapse: collapse; }
.cc-lab .lab-readout th { text-align: left; font-weight: 500; opacity: .7; padding: 1px 6px 1px 0; white-space: nowrap; }
.cc-lab .lab-readout td { color: var(--text, #f3f6fc); text-align: right; font-variant-numeric: tabular-nums; padding: 1px 0; }
.cc-lab .lab-readout .grp th { padding-top: 6px; opacity: 1; color: var(--accent, #ffc457); font-weight: 600; }
.cc-lab .lab-note { font-size: .78rem; opacity: .72; margin: 0; }
.cc-lab .lab-hint { position: absolute; left: 8px; bottom: 8px; font-size: .74rem; padding: 2px 7px; border-radius: 5px;
  background: rgba(0,0,0,.55); color: #eee; pointer-events: none; }
`;

function injectStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

/** Tiny element factory. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) e.append(c);
  return e;
}

export interface LabFrame {
  root: HTMLElement;
  /** False while the portal reports the lab off-screen (data-visible / 'lab-visibility' event). */
  visible: () => boolean;
  controls: HTMLElement;
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  readout: HTMLElement;
  note: HTMLElement;
}

/** Builds the common lab skeleton inside `el` (which is emptied first). */
export function labFrame(el: HTMLElement, title: string, blurb: string): LabFrame {
  injectStyle();
  el.replaceChildren();
  const root = h('div', { class: 'cc-lab' });
  const head = h('div', { class: 'lab-head' }, h('h4', { text: title }), h('p', { text: blurb }));
  const controls = h('div', { class: 'lab-controls', role: 'toolbar', 'aria-label': `${title} controls` });
  const canvas = h('canvas', { class: 'lab-canvas' });
  const stage = h('div', { class: 'lab-stage' }, canvas);
  const readout = h('div', { class: 'lab-readout', 'aria-live': 'off' });
  const note = h('p', { class: 'lab-note' });
  root.append(head, controls, h('div', { class: 'lab-body' }, stage, readout), note);
  el.append(root);
  // The portal shell sets el.dataset.visible and dispatches 'lab-visibility' on the placeholder;
  // standalone (no shell) the attribute is absent and the lab counts as visible.
  return { root, controls, stage, canvas, readout, note, visible: () => el.dataset.visible !== 'false' };
}

// --- Controls ------------------------------------------------------------------------

export interface SliderOpts {
  label: string; min: number; max: number; step: number; value: number;
  fmt?: (v: number) => string;
  onInput: (v: number) => void;
}

export function slider(o: SliderOpts): { wrap: HTMLElement; input: HTMLInputElement; set: (v: number) => void } {
  const input = h('input', { type: 'range', min: String(o.min), max: String(o.max), step: String(o.step), value: String(o.value), 'aria-label': o.label });
  const out = h('output');
  const fmt = o.fmt ?? (v => String(v));
  const show = (): void => { out.textContent = fmt(Number(input.value)); };
  input.addEventListener('input', () => { show(); o.onInput(Number(input.value)); });
  show();
  const wrap = h('label', { class: 'lab-ctl' }, o.label, input, out);
  return { wrap, input, set: v => { input.value = String(v); show(); } };
}

export function select<T extends string>(label: string, options: readonly (T | [T, string])[], value: T,
  onChange: (v: T) => void): { wrap: HTMLElement; input: HTMLSelectElement } {
  const input = h('select', { 'aria-label': label });
  for (const opt of options) {
    const [v, text] = Array.isArray(opt) ? opt : [opt, opt];
    const o = h('option', { value: v, text });
    if (v === value) o.selected = true;
    input.append(o);
  }
  input.addEventListener('change', () => onChange(input.value as T));
  return { wrap: h('label', { class: 'lab-ctl' }, label, input), input };
}

export function toggle(label: string, checked: boolean, onChange: (v: boolean) => void): { wrap: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return { wrap: h('label', { class: 'lab-ctl' }, input, label), input };
}

export function button(label: string, onClick: () => void, title = ''): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'lab-btn', text: label });
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

export function numberInput(label: string, value: number, onChange: (v: number) => void): { wrap: HTMLElement; input: HTMLInputElement } {
  const input = h('input', { type: 'number', value: String(value), step: '1', 'aria-label': label });
  input.addEventListener('change', () => onChange(Math.floor(Number(input.value)) >>> 0));
  return { wrap: h('label', { class: 'lab-ctl' }, label, input), input };
}

// --- Canvas ---------------------------------------------------------------------------

export interface CanvasFit {
  /** CSS pixel size of the canvas. */
  cssW: number;
  cssH: number;
  dpr: number;
  /** Stops observing. */
  dispose: () => void;
}

/**
 * Keeps `canvas` sized to its container width at a fixed aspect ratio, with a backing store of
 * cssW × dpr pixels (crisp on HiDPI). `onResize` runs after every change.
 */
export function fitCanvas(canvas: HTMLCanvasElement, aspect: number, onResize: () => void, maxCssH = 720): CanvasFit {
  const fit: CanvasFit = { cssW: 0, cssH: 0, dpr: 1, dispose: () => ro.disconnect() };
  const apply = (): void => {
    const parent = canvas.parentElement;
    if (!parent) return;
    let w = Math.max(160, Math.floor(parent.clientWidth));
    let hh = Math.round(w / aspect);
    if (hh > maxCssH) { hh = maxCssH; w = Math.round(hh * aspect); }
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (w === fit.cssW && hh === fit.cssH && dpr === fit.dpr) return;
    fit.cssW = w; fit.cssH = hh; fit.dpr = dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${hh}px`;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hh * dpr);
    onResize();
  };
  const ro = new ResizeObserver(apply);
  if (canvas.parentElement) ro.observe(canvas.parentElement);
  apply();
  return fit;
}

/** requestAnimationFrame loop with a clamped dt (seconds); returns a stop function. */
export function rafLoop(frame: (dt: number, now: number) => void): () => void {
  let raf = 0, last = performance.now(), running = true;
  const tick = (now: number): void => {
    if (!running) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    frame(dt, now);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => { running = false; cancelAnimationFrame(raf); };
}

// --- Readout --------------------------------------------------------------------------

/** A row is [label, value]; a single-string row is a group heading. */
export type ReadoutRow = [string, string | number] | string;

/** Re-renders the readout table (cheap: a few dozen cells, called a few times per second). */
export function renderReadout(el: HTMLElement, rows: readonly ReadoutRow[]): void {
  const parts: string[] = ['<table>'];
  for (const r of rows) {
    if (typeof r === 'string') parts.push(`<tr class="grp"><th colspan="2">${esc(r)}</th></tr>`);
    else parts.push(`<tr><th>${esc(r[0])}</th><td>${esc(String(r[1]))}</td></tr>`);
  }
  parts.push('</table>');
  el.innerHTML = parts.join('');
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Formats a number with a fixed number of decimals and thin grouping. */
export function fmt(v: number, digits = 0): string {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** World (1920×1080) → canvas backing-store transform for a fit-to-width view. */
export function worldScale(canvas: HTMLCanvasElement, worldW: number): number {
  return canvas.width / worldW;
}
