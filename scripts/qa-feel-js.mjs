// Shared in-page snippets for qa-feel-* captures (print with: node scripts/qa-feel-js.mjs <name> [args]).
const AIM = `const g=__cc.game,s=g.state;const me=s.tanks[s.activePlayer],foe=s.tanks[1-s.activePlayer];const dir=foe.x>me.x?1:-1;let best=null;
for(let a=LO;a<=HI;a+=2.5)for(let p=15;p<=100;p+=1){g.setAngle(dir>0?a:180-a);g.setPower(p);const path=g.aimGuide(8000);if(!path.length)continue;const e=path[path.length-1];const d=Math.abs(e.x-foe.x)+Math.abs(e.y-foe.y)*0.35;if(!best||d<best.d)best={angle:me.angle,power:me.power,d:Math.round(d)};}`;
const READY = `let n=0;while(__cc.game.state.phase!=='aiming'&&n<300){__cc.skip(0.05);n++}`;
const [name, w = 'ember', lo = '25', hi = '70', near = '160'] = process.argv.slice(2);
const aim = AIM.replace('LO', lo).replace('HI', hi);
const out = {
  // Wait for aiming, solve aim, store it on window.
  setup: `(()=>{${READY};${aim};window.__aim=best;return best})()`,
  // Fire with the solved aim, fast-forward until the projectile is within `near` of the foe (or lands).
  fireNear: `(()=>{const a=window.__aim;const ok=__cc.fire(a.angle,a.power,'${w}');const s=__cc.game.state;const foe=s.tanks[1-s.activePlayer];let n=0;
while(n<600&&s.projectiles.length&&!s.projectiles.some(p=>Math.hypot(p.x-foe.x,p.y-foe.y)<${near})){__cc.skip(1/60);n++}return [ok,n,s.phase]})()`,
  fire: `(()=>{const a=window.__aim;return __cc.fire(a.angle,a.power,'${w}')})()`,
  // Cut both arsenals so P1's next turn is the game's final shot (weapon w); play two throwaway shots,
  // stop as P2's shell lands.
  finalSetup: `(()=>{${READY};const s=__cc.game.state;for(const t of s.tanks)for(const k in t.ammo)t.ammo[k]=0;
s.tanks[0].ammo.ember=1;s.tanks[0].ammo['${w}']=1;s.tanks[1].ammo.ember=1;
__cc.fire(160,45,'ember');n=0;while(n<900&&!(s.phase==='aiming'&&s.activePlayer===1)){__cc.skip(1/30);n++}
__cc.fire(20,45,'ember');n=0;while(n<600&&s.phase==='flight'){__cc.skip(1/60);n++}return [s.phase,s.activePlayer,s.tanks.map(t=>t.score)]})()`,
  // From P1's final-shot turn: solve aim and fire w; fast-forward until near the foe.
  finalFire: `(()=>{const S=__cc.game.state;let n=0;while(n<600&&!(S.phase==='aiming'&&S.activePlayer===0)){__cc.skip(1/30);n++}
${aim};const ok=__cc.fire(best.angle,best.power,'${w}');n=0;while(n<600&&s.projectiles.length&&!s.projectiles.some(p=>Math.hypot(p.x-foe.x,p.y-foe.y)<${near})){__cc.skip(1/60);n++}return [ok,best,s.phase]})()`,
  // P1 fires w at P2 (warms caches, fast-forwarded), then solve P2's aim back at P1 into window.__aim.
  warmSetup: `(()=>{${READY};${aim};__cc.fire(best.angle,best.power,'${w}');const S=s;n=0;while(n<900&&!(S.phase==='aiming'&&S.activePlayer===1)){__cc.skip(1/30);n++}
return (()=>{${aim};window.__aim=best;return best})()})()`,
}[name];
process.stdout.write(out);
