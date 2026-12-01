/**
 * Crater Clash -- Engineering Field Guide: the portal shell.
 *
 * Responsibilities (content lives in docs/sections/*.html, labs in docs/labs/*):
 *  1. Load every section fragment (import.meta.glob, sorted by filename) and inject it.
 *  2. Give every heading a unique id, then build the sidebar tree (h2 -> h3 -> h4) with
 *     collapsible groups, a heading filter and scroll-spy highlighting.
 *  3. Render Mermaid diagrams lazily as their figures approach the viewport, with a readable
 *     error block instead of Mermaid's default error graphic.
 *  4. Enhance code blocks (copy button + a tiny regex-based TS/GLSL highlighter).
 *  5. Click-to-zoom viewer for diagrams and inline SVGs (pan / wheel / pinch).
 *  6. Mount live labs lazily when their placeholder becomes visible.
 */
import './portal.css';
import pkg from '../package.json';
import { mountLab } from './labs/index.ts';

type MermaidApi = typeof import('mermaid').default;

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null =>
  root.querySelector<T>(sel) as T | null;
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] =>
  Array.from(root.querySelectorAll<T>(sel)) as T[];

const narrowQuery = window.matchMedia('(max-width: 960px)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// ---------------------------------------------------------------------------------------------
// 1. Sections
// ---------------------------------------------------------------------------------------------

const sectionModules = import.meta.glob('./sections/*.html', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function loadSections(main: HTMLElement): HTMLElement[] {
  const keys = Object.keys(sectionModules).sort((a, b) => a.localeCompare(b, 'en'));
  const frag = document.createDocumentFragment();
  for (const key of keys) {
    const holder = document.createElement('template');
    holder.innerHTML = sectionModules[key];
    const file = key.replace('./sections/', '');
    const nodes = Array.from(holder.content.childNodes);
    const section = nodes.find((n): n is HTMLElement => n instanceof HTMLElement && n.tagName === 'SECTION');
    if (section) {
      section.dataset.file = file;
      frag.append(...nodes);
    } else {
      // Be forgiving: wrap a fragment that forgot its <section>.
      const wrap = document.createElement('section');
      wrap.id = slugify(file.replace(/^\d+-|\.html$/g, ''));
      wrap.dataset.file = file;
      wrap.append(...nodes);
      frag.append(wrap);
    }
  }
  main.replaceChildren(frag);
  const sections = $$<HTMLElement>(':scope > section', main);
  if (sections.length === 0) {
    main.innerHTML = '<div class="callout warn"><p>No sections found in <code>docs/sections/</code>.</p></div>';
  }
  return sections;
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/<[^>]*>/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'section'
  );
}

/** Guarantees unique ids on sections and headings (duplicates get -2, -3 ...). */
function assignIds(sections: HTMLElement[]): void {
  const seen = new Set<string>();
  const unique = (base: string): string => {
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    return id;
  };
  for (const section of sections) {
    section.id = unique(section.id || slugify(section.dataset.title ?? 'section'));
    for (const h of $$<HTMLHeadingElement>('h2, h3, h4', section)) {
      const base = h.id || `${section.id}--${slugify(h.textContent ?? '')}`;
      h.id = unique(base);
      // Hover anchor for deep links.
      if (!$('.h-anchor', h) && !h.closest('a, .card, .lab, figure')) {
        const a = document.createElement('a');
        a.className = 'h-anchor';
        a.href = `#${h.id}`;
        a.setAttribute('aria-label', `Link to ${h.textContent ?? 'this heading'}`);
        a.textContent = '#';
        h.append(a);
      }
    }
  }
}

/** In-page links whose target section has not been written yet are dimmed instead of dead. */
function markPendingLinks(main: HTMLElement): void {
  for (const a of $$<HTMLAnchorElement>('a[href^="#"]', main)) {
    const id = decodeURIComponent(a.getAttribute('href')?.slice(1) ?? '');
    if (id && !document.getElementById(id)) {
      a.classList.add('link-pending');
      a.title = 'This part of the guide is still being written';
    }
  }
}

function headingText(h: Element): string {
  const clone = h.cloneNode(true) as Element;
  clone.querySelectorAll('.h-anchor, .badge').forEach(n => n.remove());
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------------------------
// 2. Navigation: tree, collapse, filter, scroll-spy, drawer
// ---------------------------------------------------------------------------------------------

interface NavEntry {
  heading: HTMLElement; // the element we scroll to (section for level 2, heading otherwise)
  link: HTMLAnchorElement;
  item: HTMLLIElement;
  level: 2 | 3 | 4;
  group: HTMLLIElement; // the top-level <li> that owns this entry
  text: string;
}

const navEntries: NavEntry[] = [];
/** The group the scroll-spy opened automatically (closed again when reading moves on). */
let autoOpened: HTMLLIElement | null = null;

const CHEVRON =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4l4 4-4 4" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function buildNav(sections: HTMLElement[], toc: HTMLElement): void {
  const root = document.createElement('ol');
  root.className = 'toc-root';
  sections.forEach((section, index) => {
    const h2 = $<HTMLElement>('h2', section);
    const title = section.dataset.title || (h2 ? headingText(h2) : section.id);
    const group = document.createElement('li');
    group.className = 'toc-group';
    group.dataset.section = section.id;

    const row = document.createElement('div');
    row.className = 'toc-row';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'toc-toggle';
    toggle.setAttribute('aria-label', `Toggle ${title}`);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = CHEVRON;
    const link = document.createElement('a');
    link.className = 'toc-link toc-l2';
    link.href = `#${section.id}`;
    const num = document.createElement('span');
    num.className = 'toc-num';
    num.textContent = String(index).padStart(2, '0');
    const text = document.createElement('span');
    text.className = 'toc-text';
    text.textContent = title;
    link.append(num, text);
    row.append(toggle, link);
    group.append(row);
    navEntries.push({ heading: section, link, item: group, level: 2, group, text: title.toLowerCase() });

    // The tree shows h2 -> h3. h4 entries exist too, but CSS only shows them while filtering,
    // so the search reaches every heading without making the resting tree too deep.
    const subs = $$<HTMLElement>('h3, h4', section).filter(h => !h.closest('.card, .lab, figure, .hero'));
    if (subs.length) {
      const list = document.createElement('ol');
      list.className = 'toc-sub';
      for (const h of subs) {
        const level: 3 | 4 = h.tagName === 'H3' ? 3 : 4;
        const li = document.createElement('li');
        li.className = `toc-item-l${level}`;
        const a = document.createElement('a');
        a.className = `toc-link toc-l${level}`;
        a.href = `#${h.id}`;
        a.textContent = headingText(h);
        li.append(a);
        list.append(li);
        navEntries.push({ heading: h, link: a, item: li, level, group, text: (a.textContent ?? '').toLowerCase() });
      }
      group.append(list);
    }
    if (!subs.some(h => h.tagName === 'H3')) {
      toggle.classList.add('empty');
      toggle.tabIndex = -1;
    }
    toggle.addEventListener('click', () => {
      if (autoOpened === group) autoOpened = null;
      setGroupOpen(group, !group.classList.contains('open'));
    });
    root.append(group);
  });
  toc.replaceChildren(root);

  toc.addEventListener('click', e => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a.toc-link');
    if (a && narrowQuery.matches) setDrawer(false);
  });
  $('#nav-expand')?.addEventListener('click', () => { autoOpened = null; $$<HTMLLIElement>('.toc-group', toc).forEach(g => setGroupOpen(g, true)); });
  $('#nav-collapse')?.addEventListener('click', () => { autoOpened = null; $$<HTMLLIElement>('.toc-group', toc).forEach(g => setGroupOpen(g, false)); });
}

function setGroupOpen(group: HTMLLIElement, open: boolean): void {
  group.classList.toggle('open', open);
  $('.toc-toggle', group)?.setAttribute('aria-expanded', String(open));
}

/** Filter: show entries whose text contains every whitespace-separated term (plus their group row). */
function setupSearch(input: HTMLInputElement, toc: HTMLElement): void {
  const empty = $('#nav-empty');
  let savedOpen = new Set<HTMLLIElement>();
  const groups = (): HTMLLIElement[] => $$<HTMLLIElement>('.toc-group', toc);
  const apply = (): void => {
    const terms = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const filtering = terms.length > 0;
    if (filtering && !toc.classList.contains('filtering')) savedOpen = new Set(groups().filter(g => g.classList.contains('open')));
    toc.classList.toggle('filtering', filtering);
    if (!filtering) {
      for (const e of navEntries) { e.item.hidden = false; e.link.classList.remove('hit'); }
      groups().forEach(g => setGroupOpen(g, savedOpen.has(g) || g.classList.contains('current')));
      if (empty) empty.hidden = true;
      return;
    }
    const childHit = new Set<HTMLLIElement>();
    for (const e of navEntries) {
      const hit = terms.every(t => e.text.includes(t));
      e.link.classList.toggle('hit', hit);
      if (e.level !== 2) {
        e.item.hidden = !hit;
        if (hit) childHit.add(e.group);
      }
    }
    let any = false;
    for (const e of navEntries) {
      if (e.level !== 2) continue;
      const selfHit = e.link.classList.contains('hit');
      const kids = childHit.has(e.group);
      e.item.hidden = !selfHit && !kids;
      // A matching section title reveals all of its children.
      if (selfHit && !kids) $$<HTMLLIElement>('.toc-sub > li', e.group).forEach(li => { li.hidden = false; });
      setGroupOpen(e.group, kids);
      any ||= selfHit || kids;
    }
    if (empty) empty.hidden = any;
  };
  input.addEventListener('input', apply);
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { input.value = ''; apply(); input.blur(); }
    if (e.key === 'Enter') {
      const first = navEntries.find(n => !n.item.hidden && n.link.classList.contains('hit'));
      if (first) { first.link.click(); input.blur(); }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    if (narrowQuery.matches) setDrawer(true);
    input.focus();
    input.select();
  });
}

let activeEntry: NavEntry | null = null;

function setupScrollSpy(): void {
  const bar = $('#progress-bar');
  const toTop = $<HTMLButtonElement>('#to-top');
  const toc = $('#toc');
  const spy = navEntries.filter(e => e.level !== 4);
  let queued = false;
  const update = (): void => {
    queued = false;
    // Headings are in document order, so binary-search the last one above the reading line.
    const line = 110;
    let lo = 0;
    let hi = spy.length - 1;
    let found = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (spy[mid].heading.getBoundingClientRect().top <= line) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const entry = spy[found] ?? null;
    if (entry !== activeEntry) {
      activeEntry?.link.classList.remove('active');
      activeEntry?.group.classList.remove('current');
      activeEntry?.link.removeAttribute('aria-current');
      activeEntry = entry;
      if (entry) {
        entry.link.classList.add('active');
        entry.link.setAttribute('aria-current', 'location');
        entry.group.classList.add('current');
        // Auto-open the group being read and auto-close the one we opened before, unless the reader
        // toggled it by hand (manual toggles clear autoOpened).
        if (!toc?.classList.contains('filtering') && entry.group !== autoOpened) {
          if (autoOpened) setGroupOpen(autoOpened, false);
          autoOpened = null;
          if (!entry.group.classList.contains('open')) {
            setGroupOpen(entry.group, true);
            autoOpened = entry.group;
          }
        }
        keepVisible(entry.link);
      }
    }
    const doc = document.documentElement;
    const max = doc.scrollHeight - doc.clientHeight;
    if (bar) bar.style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
    if (toTop) toTop.hidden = window.scrollY < 700;
  };
  const schedule = (): void => {
    if (!queued) { queued = true; requestAnimationFrame(update); }
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  toTop?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
    history.replaceState(null, '', location.pathname + location.search);
  });
  update();
}

/** Scroll the sidebar (not the page) so the active link stays visible. */
function keepVisible(link: HTMLElement): void {
  const sidebar = $('#sidebar');
  if (!sidebar || link.offsetParent === null) return;
  const s = sidebar.getBoundingClientRect();
  const r = link.getBoundingClientRect();
  if (r.top < s.top + 100 || r.bottom > s.bottom - 24) {
    sidebar.scrollTo({ top: sidebar.scrollTop + (r.top - s.top) - s.height / 3 });
  }
}

function setDrawer(open: boolean): void {
  document.body.classList.toggle('nav-open', open);
  $('.nav-toggle')?.setAttribute('aria-expanded', String(open));
  const scrim = $('#scrim');
  if (scrim) scrim.hidden = !open;
}

function setupDrawer(): void {
  $('.nav-toggle')?.addEventListener('click', () => setDrawer(!document.body.classList.contains('nav-open')));
  $('#scrim')?.addEventListener('click', () => setDrawer(false));
  narrowQuery.addEventListener('change', () => setDrawer(false));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('nav-open')) setDrawer(false);
  });
}

// ---------------------------------------------------------------------------------------------
// 3. Mermaid: lazy, serialized rendering with a portal-matched dark theme
// ---------------------------------------------------------------------------------------------

const FONT_UI = '"DM Sans", "Segoe UI", system-ui, sans-serif';

/** Theme tokens mirror docs/portal.css (and through it src/ui/base.css). */
const MERMAID_THEME: Record<string, string | boolean> = {
  darkMode: true,
  background: '#0b1122',
  fontFamily: FONT_UI,
  fontSize: '15px',
  textColor: '#e6ecfa',
  lineColor: '#93a6cc',
  // Nodes: navy glass with a gold edge; secondary = team blue, tertiary = team orange.
  primaryColor: '#17223d',
  primaryTextColor: '#eef3ff',
  primaryBorderColor: '#ffc457',
  secondaryColor: '#0f2d44',
  secondaryTextColor: '#e3f6ff',
  secondaryBorderColor: '#3fc1ff',
  tertiaryColor: '#3a1d15',
  tertiaryTextColor: '#ffe4d8',
  tertiaryBorderColor: '#ff7448',
  mainBkg: '#17223d',
  nodeBorder: '#ffc457',
  nodeTextColor: '#eef3ff',
  clusterBkg: '#0f1730',
  clusterBorder: '#3b4c72',
  titleColor: '#ffc457',
  edgeLabelBackground: '#0d1428',
  // Notes
  noteBkgColor: '#2b2410',
  noteTextColor: '#ffe9b8',
  noteBorderColor: '#c99a3e',
  // Sequence diagrams
  actorBkg: '#17223d',
  actorBorder: '#3fc1ff',
  actorTextColor: '#eef3ff',
  actorLineColor: '#4b5d85',
  signalColor: '#cfd9ef',
  signalTextColor: '#eef3ff',
  labelBoxBkgColor: '#17223d',
  labelBoxBorderColor: '#ffc457',
  labelTextColor: '#ffe9b8',
  loopTextColor: '#ffe9b8',
  activationBkgColor: '#22314f',
  activationBorderColor: '#3fc1ff',
  sequenceNumberColor: '#0b1122',
  // Class / state / ER
  classText: '#eef3ff',
  labelColor: '#eef3ff',
  altBackground: '#121b33',
  compositeBackground: '#0f1730',
  compositeTitleBackground: '#17223d',
  stateBkg: '#17223d',
  stateLabelColor: '#eef3ff',
  transitionColor: '#93a6cc',
  transitionLabelColor: '#cfd9ef',
  specialStateColor: '#ffc457',
  attributeBackgroundColorOdd: '#121b33',
  attributeBackgroundColorEven: '#17223d',
  // Mindmap / timeline / block palettes
  cScale0: '#1b3a5c', cScale1: '#5a2a1c', cScale2: '#4a3a12', cScale3: '#1f4a3a',
  cScale4: '#3b2a5c', cScale5: '#14424f', cScale6: '#5c1f3a', cScale7: '#2e3f1a',
  cScale8: '#22314f', cScale9: '#4f2f12', cScale10: '#1a4f4a', cScale11: '#3f1f4f',
  cScaleLabel0: '#eef3ff', cScaleLabel1: '#eef3ff', cScaleLabel2: '#eef3ff', cScaleLabel3: '#eef3ff',
  cScaleLabel4: '#eef3ff', cScaleLabel5: '#eef3ff', cScaleLabel6: '#eef3ff', cScaleLabel7: '#eef3ff',
  cScaleLabel8: '#eef3ff', cScaleLabel9: '#eef3ff', cScaleLabel10: '#eef3ff', cScaleLabel11: '#eef3ff',
  // Pie / quadrant / xy (in case an author reaches for them)
  pie1: '#ffc457', pie2: '#3fc1ff', pie3: '#ff7448', pie4: '#5dff9b', pie5: '#b48cff', pie6: '#6ee7ff',
  pieStrokeColor: '#0b1122', pieOuterStrokeColor: '#3b4c72', pieTitleTextColor: '#eef3ff',
  pieSectionTextColor: '#0b1122', pieLegendTextColor: '#e6ecfa',
};

let mermaidLoad: Promise<MermaidApi> | null = null;

function getMermaid(): Promise<MermaidApi> {
  mermaidLoad ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      darkMode: true,
      fontFamily: FONT_UI,
      suppressErrorRendering: true,
      themeVariables: MERMAID_THEME,
      flowchart: { curve: 'basis', padding: 14, nodeSpacing: 44, rankSpacing: 52, useMaxWidth: true },
      sequence: { useMaxWidth: true, mirrorActors: false, showSequenceNumbers: false, actorMargin: 56 },
      class: { useMaxWidth: true },
      state: { useMaxWidth: true },
      er: { useMaxWidth: true },
      mindmap: { useMaxWidth: true },
      timeline: { useMaxWidth: true },
    });
    return mermaid;
  });
  return mermaidLoad;
}

/** Remove the common indentation authors use inside <pre class="mermaid"> blocks. */
function dedent(text: string): string {
  const lines = text.replace(/\t/g, '    ').replace(/^\s*\n/, '').replace(/\s+$/, '').split('\n');
  const indents = lines.filter(l => l.trim()).map(l => /^ */.exec(l)?.[0].length ?? 0);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map(l => l.slice(cut)).join('\n');
}

let diagramSeq = 0;
let renderChain: Promise<void> = Promise.resolve();
const diagramObserver = new IntersectionObserver(
  entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      diagramObserver.unobserve(e.target);
      for (const pre of $$<HTMLPreElement>('pre.mermaid', e.target)) queueDiagram(pre);
      if (e.target instanceof HTMLPreElement && e.target.matches('pre.mermaid')) queueDiagram(e.target);
    }
  },
  { rootMargin: '900px 0px 900px 0px' },
);

function setupDiagrams(main: HTMLElement): void {
  for (const pre of $$<HTMLPreElement>('pre.mermaid', main)) {
    pre.dataset.source = dedent(pre.textContent ?? '');
    pre.dataset.state = 'pending';
    pre.setAttribute('aria-busy', 'true');
    diagramObserver.observe(pre.closest('figure') ?? pre);
  }
}

function queueDiagram(pre: HTMLPreElement): Promise<void> {
  if (pre.dataset.state !== 'pending') return renderChain;
  pre.dataset.state = 'queued';
  // Mermaid keeps global state while rendering, so render one diagram at a time.
  renderChain = renderChain.then(() => renderDiagram(pre)).catch(() => undefined);
  return renderChain;
}

async function renderDiagram(pre: HTMLPreElement): Promise<void> {
  const source = pre.dataset.source ?? '';
  const id = `mmd-${++diagramSeq}`;
  try {
    const mermaid = await getMermaid();
    const { svg, bindFunctions } = await mermaid.render(id, source);
    const box = document.createElement('div');
    box.className = 'diagram';
    box.tabIndex = 0;
    box.setAttribute('role', 'button');
    const caption = pre.closest('figure')?.querySelector('figcaption')?.textContent?.trim();
    box.setAttribute('aria-label', `Open diagram viewer${caption ? `: ${caption.slice(0, 120)}` : ''}`);
    box.dataset.source = source;
    box.innerHTML = svg;
    bindFunctions?.(box);
    pre.replaceWith(box);
    addFigureTools(box);
  } catch (err) {
    // Mermaid may leave its scratch container behind on a parse error.
    document.getElementById(`d${id}`)?.remove();
    document.getElementById(id)?.remove();
    const fail = document.createElement('div');
    fail.className = 'diagram-error';
    const head = document.createElement('div');
    head.className = 'diagram-error-head';
    head.textContent = `Diagram error: ${err instanceof Error ? err.message.split('\n').slice(0, 4).join(' ') : String(err)}`;
    const src = document.createElement('pre');
    src.textContent = source;
    fail.append(head, src);
    pre.replaceWith(fail);
    console.warn('[portal] Mermaid diagram failed', err, '\n', source);
  }
}

/** Render every pending diagram now (used before printing). */
function renderAllDiagrams(): Promise<void> {
  for (const pre of $$<HTMLPreElement>('pre.mermaid[data-state="pending"]')) void queueDiagram(pre);
  return renderChain;
}

/** Small hover toolbar on rendered diagrams: open the viewer, or toggle the Mermaid source. */
function addFigureTools(box: HTMLElement): void {
  const tools = document.createElement('div');
  tools.className = 'figure-tools';
  const zoomBtn = document.createElement('button');
  zoomBtn.type = 'button';
  zoomBtn.textContent = 'Expand';
  zoomBtn.addEventListener('click', e => { e.stopPropagation(); openZoom(box); });
  tools.append(zoomBtn);
  if (box.dataset.source) {
    const srcBtn = document.createElement('button');
    srcBtn.type = 'button';
    srcBtn.textContent = 'Source';
    srcBtn.addEventListener('click', e => {
      e.stopPropagation();
      let src = box.nextElementSibling;
      if (src?.classList.contains('diagram-source')) { src.remove(); srcBtn.classList.remove('on'); return; }
      src = document.createElement('pre');
      src.className = 'diagram-source';
      src.textContent = box.dataset.source ?? '';
      box.after(src);
      srcBtn.classList.add('on');
    });
    tools.append(srcBtn);
  }
  box.append(tools);
}

// ---------------------------------------------------------------------------------------------
// 4. Zoom viewer: fullscreen overlay with pan (drag), zoom (wheel / pinch / buttons)
// ---------------------------------------------------------------------------------------------

const zoomState = { x: 0, y: 0, s: 1, fit: 1, w: 0, h: 0, lastFocus: null as HTMLElement | null };

function openZoom(source: Element): void {
  const overlay = $('#zoom');
  const canvas = $('#zoom-canvas');
  const stage = $('#zoom-stage');
  const svg = source instanceof SVGSVGElement ? source : source.querySelector('svg');
  if (!overlay || !canvas || !stage || !svg) return;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  // Natural size from the viewBox (Mermaid sets width=100% + max-width).
  const vb = svg.viewBox.baseVal;
  const rect = svg.getBoundingClientRect();
  const w = vb && vb.width ? vb.width : rect.width;
  const h = vb && vb.height ? vb.height : rect.height;
  clone.removeAttribute('style');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  clone.style.width = `${w}px`;
  clone.style.height = `${h}px`;
  canvas.replaceChildren(clone);
  const caption = source.closest('figure')?.querySelector('figcaption')?.textContent?.trim() ?? '';
  const title = $('#zoom-title');
  if (title) title.textContent = caption.length > 140 ? `${caption.slice(0, 137)}...` : caption;
  zoomState.lastFocus = document.activeElement as HTMLElement | null;
  overlay.hidden = false;
  document.body.classList.add('zoom-open');
  zoomState.w = w;
  zoomState.h = h;
  fitZoom();
  $<HTMLButtonElement>('[data-zoom="close"]', overlay)?.focus();
}

function fitZoom(): void {
  const stage = $('#zoom-stage');
  if (!stage) return;
  const sw = stage.clientWidth;
  const sh = stage.clientHeight;
  const s = Math.min(sw / zoomState.w, sh / zoomState.h) * 0.94;
  zoomState.fit = Math.min(Math.max(s, 0.05), 4);
  zoomState.s = zoomState.fit;
  zoomState.x = (sw - zoomState.w * zoomState.s) / 2;
  zoomState.y = (sh - zoomState.h * zoomState.s) / 2;
  applyZoom();
}

function applyZoom(): void {
  const canvas = $('#zoom-canvas');
  if (canvas) canvas.style.transform = `translate(${zoomState.x}px, ${zoomState.y}px) scale(${zoomState.s})`;
}

/** Zoom by factor k keeping the stage point (px, py) fixed. */
function zoomAt(k: number, px: number, py: number): void {
  const s = Math.min(Math.max(zoomState.s * k, zoomState.fit * 0.4), Math.max(8, zoomState.fit * 12));
  const real = s / zoomState.s;
  zoomState.x = px - (px - zoomState.x) * real;
  zoomState.y = py - (py - zoomState.y) * real;
  zoomState.s = s;
  applyZoom();
}

function closeZoom(): void {
  const overlay = $('#zoom');
  if (!overlay || overlay.hidden) return;
  overlay.hidden = true;
  document.body.classList.remove('zoom-open');
  $('#zoom-canvas')?.replaceChildren();
  zoomState.lastFocus?.focus({ preventScroll: true });
}

function setupZoom(main: HTMLElement): void {
  const overlay = $('#zoom');
  const stage = $('#zoom-stage');
  if (!overlay || !stage) return;

  // Open from rendered diagrams and from hand-made inline SVG figures.
  main.addEventListener('click', e => {
    const t = e.target as Element;
    if (t.closest('a, button, input, .lab')) return;
    const box = t.closest('.diagram');
    if (box) { openZoom(box); return; }
    const svg = t.closest('figure')?.querySelector(':scope > svg, :scope > .svg-wrap > svg');
    if (svg && t.closest('svg') === svg) openZoom(svg);
  });
  main.addEventListener('keydown', e => {
    const box = (e.target as Element).closest('.diagram');
    if (box && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openZoom(box); }
  });

  overlay.addEventListener('click', e => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('[data-zoom]');
    if (!btn) return;
    const r = stage.getBoundingClientRect();
    const mode = btn.dataset.zoom;
    if (mode === 'in') zoomAt(1.3, r.width / 2, r.height / 2);
    else if (mode === 'out') zoomAt(1 / 1.3, r.width / 2, r.height / 2);
    else if (mode === 'reset') fitZoom();
    else if (mode === 'close') closeZoom();
  });
  document.addEventListener('keydown', e => {
    if (overlay.hidden) return;
    const r = stage.getBoundingClientRect();
    if (e.key === 'Escape') closeZoom();
    else if (e.key === '+' || e.key === '=') zoomAt(1.25, r.width / 2, r.height / 2);
    else if (e.key === '-') zoomAt(0.8, r.width / 2, r.height / 2);
    else if (e.key === '0') fitZoom();
  });
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
    zoomAt(k, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  stage.addEventListener('dblclick', fitZoom);

  // Pointer pan + two-finger pinch.
  const pts = new Map<number, { x: number; y: number }>();
  let pinchDist = 0;
  stage.addEventListener('pointerdown', e => {
    stage.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    stage.classList.add('dragging');
  });
  stage.addEventListener('pointermove', e => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    const next = { x: e.clientX, y: e.clientY };
    if (pts.size === 1) {
      zoomState.x += next.x - prev.x;
      zoomState.y += next.y - prev.y;
      pts.set(e.pointerId, next);
      applyZoom();
      return;
    }
    pts.set(e.pointerId, next);
    const [a, b] = [...pts.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const r = stage.getBoundingClientRect();
    if (pinchDist > 0) zoomAt(d / pinchDist, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
    pinchDist = d;
  });
  const lift = (e: PointerEvent): void => {
    pts.delete(e.pointerId);
    pinchDist = 0;
    if (pts.size === 0) stage.classList.remove('dragging');
  };
  stage.addEventListener('pointerup', lift);
  stage.addEventListener('pointercancel', lift);
  window.addEventListener('resize', () => { if (!overlay.hidden) fitZoom(); });
}

// ---------------------------------------------------------------------------------------------
// 5. Code blocks: language label, copy button, tiny regex highlighter (no dependency)
// ---------------------------------------------------------------------------------------------

const TS_KEYWORDS =
  'abstract|as|async|await|break|case|catch|class|const|continue|declare|default|delete|do|else|enum|export|extends|' +
  'false|finally|for|from|function|get|if|implements|import|in|instanceof|interface|keyof|let|new|null|of|private|' +
  'protected|public|readonly|return|satisfies|set|static|super|switch|this|throw|true|try|type|typeof|undefined|' +
  'unique|var|void|while|yield|number|string|boolean|bigint|symbol|never|unknown|any|object';
const GLSL_KEYWORDS =
  'attribute|break|const|continue|discard|do|else|false|flat|for|highp|if|in|inout|layout|lowp|mediump|out|precision|' +
  'return|smooth|struct|true|uniform|varying|void|while|float|int|uint|bool|vec2|vec3|vec4|ivec2|ivec3|ivec4|mat2|' +
  'mat3|mat4|sampler2D';

function makeLexer(keywords: string): RegExp {
  return new RegExp(
    [
      String.raw`(\/\/[^\n]*|\/\*[\s\S]*?\*\/|^\s*#[^\n]*)`, // 1 comment / preprocessor
      String.raw`(\x60(?:\\[\s\S]|[^\\\x60])*\x60|'(?:\\.|[^\\'\n])*'|"(?:\\.|[^\\"\n])*")`, // 2 string
      String.raw`(\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?[uf]?)\b)`, // 3 number
      `\\b(${keywords})\\b`, // 4 keyword
      String.raw`\b([A-Z][A-Za-z0-9_]*)\b`, // 5 type-ish identifier
      String.raw`\b([a-zA-Z_$][\w$]*)(?=\s*(?:<[^<>()]*>)?\s*\()`, // 6 call
    ].join('|'),
    'gm',
  );
}

const LEXERS: Record<string, RegExp> = {
  ts: makeLexer(TS_KEYWORDS),
  glsl: makeLexer(GLSL_KEYWORDS),
};
const LANG_ALIAS: Record<string, string> = {
  ts: 'ts', typescript: 'ts', tsx: 'ts', js: 'ts', javascript: 'ts', mjs: 'ts', json: 'ts', glsl: 'glsl', frag: 'glsl', vert: 'glsl',
};
const TOKEN_CLASS = ['', 'tk-com', 'tk-str', 'tk-num', 'tk-kw', 'tk-type', 'tk-fn'];

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlight(code: string, lexer: RegExp): string {
  let out = '';
  let last = 0;
  lexer.lastIndex = 0;
  for (let m = lexer.exec(code); m; m = lexer.exec(code)) {
    if (m[0].length === 0) { lexer.lastIndex++; continue; }
    const group = m.findIndex((g, i) => i > 0 && g !== undefined);
    out += escapeHtml(code.slice(last, m.index));
    out += `<span class="${TOKEN_CLASS[group]}">${escapeHtml(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(code.slice(last));
}

function setupCode(main: HTMLElement): void {
  for (const code of $$<HTMLElement>('pre > code', main)) {
    const pre = code.parentElement as HTMLPreElement;
    if (pre.classList.contains('mermaid') || pre.parentElement?.classList.contains('code-block')) continue;
    const langClass = Array.from(code.classList).find(c => c.startsWith('language-'));
    const lang = langClass ? langClass.slice(9).toLowerCase() : '';
    const raw = dedent(code.textContent ?? '');
    const lexerKey = LANG_ALIAS[lang];
    if (lexerKey && !code.querySelector('span')) code.innerHTML = highlight(raw, LEXERS[lexerKey]);
    else code.textContent = raw;

    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    pre.replaceWith(wrap);
    const bar = document.createElement('div');
    bar.className = 'code-bar';
    const label = document.createElement('span');
    label.className = 'code-lang';
    label.textContent = pre.dataset.title || lang || 'text';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'code-copy';
    copy.textContent = 'Copy';
    copy.addEventListener('click', async () => {
      const ok = await copyText(code.textContent ?? '');
      copy.textContent = ok ? 'Copied' : 'Press Ctrl+C';
      copy.classList.toggle('done', ok);
      window.setTimeout(() => { copy.textContent = 'Copy'; copy.classList.remove('done'); }, 1600);
    });
    bar.append(label, copy);
    wrap.append(bar, pre);
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

// ---------------------------------------------------------------------------------------------
// 6. Labs: mounted lazily, told when they scroll in or out of view
// ---------------------------------------------------------------------------------------------

const labDisposers: Array<() => void> = [];

function setupLabs(main: HTMLElement): void {
  const labs = $$<HTMLElement>('.lab[data-lab]', main);
  if (labs.length === 0) return;
  for (const el of labs) {
    el.dataset.state = 'idle';
    if (!el.childElementCount) {
      el.innerHTML = `<div class="lab-placeholder"><span class="spinner" aria-hidden="true"></span>Live lab <b></b> loads when it scrolls into view</div>`;
      const b = el.querySelector('b');
      if (b) b.textContent = `"${el.dataset.lab ?? ''}"`;
    }
  }
  const observer = new IntersectionObserver(
    entries => {
      for (const e of entries) {
        const el = e.target as HTMLElement;
        const visible = e.isIntersecting;
        if (el.dataset.visible !== String(visible)) {
          el.dataset.visible = String(visible);
          // Labs may listen for this to pause animation loops while off-screen.
          el.dispatchEvent(new CustomEvent('lab-visibility', { detail: { visible } }));
        }
        if (visible && el.dataset.state === 'idle') {
          el.dataset.state = 'loading';
          mountLab(el.dataset.lab ?? '', el)
            .then(dispose => {
              el.dataset.state = 'ready';
              labDisposers.push(dispose);
            })
            .catch(() => { el.dataset.state = 'error'; });
        }
      }
    },
    { rootMargin: '300px 0px 300px 0px' },
  );
  labs.forEach(el => observer.observe(el));
  window.addEventListener('pagehide', () => {
    while (labDisposers.length) {
      try { labDisposers.pop()?.(); } catch { /* ignore teardown errors */ }
    }
  });
}

// ---------------------------------------------------------------------------------------------
// 7. Boot
// ---------------------------------------------------------------------------------------------

function boot(): void {
  const main = $<HTMLElement>('#content');
  const toc = $<HTMLElement>('#toc');
  const search = $<HTMLInputElement>('#nav-search');
  if (!main || !toc || !search) return;

  const version = $('#version');
  if (version) version.textContent = `v${pkg.version}`;

  const sections = loadSections(main);
  assignIds(sections);
  markPendingLinks(main);
  buildNav(sections, toc);
  setupSearch(search, toc);
  setupDrawer();
  setupCode(main);
  setupDiagrams(main);
  setupZoom(main);
  setupLabs(main);
  setupScrollSpy();

  // Deep link: the content did not exist when the browser tried to resolve the hash.
  if (location.hash.length > 1) {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
  }
  window.addEventListener('beforeprint', () => { void renderAllDiagrams(); });
  document.body.classList.add('ready');
}

boot();
