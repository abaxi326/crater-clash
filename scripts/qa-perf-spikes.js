// Injected helper (eval'd in page): logs rAF gaps > 100 ms with game context into window.__spikes.
(() => {
  if (window.__spikes) return 'already';
  window.__spikes = [];
  window.__lt2 = [];
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt2.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask' }); } catch {}
  let last = performance.now();
  const f = now => {
    const dt = now - last; last = now;
    if (dt > 100) {
      const s = window.__cc && __cc.game.state;
      window.__spikes.push({ t: Math.round(now), dt: Math.round(dt), phase: s && s.phase, turn: s && s.turn,
        proj: s && s.projectiles && s.projectiles.length, hz: s && s.hazards && s.hazards.length,
        parts: __cc.renderer.stats().particles, hidden: document.hidden });
    }
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
  return 'ok';
})()
