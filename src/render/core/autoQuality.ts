/**
 * 'auto' quality governor. Judges 2 s windows on what the renderer costs, not on the raw rAF
 * interval, so a 30/50 Hz display (or an Energy Saver cap) never reads as "slow":
 *
 * - cadence: the window's median frame interval vs the best median seen this session (the
 *   display's real refresh); a window running well below that rate is slow,
 * - missed vsyncs: the share of frames whose interval exceeds 1.5× the window median (hitches),
 * - work: the renderer's own CPU time per frame,
 * - floor: a steady rate under 40 fps is slow even when nothing above fires (a GPU-bound session
 *   is uniformly slow from its first frame, so it has no faster "best" to compare with and no
 *   hitches). A floor step down is probed: when the next windows are not ~15% faster, the rate is
 *   a display / Energy Saver cap, the tier is restored once and the floor is off for the session.
 *
 * Two consecutive bad windows step a tier down; ~10 s of clear headroom steps back up. An upgrade
 * that is followed by a drop within 15 s counts as failed; after two, upgrades stop for the session.
 */

const WINDOW_S = 2;
const MAX_SAMPLES = 512;
/** Frame intervals longer than this are pauses (hidden tab, debugger), not slowness. */
const PAUSE_S = 0.25;
/** A window is slow when its cadence falls this far below the best seen... */
const CADENCE_SLOW = 1.3;
/** ...or this share of its frames missed a vsync... */
const MISSED_SLOW = 0.2;
/** Frame interval (s) under which the cadence is never judged slow (50 fps). */
const LOW_RATE_S = 0.02;
/** Median frame interval (s) above which a window is slow on its own (under 40 fps). */
const FLOOR_S = 0.025;
/** A floor step down must make the median at least this much faster (ratio) to count as real. */
const FLOOR_GAIN = 1.15;
/** Windows after a floor step down within which that gain must show. */
const FLOOR_PROBE_WINDOWS = 2;
/** ...or the renderer's CPU time alone exceeds this (ms); with a slow cadence a lower bar applies. */
const WORK_SLOW_MS = 16;
const WORK_SLOW_AT_LOW_RATE_MS = 10;
/** Headroom required to step back up. */
const WORK_GOOD_MS = 7;
const MISSED_GOOD = 0.05;
const UPGRADE_AFTER_S = 10;
const DOWN_COOLDOWN_S = 5;
const FAILED_UPGRADE_S = 15;
const MAX_FAILED_UPGRADES = 2;

export type QualityStep = -1 | 0 | 1;

export class AutoQuality {
  private readonly dts = new Float32Array(MAX_SAMPLES);
  private readonly sorted = new Float32Array(MAX_SAMPLES);
  private n = 0;
  private clock = 0;
  private work = 0;
  private workN = 0;
  private best = Infinity;
  private badWindows = 0;
  private goodTime = 0;
  private sinceChange = 0;
  private sinceUpgrade = Infinity;
  private failedUpgrades = 0;
  private warmup = 3;
  /** Median of the window that caused a floor-only step down (0 = no probe running). */
  private probeMedian = 0;
  private probeWindows = 0;
  /** The low rate is a cap the tier cannot change: the floor is off for this session. */
  private capped = false;

  /** Restart measuring (new tier, settings change); keeps the session's cadence and upgrade history. */
  reset(warmup = 1): void {
    this.n = this.workN = 0;
    this.clock = this.work = 0;
    this.badWindows = 0;
    this.goodTime = 0;
    this.warmup = warmup;
  }

  /** Renderer CPU time of the frame just drawn (ms). */
  addWork(ms: number): void {
    this.work += ms;
    this.workN++;
  }

  /**
   * Feeds one rAF interval (seconds, unclamped). Returns -1 to step a tier down, +1 to step up,
   * 0 otherwise. `canUp` / `canDown` tell whether a higher / lower tier exists.
   */
  frame(dt: number, canDown: boolean, canUp: boolean): QualityStep {
    if (!(dt > 0)) return 0;
    this.sinceChange += Math.min(dt, PAUSE_S);
    this.sinceUpgrade += Math.min(dt, PAUSE_S);
    if (dt > PAUSE_S) return 0;
    if (this.warmup > 0) {
      this.warmup -= dt;
      this.n = this.workN = 0;
      this.clock = this.work = 0;
      return 0;
    }
    if (this.n < MAX_SAMPLES) this.dts[this.n++] = dt;
    this.clock += dt;
    if (this.clock < WINDOW_S) return 0;
    const step = this.judge(canDown, canUp);
    this.n = this.workN = 0;
    this.clock = this.work = 0;
    return step;
  }

  private judge(canDown: boolean, canUp: boolean): QualityStep {
    const n = this.n;
    if (n < 8) return 0;
    const s = this.sorted.subarray(0, n);
    s.set(this.dts.subarray(0, n));
    s.sort();
    const median = s[n >> 1];
    let missed = 0;
    for (let i = 0; i < n; i++) if (this.dts[i] > median * 1.5) missed++;
    const missedShare = missed / n;
    const workMs = this.workN ? this.work / this.workN : 0;
    this.best = Math.min(this.best, median);
    // Under 50 fps and well below the rate this display has already delivered (a 120 → 60 Hz
    // switch or a 30 Hz cap alone never counts).
    const lowRate = median > LOW_RATE_S;
    const slowCadence = lowRate && median > this.best * CADENCE_SLOW;
    const costly = missedShare > MISSED_SLOW || workMs > WORK_SLOW_MS || slowCadence
      || (lowRate && workMs > WORK_SLOW_AT_LOW_RATE_MS);
    // Floor: under 40 fps is too slow to aim and watch shots, whatever the history says.
    const floorSlow = median > FLOOR_S && !this.capped;
    const bad = costly || floorSlow;
    const good = !slowCadence && !floorSlow && missedShare < MISSED_GOOD && workMs < WORK_GOOD_MS;

    if (this.probeMedian > 0) {
      // A floor step down was taken: did the cheaper tier actually render faster?
      if (median * FLOOR_GAIN <= this.probeMedian) {
        this.probeMedian = 0;
      } else if (++this.probeWindows >= FLOOR_PROBE_WINDOWS) {
        // Not faster: the rate is capped (display, Energy Saver), not GPU-bound. Undo once.
        this.probeMedian = 0;
        this.capped = true;
        if (canUp && !costly) {
          this.changed();
          return 1;
        }
        // A real cost signal also fired: keep the lower tier, just stop floor steps.
      } else {
        return 0;
      }
    }

    if (bad) {
      this.goodTime = 0;
      this.badWindows++;
      if (canDown && this.badWindows >= 2 && this.sinceChange >= DOWN_COOLDOWN_S) {
        if (this.sinceUpgrade < FAILED_UPGRADE_S) this.failedUpgrades++;
        this.changed();
        if (!costly) {
          this.probeMedian = median;
          this.probeWindows = 0;
        }
        return -1;
      }
      return 0;
    }
    this.badWindows = 0;
    this.goodTime = good ? this.goodTime + WINDOW_S : 0;
    if (canUp && this.goodTime >= UPGRADE_AFTER_S && this.failedUpgrades < MAX_FAILED_UPGRADES) {
      this.changed();
      this.sinceUpgrade = 0;
      return 1;
    }
    return 0;
  }

  private changed(): void {
    this.sinceChange = 0;
    this.badWindows = 0;
    this.goodTime = 0;
    // The new tier rebuilds canvases (and maybe the post pipeline); skip its first second.
    this.warmup = 1;
  }
}
