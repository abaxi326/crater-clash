// QA: does the final-shot cinematic (slowMo/focus hooks) fire when the game's last weapon is X?
import { execFileSync } from 'node:child_process';
const weapons = (process.argv[2] || 'ember,trident,starfall,blink').split(',');
for (const w of weapons) {
  const js = `(() => {
    const cc = window.__cc; cc.skip(4);
    const g = cc.game, st = g.state;
    const calls = []; const h = cc.renderer.hooks;
    const so = h.slowMo, fo = h.focus;
    h.slowMo = (a,b) => { calls.push('slowMo'); so(a,b); };
    h.focus = (...a) => { calls.push('focus'); fo(...a); };
    const evs = []; g.events.on(e => { if (['lastShot','explosion','matchOver','teleport'].includes(e.type)) evs.push(e.type + (e.primary===false?'(sec)':'')); });
    for (const t of st.tanks) for (const k in t.ammo) t.ammo[k] = 0;
    st.tanks[st.activePlayer].ammo['${w}'] = 1;
    const ok = cc.fire(st.activePlayer === 0 ? 50 : 130, 70, '${w}');
    cc.skip(12);
    return { weapon: '${w}', ok, phase: st.phase, calls: [...new Set(calls)], evs: evs.slice(0, 8) };
  })()`;
  const out = execFileSync('node', ['scripts/shot.mjs', '/?play=duel&biome=verdant&seed=7&mute=1', '--out', `shots/qa-code/final-${w}.png`, '--wait', '1500', '--eval', js], { encoding: 'utf8' });
  console.log(out.trim().split('\n').filter(l => l.includes('weapon') || l.toLowerCase().includes('error')).join('\n'));
}
