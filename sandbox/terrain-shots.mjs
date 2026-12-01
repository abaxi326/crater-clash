// Writes a shot.mjs --steps file that starts one game per layout and screenshots each:
//   node sandbox/terrain-shots.mjs <outDir> [seedBase] > steps.json
const out = (process.argv[2] ?? '.').split(String.fromCharCode(92)).join('/'), base = Number(process.argv[3] ?? 40);
const L = ['rolling', 'mesas', 'canyon', 'twinSummits', 'terraces', 'basin', 'arches', 'caverns'];
const B = ['verdant', 'dunes', 'frost', 'cinder', 'lunar', 'verdant', 'dunes', 'cinder'];
const steps = [];
L.forEach((l, i) => {
  steps.push({ eval: `__cc.start({ ...__cc.game.state.config, seed: ${base + i}, biome: '${B[(i + base) % B.length]}', terrain: '${l}' }); __cc.skip(4); __cc.game.state.layout` });
  steps.push({ wait: 1800 });
  steps.push({ shot: `${out}/g-${l}.png` });
});
console.log(JSON.stringify(steps));
