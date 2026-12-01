/**
 * Lab registry for the learning portal.
 *
 * Each lab module exports `mount(el: HTMLElement): () => void`; the returned function tears the
 * lab down (stop loops, remove listeners). Modules are imported lazily, so a lab's code (and the
 * parts of src/ it pulls in) only loads when its placeholder scrolls into view.
 *
 * Placeholders in docs/sections/*.html: <div class="lab" data-lab="terrain|ballistics|events"></div>.
 * The shell (docs/portal.ts) also sets el.dataset.visible and dispatches a 'lab-visibility'
 * CustomEvent ({ detail: { visible } }) on the placeholder so labs can pause while off-screen.
 */

export interface LabModule {
  mount(el: HTMLElement): () => void;
}

// Lazy glob instead of literal import('./terrain.ts') calls: each lab still becomes its own chunk,
// but the build does not break while a lab file is missing or being rewritten.
const modules = import.meta.glob<LabModule>(['./*.ts', '!./index.ts']);

const LABS: Record<string, { title: string; file: string }> = {
  terrain: { title: 'Terrain carving and collapse', file: './terrain.ts' },
  ballistics: { title: 'Ballistics and gravity bodies', file: './ballistics.ts' },
  events: { title: 'Live event stream', file: './events.ts' },
};

export const LAB_NAMES: readonly string[] = Object.keys(LABS);

export async function mountLab(name: string, el: HTMLElement): Promise<() => void> {
  const entry = LABS[name];
  el.classList.add('lab-mounted');
  try {
    if (!entry) throw new Error(`Unknown lab "${name}". Known labs: ${LAB_NAMES.join(', ')}.`);
    const load = modules[entry.file];
    if (!load) throw new Error(`Lab module ${entry.file.slice(2)} is not available yet (docs/labs/).`);
    const mod = await load();
    if (typeof mod.mount !== 'function') throw new Error(`Lab module "${name}" does not export mount(el).`);
    el.replaceChildren();
    const dispose = mod.mount(el);
    return typeof dispose === 'function' ? dispose : () => undefined;
  } catch (err) {
    console.error(`[portal] lab "${name}" failed`, err);
    showError(el, name, entry?.title, err);
    return () => undefined;
  }
}

function showError(el: HTMLElement, name: string, title: string | undefined, err: unknown): void {
  const card = document.createElement('div');
  card.className = 'lab-error';
  card.setAttribute('role', 'status');
  const h = document.createElement('strong');
  h.textContent = `The ${title ? `"${title}"` : `"${name}"`} lab could not start`;
  const p = document.createElement('p');
  p.textContent =
    'The rest of the guide still works. This usually means the lab module is still being written, ' +
    'or a source module it imports changed. Details:';
  const pre = document.createElement('pre');
  pre.textContent = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'lab-retry';
  retry.textContent = 'Retry';
  retry.addEventListener('click', () => { void mountLab(name, el); });
  card.append(h, p, pre, retry);
  el.replaceChildren(card);
}
