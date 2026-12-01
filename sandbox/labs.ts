// Sandbox: mounts the three docs live labs standalone (docs/labs/*.ts). ?only=terrain|ballistics|events
const loaders: Record<string, () => Promise<{ mount(el: HTMLElement): () => void }>> = {
  terrain: () => import('../docs/labs/terrain.ts'),
  ballistics: () => import('../docs/labs/ballistics.ts'),
  events: () => import('../docs/labs/events.ts'),
};
const only = new URLSearchParams(location.search).get('only');
const cleanups: Record<string, () => void> = {};
for (const el of document.querySelectorAll<HTMLElement>('[data-lab]')) {
  const name = el.dataset.lab!;
  if (only && only !== name) { el.remove(); continue; }
  loaders[name]?.().then(m => { cleanups[name] = m.mount(el); }).catch(err => {
    el.textContent = `lab ${name} failed: ${err}`;
    console.error(err);
  });
}
(window as unknown as { labCleanups: typeof cleanups }).labCleanups = cleanups;
