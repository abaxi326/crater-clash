# Crater Clash

An original turn-based artillery duel for the browser. Two tanks, one destructible world, and the full arsenal for both sides: set your angle and power, read the wind, pick a weapon, and fire. Every point of damage scores. When every weapon has been fired, the higher score wins.

Or take the fight into deep space with **Gravity Well**: each tank holds its own floating asteroid, and the planets, gas giants, moons and black holes between them bend every shot. Plan a slingshot or an orbit and the hit pays a skill bonus.

Built with TypeScript, Canvas 2D, WebGL2 post-processing and WebAudio. There are no runtime dependencies, and every pixel and sound is generated procedurally.

> **Status:** in active development. Integration and polish passes are ongoing.

## Features

- **Destructible terrain.** Explosions carve pixel-perfect craters with scorched, glowing rims, and unsupported ground collapses and settles.
- **Score mode.** No health bars, and tanks can't be destroyed. Each game, both players get all 17 weapons with one shot each and take turns picking any weapon they haven't fired yet; used weapons grey out in the picker.
  - Every point of damage your shells deal is added to your score.
  - Self-hits and falls score for your opponent. Damage absorbed by a shield scores nothing.
  - Supply crates give a bonus shot of a weapon (classic games only).
  - The game ends after both arsenals are spent (34 turns, plus any bonus shots). The higher score wins; equal scores are a draw.
  - The HUD shows a count-up score card with live "+N" pop-ups, a lead crown, shots-left pips, and a TURN x / 34 counter. The last shot of the game gets a FINAL SHOT banner and a slow-motion cinematic.
- **17 weapons:**
  - **Standard shells:** Ember Shell, Thunderhead.
  - **Clusters:** Trident, Starfall, Fireworks.
  - **Trick shots:** Skipstone, Ricochet, Burrower, Seeker.
  - **Elemental:** Magma Bloom, Tesla Orb, Singularity, the Sunbeam orbital strike, Faultline.
  - **Utility:** Earthmaker, Aegis Shield, Blink Beacon.
- **5 battlefields**, each with its own mood and physics: Verdant Vale, Amber Dunes, Frostpeak, Cinder Rift, and Lunar Basin (low gravity, no wind).
- **Gravity Well mode (interspace).** There is no shared ground: each tank stands on its own floating asteroid, at a clearly different height from its rival, with 1 to 3 small rocks drifting between them and open void below. Between the asteroids hang 3 to 5 celestial bodies, and every projectile feels their pull, so shots curve, slingshot around a planet, or fall into an orbit. Drift gravity is low (0.2x) and there is no wind, so the bodies dominate every path. The scoring rules are the same as in classic games, plus skill-shot bonuses.
  - **Bodies:** rocky planets (terran, arid, ice, toxic and lava styles), banded gas giants (some with rings), cratered moons, and at most one black hole. The black hole has an accretion disk and bends the light behind it (gravitational lensing).
  - **Anchored on your rock:** tanks drop onto their landing pads at the start and are then anchored. They never fall and take no fall damage; if the rock under a tank is blasted away, it holds position on a glowing anchor beam. Driving stops at the rock's edge. Shots, fragments and lava that leave the world on any side are gone. There are no supply crates in deep space.
  - **Flow lines:** animated streamlines of the gravity field flow into every body, denser and faster where the pull is stronger, and black holes draw radial plunging lines. They glow brightly while you aim and fade to a subtle backdrop during flights.
  - **Gravity weights:** each weapon feels the pull differently. Heavy shells (Singularity, Thunderhead, Seeker, Burrower, Earthmaker) bend less; light ones (Ricochet, Fireworks, Trident, Skipstone, Blink Beacon, Starfall) bend more. The picker and the weapon dock show each weapon's weight.
  - **The Comet** replaces Faultline in this mode's arsenal (still 17 weapons). Its damage scales with its speed at impact compared with its launch speed (30 x 0.6 to 2.4), so a slingshot that speeds it up hits much harder, and its icy tail turns gold after a slingshot.
  - **A short aim guide:** the guide follows the real curved path but stops after 420 px, so it shows the launch, not the landing. Reading the field is the skill.
  - **Swallowed shots:** a shell that touches a body is absorbed. It makes no crater and deals no damage; the impact plays as a flash, debris, a swirl in the clouds, or an implosion.
  - **Battlefields:** Nebula Drift (a violet nebula, cyan flow lines) and Galactic Core (the golden glow of a galaxy's core, gold flow lines). Both have their own ambient score.
  - **Starting it:** pick the Gravity Well tile on the setup screen, or the Gravity Well button on the main menu. The menu's demo battles alternate between classic and Gravity Well games. Direct link: `/?play=cpu&mode=gravity` (add `&biome=nebula` or `&biome=galaxy`).
- **Skill shots (both modes, most common in Gravity Well).** A planned path pays extra: damage a shot deals to the rival earns a bonus of `round(damage x bonus)` points on top.

  | Trick | Condition | Bonus |
  |---|---|---|
  | Slingshot | per distinct body the shot swung past (up to 3) | +25% each |
  | Orbit | swept 270 degrees around one body | +50% |
  | Event Horizon | came within 1.7 radii of a black hole and escaped | +40% |
  | Long Shot | flight path of 2600 px or more | +20% |
  | Bank Shot | a Ricochet rebound or a Skipstone skip | +20% |

  The total is capped at +150%. A golden callout names every trick and counts up "+N BONUS", the first one of a shot gets a starburst, a short slow-motion beat and a camera push, the projectile's trail turns gold after a slingshot, the score card shows a gold bonus chip, and a fanfare plays one extra note per trick. A blast that just misses shows "SO CLOSE". The results screen lists each player's skill bonus and best trick shot.
- **Modes:** play against the CPU (Easy, Normal or Hard) or a local two-player duel. Parachute supply crates are optional in classic games. The CPU plans its whole arsenal: it saves big guns for a clean line, raises its shield against heavy weapons, and relocates with Blink Beacon.
- **Presentation:** bloom, shockwave distortion, dynamic lights, layered particle explosions, score pop-ups, battle wear that builds up on damaged tanks (scorch, dents, smoke, sparks), a final-shot cinematic, parallax skies and weather, and procedural music and sound effects (including a score chime that climbs with combos).

## How to play Gravity Well

1. **Read the field before you aim.** The flow lines show where gravity pulls: they bunch up and run faster near strong wells. Big planets and gas giants pull hardest; the black hole pulls hardest of all and swallows anything that touches it.
2. **Pick the weapon for the path.** Heavy weapons fly straighter and suit direct lines; light ones curve sharply and suit slingshots. The weight tag on each weapon card tells you which.
3. **Trust the first bend.** The aim guide shows only the first 420 px of the path. Watch which way it starts to curve, then picture the rest from the flow lines.
4. **Plan a trick for the bonus.** Swing past one or more bodies, wrap around one, skim a black hole, or take the long way round: if the shot still hits, the damage earns up to +150% extra points. A Comet that slingshots also gains speed and hits harder.
5. **Don't touch the bodies.** A shell that touches a body is absorbed and scores nothing.
6. **Your rock is your fortress.** You can drive along your asteroid but never off it, and you can't fall. Blink Beacon jumps you to the rock where the beacon lands; Earthmaker builds onto the rock it hits.

## Quick start

Requires Node.js 22.18+ or 24.

```sh
npm install
npm run dev        # http://127.0.0.1:5180
```

| Command | Purpose |
|---|---|
| `npm run build` | Type-check and build static files into `dist/` (host anywhere) |
| `npm run preview` | Serve the production build |
| `npm test` | Simulation and terrain test suite (Node's built-in test runner) |

## Learning portal

An interactive engineering field guide (architecture, HLD/LLD, diagrams and live labs) ships with the game at **`/docs/`**: http://127.0.0.1:5180/docs/ in dev, or `/docs/` on any build. Sources are in `docs/` (`docs/sections/*.html` content, `docs/portal.ts` shell).

## Run with Docker

The image builds the game with Node, then serves the static files with nginx. You only need Docker for this, not Node.

```sh
docker compose up --build -d     # build and start: http://localhost:8080
docker compose logs -f           # follow logs
docker compose down              # stop and remove
```

Without Compose:

```sh
docker build -t crater-clash .
docker run --rm -p 8080:80 crater-clash
```

To use another host port, change `8080` in `compose.yaml` or in the `-p` flag.

## Controls

| Action | Keyboard | Mouse / touch |
|---|---|---|
| Aim | ← → (hold Shift for fine steps) | Drag on the battlefield |
| Power | ↑ ↓ | Drag distance, mouse wheel |
| Drive | A D | ◀ ▶ buttons (uses fuel) |
| Weapon | Q E to cycle unused weapons; Tab or W opens the arsenal picker | Weapon button or the picker icon |
| Fire | Space or Enter | FIRE |
| Pause | Esc or P | Pause button |

## Project layout

| Path | Contents |
|---|---|
| `src/core` | Shared data model: weapons, biomes, events, settings |
| `src/sim` | Deterministic simulation: bitmap terrain, ballistics, weapons, CPU opponent |
| `src/render` | Renderer, camera, background, tanks, projectiles, effects, WebGL post-FX |
| `src/audio` | Procedural WebAudio sound effects and music |
| `src/ui` | HUD, menus, input |
| `DESIGN.md` | Design and engineering brief |
| `scripts/` | Headless-Chrome harnesses (development): `shot.mjs` (screenshots and scripted steps), `playtest.mjs` (one shot per weapon), `score-game.mjs` (a complete game vs the CPU, checked against the rules; `--mode gravity --biome nebula\|galaxy` for Gravity Well), `attract-check.mjs` (fast-forwarded menu demo games, alternating modes), `gravity-shots.mjs` (Gravity Well screenshot tour), `qa-interspace-shots.mjs` (interspace tour: setup without crates, aiming with flow lines, a Comet after a slingshot, a Classic frame) |
| `sandbox/` | Isolated test pages for individual modules (development) |

## Credits

Fonts: [Outfit](https://github.com/Outfitio/Outfit-Fonts) and [DM Sans](https://github.com/googlefonts/dm-fonts), both under the SIL Open Font License (see `public/fonts`).
