/**
 * HUD safe area: how far the HUD's opaque top band (score cards, turn pill, wind gauge) reaches down
 * and the bottom control dock reaches up, in CSS px relative to the stage. The camera keeps tanks,
 * bodies and the off-screen shell marker out of those bands.
 *
 * The HUD is a DOM sibling of the stage, so the bands are measured from layout (never per frame:
 * only on element / stage resizes, plus a slow re-discovery poll while the HUD is not mounted).
 * Layout boxes ignore transforms, so the dock's slide-out animation does not move the framing.
 * A host may instead push explicit values with `set()` (sandboxes, other shells).
 */

/** Elements forming the top band / bottom dock; `data-safe-area` lets any shell opt in. */
const TOP_SELECTOR = '[data-safe-area="top"], .cc-hud__top';
const BOTTOM_SELECTOR = '[data-safe-area="bottom"], .cc-dock';
/** Seconds between look-ups while the HUD elements are missing. */
const POLL_S = 0.5;

export class SafeArea {
  /** CSS px covered at the top / bottom of the stage. */
  top = 0;
  bottom = 0;

  private readonly stage: HTMLElement;
  private topEl: HTMLElement | null = null;
  private bottomEl: HTMLElement | null = null;
  private observer: ResizeObserver | null = null;
  private dirty = true;
  private poll = 0;
  private manual = false;

  constructor(stage: HTMLElement) {
    this.stage = stage;
  }

  /** Explicit insets in CSS px (disables DOM measuring); pass null to go back to measuring. */
  set(top: number | null, bottom: number | null): void {
    this.manual = top !== null || bottom !== null;
    this.top = Math.max(0, top ?? 0);
    this.bottom = Math.max(0, bottom ?? 0);
    if (!this.manual) this.invalidate();
  }

  /** Re-measure on the next update (stage resize, font load). */
  invalidate(): void {
    this.dirty = true;
  }

  /** Cheap per-frame call: finds the HUD elements once, re-measures only when something resized. */
  update(dt: number): void {
    if (this.manual) return;
    const lost = (this.topEl && !this.topEl.isConnected) || (this.bottomEl && !this.bottomEl.isConnected);
    if (lost || !this.topEl || !this.bottomEl) {
      this.poll -= dt;
      if (this.poll > 0 && !lost) return;
      this.poll = POLL_S;
      this.discover();
    }
    if (this.dirty) this.measure();
  }

  private discover(): void {
    const top = document.querySelector<HTMLElement>(TOP_SELECTOR);
    const bottom = document.querySelector<HTMLElement>(BOTTOM_SELECTOR);
    if (top === this.topEl && bottom === this.bottomEl) return;
    this.observer?.disconnect();
    this.topEl = top;
    this.bottomEl = bottom;
    if (typeof ResizeObserver !== 'undefined') {
      this.observer ??= new ResizeObserver(() => { this.dirty = true; });
      if (top) this.observer.observe(top);
      if (bottom) this.observer.observe(bottom);
    }
    this.dirty = true;
  }

  private measure(): void {
    this.dirty = false;
    const sr = this.stage.getBoundingClientRect();
    let top = 0, bottom = 0;
    const t = this.topEl;
    if (t) {
      // The band container is never transformed (its cards animate inside it).
      const r = t.getBoundingClientRect();
      if (r.height > 0) top = r.bottom - sr.top;
    }
    const b = this.bottomEl;
    if (b && b.offsetHeight > 0) {
      // Layout position (bottom offset + height): ignores the hide/show slide transform.
      const off = parseFloat(getComputedStyle(b).bottom);
      bottom = b.offsetHeight + (Number.isFinite(off) ? off : 0);
    }
    const h = sr.height || this.stage.clientHeight || 1;
    this.top = Math.max(0, Math.min(top, h * 0.45));
    this.bottom = Math.max(0, Math.min(bottom, h * 0.45));
  }

  dispose(): void {
    this.observer?.disconnect();
    this.observer = null;
  }
}
