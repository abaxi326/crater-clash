// Injected helper: window.__census() -> { path: size } for every array / Map / Set reachable from
// __cc subsystems (depth <= 4), to spot collections that grow without bound.
(() => {
  window.__census = () => {
    const out = {}; const seen = new WeakSet();
    const walk = (o, path, d) => {
      if (!o || typeof o !== 'object' || seen.has(o) || d > 4) return;
      if (o instanceof Node || o instanceof CanvasRenderingContext2D || o instanceof WebGL2RenderingContext || ArrayBuffer.isView(o)) return;
      if (typeof AudioNode !== 'undefined' && (o instanceof AudioNode || o instanceof AudioContext || o instanceof AudioBuffer)) return;
      seen.add(o);
      if (Array.isArray(o)) { out[path] = o.length; if (o.length && o.length < 64) o.forEach((v, i) => walk(v, path + '[' + i + ']', d + 1)); return; }
      if (o instanceof Map || o instanceof Set) { out[path] = o.size; return; }
      for (const k of Object.keys(o)) { try { walk(o[k], path + '.' + k, d + 1); } catch {} }
    };
    for (const k of ['game', 'renderer', 'audio', 'hud', 'menus', 'input', 'time']) walk(__cc[k], k, 0);
    return out;
  };
  window.__nanCheck = () => {
    const bad = []; const s = __cc.game.state;
    const chk = (o, p) => { for (const k in o) { const v = o[k]; if (typeof v === 'number' && !Number.isFinite(v)) bad.push(p + '.' + k + '=' + v); } };
    s.tanks.forEach((t, i) => chk(t, 'tank' + i)); s.projectiles.forEach((t, i) => chk(t, 'proj' + i));
    s.hazards.forEach((t, i) => chk(t, 'hz' + i)); s.crates.forEach((t, i) => chk(t, 'crate' + i));
    chk(s, 'state'); chk(__cc.renderer.camera || {}, 'camera');
    return bad;
  };
  return 'ok';
})()
