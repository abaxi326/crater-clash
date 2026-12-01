import { spaceScenario, runUntil } from '../../src/sim/scenario.ts';
const [biome = 'galaxy', diff = 'normal', n = '6'] = process.argv.slice(2);
for (let s = 1; s <= Number(n); s++) {
  const g = spaceScenario({ seed: s, biome: biome as any, kinds: ['cpu', 'cpu'], difficulty: diff as any });
  let cur: any = null;
  g.events.on(e => {
    if (e.type === 'fire') { if (cur) console.log(JSON.stringify(cur)); cur = e.weapon === 'blink' ? { s, p: e.player, a: e.angle, pw: e.power, left: g.state.tanks[e.player].ammo, ev: [] as string[] } : null; if (cur) cur.left = Object.values(g.state.tanks[e.player].ammo).reduce((a: number, b: any) => a + b, 0); }
    if (cur && ['teleport', 'fizzle', 'outOfBounds', 'bodyImpact', 'drive'].includes(e.type)) cur.ev.push(e.type);
  });
  runUntil(g, () => g.state.phase === 'matchOver', 900, 1 / 30);
  if (cur) console.log(JSON.stringify(cur));
}
