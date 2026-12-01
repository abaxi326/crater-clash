/**
 * CPU-vs-CPU Gravity Well batch: node sandbox/sim-qa/cpu-batch.ts <biome> <difficulty> <games> [firstSeed]
 * Reports skill-kind rates on scoring shots, bonus share, near misses on scoring shots, per-weapon waste.
 */
import { spaceScenario, runUntil } from '../../src/sim/scenario.ts';
import type { GameEvent } from '../../src/core/events.ts';
import { planStats } from '../../src/sim/ai.ts';
const [biome = 'nebula', difficulty = 'hard', games = '15', first = '1'] = process.argv.slice(2);
let scoring = 0, sling = 0, orbit = 0, eh = 0, longS = 0, bank = 0, nmScoring = 0, nm = 0, dmgPts = 0, bonusPts = 0, shots = 0;
const per: Record<string, { fired: number; body: number; noBlast: number; scored: number; tp: number }> = {};
const steps: number[] = [];
let fails = 0;
for (let s = Number(first); s < Number(first) + Number(games); s++) {
  const g = spaceScenario({ seed: s, biome: biome as any, kinds: ['cpu', 'cpu'], difficulty: difficulty as any });
  let cur: { weapon: string; player: number; scored: boolean; kinds: Set<string>; body: boolean; blast: boolean; nm: boolean; tp: boolean } | null = null;
  const flush = () => {
    if (!cur) return;
    const p = (per[cur.weapon] ??= { fired: 0, body: 0, noBlast: 0, scored: 0, tp: 0 });
    p.fired++;
    if (cur.scored) { p.scored++; scoring++; if (cur.kinds.has('slingshot')) sling++; if (cur.kinds.has('orbit')) orbit++; if (cur.kinds.has('eventHorizon')) eh++; if (cur.kinds.has('longShot')) longS++; if (cur.kinds.has('bankShot')) bank++; if (cur.nm) nmScoring++; }
    if (cur.body && !cur.scored) p.body++;
    if (!cur.blast) p.noBlast++;
    if (cur.tp) p.tp++;
    cur = null;
  };
  g.events.on((e: GameEvent) => {
    switch (e.type) {
      case 'fire': flush(); shots++; cur = { weapon: e.weapon, player: e.player, scored: false, kinds: new Set(), body: false, blast: false, nm: false, tp: false }; steps.push(planStats.steps); break;
      case 'damage': if (cur && e.by === cur.player && e.target !== cur.player) { cur.scored = cur.scored || e.amount > 0; } if (e.scorer !== e.target) dmgPts += e.amount; break;
      case 'skillShot': cur?.kinds.clear(); for (const k of e.kinds) cur?.kinds.add(k); bonusPts += e.points; break;
      case 'bodyImpact': if (cur) cur.body = true; break;
      case 'explosion': if (cur && e.radius > 0) cur.blast = true; break;
      case 'nearMiss': nm++; if (cur) cur.nm = true; break;
      case 'teleport': if (cur) cur.tp = true; break;
    }
  });
  runUntil(g, () => g.state.phase === 'matchOver', 900, 1 / 30);
  flush();
  if (g.state.phase !== 'matchOver') fails++;
}
const pc = (n: number, d: number) => `${n}/${d} (${(100 * n / Math.max(1, d)).toFixed(0)}%)`;
console.log(`${biome} ${difficulty} x${games}: shots ${shots}, scoring ${scoring}; slingshot ${pc(sling, scoring)} orbit ${pc(orbit, scoring)} eventHorizon ${pc(eh, scoring)} longShot ${pc(longS, scoring)} bank ${pc(bank, scoring)}`);
console.log(`  bonus share ${(100 * bonusPts / (dmgPts + bonusPts)).toFixed(1)}%; nearMiss ${nm} (on scoring shots: ${nmScoring}); unfinished ${fails}`);
steps.sort((a, b) => a - b);
console.log(`  plan steps p50 ${steps[steps.length >> 1]} max ${steps[steps.length - 1]}`);
for (const [w, p] of Object.entries(per).sort()) console.log(`  ${w.padEnd(12)} fired ${p.fired} scored ${p.scored} bodyNoScore ${p.body} noBlast ${p.noBlast}${w === 'blink' ? ' teleported ' + p.tp : ''}`);
