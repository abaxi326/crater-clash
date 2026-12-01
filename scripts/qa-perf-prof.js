// Injected helper: wraps main subsystems to record JS time per call. __prof.reset(), __prof.report().
(() => {
  if (window.__prof) return 'already';
  const rec = {};
  const wrap = (obj, name, key) => {
    const orig = obj[name].bind(obj);
    rec[key] = [];
    obj[name] = function (...a) { const t = performance.now(); const r = orig(...a); rec[key].push(performance.now() - t); return r; };
  };
  wrap(__cc.renderer, 'render', 'render');
  wrap(__cc.game, 'update', 'game');
  wrap(__cc.hud, 'update', 'hud');
  wrap(__cc.audio, 'update', 'audio');
  wrap(__cc.menus, 'update', 'menus');
  window.__prof = {
    reset() { for (const k in rec) rec[k].length = 0; },
    report() {
      const out = {};
      for (const k in rec) {
        const s = rec[k].slice().sort((a, b) => a - b);
        if (!s.length) continue;
        const q = p => +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2);
        out[k] = { n: s.length, avg: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2), p95: q(0.95), max: +s[s.length - 1].toFixed(1) };
      }
      return out;
    },
  };
  return 'ok';
})()
