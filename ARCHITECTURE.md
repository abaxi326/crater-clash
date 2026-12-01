# Crater Clash: Architecture Guide

How the whole app works, how to run it, how to test it, and how to extend it.

> **Audience:** developers new to this codebase, including the project owner.
> **Sources:** `DESIGN.md` (the intended design), `src/contracts.ts` (the module interfaces) and the code itself. Every name in this guide is a real file, class, function or constant in the repository.
> **Caveat:** the code is under active development. Tuning constants (delays, sizes, caps) can change between commits, so treat the numbers below as "at the time of writing" and check `src/core/constants.ts` and the file named next to each value. Some numbers come from this document's review notes rather than a fresh read of the code.

---

## Table of contents

1. [Overview](#1-overview)
2. [Quick start and commands](#2-quick-start-and-commands)
3. [Tech stack and design principles](#3-tech-stack-and-design-principles)
4. [System overview](#4-system-overview)
5. [Runtime: boot, app flow and the frame loop](#5-runtime-boot-app-flow-and-the-frame-loop)
6. [Data model](#6-data-model)
7. [Event catalog](#7-event-catalog)
8. [Simulation](#8-simulation)
9. [Rendering](#9-rendering)
10. [Audio](#10-audio)
11. [UI: HUD, menus and input](#11-ui-hud-menus-and-input)
12. [Project layout](#12-project-layout)
13. [Testing and QA](#13-testing-and-qa)
14. [Build and deployment](#14-build-and-deployment)
15. [Extending the game](#15-extending-the-game)
16. [Known limitations and ideas](#16-known-limitations-and-ideas)
17. [Glossary](#17-glossary)

---

## 1. Overview

**Crater Clash** is an original, turn-based 2D artillery duel that runs in the browser. Two tanks share one destructible world. Each turn, the active player sets an angle and a power, reads the wind, picks a weapon and fires. Shells carve pixel-accurate craters, and ground that loses its support collapses.

### 1.1 Modes

| Mode | `MatchConfig.mode` | Battlefields (`src/core/biomes.ts`) | What is special |
|---|---|---|---|
| **Classic** | `'classic'` | `BIOME_IDS`: Verdant Vale (`verdant`), Amber Dunes (`dunes`), Frostpeak (`frost`), Cinder Rift (`cinder`), Lunar Basin (`lunar`) | Planet-surface battlefields. Wind and gravity are scaled per biome by `windScale` and `gravityScale`; Lunar Basin has no wind and 0.62× gravity. |
| **Gravity Well** | `'gravity'` | `SPACE_BIOME_IDS`: Nebula Drift (`nebula`), Galactic Core (`galaxy`) | **Interspace**: each tank stands on its own floating asteroid at a clearly different height (`generateIslands()`), 1–3 small rocks drift between them, and below is open void (`terrain.floor = false`). Drift gravity is 0.2× and there is no wind, so 3–5 fixed celestial bodies (planets, gas giants, moons, at most one black hole) dominate every path. Each weapon feels the pull scaled by its gravity weight (`bodyPull`). Tanks are anchored on their rocks, there are no crates, the Comet replaces Faultline, and animated flow lines show the field. A shot that touches a body is absorbed, and a close pass emits a slingshot. |

Both modes can be played against the CPU (Easy, Normal or Hard) or as a local hot-seat duel. The main menu runs an **attract** battle behind it: two CPU players whose games alternate between Classic and Gravity Well.

### 1.2 Score mode rules (both modes)

- Tanks have **no health and are never destroyed**. `TankState.alive` stays `true`.
- Each player starts with the **full arsenal** of the mode: the 17 weapons of `arsenalFor(mode)` (`WEAPON_ORDER` in classic, `GRAVITY_WEAPON_ORDER` in Gravity Well, where the Comet replaces Faultline), with exactly one shot each (`startingAmmo(mode)`). That makes 34 shots per game.
- Players alternate turns, and player 0 goes first. Each turn fires one weapon the player has not used yet.
- **Every point of damage a tank takes is scored by its opponent**, so self-hits and fall damage feed the rival. Damage that a shield absorbs scores nothing.
- **Skill shots** (both modes): damage a shot deals to the rival earns `round(amount × bonus)` extra points when its path was a trick (slingshots, orbit, event horizon, long shot, bank shot; see §8.9). Score = damage points + skill bonus points.
- Optional supply crates (classic only) add bonus shots, which can extend the game past 34 turns.
- When both arsenals are spent and the field has settled, the game ends. The higher score wins and equal scores are a draw. `state.round` is always 1.

### 1.3 Feature summary

| Area | Highlights |
|---|---|
| Terrain | A destructible bitmap stored as `Uint32Array` (`src/sim/terrain.ts`). Craters are anti-aliased with baked scorch, floating ground collapses with per-column gravity, and generation is procedural per biome (`src/sim/terrainGen.ts`). Gravity Well uses floating asteroids with no floor and no collapse (`src/sim/islands.ts`). |
| Weapons | 18 weapons in 6 categories (`WeaponCategory`): `shell`, `cluster`, `trick`, `elemental`, `terrain` (Earthmaker) and `utility`; 17 per mode (the Comet is Gravity Well only, Faultline classic only). Each has a gravity weight `bodyPull`. Behaviour is in `src/sim/weapons.ts`. |
| CPU | A search-based planner (`src/sim/ai.ts`) that uses the real ballistics, picks weapons by expected points, drives to better spots, and has three skill levels. |
| Presentation | A Canvas2D scene with a WebGL2 post pass: bloom, shockwave refraction, black-hole lensing, colour grade, vignette and grain. Also pooled particles, dynamic lights, parallax skies, weather, wear on damaged tanks, and a slow-motion cinematic for the final shot. |
| Audio | Fully procedural WebAudio: synthesized sound effects, continuous loops, and generative music per biome. |
| UI | A DOM HUD and menus layered over the canvas, with glass styling, keyboard, mouse and touch input, and accessibility support (ARIA roles and reduced motion). |
| Tooling | Node-native unit tests for the simulation, sandbox pages for each module, and headless-Chrome QA harnesses. |

---

## 2. Quick start and commands

### 2.1 Prerequisites

| Need | Version / detail |
|---|---|
| Node.js | 22.18+ or 24, as listed in `README.md`. The tests use Node's native TypeScript type stripping. |
| npm devDependencies | `vite ^7.1.0`, `typescript ^5.9.0`, `playwright ^1.56.0`. There are **no runtime dependencies**. |
| Google Chrome | Needed only for the browser QA harnesses in `scripts/`. They launch `chromium.launch({ channel: 'chrome', headless: true, … })`, so they use the installed Chrome rather than Playwright's bundled browser. |
| Docker | Optional. The container path does not need Node on the host. |

### 2.2 Most common commands

```sh
npm install            # or: npm ci
npm run dev            # dev server: http://127.0.0.1:5180
npm test               # all simulation unit tests (Node test runner)
npm run typecheck      # tsc --noEmit (src/ only)
npm run build          # type-check + bundle into dist/
npm run preview        # serve dist/ at http://127.0.0.1:4180
```

### 2.3 npm scripts (`package.json`)

| Script | Command | Purpose |
|---|---|---|
| `dev` | `vite` | Dev server with HMR on **http://127.0.0.1:5180**. It also serves `/sandbox/*.html`. |
| `build` | `tsc --noEmit && vite build` | Type-checks, then bundles to `dist/` (target `es2022`). |
| `preview` | `vite preview` | Serves `dist/` on **http://127.0.0.1:4180**. |
| `typecheck` | `tsc --noEmit` | Type-check only. `tsconfig.json` includes only `src`. |
| `test` | `node --experimental-strip-types --no-warnings --test "tests/**/*.test.ts"` | Runs the unit tests in Node's built-in runner, with no build step. |
| `shot` | `node scripts/shot.mjs` | Screenshot and scripted-steps harness. Pass its arguments after `--`. |

Both Vite servers bind to `127.0.0.1` with `strictPort: true` (`vite.config.ts`). If the port is busy, Vite fails instead of moving to another port. To reach a server from the LAN, pass `--host`, for example `npm run dev -- --host`.

To run a single test file:

```sh
node --experimental-strip-types --no-warnings --test tests/gravity.test.ts
```

### 2.4 Docker

```sh
# Compose (http://localhost:8080)
docker compose up --build -d
docker compose logs -f
docker compose down

# Plain docker
docker build -t crater-clash .
docker run --rm -p 8080:80 crater-clash
```

To use another host port, change `8080` in `compose.yaml` or in the `-p` flag. Section 14 covers the image itself.

### 2.5 URL parameters for direct play

`src/main.ts` parses these at module load. A **flag** counts as on when the parameter is present and its value is neither `0` nor `false` (`qFlag()`).

| Param | Values | Effect |
|---|---|---|
| `play` | `cpu`, `duel`, `attract` | `cpu` and `duel` skip the menus and call `startMatch(qaConfig(play))`. `attract` runs the menu demo battle without showing the main menu. Any other value, or none, shows the attract battle with the main menu. |
| `mode` | `classic`, `gravity` | Game mode. Without it, a space `biome` (`nebula` or `galaxy`) implies `gravity`. In attract mode this only sets the first game's mode, because attract then alternates. |
| `biome` | any id in `BIOME_IDS` or `SPACE_BIOME_IDS`, or `random` | Battlefield. Invalid ids are ignored. A biome from the other mode's family is treated as `random` by `Game.startGame()`. |
| `seed` | finite number | Master seed (`>>> 0`). Makes a game reproducible. |
| `difficulty` | `easy`, `normal`, `hard` | CPU difficulty used by `qaConfig()`. The default is `normal`. |
| `weapon` | a `WeaponId` | On every `roundStart`, gives both tanks at least 9 ammo of that weapon and selects it. Intended for QA. |
| `quality` | `low`, `medium`, `high`, `auto` | Session-only override of `settings.quality`. |
| `nopost` | flag | Session-only override `postFx = false`, which selects the 2D fallback path. |
| `fps` | flag | Session-only override `showFps = true`. |
| `mute` | flag | Master volume 0. Never persisted. |

Examples:

```text
http://127.0.0.1:5180/?play=cpu
http://127.0.0.1:5180/?play=duel&biome=frost&seed=7
http://127.0.0.1:5180/?play=cpu&mode=gravity&biome=galaxy&difficulty=hard
http://127.0.0.1:5180/?play=attract&mute=1&quality=low&fps=1
http://127.0.0.1:5180/?play=duel&weapon=sunbeam&nopost=1
```

`qaConfig('cpu')` builds `[{ settings.playerName, 'human' }, { 'CPU', 'cpu' }]`, and `qaConfig('duel')` builds `Player 1` vs `Player 2`, both human. Both set `crates` on unless `?mode=gravity` (Gravity Well has no crates; `startMatch` forces it off anyway) and `attract: false`.

### 2.6 `window.__cc` QA hooks

`src/main.ts` assigns the `cc` object to `window.__cc`:

| Member | Description |
|---|---|
| `game`, `renderer`, `audio`, `hud`, `menus`, `time`, `input` | Live module instances. |
| `mode` | Getter for the shell's `AppMode`: `'boot'`, `'menu'` or `'match'`. |
| `start(config?: Partial<MatchConfig>)` | `startMatch({ ...qaConfig('cpu'), ...config })`. Example: `__cc.start({ mode: 'gravity', biome: 'galaxy', seed: 42 })`. |
| `fire(angle, power, weapon?)` | Returns `false` unless the phase is `aiming` and the game is not paused, and also returns `false` if `weapon` is already spent. Otherwise it writes the clamped angle (0–180) and power (0–100) onto the active tank and fires. During a CPU turn it calls the private `fireActive()` through a cast. |
| `skip(seconds)` | Fast-forwards synchronously by calling `tick(1/60, 1/60, true)` repeatedly, rendering every step. |
| `setTimeScale(n)` | Sets `debugScale`, which multiplies sim time. `0` freezes the sim. |

Useful one-liners in the browser console:

```js
__cc.game.state.phase                      // current GamePhase
__cc.game.state.tanks.map(t => t.score)    // scores
__cc.renderer.stats()                      // { fps, frameMs, particles, postFx }
__cc.audio.debug()                         // AudioContext state, voices, loops, peak
__cc.setTimeScale(4)                       // 4x simulation speed
```

### 2.7 QA and playtest scripts

The browser harnesses need `npm run dev` running and Chrome installed (the `sandbox/sim` scripts and the Node-only `qa-*` probes do not). They exit **0** on success and **2** on any console error, page error, failed request or failed check. Screenshots go to `shots/`, which is git-ignored.

| Script | Usage | What it does |
|---|---|---|
| `scripts/shot.mjs` | `node scripts/shot.mjs <url\|/path> [--out shots/x.png] [--size 1600x900] [--dpr 1] [--wait 1200] [--eval <js>]... [--then 300] [--steps <file\|json>] [--fps <ms>] [--quiet]` | General screenshots and scripted interaction. A step can be `{eval}`, `{wait}`, `{shot}`, `{key, hold?}`, `{click:[x,y]}`, `{drag:[x1,y1,x2,y2], ms}` or `{text}`. `--fps` reports `{fps, worstFrameMs}`. Run it with `--help` for full usage. |
| `scripts/playtest.mjs` | `node scripts/playtest.mjs [--weapons <ids\|all>] [--biome verdant] [--seed 7] [--size 1600x900] [--frames 0.35,0.9,1.6,2.6,4] [--out shots/play] [--base <url>]` | Fires each weapon once in a duel, aimed by an in-page search, and captures frames. |
| `scripts/score-game.mjs` | `node scripts/score-game.mjs [--mode classic\|gravity] [--biome verdant] [--seed 11] [--speed 4] [--out shots/score] [--size 1600x900] [--base <url>]` | Plays a complete game against the CPU and checks it against the score-mode rules: HUD, picker USED marks, `TURN x / 34`, the FINAL SHOT banner and the results screen, and that score = damage + skill bonus points (each `skillShot` right after its rival `damage`, matching `stats.skillPoints`). With `--mode gravity` it also checks interspace (no floor, asteroids ≥ 150 px apart in height, 3–5 bodies, no falls, no crates, the Comet arsenal), absorbed shots and the gravity HUD badge, and freezes on the first slingshots, body impacts, skill callout and SO CLOSE for screenshots. |
| `scripts/attract-check.mjs` | `node scripts/attract-check.mjs [--games 2] [--speed 10] [--out shots/attract] [--size 1600x900] [--base <url>] [--query <extra>]` | Fast-forwards attract games and checks that modes alternate, that every arsenal is spent, and that scores equal damage dealt. |
| `scripts/gravity-shots.mjs` | `node scripts/gravity-shots.mjs [--out shots/gw] [--size 1600x900] [--only start,aim,impact,hole,menus] [--base <url>]` | A Gravity Well screenshot tour, including the black-hole lens with post-processing on and off. |
| `scripts/qa-interspace-shots.mjs` | `node scripts/qa-interspace-shots.mjs [--out shots/interspace] [--size 1920x1080] [--biome galaxy] [--seed 7]` | Interspace tour: setup with crates disabled, aiming with flow lines (heavy and light weapon), a Comet frozen right after a slingshot and its impact, and a Classic regression frame. |
| `scripts/qa-*` | Ad-hoc arguments; see each file's header | 60 one-off probes from QA reviews (57 `qa-*.mjs` plus three `qa-perf-*.js` files) in the groups `code`, `feel`, `gameplay`, `gravity`, `perf`, `ux`, `visual` and `weapons`. The perf runner is `qa-perf-run.mjs <url> --scenario <file.mjs> [--size WxH] [--out dir] [--headed]`. About 12 of them import `src/` modules directly; several of those run in Node without a browser. |
| `sandbox/sim/*.ts`, `sandbox/sim-bench.ts` | `node --experimental-strip-types sandbox/sim/soak.ts` | Node-only sim soak, smoke, plan and stall checks, and a planner cost benchmark. |

---

## 3. Tech stack and design principles

### 3.1 Stack

| Layer | Technology |
|---|---|
| Language | TypeScript (strict), ES2022 |
| Bundler / dev server | Vite 7 |
| Scene rendering | Canvas 2D, with a `{ alpha: false }` context |
| Post-processing | WebGL2 with GLSL ES 3.00 shaders. Optional: the game falls back to Canvas2D. |
| Audio | WebAudio. Everything is synthesized; there are no audio files. |
| UI | Plain DOM and CSS. No framework. |
| Fonts | Local `public/fonts/` (Outfit and DM Sans, SIL OFL) |
| Tests | Node `node:test` with `node:assert/strict`, run directly on the `.ts` files |
| QA | Playwright driving installed Chrome |

### 3.2 Principles (from `DESIGN.md` §2 and how the code applies them)

1. **The simulation is deterministic and has no DOM.**
   - `src/sim/*` and `src/core/*` never call `Math.random()`, `Date.now()` or `window`.
   - All randomness goes through seeded `Rng` instances (`src/core/rng.ts`, mulberry32) with salts derived by `hashInt`.
   - The same config and inputs produce identical event streams, and the tests verify this.
2. **Presentation is event-driven and read-only.**
   - The sim exposes `GameState`, which everyone else reads, and emits `GameEvent`s synchronously on an `EventBus` (`src/core/events.ts`).
   - The renderer, audio, HUD and menus react to events and read state, but never mutate it. The only exceptions are QA code in `main.ts`: the `?weapon=` override and `__cc.fire`.
3. **Modules talk through contracts.**
   - `src/contracts.ts` defines `GameApi`, `RendererApi`, `BackgroundApi`, `TankRendererApi`, `EntityRendererApi`, `FxApi`, `PostFxApi`, `AudioApi`, `HudApi`, `MenusApi`, `InputApi`, `UiActions`, `InputDeps` and the shared per-frame types.
   - Each module writes `implements XApi`. Shared data lives in `src/core/*`.
4. **No runtime dependencies.**
   - `package.json` has only devDependencies. Every pixel and sound is procedural.
5. **The TypeScript is written to be stripped.**
   - Imports carry explicit `.ts` extensions and type-only imports use `import type` (`verbatimModuleSyntax`).
   - `enum`, `namespace` and constructor parameter properties are not allowed (`erasableSyntaxOnly`).
   - Together these let Node run the sim code directly.
6. **Performance rules.**
   - No allocations in per-frame loops: use pools, typed arrays and reused scratch objects.
   - Cache gradients, paths and sprites.
   - Never use `ctx.shadowBlur` or `ctx.filter` per frame; draw pre-rendered glow sprites with `'lighter'` compositing instead.
   - Upload terrain with dirty rectangles, and adapt quality to the frame rate.
7. **Fault isolation.**
   - The renderer wraps every module call in `try/catch` and logs each failure once per call site (`RendererCore.fail`).
   - `EventBus.emit` isolates handler errors.
   - If the WebGL pass throws, the renderer falls back to 2D.

---

## 4. System overview

### 4.1 Module and data/event flow (Mermaid)

```mermaid
flowchart LR
  subgraph Shell["src/main.ts (app shell)"]
    LOOP["loop / tick<br/>frame loop"]
    ONEV["onEvent<br/>event fan-out"]
    ACT["UiActions<br/>startMatch, pause, applySettings"]
    SET["Settings<br/>core/settings.ts"]
    TC["TimeControl<br/>core/time.ts"]
  end

  subgraph Sim["src/sim (deterministic)"]
    GAME["Game<br/>sim/game.ts"]
    PHYS["physics.ts"]
    WEAP["weapons.ts"]
    AI["ai.ts planShot"]
    TER["Terrain<br/>terrain.ts"]
    GEN["terrainGen.ts<br/>bodies.ts"]
  end

  STATE[("GameState<br/>read-only for others")]
  BUS{{"EventBus<br/>core/events.ts"}}

  subgraph Render["src/render"]
    RC["Renderer / RendererCore"]
    BG["Background"]
    TK["TankRenderer"]
    EN["EntityRenderer"]
    FX["Fx"]
    BOD["BodyRenderer"]
    PFX["PostFx WebGL2"]
  end

  AUD["AudioEngine<br/>src/audio"]
  HUD["Hud<br/>src/ui/hud.ts"]
  MEN["Menus<br/>src/ui/menus.ts"]
  INP["Input<br/>src/ui/input.ts"]

  INP -->|"setAngle, setPower, setMove, fire"| GAME
  HUD -->|"dock buttons call GameApi"| GAME
  LOOP -->|"update(simDt)"| GAME
  TC -->|"simDt with hit-stop and slow-mo"| LOOP
  GAME --- PHYS
  GAME --- WEAP
  GAME --- AI
  GAME --- TER
  GAME --- GEN
  GAME -->|owns| STATE
  GAME -->|emit| BUS
  BUS -->|single subscriber| ONEV
  ONEV --> RC
  ONEV --> AUD
  ONEV --> HUD
  ONEV --> MEN
  LOOP -->|"render(state, game, frame)"| RC
  LOOP -->|"update(dt, state, scale)"| AUD
  LOOP -->|"update(state, game, dt)"| HUD
  STATE -.->|read| RC
  STATE -.->|read| AUD
  STATE -.->|read| HUD
  RC --> BG
  RC --> TK
  RC --> EN
  RC --> FX
  RC --> BOD
  RC --> PFX
  FX -->|"FxHooks: hitStop, slowMo"| TC
  MEN -->|UiActions| ACT
  HUD -->|UiActions| ACT
  ACT --> SET
  SET -->|pushSettings| RC
  SET -->|pushSettings| AUD
```

### 4.2 Plain-text version

```text
              +--------------------------- src/main.ts (shell) ---------------------------+
              |  loop() -> tick():  Input.update -> Game.update -> Renderer.render         |
              |                     -> AudioEngine.update -> Hud.update -> Menus.update    |
              +---------------------------------------------------------------------------+
  keyboard/   |                                                                           |
  pointer --> Input --(GameApi)--> Game (src/sim) --owns--> GameState (read-only)        |
  HUD dock --(GameApi)------------^     |                         |                       |
              |                         | emit (sync)             | read every frame     |
              |                         v                         v                       |
              |                     EventBus --> onEvent --> Renderer --> scene canvas ---+--> PostFx (WebGL2) --> screen
              |                                     |        (Background, Tanks,         |    (or 2D fallback grade)
              |                                     |         Entities, Fx, Bodies,       |
              |                                     |         Camera, TerrainLayer,       |
              |                                     |         Decor, Overlay)             |
              |                                     +------> AudioEngine --> speakers     |
              |                                     +------> Hud  (DOM #hud)              |
              |                                     +------> Menus (DOM #overlay)         |
              |  Fx --FxHooks--> TimeControl (hit-stop, slow-mo) --> simDt               |
              |  Menus/Hud --UiActions--> shell (startMatch, pause, applySettings, ...)   |
              +---------------------------------------------------------------------------+
```

### 4.3 Contracts and implementers (`src/contracts.ts`)

| Interface | Implementer (file) | Constructed as | Key members |
|---|---|---|---|
| `GameApi` | `Game` (`src/sim/game.ts`) | `new Game()` | `state`, `events`, `newMatch`, `update`, `setPaused`, `canControl`, `setAngle`/`adjustAngle`, `setPower`/`adjustPower`, `setMove`, `selectWeapon`, `cycleWeapon`, `fire`, `aimGuide(maxLength)`, `lastShotPath(player)` |
| `RendererApi` | `Renderer extends RendererCore` (`src/render/renderer.ts`, `src/render/core/rendererCore.ts`) | `new Renderer(stage, time, options?)` | `hooks`, `quality`, `render`, `handleEvent`, `onRoundStart`, `resize`, `screenToWorld`, `worldToScreen`, `applySettings`, `stats`, `thumbnail` |
| `FxHooks` | Built inside `RendererCore` (`renderer.hooks`) | n/a | `shake`, `shockwave`, `chroma`, `flash`, `hitStop`, `slowMo`, `focus` |
| `BackgroundApi` | `Background` (`src/render/background.ts`) | `new Background()` | `setBiome`, `update`, `drawBack`, `drawFront`, `thumbnail` |
| `TankRendererApi` | `TankRenderer` (`src/render/tanks.ts`) | `new TankRenderer()` | `draw(ctx, tank, TankDrawInfo)` |
| `EntityRendererApi` | `EntityRenderer` (`src/render/entities.ts`) | `new EntityRenderer()` | `update`, `handleEvent`, `drawCrates`, `drawProjectiles`, `clear` |
| `FxApi` | `Fx` (`src/render/fx.ts`) | `new Fx(hooks)` | `handleEvent`, `update`, `drawBack`, `drawFront`, `lights`, `particleCount`, `setQuality`, `clear` |
| `PostFxApi` | `PostFx` via `createPostFx()` (`src/render/postfx.ts`) | returns `null` without WebGL2 | `canvas`, `resize`, `render(source, PostFxFrame)`, `dispose` |
| `AudioApi` | `AudioEngine` (`src/audio/audio.ts`) | `new AudioEngine()` | `unlock`, `setVolumes`, `setMusic`, `handleEvent`, `update`, `ui`, `setDucked` |
| `HudApi` | `Hud` (`src/ui/hud.ts`) | `new Hud(actions)` | `mount`, `setVisible`, `reset`, `update`, `handleEvent`, `toggleWeaponPicker`, `isWeaponPickerOpen` |
| `MenusApi` | `Menus` (`src/ui/menus.ts`) | `new Menus(actions)` | `mount`, `show(screen, state?)`, `current`, `back`, `handleEvent`, `update` |
| `InputApi` | `Input` (`src/ui/input.ts`) | `new Input(deps)` | `attach`, `detach`, `update(dt)` |
| `UiActions` | object literal `actions` in `src/main.ts` | n/a | `startMatch`, `rematch`, `quitToMenu`, `pause`, `resume`, `applySettings`, `getSettings`, `uiSound`, `thumbnail` |
| `InputDeps` | object literal in `src/main.ts` | n/a | `game`, `screenToWorld`, `onPause`, `onToggleWeapons`, `uiSound`, `isBlocked` |

Other shared contract types:
- `ViewInfo`: the visible world rectangle, `scale`, `cw`/`ch`, `dpr`, `time`, `dt`, `quality` and `reducedMotion`.
- Per-frame and lighting types: `LightSource`, `TankDrawInfo`, `RenderFrame`, `RenderStats`.
- Post-processing types: `Shockwave`, `Lens`, `PostFxFrame`.
- Enumerations: `UiSound`, `MusicMode` (`menu | battle | victory | defeat | off`) and `MenuScreen` (`none | main | setup | pause | settings | help | matchOver`).

`BodyRenderer` (`src/render/bodies.ts`) is not part of the contracts; the render core owns it directly.

---

## 5. Runtime: boot, app flow and the frame loop

### 5.1 Boot sequence

```mermaid
sequenceDiagram
  autonumber
  participant HTML as index.html
  participant Main as src/main.ts
  participant Mods as Modules
  participant Win as window
  HTML->>HTML: build the app, stage, hud and overlay layers, preload fonts
  HTML->>Main: load module /src/main.ts
  Main->>Main: import base.css, hud.css, menus.css
  Main->>Main: parse URL params into urlBiome, urlMode, urlSeed, urlDifficulty, urlWeapon, urlMute, overrides
  Main->>Main: settings = loadSettings() merged with overrides
  Main->>Mods: new TimeControl(), new Game() (idle attract state)
  Main->>Mods: new Renderer(stage, time), new AudioEngine()
  Main->>Mods: new Hud(actions) mounted on the hud layer, new Menus(actions) on the overlay layer
  Main->>Mods: new Input(deps).attach(stage)
  Main->>Mods: game.events.on(onEvent)
  Main->>Win: visibilitychange handler, one-shot audio unlock on pointerdown or keydown
  Main->>Win: window.__cc = cc
  Main->>Mods: pushSettings()
  alt play=cpu or play=duel
    Main->>Mods: startMatch(qaConfig(play))
  else otherwise
    Main->>Mods: startAttract(), then menus.show('main') unless play=attract
  end
  Main->>Win: document.fonts.load('700 32px Outfit')
  Main->>Win: requestAnimationFrame(loop)
```

Notes:
- `index.html` stacks three full-screen layers inside `#app`: `#stage` for the canvases, `#hud` and `#overlay`. The HUD and overlay roots use `pointer-events: none`, and interactive children opt back in. The page also sets `touch-action: none` and disables text selection.
- The `Game` constructor calls `newMatch(DEFAULT_CONFIG)`: two normal CPUs, attract on, Verdant, seed 20240. This means renderers always have a valid state, even before the first real match.
- The browser only allows audio after a user gesture. The capture-phase `pointerdown` and `keydown` listeners call `audio.unlock()` once and then remove themselves.
- Hiding the tab cancels rAF and pauses a running match. Showing it again resets `last` and restarts rAF.

### 5.2 App state flow

The shell keeps `mode: AppMode = 'boot' | 'menu' | 'match'`. In `'menu'` the attract battle runs behind the menus. The current screen is `menus.current()`. In the diagram, `menu` is the attract battle with the `Menus` overlay on top, and `match` is a real game with the HUD visible.

```mermaid
stateDiagram-v2
  [*] --> boot
  boot --> menu : no play param, or play=attract
  boot --> match : play=cpu or play=duel

  state menu {
    [*] --> main
    main --> setup : Play vs CPU / Local Duel / Gravity Well
    main --> settings : push
    main --> help : push
    settings --> main : back
    help --> main : back
    setup --> main : back
  }

  menu --> match : SetupScreen calls actions.startMatch(config)

  state match {
    [*] --> playing
    playing --> paused : Esc / P / pause button / tab hidden
    paused --> playing : Resume
    paused --> pauseSub : Settings / How to Play
    pauseSub --> paused : back
    playing --> pending : sim emits matchOver
    pending --> results : MATCH_SCREEN_DELAY elapsed (real time)
    results --> playing : Rematch (new random seed)
  }

  match --> menu : quitToMenu (Quit to Menu while paused, or Main Menu on results)
```

The transition functions are all in `src/main.ts`:

| Function | Effect |
|---|---|
| `startAttract()` | Sets `mode = 'menu'` and clears `pendingScreen`. Calls `time.reset()`, unpauses, then `game.newMatch(attractConfig())`. Hides the HUD, ducks audio and switches to `menu` music. `attractConfig()` sets up CPU Azure (hard) vs CPU Blaze (normal) with `crates: true` and `attract: true`. |
| `startMatch(config)` | Sets `mode = 'match'`. Stores a normalized copy in `lastConfig`: a mode other than `'gravity'` becomes `'classic'`, `crates` is forced to `false` in Gravity Well, and `attract` is forced to `false`. Resets time, unpauses, calls `menus.show('none')`, shows the HUD, un-ducks audio and calls `game.newMatch(lastConfig)`. |
| `quitToMenu()` | `startAttract()` followed by `menus.show('main')`. |
| `pause()` | Only acts when `mode === 'match'`, the game is not paused or over, no results screen is pending and no menu is open. Closes the picker, calls `game.setPaused(true)`, ducks audio and shows `menus.show('pause', state)`. |
| `resume()` | Unpauses, un-ducks audio, hides menus and resets `last` so the first frame back has no time jump. |
| `actions.rematch()` | `startMatch({ ...lastConfig, seed: randomSeed() })`. |

**Esc routing.** `InputDeps.onPause` handles Esc and P in this order:
1. Close the weapon picker if it is open.
2. Otherwise call `menus.back()` if a menu is shown.
3. Otherwise call `pause()`.

`Menus` also has its own capture-phase key handler, and it ignores a duplicate back request that arrives within 120 ms (`keyBackAt`).

**Attract chaining is done by the sim.** In attract mode, `Game.endGame()` never emits `matchOver`. Instead it flips `config.mode` with `flipMode()`, increments `gameIndex` and calls `startGame()` again.

**Shell reaction to `matchOver`** (non-attract only, in `onEvent`):
1. Sets `pendingScreen = { 'matchOver', left: MATCH_SCREEN_DELAY }` (1.4 s at the time of writing) and closes the picker.
2. If there is a winner, calls `renderer.hooks.focus()` on the winning tank with `WINNER_FOCUS_ZOOM` (1.28) for `WINNER_FOCUS_TIME` (`MATCH_SCREEN_DELAY + 1.6`).
3. Calls `audio.setMusic('defeat')` when exactly one human played and that human lost, and `'victory'` otherwise. The audio engine redirects this to its result-specific score.
4. `tick()` counts `pendingScreen` down in **real** time, then calls `menus.show('matchOver', state)`.

### 5.3 The frame loop

```mermaid
sequenceDiagram
  participant RAF as rAF
  participant Shell as main.ts loop/tick
  participant TC as TimeControl
  participant In as Input
  participant G as Game
  participant Bus as EventBus
  participant R as Renderer
  participant A as AudioEngine
  participant H as Hud
  participant M as Menus

  RAF->>Shell: loop(now)
  Shell->>Shell: realDt = clamp(now - last, 0, 0.1)
  alt not paused
    Shell->>TC: step(realDt)
    TC-->>Shell: scaled dt (0 during hit-stop, x scale in slow-mo)
    Shell->>Shell: simDt = dt x debugScale
  else paused
    Shell->>Shell: simDt = 0 (hit-stop and slow-mo do not tick)
  end
  Shell->>Shell: worldDt = realDt (0 while paused), clock += worldDt
  Shell->>In: update(realDt) for held keys, repeat and drive
  Shell->>G: update(simDt)
  loop while stepAcc holds a full MAX_SUBSTEP (1/240 s)
    G->>G: substep(MAX_SUBSTEP)
  end
  G->>Bus: emit(GameEvent), synchronous, from substeps and phaseLogic
  Bus->>Shell: onEvent(e)
  Shell->>R: handleEvent(e, state)
  Shell->>A: handleEvent(e, state)
  Shell->>H: handleEvent(e, state)
  Shell->>M: handleEvent(e, state)
  Shell->>Shell: pendingScreen countdown (realDt)
  Shell->>R: render(state, game, frameInfo)
  Shell->>A: update(simDt, state, time.scale)
  Shell->>H: update(state, game, worldDt)
  Shell->>M: update(realDt, state)
```

#### Three clocks

| Clock | Source | Used by |
|---|---|---|
| `realDt` | Wall time, clamped to 0.1 s | `Input.update`, `Menus.update`, the results countdown |
| `worldDt` | `realDt`, or 0 while paused | Presentation clock: `RenderFrame.time` and `RenderFrame.realDt` (camera, shake decay, flashes), `Hud.update` (banners, toasts). Freezing it stops cinematics from playing out behind the pause menu. |
| `simDt` | `TimeControl.step(realDt) × debugScale`; 0 while paused or during hit-stop | `Game.update`, `RenderFrame.dt`, `ViewInfo.dt`, particles, trails, audio |

#### Hit-stop and slow-mo (`src/core/time.ts`, `TimeControl`)

- `hitStop(s)` freezes sim time. Each request is capped at 0.25 s, and when requests overlap the longer one wins.
- `slowMo(scale, s)` clamps `scale` to 0.05–1. The slow scale holds, then eases back to 1 with a smoothstep over the last 35 % of the duration.
- `scale` is the current multiplier. It is 0 during hit-stop, and audio uses it to bend pitch.
- `reset()` clears everything; `startMatch` and `startAttract` call it.

The sim never calls these. They are driven through `FxHooks`, which forward to `TimeControl` unless reduced motion is on:
- `fx/explosions.ts` calls `hitStop(0.07)` for heavy blasts.
- `fx/events.ts` calls `hitStop(0.06)` for direct hits.
- The final-shot cinematic (`finalShotCinematic` in the FX layer) calls `slowMo(0.3, 1.4)` and `focus(x, y, 1.35, 1.6)`.

`__cc.skip(seconds)` calls `tick(1/60, 1/60, true)` directly, so it bypasses `TimeControl`.

---

## 6. Data model

All of these types are in `src/core/types.ts` unless noted otherwise. The sim owns and mutates the state; everyone else only reads it.

### 6.1 Configuration

| Type | Definition |
|---|---|
| `PlayerIndex` | `0 \| 1` |
| `PlayerKind` | `'human' \| 'cpu'` |
| `Difficulty` | `'easy' \| 'normal' \| 'hard'` |
| `GameMode` | `'classic' \| 'gravity'` |
| `PlayerConfig` | `{ name, kind, difficulty }` |
| `MatchConfig` | `{ players: [PlayerConfig, PlayerConfig], mode, biome: BiomeId \| 'random', crates, seed, attract }` |

`seed` is the master seed. Each game derives its own seed as `hashInt(cfg.seed + (gameIndex + 1) * 7919)`. When `attract` is true, both players are treated as CPU (`Game.isCpu`).

### 6.2 `GameState`

| Field | Meaning |
|---|---|
| `config` | Normalized copy of the `MatchConfig`. In attract mode the sim flips `config.mode` between games. |
| `phase`, `phaseTime` | Current `GamePhase` and the seconds spent in it. `setPhase()` resets the timer. |
| `paused` | Set by `setPaused()`. |
| `round` | Always 1. |
| `turn` | 1-based turn counter. |
| `activePlayer` | `PlayerIndex` |
| `biome`, `seed` | Resolved biome and terrain seed for this game. |
| `wind` | In [-10, 10] after biome scaling, rounded to 0.1. |
| `gravity` | `GRAVITY` (520) × `biome.gravityScale` (0.2 in the space biomes: drift gravity only; the bodies dominate). |
| `terrain` | `Terrain` instance. A new object each game; the renderer uses the change of identity to detect a new game. |
| `tanks` | `[TankState, TankState]` |
| `projectiles`, `hazards`, `crates` | Arrays mutated in place. |
| `bodies` | `GravityBody[]`. Empty in classic games. |
| `matchWinner` | `PlayerIndex \| null` |
| `cpuThinking` | True while a CPU is planning or animating its aim. |
| `nextId` | Monotonic entity id source. |

### 6.3 Entities

| Type | Fields |
|---|---|
| `TankState` | Identity and pose: `index`; `x`, `y` (bottom centre of the treads); `vy`, `airborne`, `fallStartY`; `tilt` (radians, clockwise positive). Aim: `angle` (degrees, world-absolute: 0 = right, 90 = up), `power` (0–100). Score mode: `score` (damage points + skill bonus points), `damageTaken`, `shield`. Resources: `fuel`, `alive`, `weapon`, `ammo: Record<WeaponId, number>`. Animation drivers: `moveDir`, `treadPhase`, `recoil`, `hitFlash`. `stats: { shots, hits, damageDealt, skillPoints, bestShot: { points, kinds } \| null }`. |
| `ProjectileState` | `id`, `weapon`, `owner`; `x`, `y`, `vx`, `vy`; `age`; `mode: string` (in practice `'ballistic'`, `'drill'`, `'homing'`, `'star'` or `'beacon'`); `bounces`, `fragment`, `rotation`; `data: Record<string, number>` (scratch values; `data.dead` marks removal, `data.v0` the launch speed, `data.sling` the bitmask of bodies slingshotted, `data.impactScale` the Comet's damage multiplier) |
| `HazardState` | `id`; `kind: HazardKind` (`'lava' \| 'tesla' \| 'singularity' \| 'beam' \| 'quake'`); `weapon`, `owner`; `x`, `y`, `vx`, `vy`; `age`, `life`, `radius`; `data` |
| `CrateState` | `id`; `x`, `y` (bottom of the crate); `vy`; `weapon`, `amount`; `landed`; `parachute` (1 → 0); `sway`, `age` |
| `GravityBody` | `id`, `kind: GravityBodyKind` (`'planet' \| 'gasGiant' \| 'moon' \| 'blackHole'`); `x`, `y`; `radius` (the solid radius, or the event horizon for a black hole); `mu`; `seed`, `ring`, `tilt` |

### 6.4 Game phase state machine

`GamePhase = 'intro' | 'aiming' | 'flight' | 'settle' | 'turnEnd' | 'matchOver'`. Transitions happen in `Game.phaseLogic()` (`src/sim/game.ts`), plus `beginTurn()`, `fireActive()`, `nextTurn()` and `endGame()`.

```mermaid
stateDiagram-v2
  state "settle with endTimer running" as countdown
  [*] --> intro : startGame emits matchStart and roundStart
  intro --> aiming : INTRO_TIME passed and both tanks landed (beginTurn)
  intro --> aiming : INTRO_TIME + 4 s fallback, forceGround then beginTurn
  aiming --> flight : fireActive spawns a projectile
  aiming --> settle : fireActive with an instant weapon (Aegis)
  flight --> settle : no projectiles and no hazards left
  flight --> settle : FLIGHT_TIMEOUT reached, forceResolve fizzles everything
  settle --> turnEnd : field quiet, SETTLE_MIN_TIME passed, shots remain
  settle --> countdown : field quiet and no shots remain
  countdown --> settle : a crate was collected, game reopens
  countdown --> matchOver : GAME_OVER_DELAY passed (endGame, normal match)
  countdown --> intro : ATTRACT_NEXT_GAME_DELAY passed (endGame, attract flips mode)
  turnEnd --> aiming : TURN_END_TIME passed, nextTurn to a player with shots
  turnEnd --> settle : nobody has shots left
  matchOver --> [*]
```

| Phase | Timing constants | Notes |
|---|---|---|
| `intro` | `INTRO_TIME` 2.2 s, fallback after +4 s | Tanks spawn `INTRO_DROP` (260 px) above their pads and fall in. Intro landings emit `tankLanded { intro: true }` and deal no damage. |
| `aiming` | none (no turn timer); `AIM_UNSETTLED_LIMIT` 6 s stuck guard | `canControl()` is true only here, for a non-CPU, unpaused active player. Driving does not end the turn. A tank still falling or tipping for 6 s is put down with `forceGround()`. |
| `flight` | `FLIGHT_TIMEOUT` 15 s; in gravity mode `FLIGHT_TIMEOUT_GRAVITY` = `PROJECTILE_MAX_AGE_GRAVITY + 8` = 28 s | The flight timeout is a safety net. |
| `settle` | `SETTLE_MIN_TIME` 0.55 s; `SETTLE_TIMEOUT` 9 s, which triggers `forceGround()` | "Quiet" means the terrain is not settling, no tank is airborne, and no unparachuted crate is falling. |
| `turnEnd` | `TURN_END_TIME` 0.45 s | Emits `turnEnd` and may spawn a crate (`maybeSpawnCrate()`). |
| `matchOver` | `GAME_OVER_DELAY` (0.7 s at the time of writing) before it is entered | Terminal state. Emits `matchOver { winner, scores }`. |

The CPU has its own sub-stages inside `aiming` (constants in `game.ts`): `CPU_PLAN → CPU_DRIVE → CPU_AIM → CPU_HOLD → CPU_DONE`. See §8.10.

### 6.5 Shared core modules (`src/core/*`)

| File | Contents |
|---|---|
| `constants.ts` | World size `WORLD_W × WORLD_H` = 1920 × 1080, `BEDROCK_ROWS` 26, `SOLID_ALPHA` 128. Ballistics: `GRAVITY` 520, `WIND_ACCEL` 7.5, `MAX_WIND` 10, muzzle speed 170–1120, `MAX_SUBSTEP` 1/240, `PROJECTILE_MAX_AGE` 14, `OUT_OF_BOUNDS_MARGIN` 220. Tank geometry `BASE_*` × `TANK_SCALE` (1.3). Gameplay: fuel, driving, fall damage, `EDGE_PADDING`, pacing. Gravity Well and crate constants. |
| `weapons.ts` | `WeaponId` (17 ids), `WeaponDef`, `WEAPONS`, `WEAPON_ORDER`, `CRATE_WEAPONS` (filtered by `inCrates`), `startingAmmo()`, `ExplosionKind`, `SoundProfile`. Each entry's comment is the behaviour spec. |
| `biomes.ts` | `BiomeId`, `BiomeDef` (`name`, `space?`, `gravityScale`, `windScale`, `terrain: { style, base, amplitude, roughness, surfaceDepth }`, `ambient`, `palette`, `grade`), `BIOMES`, `BIOME_IDS`, `SPACE_BIOME_IDS` |
| `types.ts` | All state and config types (§6.1–6.3) |
| `events.ts` | `GameEvent` union, `EventBus`, `DamageSource`, `GameEventType`, `GameEventOf<T>`, `GameEventHandler` |
| `rules.ts` | `shotsLeft()`, `availableWeapons()`, `tankWear()`, `leader()`, `gameProgress()` |
| `gravity.ts` | `bodyAccel()` (softened inverse square, capped, allocation-free), `bodyAt()`, `surfacePull()` |
| `geometry.ts` | `hullPoint()`, `turretPivot()`, `muzzlePoint()`, `tankCenter()`, `muzzleVelocity()` |
| `rng.ts` | `Rng` (mulberry32 with `next`, `range`, `int`, `chance`, `sign`, `pick`, `gaussian`, `fork`, `shuffle`), `hashInt`, `hash1`, `hash2`, `makeNoise1D`/`2D`, `fbm1D`/`2D` |
| `math.ts` | `Vec2`, `DEG`, `TAU`, clamp, lerp, smoothstep, damp, approach, wrap, easing functions |
| `color.ts` | `hexToRgb`, `rgba`, `mixHex`, `shadeHex`, `packRGBA`, `samplePalette` and related helpers |
| `teams.ts` | `TEAMS`: Azure `#3fc1ff` (`--c-p0`) and Blaze `#ff7448` (`--c-p1`) |
| `settings.ts` | `Settings`, `DEFAULT_SETTINGS`, `loadSettings`, `saveSettings`, `sanitizeSettings`, `Quality`, `AimGuide` |
| `time.ts` | `TimeControl` (§5.3) |

---

## 7. Event catalog

`GameEvent` is a discriminated union in `src/core/events.ts`. Events are emitted synchronously by `Game.emit()` and by `src/sim/weapons.ts` through the `SimCtx` services. The **only** subscriber is `onEvent` in `src/main.ts`, which forwards each event in this fixed order:

1. `onRoundStart(state)` runs first, and only for `roundStart`. It calls `renderer.onRoundStart`, then `hud.reset`, applies the `?weapon=` override, and sets battle music for non-attract games.
2. `renderer.handleEvent`, which forwards to `Fx.handleEvent` (`src/render/fx/events.ts`), `EntityRenderer.handleEvent` and `BodyRenderer.handleEvent`, then runs its own switch.
3. `audio.handleEvent`
4. `hud.handleEvent`
5. `menus.handleEvent`, which forwards to `MatchOverScreen.track()` for the best-shot stats.
6. Shell logic for `matchOver`.

In the table, "Audio" means `AudioEngine.handleEvent`. Its `default:` branch assigns the event to `never`, so it must handle every event type.

| Event | Fires when (where) | Key payload | Consumers |
|---|---|---|---|
| `matchStart` | Every `startGame()`, including each chained attract game (`game.ts`) | `config` | EntityRenderer (clear), Audio, Menus (cached state), MatchOverScreen (reset stats) |
| `roundStart` | Right after `matchStart`; once per game | `round` (always 1), `biome`, `seed` | Shell `onRoundStart`; RendererCore (rebuild terrain layer, background, decor, bodies); EntityRenderer; Fx; Audio; Hud |
| `tankLanded` | A tank touches down after the intro drop, a collapse or a teleport (`Game.land()`) | `player`, `x`, `y`, `fallDistance`, `damage`, `intro` | Fx (dust), Audio |
| `turnStart` | `beginTurn()` | `player`, `turn`, `wind`, `previousWind`, `shotsLeft: [n, n]` | Audio (turn chime), Hud (banner, wind gauge) |
| `turnSkip` | `nextTurn()` when the other player has no shots left | `player` | Audio, Hud (toast) |
| `weaponSelect` | `pickWeapon()` from select or cycle | `player`, `weapon` | Audio, Hud |
| `drive` | Driving starts or stops (`setMoveDir`) | `player`, `moving` | Audio (engine), Hud |
| `fire` | `fireActive()` | `player`, `weapon`, muzzle `x`/`y`, `angle`, `power` | RendererCore (camera kick and trauma), Fx (muzzle flash), Audio, Hud (clears turn banner), MatchOverScreen |
| `lastShot` | Right after the `fire` of the game's final shot; once, guarded by `lastShotAnnounced` | `player`, `weapon` | Fx (arms the final-shot cinematic), Audio (riser), Hud (FINAL SHOT banner) |
| `utility` | Instant weapon applied (`applyUtility` in `sim/weapons.ts`) | `player`, `weapon`, `x`, `y`, `amount` | Fx, Audio, Hud ("Shield up +N" toast for Aegis) |
| `split` | Trident, Starfall or Fireworks splits | `weapon`, `x`, `y`, `count` | EntityRenderer, Fx, Audio |
| `bounce` | Skipstone skip or Ricochet rebound | `weapon`, `x`, `y`, `speed` | EntityRenderer, Fx, Audio |
| `drill` | Burrower starts or stops drilling | `phase: 'start' \| 'end'`, `x`, `y` | EntityRenderer, Fx, Audio |
| `lockOn` | Seeker acquires its target | `x`, `y`, `target` | Fx (reticle ping), Audio |
| `explosion` | Any blast (`Game.blast`, `sim/weapons.ts`) | `weapon`, `kind: ExplosionKind`, `x`, `y`, `radius`, `owner`, `primary` | RendererCore (crater glow, decor knock-off), Fx (`explode` recipe), Audio |
| `bodyImpact` | Gravity Well: a projectile is absorbed by a body | `bodyId`, `kind`, `x`, `y`, `weapon`, `owner` | BodyRenderer (flash), Fx, Audio |
| `slingshot` | Gravity Well: a projectile first comes within `SLINGSHOT_RANGE` × radius of a body | `bodyId`, `x`, `y`, `speed` | BodyRenderer (pulse), EntityRenderer (trail boost), Fx, Audio (doppler whoosh) |
| `mound` | Earthmaker mound, or cooled lava | `x`, `y`, `radius` | Fx, Audio |
| `damage` | `Game.damageTank()` | `target`, `amount` (points scored), `absorbed`, `x`/`y`, `weapon: WeaponId \| 'fall'`, `direct`, `by`, `scorer`, `scoreAfter` (excludes any skill bonus) | Fx (score popup), Audio (score chime), Hud (score count-up), MatchOverScreen |
| `skillShot` | Right after a `damage` the shooter scores against the rival during a shot whose skill record has `bonus > 0` (`Game.damageTank`) | `player` (scorer), `kinds: SkillKind[]` (display order; `'slingshot'` once per distinct body), `bonus` (fraction, at most `SKILL_BONUS_CAP`), `points` (this instance's extra, already added to `score` and `stats.skillPoints`), `x`/`y` (the damaged tank) | Fx (one growing gold callout per shot; starburst, slow-mo and focus on the first), Audio (fanfare and bonus chime), Hud (gold "+N BONUS" chip), MatchOverScreen (skill bonus, best trick shot) |
| `nearMiss` | Once per shot, at the first blast whose edge passes within `NEAR_MISS_DISTANCE` (70 px) of the rival's hull before the shot has hit them | `player` (shooter), `x`/`y` (blast centre), `distance` | Fx ("SO CLOSE"), Audio (crowd "ohh") |
| `shieldUp` | Aegis applied | `target`, `amount` | Fx, Audio (the HUD's shield toast comes from `utility`) |
| `shieldBreak` | A shield is depleted (`damageTank`) | `target`, `x`, `y` | Fx, Audio, Hud (toast) |
| `lightning` | A Tesla arc, either damaging or cosmetic | `x1`, `y1`, `x2`, `y2`, `target \| null` | Fx, Audio |
| `singularity` | Singularity opens or collapses | `phase: 'open' \| 'collapse'`, `x`, `y`, `radius` | Fx, Audio (held hum) |
| `beam` | Sunbeam mark, fire and end | `phase: 'mark' \| 'fire' \| 'end'`, `x`, `y`, `halfWidth` | Fx, Audio (held roar) |
| `lava` | A Magma blob spawns or cools | `phase: 'spawn' \| 'cool'`, `x`, `y` | Fx, Audio |
| `quake` | A Faultline eruption step | `x`, `y`, `step` | Fx, Audio |
| `teleport` | Blink Beacon (`Game.teleport`), followed by `tankLanded` | `player`, `fromX`, `fromY`, `toX`, `toY` | EntityRenderer, Fx, Audio |
| `fizzle` | A projectile ends without effect: max age, a blink on a tank or off-world, or a flight timeout | `weapon`, `x`, `y` | Fx, Audio |
| `crate` | A supply crate spawns, lands or is collected | `phase: 'spawn' \| 'land' \| 'collect'`, `id`, `x`, `y`, `weapon`, `amount`, `by` | EntityRenderer, Fx, Audio, Hud (toast) |
| `dirtFall` | Terrain is collapsing; throttled to every `DIRT_EVENT_INTERVAL` (0.125 s) | `x0`, `x1`, `amount` | Fx, Audio (rumble loop) |
| `outOfBounds` | A projectile goes past `OUT_OF_BOUNDS_MARGIN` to the left, right or bottom (and the top in interspace) | `weapon`, `x`, `y` | Fx (final-shot miss cue), Audio |
| `turnEnd` | Settle completes and shots remain | `player` | Audio, Hud, MatchOverScreen |
| `matchOver` | `endGame()` in a non-attract game | `winner \| null`, `scores: [n, n]` | Shell (results timer, winner focus, music), Fx (confetti), Audio (stinger), Hud, Menus, MatchOverScreen |

The union has **35** event types. Besides the consumers listed, `Hud.handleEvent` also watches `explosion`, `bodyImpact`, `utility`, `teleport`, `fizzle`, `outOfBounds`, `mound` and `turnEnd` to clear the final-shot pill once the last shot lands or leaves.

`EventBus` (`src/core/events.ts`):
- `on(handler)` returns an unsubscribe function.
- `emit(e)` iterates over a **copy** of the handler list and wraps each call in `try/catch`, logging `[events] handler failed for <type>`.
- `clear()` removes all handlers.

---

## 8. Simulation

Files in `src/sim/`:

| File | Contents |
|---|---|
| `game.ts` | `class Game implements GameApi`: phases, fixed timestep, tanks, blasts and scoring, crates, the CPU driver, the aim guide, attract chaining |
| `physics.ts` | `integrate`, `stepFlight` (velocity Verlet with bodies), `sweep`, `sweepBodies`, `traceBallistic`, `windAccel`, `gravityAccel`, tread and ground helpers |
| `weapons.ts` | `updateProjectile`, `updateHazard`, `finishHazard`, `applyUtility`, per-weapon behaviour through `SimCtx` |
| `ai.ts` | `planShot()`, the `Planner` class, the difficulty model, weapon scoring, `planStats` |
| `terrain.ts` | `class Terrain`: the bitmap, queries, edits and collapse |
| `terrainGen.ts` | `generateTerrain`, `makeDirtPainter`, `makeBasaltPainter` |
| `bodies.ts` | `generateBodies()` for Gravity Well |
| `islands.ts` | `generateIslands()`: floating-asteroid "interspace" battlefields for the space biomes (terrain style `'islands'`, called by `generateTerrain()`): one home rock per tank at heights at least `ISLAND_MIN_HEIGHT_GAP` (150 px) apart, 1–3 drifting rocks, `terrain.floor = false`, `terrain.collapse = false` |
| `scenario.ts` | Test and sandbox helpers only: `flatScenario`, `flatTerrain`, `placeTank`, `runUntil`, `spaceScenario` (a real floating-rock game in player 0's first aiming phase) |

### 8.1 Game setup: `newMatch(config)` and `startGame()`

1. `newMatch` normalizes the config: it copies the players, a missing mode becomes `'classic'`, and `seed` becomes a u32. It then resets `gameIndex` and `prevBiome` and calls `startGame()`.
2. `startGame()`:
   1. Computes the game seed as `hashInt(cfg.seed + (gameIndex + 1) * 7919)`.
   2. Chooses the biome family: `SPACE_BIOME_IDS` in gravity mode, `BIOME_IDS` otherwise. A biome from the wrong family counts as `'random'`, and a random pick avoids `prevBiome`.
   3. Builds the battlefield: `generateTerrain(def, seed)`, then `state.gravity = GRAVITY × gravityScale`, `state.bodies = generateBodies(...)` (gravity mode only), and the painters.
   4. Places the tanks at `gen.spawns[i]`, `INTRO_DROP` above the ground (their landing pads in interspace) and airborne, with angles 45° and 135°, power 60, `fuel = FUEL_PER_GAME` (600), `weapon = 'ember'` and `ammo = startingAmmo(mode)`.
   5. Emits `matchStart`, then `roundStart`.

### 8.2 Turns and rules as implemented

**`beginTurn(player)`:**
- **Wind:** the first turn rolls `rng.range(-MAX_WIND, MAX_WIND) × windScale`. Later turns drift by `rng.range(-3, 3) × windScale`, clamped to ±10 and rounded to 0.1.
- Increments `turn` and sets `activePlayer`.
- Moves the selected weapon on to the next available one if it has no ammo left.
- Sets up the CPU stage when the player is a CPU.
- Emits `turnStart`.

**`nextTurn()`:**
- If the other player has shots, it becomes their turn.
- If only the current player has shots, it emits `turnSkip` and the current player goes again. This only happens when crate bonuses gave them extra shots.
- If neither player has shots, the phase goes back to `settle` and the end-of-game countdown starts.

**`fireActive()`:**
- Decrements ammo, increments `stats.shots`, sets `recoil` and emits `fire`.
- Spawns the projectile at `muzzlePoint(tank)` with velocity `muzzleVelocity(angle, power)`. `powerToSpeed(p)` = `170 + 950 × p/100`.
- Instant weapons (`aegis`) apply immediately and go straight to `settle`.
- Emits `lastShot` when this shot leaves both arsenals empty.

**Scoring (`damageTank`):**
1. The shield absorbs first: `absorbed = min(shield, amount)`.
2. `points = amount − absorbed`. The points are added to `target.damageTaken` **and to the opponent's `score`**, whoever caused the damage.
3. Emits `shieldBreak` if the shield reached 0, then `damage`.
4. `stats.hits` and `stats.damageDealt` only count damage dealt to the rival.
5. **Skill bonus.** If the damage belongs to the current shot (a blast, fragment or hazard of it), the shooter scores it against the rival, and the shot's skill record has `bonus > 0`, then `extra = round(points × bonus)` is added to the shooter's `score` and `stats.skillPoints`, `stats.bestShot` keeps the best per-shot total, and `skillShot` is emitted. Falls, self-damage and absorbed damage never earn a bonus.

**Blast model (`Game.blast`):**
1. Emits `explosion`.
2. Carves `terrain.carveCircle(x, y, R, scorch = 1)`.
3. A direct hit deals the full damage `D`. Other tanks within `R + TANK_HIT_RADIUS` take `round(D × (0.25 + 0.75 × (1 − max(0, d − 6) / reach)))`.
4. Crates within `R + CRATE_SIZE` are collected for the owner.

Blasts never push tanks.

**Falls.** In Gravity Well (interspace) tanks are **anchored** after the intro landing: they never fall again and take no fall damage, and if the rock under them is carved away they hold position. Elsewhere, a fall is the drop measured from `fallStartY`. Fall damage is `min(FALL_DAMAGE_MAX 30, round((fall − FALL_DAMAGE_THRESHOLD 36) × FALL_DAMAGE_PER_PX 0.22))`. Like all damage, it is scored by the faller's rival.

**Crates:**
- **Spawn gates** (checked at `turnEnd`): `config.crates` is on, the mode is not `'gravity'` (interspace has no crates), fewer than `MAX_CRATES` (2) are on the field, fewer than `CRATES_PER_GAME` (4) have spawned, more than `CRATE_CUTOFF_SHOTS` (6) shots remain, and the roll `rng.chance(CRATE_CHANCE_PER_TURN = 0.15)` succeeds.
- **Contents:** one shot of a random weapon from `CRATE_WEAPONS`.
- **Placement:** up to 16 tries for an x in [90, W−90] that is at least 120 px from both tanks and at least 60 px from other crates. Crates spawn at y = −30.
- **Falling:** a crate parachutes down at `CRATE_FALL_SPEED` (62), lands with a 3-point probe, and falls again if the ground under it is removed.
- **Collection (+1 ammo):** a blast within `R + CRATE_SIZE`, a projectile touching the crate, a tank overlapping it, or the Sunbeam column.
- **Late collection:** collecting a crate during the end-of-game countdown reopens the game.

### 8.3 Fixed timestep

```text
Game.update(dt):
  if paused or dt <= 0: return
  dt = min(dt, 0.1); phaseTime += dt
  if aiming: stuck guard (AIM_UNSETTLED_LIMIT -> forceGround)
             if cpuThinking: cpuUpdate(dt)              // per frame
  stepAcc += dt
  while stepAcc >= MAX_SUBSTEP - STEP_EPS:               // MAX_SUBSTEP = 1/240 s, STEP_EPS = 1e-9
      stepAcc -= MAX_SUBSTEP; substep(MAX_SUBSTEP)
  terrain.settle(dt); throttled dirtFall                // per frame
  recoil / hitFlash decay, tilt damping                 // per frame
  endTimer += dt (if running); phaseLogic()

substep(h):
  tankStep x2 -> targets.refresh -> updateProjectile (each) + crate pickup + path tracking -> compact
  -> updateHazard (each) -> compact -> crateStep
```

Every frame runs a whole number of exact `MAX_SUBSTEP` steps. `aimGuide()` and the CPU's fine traces use the same `stepFlight` integrator, the same collision order (bodies, then terrain and tanks) and the same owner-immunity rule. As a result the predicted path matches the real shot step for step at any frame rate. Tests in `tests/game.test.ts` and `tests/gravity.test.ts` verify this.

### 8.4 Ballistics and collision (`src/sim/physics.ts`)

| Piece | Behaviour |
|---|---|
| `integrate(b, ax, ay, dt)` | Exact constant-acceleration step: `p += v·dt + ½a·dt²`, `v += a·dt`. Without bodies, any way of splitting the steps gives the same parabola. |
| `stepFlight(b, ax, ay, bodies, dt, pull?, k = 1)` | With bodies it uses **velocity Verlet**, a symplectic method, so orbits are stable. `k` is the weapon's gravity weight (`bodyPull`) and scales only the bodies' pull. The optional `pull` cache carries `bodyAccel` at the new position over to the next step. |
| Accelerations | `windAccel = wind × WIND_ACCEL (7.5) × weapon.windScale`; `gravityAccel = state.gravity × weapon.gravityScale` |
| `sweep` | Samples the step segment at most every 1 px (live shots). At each sample it tests tank circles (`TANK_HIT_RADIUS` = 27.3) first, then `terrain.isSolid`. It returns the contact point and the last free point. |
| `sweepBodies` | Analytic segment-versus-circle test against every body. In a live shot the body sweep runs first, then terrain and tanks are swept up to the body contact. |
| Owner immunity | `OWNER_IMMUNITY` = 0.15 s, judged at the start of each step. Fragments inherit `age`. |
| Bounds | Beyond `OUT_OF_BOUNDS_MARGIN` (220) left, right or below emits `outOfBounds`. The sky is unbounded on a battlefield with a floor; in interspace (`terrain.floor === false`) the top edge removes shots too, and lava that runs off a rock is removed. |
| Max age | 14 s (classic) or 20 s (gravity), then `fizzle`. |
| `traceBallistic(…, bodies, pullK = 1, skill?)` | The shared tracer for the aim guide and the CPU. Returns `TraceResult` (contact kind, point, time, apex and more) and supports an `onSample` early stop. `pullK` is the weapon's `bodyPull`; the optional `FlightSkill` tracker records skill kinds along the path (the CPU uses it to value trick shots). |

### 8.5 Tanks

- **Tread line:**
  - Five samples at offsets `[−0.7, −0.35, 0, 0.35, 0.7] × TANK_HALF_WIDTH`, tilted by `tan(tilt)` (at most 0.8 rad).
  - `treadRest()` finds the resting y, which bridges narrow holes.
  - `supportMask()` returns left, centre and right support bits.
- **Driving** (active tank, `moveIntent ≠ 0`, `fuel > 0`):
  - The tank moves at `DRIVE_SPEED` (72 px/s) and fuel drops by the distance covered.
  - `surfaceStep()` blocks moves past `EDGE_PADDING`, up slopes steeper than `MAX_CLIMB_SLOPE` (1.15), and into walls.
  - In interspace, `driveStep`/`rockStep` also stop at rock edges: the middle 60 % of the hull must stay over rock, so a tank never drives off into the void.
- **Support loss:**
  - No support at all: the tank becomes airborne.
  - Support on only one side: it teeters and slides off at `TIP_SPEED` (80 px/s).
  - A tank rises up to 4 px onto dirt piled under it, but never climbs out of burial.
  - Ground within `SNAP_DOWN` (3 px) below is stepped down onto instead of starting a fall.
- **Landing** (`land()`): falls shorter than `MIN_LANDING_EVENT` (8 px) are silent (intro landings always emit). Otherwise it emits `tankLanded`, then calls `damageTank(…, 'fall')`.
- **Tilt:** `groundTilt()` is damped per frame, with rate 11 on the ground and 3 in the air.
- **Other ways a tank moves:**
  - `pushTank`: the Singularity pull.
  - `teleport(player, x, y)`: Blink. In interspace it lands the tank on the rock the beacon hit. It keeps a gap from the rival, searches nearby (6 px steps) for a spot where the hull will not tip, places the tank directly on the surface there (`hullRest` from y = 0), and emits `teleport` then `tankLanded` (with `fallDistance` 0).

### 8.6 Bitmap terrain and collapse (`src/sim/terrain.ts`)

**Storage.** `px: Uint32Array(w × h)` in **column-major** order (`index = x × h + y`), packed in ImageData byte order. Alpha is coverage: `≥ SOLID_ALPHA` (128) is solid, and lower non-zero alpha is an anti-aliased edge.

**Queries:**
- `isSolid` treats the area outside the left, right or top edges as air. Below the world is solid when `terrain.floor` is true (classic) and air when it is false (interspace: no invisible floor).
- Others: `alphaAt`, `colorAt`, `surfaceY`, `heightAt`, `normalAt` (the disc mass centroid), `raycast`, `solidCountInCircle`.

**Bedrock.** Rows at or below `bedrockTop = h − BEDROCK_ROWS` are never carved (classic only; floating rock has no bedrock).

**Flags.** `floor` (is there solid ground below the world?) and `collapse` (does unsupported ground fall?). Interspace sets both to `false`: carved rock simply stays carved and floating rocks never crumble.

**Edits:**

| Edit | Behaviour |
|---|---|
| `carveCircle(cx, cy, r, scorch)` | Anti-aliased removal with an optional scorch ring of width `6 + 0.32r` that darkens surviving ground by up to 62 %. |
| `carveRect` | Hard-edged removal (the Sunbeam trench). |
| `carveCapsule` | A chain of circles (the Burrower tunnel). |
| `fillCircle(…, protect)` | Fills air only, skipping protected hull rectangles. |
| `raiseMound(cx, r, height, paint, protect)` | A dome stacked on the surface. It does not destabilize anything. |

**Collapse (`settle(dt)`):**
- Destructive edits call `touch(…, destabilize = true)`, which marks those columns unstable.
- For each unstable column, the floating block above the gap falls as a unit with per-column velocity: `FALL_GRAVITY` 1600 and `FALL_MAX_SPEED` 950. Rows move with `copyWithin`.
- `fuseBuried` (private) makes translucent edge pixels that end up buried inside solid ground opaque, so landed blocks, mounds and fills leave no seams.
- `settleAll(600)` runs the collapse to completion; `forceGround()` uses it.

**Render support:**
- `dirty` rectangle, `takeDirty()`, `markAllDirty()`.
- A `version` counter that changes on every edit.
- `writeRGBA(rect, out)` transposes the column-major pixels to row-major bytes.

### 8.7 Terrain generation (`src/sim/terrainGen.ts`)

`generateTerrain(biome, seed)` uses the RNG `hashInt(seed ^ 0x7e57)` and 1D fbm noise to build a height profile per `terrain.style`:

| Style | Biomes | Shape |
|---|---|---|
| `hills` | verdant | Broad fbm plus mid-frequency fbm |
| `dunes` | dunes | Skewed sine crests, swell and ripple, with flat-topped mesas where a noise mask is high |
| `peaks` | frost | Ridged noise, broad fbm and jagged detail |
| `craters` | lunar | Gentle fbm plus 5–7 parabolic crater bowls with raised rims |
| `islands` | nebula, galaxy | Dispatched to `generateIslands()`: two home asteroids with flat landing pads at clearly different heights, 1–3 small drifting rocks, jagged darker undersides, sparse crystal veins, open void below |
| `rift` | cinder | Jagged fbm, cubic spires and a Gaussian rift trough near the centre |

**After the profile:**
- A box blur.
- Spawn pads at x in [0.10, 0.22]W and [0.78, 0.90]W, flattened by `flattenSpawn`.
- Heights clamped to [0.22H, H − BEDROCK_ROWS − 70].

**Painting** is done per pixel:
- a bedrock band;
- a surface layer with biome touches;
- warped strata with seams, pebbles and grit;
- glowing veins (magma, ice or crystal);
- depth ambient occlusion and an anti-aliased top pixel.

It returns `{ terrain, surface, spawns }`. `makeDirtPainter` paints Earthmaker mounds and `makeBasaltPainter` paints cooled lava.

### 8.8 Weapons

The data is in `src/core/weapons.ts` and the behaviour in `src/sim/weapons.ts`. **Arsenals:** `arsenalFor(mode)` returns `WEAPON_ORDER` (classic) or `GRAVITY_WEAPON_ORDER` (Gravity Well: the Comet replaces Faultline); `startingAmmo(mode)` gives one of each and 0 for the other mode's weapon; `ALL_WEAPON_IDS` lists all 18. **Gravity weight:** every `WeaponDef` has `bodyPull`, the multiplier on the bodies' pull (heavy 0.5–0.9 bends less, normal 1, light 1.1–1.45 bends more; table in §8.9). `updateProjectile` dispatches on `p.mode`. Apex detection calls `onApex`, `onContact` handles bounces and drill entry, and `impact()` applies the weapon's final effect.

| Weapon (`id`) | Damage / radius | In crates | Behaviour |
|---|---|---|---|
| Ember Shell (`ember`) | 30 / 42 | no | Plain blast on first contact |
| Thunderhead (`thunderhead`) | 50 / 78 | yes | Heavy blast; gravity ×1.08, wind ×0.8 |
| Trident (`trident`) | 22 / 34, ×3 | yes | Splits into 3 fragments at the apex (spread 75); emits `split` |
| Starfall (`starfall`) | 12 / 24, ×9 | yes | 9 starlets at the apex (`star` mode) |
| Fireworks (`fireworks`) | 18 / 28, then 7 × 8 / 18 | yes | Impact blast, then 7 stars that pop after a fuse of about 0.5 s or on contact |
| Skipstone (`skipper`) | 32 / 42 | no | Up to 3 skips (each a 9 / 18 blast), then a full blast |
| Ricochet (`ricochet`) | 34 / 38 | no | Up to 4 reflections with 0.8 restitution; detonates when slow, on a tank, or on the 5th contact |
| Burrower (`burrower`) | 42 / 56 | yes | Drills 170 px at 260 px/s through terrain, tunnel radius 9; emits `drill` start and end |
| Seeker (`seeker`) | 36 / 40 | yes | Homes on the enemy after the apex (turn rate 2.6 rad/s plus a gain); emits `lockOn` |
| Magma Bloom (`magma`) | 14 / 30 | yes | Fire blast plus 16 lava droplets (the `lava` hazard) |
| Tesla Orb (`tesla`) | 10 / 26 | yes | Electric blast plus 3 pulses every 0.38 s, each 9 damage to any tank within 210 px, ignoring cover |
| Singularity (`singularity`) | 44 / 50 | yes | Grows over 1.6 s up to radius 76 and pulls tanks within 230 px, then a void blast |
| Sunbeam (`sunbeam`) | 56 / 26 | yes | A beacon marks the spot; after a 0.9 s charge a 0.75 s beam carves a trench |
| Earthmaker (`earthmaker`) | 0 / 92 | no | Emits a damage-free `explosion` of kind `dirt`, raises a dirt mound (`raiseMound`, height 0.9 × 92) and emits `mound` |
| Faultline (`faultline`, classic only) | 16 / 30, then 4 × 2 × 14 / 26 | yes | Impact blast plus a quake front at 420 px/s; eruptions sit at `quakeOffset(k)` = (k − 0.5) × 60 px (30, 90, 150, 210), 4 per side |
| Aegis Shield (`aegis`) | 0 / 0 | yes | `instant`: +45 shield, capped at `AEGIS_CAP` 60, and uses the turn |
| Blink Beacon (`blink`) | 0 / 0 | yes | Teleports the owner to where it lands on terrain (in interspace: onto the rock it hit); fizzles on a tank or off-world |
| Comet (`comet`, Gravity Well only) | 30 × scale / 44 | no | A normal ballistic shell whose blast damage is `round(30 × clamp(impact speed / launch speed, 0.6, 2.4))` (`params.minScale`/`maxScale`; `p.data.v0` holds the launch speed, `p.data.impactScale` the multiplier). A slingshot that speeds it up hits harder. |

**Hazards** (`updateHazard` and `finishHazard`):

| Kind | Mechanics |
|---|---|
| `lava` | Falls, then slides downhill with friction. A touching tank is set on fire (`ctx.ignite`, `BURN_AFTER_LAVA`), so it keeps burning while any lava touches it and for 1.2 s after (see **Fire** below). After about 4.5 s it cools into basalt (`fillBasalt`) and emits `lava cool` and `mound`. Lava ignores bodies. |
| `tesla` | A pulse loop that emits `lightning` with a target (damaging) or `null` (a cosmetic ground arc). |
| `singularity` | Grows with `easeOutCubic` while carving terrain. Pulls grounded tanks with `pushTank`. Ends with `singularity collapse` followed by a void blast. |
| `beam` | `mark`, then after the charge `fire` plus an `explosion` of kind `beam`. Carves a rectangular trench, collecting crates on the way. Damages each tank once, scaled by how much of the tank the beam overlaps. Ends with `end`. |
| `quake` | The front advances and step k blasts the surface at `x ± (k − 0.5) × 60` (`quakeOffset`). |

**Fire** (`Game.ignite`, `Game.burnStep`; constants in `core/constants.ts`). A burning tank keeps scoring for its opponent until the fire goes out, like the running tallies in Pocket Tanks.
- `tank.burn` holds the seconds of fire left. While it is above 0 the tank takes `BURN_DAMAGE` (1) every `BURN_TICK` (0.2 s) through `damageTank`, credited to whoever lit it and their weapon. The `damage` event carries `burn: true`.
- Lava touching the hull sets `burn` to at least `BURN_AFTER_LAVA` (1.2 s) every substep, so the fire lasts as long as the lava touches the tank plus 1.2 s. A fire blast (explosion kind `fire`: Magma Bloom, Caldera's rock and its bombs) that reaches a tank sets at least `BURN_FROM_BLAST` (1.6 s). Fires never stack: one rate per tank however many droplets touch it.
- Shields absorb fire ticks like any damage, and a fire lit by your own shot scores for the rival. Fire ticks earn the shot's skill bonus exactly: the fractional part carries over (`skillCarry`) instead of rounding each 1-point tick.
- The flight phase lasts until every fire is out. `forceResolve` (flight timeout) puts fires out, and a new game starts with none.
- Presentation: flames, embers and a flickering light on the hull while `burn > 0` (`Fx.tankAmbient`); the score popup reads "ON FIRE!" and keeps counting; a fire tick crackles (`sfx.burnTick`) instead of clanking, and its score chimes gather over 600 ms; the hull glows only slightly per tick and player cards do not shake.

### 8.9 Gravity Well physics

- **Interspace battlefield.** The space biomes use terrain style `'islands'`: `generateIslands()` (`src/sim/islands.ts`) builds one home asteroid per tank (a flat landing pad, heights at least `ISLAND_MIN_HEIGHT_GAP` = 150 px apart, kept inside the world), 1–3 small drifting rocks, and open void below. `terrain.floor = false` (nothing below the world is solid) and `terrain.collapse = false` (floating rock never crumbles). Drift gravity is `GRAVITY × 0.2` and there is no wind.
- **Interspace rules.** Tanks are anchored after the intro landing (no falls, no fall damage, they hold position if their rock is carved away); driving stops at rock edges; there are no crates; anything that leaves the world on any side, top included, is removed (`outOfBounds`); lava that runs off a rock is removed. Earthmaker, Sunbeam and Burrower act on the rock they hit. Anchoring, crates and the aim-guide cap follow `mode === 'gravity'`; the open-void rules follow `terrain.floor === false` (`isInterspace(terrain)`).
- **Body placement.** `generateBodies(seed, terrain, spawns)` (`src/sim/bodies.ts`) places **3–5** bodies in interspace (2–4 on a battlefield with a floor) using the RNG `hashInt(seed ^ 0x6a5b0d1)`:

  | Kind | Weight | Radius | Notes |
  |---|---|---|---|
  | planet | 0.40 | 34–56 | |
  | gasGiant | 0.25 | 58–80 | 60 % have rings |
  | moon | 0.20 | 16–26 | |
  | blackHole | 0.15 | 14–18 | fixed `μ` = 2.4e7, at most one per game |

  - For every kind except the black hole, `μ = density × r³`; interspace bodies pull `INTERSPACE_MU_SCALE` (1.15) × harder.
  - Bodies are kept at least `ROCK_CLEARANCE` (100 px) clear of any rock, `TANK_CLEARANCE` (220 px) horizontally from each tank and `BODY_GAP` (150 px) apart.
- **Pull.** `bodyAccel()` (`src/core/gravity.ts`) computes `a = μ·d / (|d|² + s²)^{3/2}` with softening `s = r × GRAVITY_SOFTENING` (0.6). The total is capped at `MAX_BODY_ACCEL` (9000).
  - It applies to every flying projectile and fragment, including homing ones, **scaled by the weapon's `bodyPull`** (drift gravity is not scaled):

    | Gravity weight | Weapons (`bodyPull`) |
    |---|---|
    | Heavy, bends less | Singularity 0.5, Thunderhead 0.6, Faultline 0.7, Seeker 0.75, Burrower 0.85, Earthmaker 0.9 |
    | Normal | Ember, Magma Bloom, Tesla Orb, Sunbeam, Aegis, Comet: 1 |
    | Light, bends more | Ricochet 1.1, Fireworks 1.15, Trident 1.2, Skipstone 1.25, Blink 1.3, Starfall 1.45 |

  - It does not apply to drills, lava or ground hazards.
- **Absorption.** Contact with a body's solid radius kills the projectile and emits `bodyImpact`. There is no crater, no damage and no hazard.
- **Slingshot.** Emitted once per body per projectile, within `SLINGSHOT_RANGE` (2.2) × radius. Each projectile records this in its `p.data.sling` bitmask, and fragments inherit the parent's mask.
- **Skill shots** (both modes). A per-shot record (`FlightSkill` in `physics.ts`) is fed by every projectile and fragment of the shot (fragments inherit the parent's record): distinct bodies slingshotted, the largest angle swept around one body within `ORBIT_RANGE` (3) × radius, the closest black-hole approach (counted only once the shell climbs back out), the longest flight path, and any bounce. `skillBonus(summary)` adds `SLINGSHOT_BONUS` 0.25 per body (at most `SLINGSHOT_MAX` 3), `ORBIT_BONUS` 0.5 (swept ≥ 270°), `EVENT_HORIZON_BONUS` 0.4 (within `EVENT_HORIZON_RANGE` 1.7 × radius), `LONG_SHOT_BONUS` 0.2 (path ≥ `LONG_SHOT_DISTANCE` 2600 px) and `BANK_SHOT_BONUS` 0.2 (a Ricochet rebound or Skipstone skip), capped at `SKILL_BONUS_CAP` 1.5. The award is described in §8.2 (Scoring). `nearMiss` fires at most once per shot, before it has hit the rival, when a blast edge passes within `NEAR_MISS_DISTANCE` (70 px) of the rival's hull.
- **Timeouts.** Projectiles fizzle at `PROJECTILE_MAX_AGE_GRAVITY` (20 s), and the flight phase times out at 28 s.
- **Aim guide.** In Gravity Well `aimGuide()` stops after `GRAVITY_AIM_GUIDE_MAX` (420) px of path whatever length is requested, and the overlay uses the same cap: the guide shows the launch, not the landing, because reading the field is the skill.

### 8.10 CPU planner (`src/sim/ai.ts`)

The entry point is `planShot(state, player, difficulty, rng, memory?, allowDrive)`.

**Search:**
- **Classic:** a grid over 16–88° in 6° steps and power from 18 to 100 in steps of 8.2. Brackets where the landing error changes sign are collected, and the best 5 are refined by bisection on power. Traces use `PLAN_STEP` = 1/60, which is exact for parabolas.
- **Gravity:** a whole-sky grid over 10–170° in 10° steps with coarse traces. The best `POLISH_CANDIDATES` (3) are re-traced at the live `MAX_SUBSTEP`, then refined with a pattern search.
- **Budgets:** classic `MAX_TRACES` = 330; gravity `MAX_WORK_GRAVITY` = 150 000 integration steps. `planStats` reports the cost.

**Weapon choice:**
- Each candidate weapon is scored as `expectedDamage − reserve × POTENTIAL[id] + noise × aiWeight`.
- `reserve` holds big guns back early in the game.
- **Aegis** is valued by the rival's remaining heavy weapons.
- **Earthmaker** is worth using when it can land near the foe.
- **Blink** (`planBlink`) looks for a better spot.
- A weapon with no safe shot is "dumped" harmlessly (`dumpShot`). In gravity mode a body is a valid dump target.
- **Gravity Well:** the plan uses each weapon's `bodyPull` and the Comet's speed scaling. Weapons whose path differs are re-solved on their own path (at most 3 per turn, searching ±6° and ±12 power around the Ember Shell's solution). Shot values include the expected skill bonus, so a slingshot that still lands beats a plain hit. It never drives off a rock.

**Driving.** When the best attack is weak (normal or hard difficulty only), `bestDrive` evaluates moves. The game drives, then plans again with `allowDrive = false`.

**Difficulty (`SKILL`):**

| Difficulty | Wind seen | Angle error σ | Power error σ |
|---|---|---|---|
| easy | ×0.35 | 3.2° | 4.6 |
| normal | ×0.85 | 1.9° | 2.8 |
| hard | ×1 | 0.3° | 0.45 |

On normal, the error shrinks as the game goes on. Jittered shots are re-checked for safety.

**Turn driver (`Game.cpuUpdate`):**
1. `CPU_PLAN`: waits 0.25 s, then plans.
2. `CPU_DRIVE`: drives if the plan asks for it, for at most 4.5 s.
3. `CPU_AIM`: animates angle and power with `easeOutBack` over 0.9–1.6 s.
4. `CPU_HOLD`: holds for 0.22 s, then calls `fireActive()`.

### 8.11 Determinism

| Seed | Used for |
|---|---|
| `hashInt(cfg.seed + (gameIndex + 1) × 7919)` | Game seed |
| `seed ^ 0x5eed` | Gameplay `rng`: wind, crates, starfall jitter, fireworks, lava, tesla arcs |
| `seed ^ 0xa11ce` | `aiRng` |
| `seed ^ 0x7e57` | Terrain profile |
| `seed ^ 0x6a5b0d1` | Bodies |
| `hashInt(seed ^ 0x51ed27)`, `hashInt(seed ^ 0x2c1b3c6d)` | Terrain and dirt painter noise tiles (`makePainter`, shared by `generateTerrain` and `makeDirtPainter`) |
| `hash2(seed ^ 0xba5a17, x, y)` | Basalt painter (`makeBasaltPainter`) |
| `hashInt(seed + 11)`, `+ 23`, `+ 37` | The three 1D noise functions of the terrain profile |

**Caveat.** Projectile physics runs in fixed steps, but terrain collapse, tilt damping, phase timers and the CPU driver advance by the frame `dt`. The same inputs at the same frame cadence reproduce a game exactly. Flight paths are independent of the frame rate.

### 8.12 Safety nets

| Net | Where | Effect |
|---|---|---|
| `dt` clamp | `Game.update` | `min(dt, 0.1)`. Paused or non-positive `dt` is ignored. |
| Flight timeout | `phaseLogic` → `forceResolve()` | 15 s (28 s in gravity mode). Fizzles projectiles and finishes hazards. |
| Settle timeout | `phaseLogic` → `forceGround()` | 9 s. Runs `terrain.settleAll()`, lands tanks and crates. |
| Stuck intro | `phaseLogic` | `INTRO_TIME + 4` → `forceGround()` |
| Stuck aiming | `Game.update` | A tank falling or tipping for `AIM_UNSETTLED_LIMIT` (6 s) → `forceGround()` |
| CPU waits for rest | `cpuUpdate` | Plans after both tanks rest, or forces them down after `CPU_REST_WAIT` (1.5 s) |
| Entity caps | `game.ts` | `MAX_PROJECTILES` 64, `MAX_HAZARDS` 64, `MAX_LAVA` 48 |
| Damage caps | `weapons.ts` | `AEGIS_CAP` 60. Fire has no point cap: it scores one rate per tank (never stacking) and ends when its lava cools; the flight timeout puts fires out |
| Endless-motion guards | `weapons.ts` | Ricochet minimum speed, homing minimum speed and turn gain, drill distance and bedrock limits |
| Bedrock | `Terrain` | Never carved. `isSolid` is true below the world. |
| Hull protection | `Game.hullRects` | Mounds and basalt never fill a tank hull. |
| NaN guards | `setAngle` / `setPower` | Rejects NaN, clamps and rounds to 0.1. |

---

## 9. Rendering

The renderer is about 17k lines across 56 files under `src/render/`. `src/render/renderer.ts` defines `class Renderer extends RendererCore` and binds `DEFAULT_RENDER_MODULES`: `Background`, `TankRenderer`, `EntityRenderer`, `Fx` and `createPostFx()`. Sandboxes can swap any of these through `RendererOptions.factories`.

### 9.1 Canvases

| Canvas | Owner | Notes |
|---|---|---|
| Scene canvas (`.cc-scene`) | `RendererCore` | Canvas 2D with `{ alpha: false }`. Everything is drawn here. |
| Post output canvas | `PostFx` (`postfx.canvas`) | WebGL2 context with `alpha: false`, `antialias: false`, `preserveDrawingBuffer: false`, `powerPreference: 'high-performance'` |
| Offscreen canvases | Terrain layer, background, sprites | Baked layers and sprite caches |

- **One canvas in the DOM.** `updateCanvasMode()` puts exactly one canvas in `#stage`: the post canvas when `settings.postFx` is on, the effective quality is not `low`, `createPostFx()` succeeded and its context is not lost; otherwise the scene canvas. A `webglcontextlost` or `webglcontextrestored` event re-runs `updateCanvasMode()`. Either way the scene canvas stays the render target.
- **Device pixel ratio.** It is capped by `DPR_CAP = { high: 2, medium: 1.5, low: 1 }`.
- **Resizing.** `resize()` runs from a `ResizeObserver` and `window.resize`. `checkDpr()` runs every frame to catch browser zoom and moves between monitors.
- **Coordinate mapping.** `screenToWorld` and `worldToScreen` convert between CSS pixels and world units through the camera.

### 9.2 Per-frame order (`RendererCore.render`)

**Advance (update) phase:**
1. `trackPerformance(realDt)`, which drives FPS stats and auto quality.
2. A new-round check: if `state.terrain !== terrainLayer.current`, call `onRoundStart`. Then `checkDpr()`, and a context-loss check that swaps the 2D scene back in if the post pass died silently.
3. Camera inputs: `setAttract`, `setHighPoint` (highest projectile), `setSpan` (projectile x range, Gravity Well only), the HUD insets from `SafeArea` via `setInsets` (zero in attract mode), `setLowPoint` (lowest tank), then `bodies.sync` (every frame) and `setHeadroom(bodies.visualTop())` when bodies exist (`Infinity` otherwise). Then `camera.update(realDt)`.
4. Module updates: `background.update`, `entities.update(dt)`, `fx.update(dt)`, `terrainLayer.update` and `sync` (dirty upload and lighting rebuild), `decor.update`, `bodies.update`.
5. `fieldAlpha` fades in while a human aims in Gravity Well and out otherwise; the flow-line intensity eases toward `0.35 + 0.65 × fieldAlpha` (a subtle backdrop during flights, bright while aiming). `camera.setContentBottom()` keeps the lowest asteroid keel and the lowest body above the bottom dock.
6. Flash, chroma and shockwaves decay.
7. The reused `ViewInfo` is filled and `camera.matrix(mat)` is computed.

**Draw phase.** `resetDevice` sets the identity transform; `resetWorld` sets the camera matrix. Both also reset alpha and the composite operation.

| # | Space | Call | Draws |
|---|---|---|---|
| 1 | device | `background.drawBack` (falls back to `fallbackSky()` if it fails) | Sky gradient, stars or deep space, sun/moon/planet and god rays, parallax silhouettes with clouds interleaved, haze band (space biomes have no silhouettes or haze: open void) |
| 2 | world | `flowLines.draw(ctx, v, time, intensity)`, then `bodies.draw(ctx, v, !postActive)` (only when bodies exist) | Gravity flow lines behind the bodies; planets, gas giants and rings, moons, the black hole; the 2D lens fallback |
| 3 | world | `terrainLayer.draw(ctx, v, lights)` | Mirrored letterbox edges and bedrock fill (classic only), lit terrain, crater glow and dynamic lights masked to the ground |
| 4 | world | `decor.draw` | Additive halos and swaying decoration sprites, beacons, dust puffs |
| 5 | world | `fx.drawBack` | Back-layer particles (tread dust and the like) and back effects |
| 6 | world | `entities.drawCrates` | Parachute crates |
| 7 | world | `drawTanks` | The inactive tank, then the active tank on top |
| 8 | world | `entities.drawProjectiles` | Trails, drill spray, projectile bodies |
| 9 | world | `fx.drawFront` | Hazards, front particles, effects, floating score text last |
| 10 | world | `background.drawFront` | Weather particles in front of the scene |
| 11 | world | `drawShockRings` (only when post is off) | A 2D stand-in for shockwave refraction |
| 12 | world | `overlay.draw` | Aim guide, ghost of the last shot, active-tank chevron and name tag, CPU "thinking" dots, off-screen projectile arrows |
| 13 | device | `renderPost(frame, bodies)` or `drawFallbackGrade` | WebGL composite, or a cached vignette plus an additive flash |

Lights from `fx.lights()` and `decor.lights` are concatenated into the reused `lightBuf` array for the terrain layer.

### 9.3 Camera (`src/render/camera.ts`, `Camera`)

The camera produces one world-to-device affine transform from scale, roll and centre.

| Feature | Behaviour |
|---|---|
| Fit | Contain fit `s0 = min(cw/1920, ch/1080)`. `SKY_BIAS` 0.8 puts most of the vertical slack above the world as sky. The horizontal letterbox shows mirrored terrain plus the infinite parallax sky, so it is never black. |
| High-shot zoom-out | When a projectile climbs above the view, the camera zooms out to at least `MIN_AUTO_ZOOM` 0.7, anchored at the ground. |
| Gravity Well | A side zoom-out to at least `MIN_SIDE_ZOOM` 0.62 when a shot swings past the edges, and a "lift" of at most `MAX_LIFT_FRAC` (8 %) of the view height so the highest body clears the HUD; if that is not enough the calm view zooms out instead (not below `MIN_FIT_ZOOM` 0.8). |
| HUD insets | `setInsets(top, bottom)` from `SafeArea`: high shells stay `HIGH_MARGIN` (80) below the top band, and the lowest tank stays `LOW_MARGIN` (18) above the bottom dock. `safeTop` is passed on to the overlay for its off-screen markers. |
| Attract drift | Slow sinusoidal pan, zoom and bob while the menus are up. |
| Focus / kill-cam | `focus(x, y, zoom, seconds)`: ease in, hold, ease out. Used by the final-shot cinematic and the winner framing. |
| Recoil kick | `kick(dx, dy)` drives a damped spring (`k` 190, `c` 17). |
| Trauma shake | Offset ∝ trauma² from seeded 1D noise, plus a small roll. Scaled by `settings.screenShake`. |
| Reduced motion | Zoom stays at or above 0.86, there is no focus, and shake is scaled down. |

`src/render/core/safeArea.ts` (`SafeArea`) measures the HUD's top band (`.cc-hud__top` or `[data-safe-area="top"]`) and bottom dock (`.cc-dock` or `[data-safe-area="bottom"]`) from layout, only when something resizes, so the camera can keep tanks, bodies and markers out from under them. `RendererCore` owns one and feeds it to the camera every frame; hosts without the standard HUD can call `RendererCore.setSafeInsets(top, bottom)` instead.

### 9.4 Terrain layer (`src/render/terrainLayer.ts`, `TerrainLayer`)

- **Dirty-rect upload.** One `ImageData(W, H)` with a `Uint32Array` view. `upload()` transposes the column-major `terrain.px` into it and calls `putImageData` with only the dirty rectangle.
- **Lighting rebuild** (`rebuild()`). It runs only when `terrain.version` changes, at most 30 times a second on low quality, and has five steps:
  1. Copy the base layer into the lit layer.
  2. **Ambient occlusion** from the air silhouette at ¼ and 1/10 resolution. Bilinear upscaling provides the blur.
  3. A vertical falloff gradient.
  4. **Rim light** on exposed top edges, plus a bright 1.25 px lip.
  5. A half-resolution coverage mask for emissive light.
- **Crater glow** (`addCraterGlow`). A pool of `MAX_GLOWS` (24) that cools from white-hot through orange to deep red over `GLOW_LIFE` (4.2 s), using three pre-baked radial sprites.
- **Emissive pass.** Glows and dynamic lights are drawn additively into a half-resolution `glow` canvas, but only inside the union bounding box of the lights. That canvas is masked to solid ground (`destination-in`) and composited with `lighter`.
- **Letterbox.** `buildEdges()` mirrors the lit terrain into `edgeL` and `edgeR`, and a cached gradient fills below the world.
- **Floating mode** (`terrain.floor === false`, chosen in `reset()`): no mirrored edges or bedrock fill, so the sides and bottom show open void. Each rock darkens with depth below its lit top and again near its keel (local distances only, recomputed per changed column), and undersides get an accent rim light (cyan in Nebula, gold in Galaxy).

Crater scorch is baked into the terrain pixels by the sim, not drawn here.

### 9.5 Decorations (`src/render/decor.ts`, `Decor`)

- **Sprites.** Vector art is baked once per round into 3× supersampled sprites. There are painters for grass, flowers, bushes, trees, cacti, bones, rocks, pines, crystals, basalt spires, an antenna dish, a space beacon and a crashed probe.
- **Placement.** `recipe(biome, rng)` defines what each biome places. `build()` places decorations with the seeded RNG `hashInt(seed ^ 0xdec0de)`. It avoids steep slopes, the area around the spawns and the bedrock. On low quality, decorations are 1.7× sparser.
- **Lights.** Glowing kinds (crystals, spires) add flickering `LightSource`s to `decor.lights`.
- **Destruction.**
  - `blast()` knocks decorations within reach into a falling state.
  - `checkSupport()` runs whenever `terrain.version` changes: unsupported decorations fall, and buried ones fade.
  - Each removal emits a dust puff.
- **Drawing.** Each sprite's transform (wind sway, flip, scale, rotation) is composed directly into the camera matrix with one `setTransform`, without `save`/`restore`.

### 9.6 Background and biomes (`src/render/background.ts`, `src/render/bg/*`)

- **Contract.** `drawBack` draws in device space and fills the canvas. `drawFront` draws weather in world space. `thumbnail(biome, w, h)` renders the setup screen's preview cards (space biomes get two floating asteroids at different heights instead of a ground strip).
- **Parallax.** `bg/util.ts` `project(view, depth)` sets scale `s0 × zoom^depth` and offsets the origin by `(viewCentre − worldCentre) × depth`. Every repeating layer tiles with `PERIOD` = 3200.

| File | Role | Depth factors |
|---|---|---|
| `bg/sky.ts` | `buildSky` vertical gradient strip; per-biome celestial sprites (suns with rays, setting sun, blood moon, planet and moonlet); rotating god rays, skipped on low quality | sky 0.03, celestial 0.05 |
| `bg/layers.ts`, `bg/shapes.ts` | Three baked silhouette strips with rim light and haze; `profileFor` and per-biome `decorate` details (volcano, vents, beacons). Not built for space biomes (interspace has open void below) | 0.15 / 0.3 / 0.5 |
| `bg/clouds.ts` | Pre-rendered cloud puffs that drift with the wind | per cloud, interleaved between layers |
| `bg/ambient.ts` | `Ambient` pools: twinkles, volcano smoke, sparks, birds, shooting stars, beacons | stars 0.02, birds 0.4 |
| `bg/space.ts` | `buildSpace` (nebula or galactic core, dust lanes, spiral galaxy, star tiles); `SpaceSky` (twinkles, comets) | 0.012–0.07 |
| `bg/weather.ts` | `Weather` struct-of-arrays pool (`MAX` 260): pollen, dust, snow, embers, stardust | world space |

**Caching:**
- Biome assets are kept in an LRU cache of 3 and rebuilt when the display resolution changes by more than 0.2.
- Scenery is seeded per biome, not per round.
- Thumbnails are cached per `biome:WxH`.

Per frame, the background only issues `drawImage` calls for its tiles.

| Biome | Gravity | Wind | Terrain style | Weather |
|---|---|---|---|---|
| Verdant Vale (`verdant`) | 1 | 1 | hills | pollen |
| Amber Dunes (`dunes`) | 1 | 1 | dunes | dust |
| Frostpeak (`frost`) | 1 | 1.2 | peaks | snow |
| Cinder Rift (`cinder`) | 1.05 | 0.9 | rift | embers |
| Lunar Basin (`lunar`) | 0.62 | 0 | craters | stardust |
| Nebula Drift (`nebula`, space) | 0.2 | 0 | islands | stardust |
| Galactic Core (`galaxy`, space) | 0.2 | 0 | islands | stardust |

### 9.7 Tanks (`src/render/tanks.ts`, `src/render/tanks/*`)

- **Sprites.** `tanks/bake.ts` bakes sprites at `SPRITE_SCALE` 4 px per base unit. `tanks/sprites.ts` (`TankSprites`) holds:
  - a hull and dome for each wear tier;
  - the barrel, treads and wheels;
  - white-hot flash variants;
  - the shield bubble.

  The painters are in `hull.ts` and `parts.ts`, with the palette in `palette.ts` and the geometry in `shape.ts`.
- **Scale.** All art is drawn under `ctx.scale(TANK_SCALE)` so it matches the sim's hitbox, `turretPivot()` and `muzzlePoint()`.
- **Draw sequence:**
  1. Contact shadow.
  2. Back half of the active-player ring.
  3. Running gear: links scroll with `treadPhase`.
  4. Front half of the ring.
  5. The sprung hull, with breathing, judder, suspension and hit shake.
  6. The barrel at the world-absolute angle, with recoil slide.
  7. The dome, antenna, collar, shield and hit flash.
- **Wear.**
  - `tankWear(tank) = damageTaken / WEAR_FULL_DAMAGE` (300) selects tier 1 (scorch), 2 (dents) or 3 (missing panel plus a pulsing torn glow).
  - Smoke, sparks and smouldering embers from wear come from the FX layer, not from this renderer. Flames on a tank are drawn only while it is really on fire (`tank.burn`).
- **Animation.** `tanks/anim.ts` (`TankAnim`) runs damped springs for the antenna, suspension and pitch. They are driven only by frame-to-frame differences in `TankState`.
- **Anchor glow** (`tanks/anchor.ts`). When an interspace tank's rock is carved away (floating terrain, not airborne, at least 60 % of the tread width without rock 1–4 px below), a team-coloured pad of light, a beam fading into the void and slow sinking rings show it is anchored. The renderer core passes the terrain through the optional `setTerrain(terrain, reducedMotion)`.

### 9.8 Projectiles, trails and crates (`src/render/entities.ts`, `src/render/entities/*`)

- **`entities/trail.ts` (`Trail`):**
  - A ring buffer of 256 samples (`TRAIL_CAP`) in typed arrays.
  - Samples are placed at even arc spacing along a Hermite reconstruction of the path, so fast shells still draw smooth ribbons.
  - Trails outlive their projectile and are recycled from a pool.
  - Trail age uses sim time, so slow-mo slows the trails too.
- **`TRAIL_SPEC` (spacing / life in seconds):**

  | Style | Spacing / life |
  |---|---|
  | smoke | 8 / 1.15 |
  | fire | 6 / 0.95 |
  | glow | 5 / 0.5 |
  | spark | 6 / 0.95 |
  | electric | 6 / 0.42 |
  | void | 7 / 1.05 |
  | rainbow | 5 / 0.75 |
  | comet | 5 / 1.1 |

- **`entities/trailDraw.ts`.**
  - One draw function per style.
  - Variable-width ribbon polygons built in module-level scratch arrays.
  - Colour strings are quantized and cached.
  - On low quality only every second sample is drawn.
- **`entities/bodies.ts` (`drawBody`).** One painter per `ProjectileStyle`: `shell`, `heavy`, `spike`, `orb`, `disc`, `missile`, `glob`, `beacon` and `comet` (`entities/cometBody.ts`: an icy tumbling nucleus in a cyan coma with a bow arc).
- **Comet tail** (`entities/cometTrail.ts`): an ion tail that grows longer and brighter with `speed / v0` and a fainter dust tail with ice glints.
- **Gold trails.** After a `slingshot`, that projectile's trail (matched by id) turns gold with glints for the rest of its flight, and the Comet's tail turns gold-white; fragments of a gold shell stay gold.
- **Sprites.** `entities/sprites.ts` holds per-colour sprite caches. `EntityRenderer.prewarm()` bakes them for every weapon in advance.
- **Crates.** `entities/crates.ts` and `crateArt.ts` draw the parachute rig, canopy collapse, landing squash, beacon and the pickup ghost.
- **Events used:** `split`, `bounce`, `drill`, `slingshot` (trail boost and gold trail), `crate`, `teleport`, `roundStart` and `matchStart`.

### 9.9 Effects and particles (`src/render/fx.ts`, `particles.ts`, `sprites.ts`, `fx/*`)

| Piece | Details |
|---|---|
| `Fx` | `CAPACITY` high 3500, medium 1800, low 700. `SPAWN_SCALE` 1 / 0.62 / 0.32, ×0.55 under reduced motion. |
| `particles.ts` `Particles` | Struct-of-arrays typed pool with swap-remove. Kinds: `P_SPARK`, `P_EMBER`, `P_SMOKE`, `P_FIRE`, `P_DEBRIS`, `P_DUST`, `P_GLOW`, `P_SHARD`, `P_STAR`. Above 82 % full, low-priority spawns are thinned out. Flags: `F_SMOKE_TAIL`, `F_BOUNCE`, `F_DUST_ON_BOUNCE`, `F_BODY` and `F_ATTRACT` (pull toward a point, used for black-hole infall). Drawn in 4 passes: normal or additive, plain or rotated. |
| `sprites.ts` | Global sprite registry (`register(key, w, h, paint)` returns a numeric id): glow, dot, puff, streak, star, shard, ring, `fireRamp()` |
| `fx/kit.ts` `Kit` | The spawning toolkit: pools, cached sprite ids, a sim-time scheduler (`later`), hook wrappers that respect reduced motion, and primitives (`sparks`, `smoke`, `fire`, `debris`, `ring`, `light` and more) |
| `fx/effects.ts` | Pooled non-particle effects: `E_FLASH`, `E_FIREBALL`, `E_RING`, `E_BOLT`, `E_RETICLE`, `E_HEX`, `E_TEXT`, `E_LIGHT`, `E_IMPLODE`, `E_COLUMN`, `E_STROKE_RING`, `E_SWIRL`, `E_STRETCH`, `E_ARC` |
| `fx/explosions.ts` | `explode(k, kind, …)` has one recipe per `ExplosionKind`: standard, heavy (two stages and a smoke column), small, electric, fire, void (implosion), beam, dirt and firework. After each recipe it applies camera trauma, a shockwave (primary blasts with radius ≥ 34), chroma for heavy, void and beam, a screen flash for radius ≥ 70, and `hitStop(0.07)` for heavy. |
| `fx/events.ts` | Maps every visual event to effects. It handles muzzle flash, score popups, shields, lightning, singularity, beam, lava, quake, teleport, crates, dirt, confetti on `matchOver`, and the **final-shot cinematic**. |
| `fx/text.ts`, `fx/popups.ts` | `text.ts` renders floating-text bitmaps once; `popups.ts` (`ScorePopups`) keeps one merging popup per damaged tank: `DIRECT HIT!` or `FRIENDLY FIRE`, `+N` in the scorer's team colour, and `BLOCKED n` |
| `fx/hazards.ts` | Draws live hazards every frame (lava, tesla, singularity, sunbeam, faultline) and contributes their lights |
| `fx/space.ts` | Gravity Well effects for `bodyImpact` and `slingshot` (the slingshot preview arc uses the weapon's `bodyPull`) |
| `fx/comet.ts` | Comet impact: flash, ice shards, steam, frost glints, rings and light, all scaled by impact speed ÷ launch speed (clamped 0.6–2.4); hard hits add shake, a shockwave, a screen flash, chromatic aberration and hit-stop, and an "×N IMPACT" label from ×1.25 |
| `fx/skill.ts`, `fx/skillArt.ts` | Skill callouts: one per player per shot, a gold banner naming every kind (SLINGSHOT ×N, ORBIT, EVENT HORIZON, LONG SHOT, BANK SHOT) with "+N BONUS" counting up; later events of the shot merge into it. The first event plays a golden starburst, `slowMo(0.35, 0.8)`, `focus(x, y − 50, 1.22, 1.3)` and a soft gold flash (not under reduced motion, nor within 1.2 s of the final-shot cinematic). `nearMiss` shows a pale "SO CLOSE" with a glint on the rival's hull |
| `fx/layout.ts` | Per-frame, allocation-free layout of all floating text: score pop-ups by their tank, other labels above, skill callouts on top, gliding into place without overlapping |

**Final-shot cinematic** (`src/render/fx/events.ts`).
- On `lastShot` with an instant weapon (Aegis), `finalShotCinematic` plays at once over the tank. Otherwise the FX layer arms `finalShot` (the shooter's index).
- The shooter's first primary `explosion` (or first fragment blast for cluster weapons), an Earthmaker `mound`, a Sunbeam `beam` `fire` or a Blink `teleport` consumes it and triggers `finalShotCinematic`: a big flash, rings, stars, a light, `shockwave(1)` and `chroma(0.35)`.
- Unless reduced motion is on, it also calls `slowMo(0.3, 1.4)`, `focus(x, y, 1.35, 1.6)`, a warm screen flash and a shake.
- If the final shot leaves the world, fizzles or is absorbed without any blast, `updateFinalShot()` plays a reduced cue once nothing is in flight: a smaller cinematic if the point was visible, otherwise `finalShotEdge()` at the nearest edge.

**Ambient tank effects** (`Fx.tankAmbient`):
- A tank on fire (`tank.burn > 0`) gets flames along the hull, embers, dark smoke and a big flickering light, fading over the fire's last 0.5 s.
- Wear adds smoke from 0.35, sparks from 0.65, and a smouldering glow (embers, dark smoke, a dull light; never flames) from 0.85, so fire on a tank always means points are ticking.
- Driving adds exhaust and tread dust.

**Lights.** `Fx.lights()` picks the strongest `MAX_LIGHTS` (16) candidates.

### 9.10 Celestial bodies (`src/render/bodies.ts`, `src/render/bodies/*`)

- **`BodyRenderer.sync(bodies, quality)`.** Rebuilds when the body set or the quality changes. Sprite resolution is 1.8, 1.4 or 1 px per world unit by tier.
- **Incremental baking.** `bakeNext(BAKE_BUDGET_MS = 5)` bakes surface maps with generator jobs (`bodies/surfaces.ts` with 3D noise from `bodies/noise3.ts`), so starting a game never hitches. Bodies fade in as they finish baking.
- **Looks.** `bodies/looks.ts` `bodyLook` picks one of the styles terran, arid, ice, toxic or lava.
- **Planets and moons.** `bodies/sphere.ts` `SphereSprite` precomputes per-pixel lighting and re-samples only when the rotation advances a texel.
- **Rings.** `bodies/rings.ts` bakes back and front ring halves and draws the ring shadow.
- **Black hole.** `bodies/blackHole.ts` `BlackHoleSprites` draws the event horizon, photon ring, halo and a tilted rotating accretion disk with Doppler beaming.
- **Events.** `bodyImpact` triggers a flash and `slingshot` a pulse ring.
- **Field hint.** The in-game field hint is now the flow lines (§9.10a); the old ring hint (`drawField`) is no longer drawn. `visualBottom()` gives the lowest point of a globe or its rings for camera framing.
- **Lensing.** With post-processing on, only black holes get a shader lens (`LENS` in `rendererCore.ts`: strength 0.6, reach 7.5 × radius); gas giants take no lens slot. With post off, `drawHole(…, lensFallback = true)` draws a darker 2D halo and an Einstein ring as a stand-in.

### 9.10a Flow lines (`src/render/flowLines.ts`, `src/render/flowLines/*`)

Gravity Well only. Animated streamlines of the bodies' combined field (`bodyAccel()` only, never drift gravity) flowing into each well.

- **`setScene(bodies, terrain, biome)`** (no-op unless something changed) traces streamlines with a simplified Jobard–Lefebvre evenly-spaced layout (`flowLines/build.ts`, `field.ts`): an occupancy grid whose spacing tightens as the pull grows, and round-robin seeding so every body gets a minimum bundle (11 / 9 / 7 lines on high / medium / low). Black holes get radial plunging lines with a slight inward swirl that dim near the horizon. Lines end at a body (radius × 1.08), the world edges, real rock (a 4 px `SolidMask` from `buildSolidMask`, so lines pass under and between floating asteroids) or saddle points. Tracing costs about 20–30 ms once per game.
- **`draw(ctx, view, time, intensity)`** (`flowLines/lines.ts`): the static strokes (Path2D buckets by weight, a glow pass on high and medium for strong-pull segments) are rasterised once into a world-space layer canvas (0.5–1.5 px per world unit, rebuilt only when the lines, quality, biome, reduced motion or the on-screen scale change a lot) and blitted with one `drawImage` at opacity = intensity; stroking them live cost the GPU about 45 % of the frame with heavy effects. Per frame only the comet-like pulses travelling toward each body (faster and longer where the pull is stronger) are stroked live. Colour comes from the biome accent (Nebula cyan, Galaxy gold). Reduced motion draws static lines.
- **Intensity.** 0.35 during flights (a subtle backdrop), up to 1 while a human aims.
- **Sandbox.** `sandbox/flowlines.html`; `sandbox/flowlines/debug.ts` and `extent.ts` are Node tools.

### 9.11 Post-processing (`src/render/postfx.ts`, `src/render/postfx/shaders.ts`)

```mermaid
flowchart LR
  SC["Scene canvas 2D"] -->|"texImage2D / texSubImage2D"| TEX["Scene texture"]
  TEX --> BR["Bright pass BRIGHT_FRAG<br/>soft-knee threshold<br/>into L0 at half res"]
  BR --> DN["Downsample DOWN_FRAG<br/>dual Kawase<br/>LEVELS: high 4, medium 3"]
  DN --> UP["Upsample UP_FRAG<br/>additive into larger levels"]
  UP --> CO["Composite COMPOSITE_FRAG"]
  TEX --> CO
  CO --> OUT["Default framebuffer<br/>postfx.canvas"]
```

The composite pass runs these steps in order:
1. Shockwave refraction (up to `MAX_SHOCKWAVES` = 8).
2. Gravitational lenses (up to `MAX_LENSES` = 4).
3. Radial chromatic aberration.
4. Bloom, screen-blended (`1 − (1 − col)·exp(−bloom)`), so it never pushes past white.
5. Grade: lift, gamma, gain, contrast, saturation.
6. Hue-preserving highlight shoulder (knee 0.85) instead of a hard clip.
7. Screen-blended flash.
8. Rounded-rect (superellipse) vignette.
9. Clamp.
10. Film grain.
11. Triangular dither.

**Resources and behaviour:**
- One VAO with a single oversized full-screen triangle.
- The bloom chain uses RGBA16F when float or half-float colour buffers are renderable, and RGBA8 otherwise.
- The bloom passes are skipped when the bloom amount is ≈ 0, and bloom is eased off while a full-screen flash is up.
- `PostFxFrame` comes from `RendererCore.renderPost()`: shockwaves in UV, lenses for black holes only (`LENS`), the biome `grade`, and per-tier `BLOOM_SCALE` and `GRAIN`.
- **Context loss.** `webglcontextlost` stops rendering, and `webglcontextrestored` rebuilds everything through `init()`.

**2D fallback.** The renderer uses the 2D path on `low` quality, when `postFx` is off, when there is no WebGL2, or when the post pass has thrown. If `postfx.render` throws, the renderer sets `postFx = false`. The fallback draws:
- `drawShockRings`;
- `drawFallbackGrade` (a cached vignette and an additive flash);
- `bodies.draw(…, lensFallback = true)`.

### 9.12 Quality tiers

| Knob | high | medium | low | Where |
|---|---|---|---|---|
| DPR cap | 2 | 1.5 | 1 | `DPR_CAP` in `rendererCore.ts` |
| Post FX | on | on | off | `updateCanvasMode` |
| Bloom levels / scale | 4 / 1.0 | 3 / 0.85 | not used (post is off; the tables still hold 2 / 0.6) | `LEVELS` in `postfx.ts`, `BLOOM_SCALE` in `rendererCore.ts` |
| Grain | 0.055 | 0.045 | 0.03 | `GRAIN` |
| Particle cap / spawn scale | 3500 / 1 | 1800 / 0.62 | 700 / 0.32 | `fx.ts` |
| Weather particles | 250 | 120 | 40 | `bg/weather.ts` |
| Body sprite px per unit | 1.8 | 1.4 | 1 | `bodies.ts` |
| Terrain lighting rebuild | on every change | on every change | at most 30 Hz | `TerrainLayer` |
| Decorations | normal | normal | 1.7× sparser | `Decor.build` |
| God rays / trail stride | on / 1 | on / 1 | off / 2 | `bg/sky.ts`, `trailDraw.ts` |

**`auto` quality** (`trackPerformance`, which delegates to `AutoQuality` in `src/render/core/autoQuality.ts`):
- Starts at `high` after a 3 s warm-up; choosing `auto` again restarts at `high`.
- Judges 2 s windows (`WINDOW_S`) on what the renderer costs rather than the raw rAF rate, so a 30 or 60 Hz display never reads as slow. A window is bad when its median interval is under 50 fps and 1.3× slower than the best seen this session, when more than 20 % of frames miss a vsync, or when the renderer's own CPU time exceeds 16 ms (10 ms at a low frame rate).
- Two consecutive bad windows drop one tier, at most once every 5 s (`DOWN_COOLDOWN_S`).
- About 10 s of clear headroom (`UPGRADE_AFTER_S`; under 7 ms of work and under 5 % missed frames) steps back up one tier. An upgrade followed by a drop within 15 s counts as failed, and after two failed upgrades it stops upgrading for the session.

`renderer.stats()` returns `{ fps, frameMs, particles, postFx }`.

### 9.13 Performance techniques

- **No per-frame allocation.** `ViewInfo`, the matrix, `PostFxFrame`, the shock and lens arrays, `lightBuf` and `tankInfo` are reused every frame. Particles, weather and light candidates live in typed-array pools, and effects, trails and puffs are pooled.
- **Pre-rendered sprites instead of `shadowBlur`.**
  - Sprite registries and caches; decorations baked at 3×, tanks at 4×, text at 2×.
  - Sky and parallax layers baked and kept in an LRU cache.
  - Body surfaces baked under a 5 ms per-frame budget.
  - Sprites pre-warmed at the start of each round.
- **Terrain.**
  - Dirty-rect `putImageData` uploads.
  - Lighting rebuilt only on a version change.
  - Blur done by upscaling low-resolution canvases.
  - Emissive work limited to the bounding box of the active lights.
- **Draw-call hygiene.**
  - View culling with margins.
  - Particles batched into 4 passes, with rotation only where a kind needs it.
  - Transforms composed by hand.
  - State reset with `setTransform` instead of `save`/`restore`.
- **GPU.**
  - One triangle per pass and `texSubImage2D` when the size is unchanged.
  - Half-float bloom.
  - A graceful fallback to 2D.

---

## 10. Audio

| File | Role |
|---|---|
| `src/audio/audio.ts` | `AudioEngine`: unlock, volumes, ducking, music mode, event-to-sound mapping, slow-mo pitch, CPU aim ticks, score chime gathering, `debug()` |
| `src/audio/synth.ts` | `Synth`: routing graph, noise buffers, reverb impulse, voice manager with caps. `Voice`: a disposable per-sound graph. Envelope helpers `perc`, `ahr`, `sweep`, `glide`, plus `panForX` |
| `src/audio/sfx.ts` | `Sfx`: every one-shot recipe. Tables: `BOOMS` (per `ExplosionKind`), `FIRE` (per `SoundProfile`), `FIRE_EXTRA` (per weapon). Also UI sounds, stingers and chimes. |
| `src/audio/loops.ts` | `Loops`: continuous loops driven by state |
| `src/audio/music.ts` | `Music` (lookahead scheduler, crossfades) and `Score` (one running mood), with `MoodDef` data for each mood and biome |

### 10.1 Audio graph

```mermaid
flowchart LR
  V["Voice<br/>StereoPanner by world x"] --> SFXIN["sfxIn"]
  LP["Loops: wind, space"] --> AMB["ambIn"]
  SFXIN --> SV["sfxVol"]
  AMB --> SV
  SV --> SD["sfxDuck"] --> SF["sfxFilter<br/>lowpass for slow-mo"] --> MASTER["master"]
  SC["Score.out"] --> MI["musicIn"] --> MV["musicVol"] --> MD["musicDuck"] --> MASTER
  V -->|send| RI["reverbIn"] --> RV["rvVol"] --> RD["rvDuck"] --> REV["ConvolverNode<br/>2.6 s generated impulse"]
  SC -->|send| MRI["musicReverbIn"] --> MVV["mvVol"] --> MVD["mvDuck"] --> REV
  REV --> RET["return gain 0.9"] --> MASTER
  MASTER --> GLUE["glue compressor<br/>-16 dB, 3.5:1"] --> LIM["limiter<br/>-2.5 dB, 20:1"] --> DEST["destination"]
  LIM -.-> AN["AnalyserNode<br/>debug peak"]
```

- **Volumes** use a perceptual squared curve: master `v² × 0.9`, sfx `v²`, music `v² × 1.8`.
- **Panning.** `panForX` maps world x to ±0.8.
- **Unlock.** No `AudioContext` exists before `unlock()`, which the first pointer or key event triggers. Calls made before then are no-ops, but `setMusic` remembers the request.

### 10.2 Synthesis

- **Noise buffers.** Generated once: white, pink, brown, crackle and rubble.
- **Voices.** Each `Voice` is a small graph that disposes itself when its last source ends. It snapshots `synth.pitch` and `synth.stretch` at creation so recipes bend in slow motion.
- **Building blocks.** `tone`, `bell` (FM), `noiseBurst`, `drop`, `metal` (inharmonic partials) and `SCORE_LADDER` (pentatonic).
- **Explosions (`BOOMS`).** Each kind is built in layers: click, body, sub drop, crackle and rumble. The size scales from `radius / 42`. `stackGain()` lowers the level when several blasts land within 180 ms.
- **Firing.** `FIRE[sound profile]` plus an optional per-weapon layer from `FIRE_EXTRA`. Loudness is `0.55 + 0.45 × power / 100`.

### 10.3 Event-to-sound mapping (`AudioEngine.handleEvent`)

| Event | Sound | Notes |
|---|---|---|
| `roundStart` | Riser and bells | Also resets loops and held voices. Skipped in attract mode. |
| `tankLanded` | `landed` | Heavier clank for intro drops |
| `turnStart` | `turnChime` | Azure's chime rises and Blaze's falls |
| `fire` | `fire(profile, weapon, x, power)` | Skipped for instant weapons. The Comet adds a frosty hiss, a glassy dyad and ice pings; in flight a comet-tail loop rises with its speed. |
| `lastShot` | `lastShot()` | Riser of about 1.8 s with a heartbeat |
| `explosion` | `explosion(kind, x, radius, primary)` | Secondary and small blasts use the `small` voice group. A Comet blast is voiced one microtask later as `cometImpact(x, radius, power)` (frozen crack, powder boom, shards, ice bells, steam), with power = max(impact ÷ launch speed clamped 0.6–2.4, damage ÷ 30). |
| `bodyImpact` | Per-kind impact | Black hole whoosh, gas giant whump, planet or moon boom |
| `slingshot` | Doppler whoosh | `sling` group, 1 voice |
| `skillShot` | `skillChime` fanfare, then `bonusChing` | Gathered per player for 110 ms (just after the 85 ms score-chime gather, so the normal chime plays first). A rising D-major arpeggio of FM bells over soft brass, one extra note per kind (repeats counted), per-kind accents (slingshot zing, orbit shimmer, event-horizon sub swell, long-shot echo taps, bank-shot ting), then a low gold bonus chime and coin cascade. Later events of the same shot add only new notes. Reset on the player's next `fire`. |
| `nearMiss` | Crowd-like "ohh" | Four detuned voices; at most once every 0.6 s |
| `damage` | `shieldHit`, `damage`, then the queued score chime | The chime gathers damage over 85 ms and climbs a combo ladder. Points that come from a self-hit or fall play a lower "bonk". |
| `singularity`, `beam` | Held voices | Released on collapse or end, or when the hazard disappears |
| `drill`, `dirtFall` | Feed `Loops` | Drill loop and rumble loop |
| `matchOver` | `stinger(outcome)`, then the end-of-game music | `outcome` is win, lose, draw or duel. |
| Others (`utility`, `split`, `bounce`, `lockOn`, `mound`, `quake`, `fizzle`, `outOfBounds`, `shieldUp`, `shieldBreak`, `lightning`, `lava`, `teleport`, `crate`, `turnSkip`, `weaponSelect`, `drive`) | Recipe of the same name | Rate gates prevent spam. |

**CPU aim ticks.** `cpuAim()` turns the CPU's animated aim into `aimTick` sounds.

### 10.4 Loops

| Loop | Driver |
|---|---|
| `whistles[2]` | The two fastest projectiles. In classic the pitch follows descent speed; in Gravity Well it follows total speed and pull. |
| `engine` | Any tank that is driving |
| `drill` | A projectile in drill mode |
| `wind` | `|wind| / MAX_WIND`, with gusts and panned toward the wind direction |
| `dirt` | Energy from `dirtFall` events |
| `sizzle` | The number of lava hazards |
| `space` | Present whenever `state.bodies` is non-empty |
| `pull` | The strongest `bodyAccel` acting on any projectile. A hum whose tremolo speeds up. |

Loops build their nodes lazily and tear them down after 1.5 s of silence. A 250 ms housekeeping `tick` (a `setInterval`) lets loops fade out when frames stop arriving.

### 10.5 Music

- **Scheduling.** Lookahead on the AudioContext clock: 0.3 s ahead every 90 ms, or 1.6 s ahead every 450 ms in a hidden tab.
- **Moods.**

  | Mood | Tempo | Scale |
  |---|---|---|
  | `MENU` | 74 bpm | Ionian |
  | `BATTLE.verdant` | 92 | Lydian |
  | `BATTLE.dunes` | 84 | Phrygian dominant |
  | `BATTLE.frost` | 86 | Dorian |
  | `BATTLE.cinder` | 96 | harmonic minor |
  | `BATTLE.lunar` | 68 | Lydian |
  | `BATTLE.nebula` | 56 | Lydian |
  | `BATTLE.galaxy` | 52 | Aeolian |

  `VICTORY`, `DEFEAT`, `DRAW` and `DUEL` are end moods, each with an intro. The space moods add a `cosmos()` layer.
- **Voices.** Pad, bass, optional drums, a generative arpeggio through a dotted-eighth echo, and an occasional bell melody.
- **Switching.** `Music.set` crossfades: the old score fades out over 2.2 s (0.8 s for end moods), and the new one fades in.
- **Shell calls.**
  - `setMusic('menu')` in `startAttract`.
  - `setMusic('battle', biome)` at `roundStart` for non-attract games.
  - `setMusic('victory' | 'defeat')` at `matchOver`. The engine redirects this to its own result-specific score, `END_MUSIC`.

### 10.6 Ducking, slow-mo and voice limits

- **Ducking.** `setDucked(true)` scales sfx by 0.32 and music by 0.5, reverb sends included. The shell ducks for the main menu and pause.
- **Slow-mo.** When `0 < timeScale < 0.98`, pitch moves toward `0.55 + 0.45 × scale`, `stretch = 1 / pitch`, and `sfxFilter` closes to `700 + 5000 × scale²` Hz. Hit-stop (scale 0) is ignored.
- **Voice limits.**
  - Per-group caps in `GROUP_CAPS`: for example boom 7, small 8, ui 6, held 6, sling 1, music 64.
  - A global `MAX_VOICES` of 72; when it is reached, the oldest non-music voice is stolen.
  - Held voices are force-released after `MAX_HOLD` (12 s).

---

## 11. UI: HUD, menus and input

### 11.1 HUD (`src/ui/hud.ts`, `src/ui/hud/*`, `src/ui/hud.css`)

`Hud.mount()` builds `.cc-hud` inside `#hud`, with:
- `.cc-hud__top`: score cards and the wind gauge;
- `.cc-hud__corner`: the pause button and FPS readout;
- the toasts, banner, dock and weapon picker.

`data-phase` mirrors `state.phase`.

| Component | File | Responsibilities |
|---|---|---|
| Score cards | `hud/playerCard.ts` `PlayerCard` | Name, CPU or team badge, a score that counts up, "+N" chips (hits within 0.7 s merge), a gold "+N BONUS" skill chip per shot (`bonus(shotId, points, kinds)`; all `skillShot` events of one shot add up, it lists the kinds and fades 3.6 s after the last), shots-left pips, shield, fuel bar. State classes `is-active`, `is-leading` (crown, "Leads by N"), `is-tied`, `is-hit`, `is-pop`. |
| Turn and wind gauge | `hud/wind.ts` `WindGauge` | "Turn N / total", "Final shot" or "Game over" from `gameProgress()`, plus a progress rail and a wind pill with a rolling value and levels 0–4. In Gravity Well it shows a "GRAVITY WELL" badge with one dot per body. A biome with no wind reads "NO WIND". |
| Dock | `hud/dock.ts` `Dock` | Previous and next weapon, weapon button, ammo readout; angle −/+ with a dial; power −/+ with a draggable `role="slider"` bar and a mark at the last shot's power; drive buttons and fuel; FIRE. Disabled when `!game.canControl()`. A status pill shows "X is aiming", "Paused" or "X's turn". |
| Weapon picker | `hud/picker.ts` `WeaponPicker` | A `role=dialog` with a `listbox` grid of `arsenalFor(mode)` (rebuilt when the mode changes; `open(tank, mode)`). In Gravity Well each card and the detail footer show the gravity weight (`gravityWeight(id)` in `icons.ts`: heavy, normal or light). The dock's weapon button shows a compact weight tag too. Used weapons stay visible with `is-empty` and a "Used" mark; crate bonuses show "×N". A detail footer describes the selection. Picking a used weapon plays `error` and shakes. |
| Banners | `hud/overlays.ts` `Banner` | Turn ribbon (1.35 s), the game-start intro (2.3 s), and the final-shot banner (2.2 s). Turn and final-shot banners are suppressed in attract mode. |
| Toasts | `hud/overlays.ts` `Toasts` | Three stacks (under each player and centre), 2.6 s each, at most 4 per stack. Triggers: shield up or broken, bonus shot, supply drop, turn skipped, out of fuel. |
| FPS | `Hud.updateFps` | Shown when `settings.showFps` is on. `is-bad` below 50 fps. |

**DOM update strategy** (`hud/dom.ts`):
- `TextSlot`, `StyleSlot` and `ClassSlot` cache the last value and write to the DOM only when it changes. `f3()` rounds CSS numbers to 3 decimals.
- Per-frame writes are almost all `transform` changes.
- Layout is never read per frame.
- `retrigger()` restarts a CSS animation, and only when an event fires.

**Hold to repeat.** `HoldRepeat` steps once on press, then after 0.3 s ramps from 10 to 44 steps per second, independent of frame rate.

### 11.2 Menus (`src/ui/menus.ts`, `src/ui/menus/*`, `src/ui/menus.css`)

`Menus` builds `.mn-root` inside `#overlay` and keeps a **screen stack**:
- `show()` replaces the whole stack and `push()` adds a screen on top.
- `back()` tries, in order: the screen's own `back()`, then popping the stack, then returning to `pause` (in a match) or `main`.
- Screens implement the `Screen` interface from `menus/dom.ts`: `id`, `el`, `enter`, `leave?`, `update?`, `back?`, `initialFocus`.
- **Transitions** use `data-dir` (forward, back or replace), `is-in` and `is-out` classes, and staggered `.st` elements. `EXIT_MS` is 280.
- Focus is remembered per screen and restored on back.

| Screen | File | Contents |
|---|---|---|
| Main | `mainScreen.ts` | Animated wordmark over the live attract battle; "Play vs CPU" and "Local Duel"; a "Gravity Well — New" banner that opens setup with gravity preselected (art from `modeArt.ts`); "How to Play" and "Settings" |
| Setup | `setupScreen.ts` | Mode tiles (Classic or Gravity Well, remembered in `sessionStorage['cc.gameMode']`); names (at most 16 characters); difficulty (hidden in duel); a battlefield grid per mode plus "Surprise Me", with thumbnails from `actions.thumbnail(id, 384, 216)` and a CSS gradient fallback; a supply-crates toggle (disabled in Gravity Well with "No supply drops in deep space"; `launch()` always sends `crates: false` there); the Gravity Well primer cards (interspace, everything pulls, skill shots); "Start Battle", which builds a `MatchConfig` with a random seed |
| Pause | `pauseScreen.ts` | Scores and info; Resume, Settings, How to Play, and Quit, which asks for confirmation in an inline `alertdialog` |
| Settings | `settingsScreen.ts` | Audio sliders; quality Auto/Low/Med/High; post-processing; screen shake; reduced motion; aim guide Off/Short/Full; show FPS; player name. Changes apply live through `actions.applySettings`. |
| Help | `helpScreen.ts`, `spaceArt.ts` | Tabs Basics, Gravity Well and Arsenal (one card per weapon, with Comet "Gravity Well only", Faultline "Classic only" and each weapon's weight), plus a controls table. The Gravity Well tab has eight illustrated tips (interspace, everything pulls, flow lines, gravity weights, the Comet, trust the first bend, don't touch, black holes), a gravity-weights table, a Skill shots section with one card per kind and a "So close" card, and the in-space rules. |
| Results | `resultScreens.ts` `MatchOverScreen` | Tone (win, loss, draw or duel), title, scores that count up, a tug-of-war bar, stat cards (shots, hits, accuracy, best shot from `ShotTracker`, and a gold "Skill bonus +N" cell plus a "Best trick shot" line from `stats.skillPoints`/`bestShot`, always in Gravity Well and in classic once anyone earns a bonus), confetti or ash (`confetti.ts`), Rematch and Main Menu. Esc is swallowed. |

Icons come from `menus/iconProvider.ts`, which uses the shared `src/ui/icons.ts` when it is available.

### 11.3 Input bindings (`src/ui/input.ts`)

| Input | Action |
|---|---|
| ← / → | Angle. ← swings the barrel left. Holding accelerates after `REPEAT_DELAY` (0.24 s), ramping over `RAMP_TIME` (1.4 s). |
| Shift + ← / → | Fine 0.1° steps |
| ↑ / ↓ | Power |
| A / D | Drive (continuous `setMove`; uses fuel) |
| Q / E | Cycle to the previous or next unused weapon |
| Tab / W | Open or close the weapon picker |
| Space / Enter / NumpadEnter | Fire. Ignored when focus is on a button. Plays `error` if firing fails. |
| Esc / P | Pause, back, or close the picker (see §5.2) |
| Drag on the battlefield (primary pointer) | Aim: the direction from `turretPivot` sets the angle and the distance sets power (`DRAG_FULL_POWER` = 420 world units). There is a 10-unit deadzone. **Releasing does not fire.** |
| Mouse wheel | Power, about ±1 per notch |
| Shift + wheel | Cycle weapons, at most once per 140 ms |
| Touch | The same dragging. HUD buttons work with touch. Scrolling, pinch zoom and double-tap zoom are blocked on the stage. |

**Blocking.** `isBlocked()` is `mode !== 'match' || menus.current() !== 'none' || game.state.paused`. Every action also requires `game.canControl()`. Keys are ignored in text inputs and when Ctrl, Meta or Alt is held. Held keys are released on `blur` and `visibilitychange`.

### 11.4 Styling tokens and responsiveness (`src/ui/base.css`)

- **Fonts.** `--font-display` is Outfit and `--font-ui` is DM Sans, both loaded with `@font-face` from `/fonts`.
- **Tokens.**

  | Group | Tokens |
  |---|---|
  | Glass | `--glass`, `--glass-strong`, `--stroke`, `--blur` |
  | Text | `--text`, `--text-dim`, `--text-faint` |
  | Accents | `--accent` (#ffc457), `--danger`, `--heal`, `--shield` |
  | Team colours | `--c-p0` (#3fc1ff) and `--c-p1` (#ff7448), each with `-light`, `-dark` and `-glow` variants |
  | Shape | radii `--r-s`, `--r-m`, `--r-l`, `--r-pill`; shadows |
  | Motion | easings; durations `--t-fast`, `--t-med`, `--t-slow` |
  | Layers | `--z-hud`, `--z-overlay`, `--z-toast` |

  Components bind team colours locally through `--tc`, `--tc-light` and `--tc-dark`.
- **Prefixes.** The HUD uses `cc-` and the menus use `mn-`.
- **Responsive sizing.**
  - The root font size scales: 16 px by default, 14.5 / 13 / 11.5 px on smaller viewports, and 19 px on very large ones. All UI is sized in rem.
  - Safe-area insets come from `env(safe-area-inset-*)`.
  - `hud.css` breakpoints compact the layout down to landscape phones (844×390).
  - `@media (hover: none)` removes hover lifts on touch screens.

### 11.5 Accessibility

- **Reduced motion.** `html.reduced-motion` is the single switch. `pushSettings()` toggles it from `settings.reducedMotion`, and the OS `prefers-reduced-motion` setting only seeds the default. With it on:
  - CSS collapses animations;
  - the renderer skips shake, flash, hit-stop, slow-mo and focus;
  - results skip the count-up and confetti.
- **ARIA.**
  - The wind gauge is a `role=status`, and toasts and results are `aria-live=polite`.
  - The power bar is a `role=slider`.
  - The picker is a `dialog` containing a `listbox` of `option`s.
  - Pause is a `dialog aria-modal`; the quit confirmation is an `alertdialog`.
  - Segmented controls use `radiogroup`, toggles use `switch`, help uses `tablist`, and the controls list is a `table`.
  - Icon buttons have an `aria-label` and a `title`.
- **Focus.**
  - Menus trap Tab and support spatial arrow navigation (`moveFocus`).
  - The picker restores focus when it closes.
  - HUD buttons prevent mouse focus so the keyboard keeps working.

### 11.6 Settings persistence (`src/core/settings.ts`)

| Field | Default |
|---|---|
| `masterVolume`, `sfxVolume`, `musicVolume` | 0.8, 0.9, 0.45 |
| `quality` | `'auto'` (`Quality \| 'auto'`) |
| `postFx` | `true` |
| `screenShake` | 1 |
| `reducedMotion` | `false`, or `true` on a first visit when `prefers-reduced-motion: reduce` is set |
| `aimGuide` | `'short'` (`off \| short \| full`) |
| `showFps` | `false` |
| `playerName` | `'You'`, at most 16 characters |

- **Storage.** Settings are stored in `localStorage` under the key `crater-clash:settings:v1`.
  - `loadSettings()` sanitizes what it reads.
  - `saveSettings()` ignores storage errors.
  - `sanitizeSettings()` clamps and whitelists every field.
- **Flow.**
  1. The Settings or Setup screen calls `actions.applySettings(next)`.
  2. `main.applySettings()` sanitizes the input. URL overrides are kept out of storage: if a key still equals its override, the previously stored value is the one saved; otherwise the override is dropped.
  3. It calls `saveSettings(stored)` and sets `settings = { ...stored, ...overrides }`.
  4. `pushSettings()` passes the result on:
     - `renderer.applySettings` sets shake, reduced motion, quality and post-processing;
     - `audio.setVolumes` sets the volumes;
     - the `html.reduced-motion` class is toggled.
- **Readers that poll.** The overlay reads `frame.settings.aimGuide` every frame, and the HUD reads `getSettings().showFps`.

---

## 12. Project layout

```text
crater-clash/
├── index.html               # Entry page: #app > #stage, #hud, #overlay; font preloads; loads /src/main.ts
├── package.json             # npm scripts; devDependencies only (vite, typescript, playwright)
├── tsconfig.json            # strict, noEmit, allowImportingTsExtensions, erasableSyntaxOnly, verbatimModuleSyntax; include: src
├── vite.config.ts           # dev 127.0.0.1:5180, preview :4180, strictPort, build target es2022
├── Dockerfile               # node:24-alpine build -> nginx:stable-alpine runtime
├── compose.yaml             # service "game", port 8080:80
├── docker/nginx.conf        # gzip + cache headers + SPA fallback
├── .dockerignore / .gitignore
├── DESIGN.md                # design and engineering brief (intended behaviour)
├── README.md                # player-facing overview, quick start, controls
├── ARCHITECTURE.md          # this document
├── public/fonts/            # Outfit + DM Sans variable woff2 and OFL licences
├── src/
│   ├── main.ts              # App shell: wiring, frame loop, app flow, settings, QA hooks
│   ├── contracts.ts         # All module interfaces (GameApi, RendererApi, ...)
│   ├── core/                # Shared, DOM-free data and helpers
│   │   ├── types.ts  events.ts  constants.ts  weapons.ts  biomes.ts  rules.ts
│   │   ├── gravity.ts  geometry.ts  rng.ts  math.ts  color.ts  teams.ts
│   │   └── settings.ts  time.ts
│   ├── sim/                 # Deterministic simulation (runs in Node)
│   │   ├── game.ts  physics.ts  weapons.ts  ai.ts
│   │   ├── terrain.ts  terrainGen.ts  bodies.ts
│   │   ├── islands.ts       # floating-asteroid interspace battlefields (Gravity Well terrain)
│   │   └── scenario.ts      # test/sandbox helpers only
│   ├── render/
│   │   ├── renderer.ts      # Renderer = RendererCore + default module factories
│   │   ├── core/            (rendererCore, autoQuality, safeArea)
│   │   ├── camera.ts  terrainLayer.ts  decor.ts  overlay.ts
│   │   ├── background.ts + bg/      (sky, layers, shapes, clouds, ambient, space, weather, util)
│   │   ├── tanks.ts + tanks/        (bake, sprites, hull, parts, shape, palette, anim)
│   │   ├── entities.ts + entities/  (trail, trailDraw, bodies, sprites, crates, crateArt)
│   │   ├── fx.ts  particles.ts  sprites.ts + fx/ (kit, effects, explosions, events, hazards, popups, space, text)
│   │   ├── bodies.ts + bodies/      (sphere, surfaces, noise3, looks, rings, blackHole)
│   │   ├── flowLines.ts + flowLines/ (build, field, lines)  # gravity flow lines (Gravity Well)
│   │   └── postfx.ts + postfx/shaders.ts
│   ├── audio/               # audio.ts, synth.ts, sfx.ts, loops.ts, music.ts
│   └── ui/
│       ├── base.css  hud.css  menus.css  icons.ts  input.ts
│       ├── hud.ts + hud/            (playerCard, wind, dock, picker, overlays, dom)
│       └── menus.ts + menus/        (dom, mainScreen, setupScreen, pauseScreen, settingsScreen,
│                                     helpScreen, resultScreens, confetti, modeArt, iconProvider)
├── tests/                   # Node test runner suites (sim only)
│   └── game, weapons, ai, terrain, gravity, bodies, islands, interspace, skill (.test.ts)
├── sandbox/                 # Dev-only pages per module (+ helpers, step files, Node scripts)
├── scripts/                 # Headless-Chrome harnesses and qa-* probes
├── shots/                   # Harness output (git-ignored)
└── dist/                    # Build output (git-ignored)
```

---

## 13. Testing and QA

### 13.1 Unit tests (`tests/`, `node:test`)

These are pure simulation tests: no DOM and no browser. They use `flatScenario`, `placeTank` and `runUntil` from `src/sim/scenario.ts`.

| File | Covers |
|---|---|
| `tests/game.test.ts` | Idle state; fixed timestep (same landing spot at any frame rate); `newMatch` (arsenal, intro drop, wind); turn flow; control clamping. Scoring: direct hits, splash falloff, self-hits scoring for the rival, shields denying points, fall damage. Tanks are never destroyed. Driving, fuel and slopes. Crates. A full 34-shot game with `lastShot` and `matchOver`, including draw and win. Crate bonus shots and `turnSkip`. Attract mode never reaching `matchOver`. `lastShotPath`. The aim guide equals the real path. Determinism. A CPU-vs-CPU soak on every biome. |
| `tests/weapons.test.ts` | One test per weapon behaviour, owner immunity, crates collected by projectiles, the flight timeout, every weapon resolving its turn, and gravity affecting fragments and the seeker |
| `tests/ai.test.ts` | `planShot` accuracy with and without wind, self-safety, planning speed, ammo awareness, big guns first, Aegis logic, getting past walls, difficulty differences, aim animation |
| `tests/terrain.test.ts` | Queries, carving, bedrock, scorch, mass-conserving collapse, tunnel collapse, protected fill, `writeRGBA`, dirty tracking, generation, painters, `raiseMound` |
| `tests/gravity.test.ts` | Gravity Well setup; the exact bent aim guide at any frame rate; body absorption; black-hole capture; slingshot once per body; max age; lava ignoring bodies; determinism; the CPU finding bent hits; the work budget; the guide capped at `GRAVITY_AIM_GUIDE_MAX` and matching real flight for heavy and light weapons; full CPU games on each space biome (no falls, no crates, every Gravity Well weapon fired, score = damage + skill points) |
| `tests/bodies.test.ts` | Deterministic `generateBodies` placement and clearances; `bodyAccel` and `surfacePull` behaviour; a passing shot bends |
| `tests/islands.test.ts` | Deterministic `generateIslands` output per biome and seed, with the minimum height gap (`ISLAND_MIN_HEIGHT_GAP`) |
| `tests/interspace.test.ts` | Interspace setup (floating rocks, no floor), anchoring with no fall or fall damage, driving stopping at rock edges, no crates, the open void at bottom and top (lava included), and Blink/Sunbeam/Earthmaker acting on the rock hit |
| `tests/skill.test.ts` | Each skill kind's bonus and the cap; `skillShot` order, `scoreAfter` and `bestShot`; self-damage, shields and other shots earn nothing; `nearMiss`; orbit, black-hole approach and path-length tracking; a live slingshot hit end to end; a Skipstone bank shot; heavy vs light bend matching `bodyPull`; Comet damage scaling |

When this document was fact-checked, `npm test` ran **99 tests in about 40 s: 98 passed and 1 failed**. The failure was `faultline: impact blast plus 4 eruptions each side`, which still expects the outermost eruption at 240 px while `quakeOffset()` in `src/sim/weapons.ts` now places it at 210 px. Other engineers were editing `src/` at the time, so re-run the suite rather than trusting these numbers.

### 13.2 Sandbox pages (`sandbox/`, at `http://127.0.0.1:5180/sandbox/<name>.html`)

| Page | Covers | Useful params and hooks |
|---|---|---|
| `audio.html` | Every SFX and music path, mixer, peak meter | `window.__audio`, `window.__runAll()`; also `audio/gallery.html` |
| `background.html` | Sky and parallax over real terrain | `biome`, `seed`, `wind`, `zoom`, `quality`, `thumbs`, `decor`, `bodies` |
| `bodies.html` | Gravity bodies through the real renderer | `biome=nebula\|galaxy`, `seed`, `set=gen\|all\|gallery\|hole\|rings`, `nopost`, `fire=a,p` |
| `entities.html` | Every projectile style and crates | `freeze`, `view`, `only`, `quality`, `bg=dark\|light\|split` |
| `fx.html` | Every explosion, event and hazard on a timeline | `scene`, `biome`, `quality`, `rm`, `stress`; `__fx.seek(t)` |
| `fx-space.html` | Gravity Well effects and trails | `scene=planet\|moon\|gas\|blackhole\|sling\|orbit\|all`; `__sp.seek` |
| `hud.html` | HUD and input over a fake game | `mode=gravity`, `scene=mid\|cpu\|shield\|tie\|final`; `__hud.*` |
| `menus.html` | Every menu screen | `screen=main\|setup\|pause\|settings\|help\|matchOver`, `winner`, `rm` |
| `postfx.html` | WebGL2 bloom, grade, context loss | `view=split\|grid\|full`, `grade=<biome>\|neutral` |
| `render.html` | Render core with stub modules | `biome`, `seed`, `scene=idle\|crater\|high\|killcam\|cpu`, `nopost`, `real=1` |
| `sim.html` | Plain debug view of `Game` | `biome`, `seed`, `mode=attract\|cpu\|duel`, `game=classic\|gravity`, `weapon`, `manual` |
| `tanks.html` | `TankRenderer` | `scene=grid\|zoom\|wear\|crop\|macro\|anim`, `debug=1` |
| `terrain.html` | Generated terrain for every biome, with craters and collapse | none |
| `flowlines.html` | `FlowLines` gravity streamlines over real bodies | `biome=nebula\|galaxy`, `seed`, `bh=1`, `i`, `q`, `t`, `zoom` |

**Step files for `shot.mjs`:** `sandbox/hud/steps-*.json`, `sandbox/menus/steps-*.json`, `sandbox/fx/steps-*.json` and `sandbox/postfx/lossSteps.json`.

**Per-sandbox tsconfigs** live in `sandbox/sim`, `sandbox/audio`, `sandbox/background` and `sandbox/postfx`. Type-check one with, for example, `npx tsc -p sandbox/sim`.

### 13.3 Headless harnesses

See §2.7. In short:
- `shot.mjs` is the general tool.
- `playtest.mjs` fires each weapon once.
- `score-game.mjs` checks a full game against the rules.
- `attract-check.mjs` checks the menu demo games.
- `gravity-shots.mjs` is the Gravity Well screenshot tour.
- `qa-perf-run.mjs` with a `qa-perf-sc-*.mjs` scenario measures average fps, p50/p95/p99 frame times and the number of long frames.

### 13.4 Verifying a change end to end

1. **Static checks:** `npm run typecheck`. If you touched a sandbox, also run `npx tsc -p sandbox/<name>`.
2. **Simulation:** `npm test`. While iterating, run just the relevant file.
3. **Dev server:** `npm run dev`, then open the relevant sandbox and `/?play=cpu&seed=<n>` (add `&mode=gravity` for Gravity Well).
4. **Screenshots:** for example `node scripts/shot.mjs "/?play=cpu&mute=1&seed=7" --out shots/check.png --fps 3000`. Look at the PNG; the script exits 2 on any console error.
5. **Rules regression:**
   ```sh
   node scripts/score-game.mjs
   node scripts/score-game.mjs --mode gravity --biome galaxy
   node scripts/attract-check.mjs
   ```
6. **Performance:** check `__cc.renderer.stats()` or run with `&fps=1`, and test `&quality=low` and `&nopost=1` for the fallback paths.
7. **Production build:** `npm run build && npm run preview`, or `docker compose up --build`.

---

## 14. Build and deployment

### 14.1 Vite build

- `npm run build` runs `tsc --noEmit`, then `vite build`.
- There is a single entry, `index.html`, and no `rollupOptions.input`, so sandboxes are never bundled.
- **Output:**
  - `dist/index.html`;
  - `dist/assets/index-<hash>.js` and `index-<hash>.css` (one chunk each);
  - `dist/fonts/`, copied from `public/`.
- `chunkSizeWarningLimit` is raised to 1500 kB because the whole game ships as one bundle.
- The result is fully static and can be hosted on any static host.

### 14.2 Docker image (`Dockerfile`)

| Stage | Base | Steps |
|---|---|---|
| `build` | `node:24-alpine` | Sets `ENV CI=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`. Copies `package.json` and `package-lock.json`, then runs `npm ci --no-audit --no-fund` as its own cached layer. Copies `tsconfig.json`, `vite.config.ts`, `index.html`, `public/` and `src/`, then runs `npm run build`, so a type error fails the image build. |
| runtime | `nginx:stable-alpine` | Copies `docker/nginx.conf` to `/etc/nginx/conf.d/default.conf` and `dist` to `/usr/share/nginx/html`. `EXPOSE 80`. `HEALTHCHECK` runs `wget -q --spider http://127.0.0.1/` every 30 s. |

`.dockerignore` keeps `node_modules`, `dist`, `shots`, `sandbox`, `tests`, `scripts`, docs and Docker files out of the build context.

### 14.3 nginx (`docker/nginx.conf`)

- Listens on port 80 (IPv4 and IPv6).
- gzip at level 6 for text, CSS, JS, JSON and SVG.

| Location | Cache-Control | Notes |
|---|---|---|
| `/assets/` | `public, max-age=31536000, immutable` | Content-hashed bundles; `try_files $uri =404` |
| `/fonts/` | `public, max-age=2592000` (30 days) | |
| `/` | `no-cache` | A new `index.html` is picked up immediately. SPA fallback `try_files $uri $uri/ /index.html`. |

### 14.4 Ports

| Context | URL |
|---|---|
| Dev server (`npm run dev`) | http://127.0.0.1:5180 |
| Preview (`npm run preview`) | http://127.0.0.1:4180 |
| Docker / Compose | http://localhost:8080, mapped to container port 80 |

---

## 15. Extending the game

Follow `DESIGN.md` §2 throughout: explicit `.ts` imports, `import type` for types, no `enum`, and no `Math.random` in `src/sim` or `src/core`. `DESIGN.md` treats `src/contracts.ts` and `src/core/*` as shared contracts, so agree on changes there before you make them.

### 15.1 Add a weapon

1. **`src/core/weapons.ts`**
   - Add the id to the `WeaponId` union.
   - Add a `WEAPONS` entry with every `WeaponDef` field: `name`, `tagline`, `category`, `ammo: 1`, `damage`, `radius`, `color`, `glow`, `projectile: { style, size, trail }`, `gravityScale`, `windScale`, `explosion`, `sound`, `instant`, `inCrates`, `aiWeight` and `params`. Write a behaviour-spec comment.
   - Insert the id into `WEAPON_ORDER`. This adds a shot per player, so each player gets 18 shots and a game has 36 turns.
   - `CRATE_WEAPONS` is derived automatically from `inCrates`.
2. **`src/sim/weapons.ts`.** Implement the behaviour. Reuse an existing projectile `mode`, or add a branch in `updateProjectile`, `onApex`, `onContact` or `impact`. Use the `SimCtx` services (`blast`, `spawnProjectile`, `spawnHazard` and so on) and emit existing events where they fit.
3. **`src/sim/ai.ts`.** Add the id to `POTENTIAL`. It is a `Record<WeaponId, number>`, so TypeScript fails until you do. Add any special handling to `expectedDamage()`.
4. **`src/ui/icons.ts`.** Add a `WEAPON_PATHS` entry, also a `Record<WeaponId, string>`.
5. **Presentation, if needed:**
   - Usually the existing `ProjectileStyle` (`src/render/entities/bodies.ts`), `TrailStyle` (`entities/trailDraw.ts`) and `ExplosionKind` recipe (`src/render/fx/explosions.ts`) are enough.
   - Optionally add a `FIRE_EXTRA` layer in `src/audio/sfx.ts`.
   - The help screen's Arsenal tab and the weapon picker iterate `WEAPON_ORDER` automatically.
6. **Tests.** Add a behaviour test in `tests/weapons.test.ts`, then update anything that assumes 17 weapons or 34 shots: the `game.test.ts` full-game counts, the `ALL` list in `scripts/playtest.mjs`, `ORDER` and the `TURN x / 34` check in `scripts/score-game.mjs`, and the README.
7. **Verify:** `npm run typecheck && npm test`, then `node scripts/playtest.mjs --weapons <id>`, and finally `/sandbox/fx.html` and `/sandbox/entities.html`.

### 15.2 Add a biome or battlefield

1. **`src/core/biomes.ts`.**
   - Add the id to `BiomeId`.
   - Add a `BIOMES` entry: `name`, `gravityScale`, `windScale`, `terrain: { style, base, amplitude, roughness, surfaceDepth }`, `ambient`, `palette` and `grade`. Set `space: true` for Gravity Well.
   - Append it to `BIOME_IDS` (classic) or `SPACE_BIOME_IDS` (gravity).
2. **Terrain.** If none of the existing `TerrainStyle`s (`hills`, `dunes`, `peaks`, `craters`, `rift`) fits, add a profile and painter branch in `src/sim/terrainGen.ts`.
3. **Music.** Add a `BATTLE` mood in `src/audio/music.ts`. It is a `Record<BiomeId, MoodDef>`, so this is required.
4. **Background.** Add per-biome branches where needed in `src/render/bg/sky.ts` (gradient and celestial sprites), `bg/layers.ts` and `bg/shapes.ts` (silhouettes and details), `bg/clouds.ts`, `bg/ambient.ts`, and `bg/space.ts` for space biomes. Weather follows `ambient`.
5. **Decorations.** Add a `recipe()` case in `src/render/decor.ts`.
6. **Other per-biome logic.** Review `src/render/fx/kit.ts`, `src/render/core/rendererCore.ts`, `src/render/tanks/palette.ts`, `src/audio/audio.ts` and `src/sim/scenario.ts` for biome-specific code.
7. **UI.** The setup grid iterates `BIOME_IDS` or `SPACE_BIOME_IDS`. Check the modifier chips (`biomeModifiers()` in `setupScreen.ts`) and the fallback thumbnail gradient.
8. **Verify:**
   - `npm test` (the CPU soak covers every biome);
   - `/sandbox/background.html?biome=<id>` and `/sandbox/terrain.html`;
   - `/?play=cpu&biome=<id>`.

### 15.3 Add a game event

1. **`src/core/events.ts`.** Add a variant to the `GameEvent` union with a doc comment.
2. **Emit it.** In `src/sim/game.ts` use `this.emit({...})`; in `src/sim/weapons.ts` use `ctx.emit`. Keep the emission order deterministic.
3. **Handle it in audio.** `AudioEngine.handleEvent` (`src/audio/audio.ts`) has a `never` check, so the build fails until you add a `case`, even an empty one.
4. **Optional consumers:** FX (`src/render/fx/events.ts`), entity trails (`src/render/entities.ts`), bodies (`src/render/bodies.ts`), the renderer core switch, the HUD (`src/ui/hud.ts`), and results stats (`src/ui/menus/resultScreens.ts`). There is no need to touch `main.ts`, since `onEvent` forwards every event.
5. **Tests.** Assert the event in `tests/*.test.ts` by collecting `game.events.on(e => ...)`.
6. **Docs.** Add a row to the event catalog in this file (§7).

### 15.4 Add a UI (menu) screen

1. **`src/contracts.ts`.** Add the id to `MenuScreen`. This is a contract change, so coordinate it as `DESIGN.md` §2 asks.
2. **The screen.** Create `src/ui/menus/<name>Screen.ts` with a class implementing `Screen` from `src/ui/menus/dom.ts`: `id`, `el`, `enter(state)`, optional `leave`, `update` and `back`, and `initialFocus()`. Build it from the `ScreenCtx` it receives (`actions`, `sound`, `push`, `go`, `back`, `hideAll`, `state`, `current`). Mark animated children with `.st` for staggered entry.
3. **Register it.** Add an instance to the `list` array in the `Menus` constructor (`src/ui/menus.ts`). If it should not fall back to `main`, review the rules in `back()`.
4. **Styles.** Add them in `src/ui/menus.css`, using the `mn-` prefix and the tokens from `base.css`. Respect `html.reduced-motion`.
5. **Entry points.** Open it from another screen with `ctx.push('<id>')` (stacked) or `ctx.go('<id>')` (replace), or from the shell with `menus.show('<id>')`. If it needs app actions, add them to `UiActions` in `src/contracts.ts` and to the `actions` literal in `src/main.ts`.
6. **Verify.** Add `screen=<id>` support to `sandbox/menus.ts`, and check keyboard navigation (Tab trap, arrows, Esc) with `node scripts/shot.mjs /sandbox/menus.html?screen=<id> --out shots/<id>.png`.

For HUD widgets, follow the pattern in `src/ui/hud/*`: build the DOM in `mount`, write through `TextSlot`, `StyleSlot` and `ClassSlot` in `update`, react in `handleEvent`, and style in `hud.css` with the `cc-` prefix.

---

## 16. Known limitations and ideas

These are factual observations from the code and the docs at the time of writing.

| Topic | Observation |
|---|---|
| Determinism scope | Flight physics runs in fixed steps, but terrain collapse, tilt damping, phase timers and the CPU driver advance by the frame `dt`. A replay matches exactly only at the same frame cadence. |
| Auto quality | `auto` steps down after two bad 2 s windows and back up after about 10 s of headroom, but gives up on upgrading for the session after two failed upgrades; reselect `auto` to restart at `high`. |
| Doc vs code: Earthmaker | The comment in `src/core/weapons.ts` says Earthmaker "fills air inside a circle… then collapses". The sim actually uses `raiseMound()`, a dome stacked on the surface that does not collapse. The tests check for the mound. |
| Doc vs code: medium bloom | `DESIGN.md` §9 says medium uses "half-res bloom". In the code, bloom level 0 is always half resolution; medium differs only in `LEVELS` (3 vs 4) and `BLOOM_SCALE` (0.85 vs 1). |
| `GAME_OVER_DELAY` | 0.7 s in `constants.ts` at the time of writing. The final-shot slow-mo already stretches the settle phase. Check the constant before relying on it. |
| HUD safe area | `SafeArea` (`src/render/core/safeArea.ts`) is wired into `RendererCore` and the camera, and was being tuned while this document was written (render-core fixes for tanks, markers and planets under the HUD). |
| Harness browser | The browser harnesses (`shot`, `playtest`, `score-game`, `attract-check`, `gravity-shots`, `qa-perf-run` and the browser `qa-*` probes) hard-code `channel: 'chrome'`; to use Edge you must edit the script. |
| Type-check coverage | `tsconfig.json` includes only `src`. `tests/`, `scripts/` and most of `sandbox/` are not type-checked by `npm run typecheck`, though Node still type-strips the tests when they run. |
| Ad-hoc scripts | `scripts/qa-*.mjs` (about 60 files) are undocumented one-off probes with positional arguments. |
| Loopback-only servers | The dev and preview servers bind to `127.0.0.1`. Use `--host` for LAN or device testing. |
| Version control | At the time of writing the repository had two commits on `main`, and many recent files (Gravity Well sources, `tests/gravity.test.ts`, `tests/bodies.test.ts`, most scripts and sandboxes) were not yet committed. `.tmp/` is not ignored. |
| No rounds | `state.round` is always 1. Matches are a single game; Rematch starts a new game with a new seed. |
| Idea | Expose a frame-cadence-independent replay format (seed plus input log) on top of the deterministic sim. |
| Interspace edge cases | On a domed asteroid a tank driven to the edge can rest on the rounded rim tilted about 35° with part of its hull over the void (still anchored). Flow lines are traced once per game, so a line that ended on rock a crater later removed now ends at the crater wall. |
| Interspace flags | Anchoring, crates and the aim-guide cap follow `mode === 'gravity'`; top-edge removal and the Sunbeam/Earthmaker/Burrower/lava rules follow `terrain.floor === false`. Real Gravity Well games always have both; `flatScenario({ mode: 'gravity' })` (flat ground with a floor) keeps the unbounded sky. |
| Idea | A `slingshots` count on `skillShot` would let the UI show SLINGSHOT ×N even when the bonus hits `SKILL_BONUS_CAP` (today the count comes from repeated `kinds` entries). |

---

## 17. Glossary

| Term | Meaning |
|---|---|
| **Attract mode** | The CPU-vs-CPU demo battle behind the main menu (`config.attract = true`). It never emits `matchOver`, and it alternates Classic and Gravity Well games. |
| **Biome** | A battlefield theme (`BiomeDef`) that sets terrain style, gravity and wind scales, palette, colour grade, weather and music. |
| **Bedrock** | The bottom `BEDROCK_ROWS` (26) rows of terrain, which can never be carved. |
| **Body** | A Gravity Well celestial object (`GravityBody`): a planet, gas giant, moon or black hole. |
| **Body impact** | A projectile absorbed by a body: no crater, no damage. |
| **Collapse / settle** | Per-column falling of unsupported terrain (`Terrain.settle`). Also the name of the `settle` game phase, which waits for the field to become quiet. |
| **Contract** | An interface in `src/contracts.ts` that a module implements. |
| **Crate** | A parachuting supply drop that gives one bonus shot of a weapon. |
| **Direct hit** | A projectile that touched the tank itself. It deals the full damage `D`. |
| **Dirty rect** | The terrain region changed since the last upload (`Terrain.takeDirty()`). |
| **Fixed timestep** | The sim advances in exact `MAX_SUBSTEP` (1/240 s) steps from an accumulator. |
| **FxHooks** | The camera and time effects the FX layer may request: shake, shockwave, chroma, flash, hit-stop, slow-mo, focus. |
| **Gravity Well** | The deep-space game mode with gravitating bodies (`mode: 'gravity'`), fought in interspace. |
| **Interspace** | The Gravity Well battlefield: each tank on its own floating asteroid, open void below, no floor (`terrain.floor = false`). |
| **Gravity weight** | `WeaponDef.bodyPull`: how strongly a weapon feels the bodies' pull (heavy < 1 < light). |
| **Flow lines** | Animated streamlines of the bodies' gravity field (`FlowLines`), shown only in Gravity Well. |
| **Skill shot** | A hit whose path earned a bonus (slingshot, orbit, event horizon, long shot, bank shot); emits `skillShot`. |
| **Hazard** | A lingering weapon effect: lava, tesla, singularity, beam or quake. |
| **Hit-stop** | A brief freeze of sim time on heavy hits (`TimeControl.hitStop`). |
| **Lens** | A post-processing distortion around a black hole or gas giant. |
| **`lastShot`** | The event for the game's final shot. It triggers the FINAL SHOT banner and the slow-motion cinematic. |
| **Owner immunity** | The first 0.15 s of flight, during which a projectile cannot hit its own tank. |
| **Post FX** | The WebGL2 pass (`PostFx`): bloom, refraction, lenses, grade, vignette, grain. |
| **Score mode** | The rule set: no health, one shot of each weapon, damage scores for the opponent. |
| **Slingshot** | A close pass within `SLINGSHOT_RANGE` × a body's radius. It emits `slingshot` once per body per projectile. |
| **Slow-mo** | Scaled sim time (`TimeControl.slowMo`), used for the final shot. |
| **Trauma** | The camera shake model's intensity; shake grows with trauma². |
| **Turn skip** | When the next player has no shots left, the current player goes again (`turnSkip`). |
| **Velocity Verlet** | A symplectic integrator used for flights near bodies so that orbits stay stable. |
| **Wear** | Cosmetic damage on a tank, from `tankWear()` = `damageTaken / WEAR_FULL_DAMAGE`. |
| **World units** | Terrain pixels. The world is 1920 × 1080 with y pointing down, and angles are world-absolute degrees. |
