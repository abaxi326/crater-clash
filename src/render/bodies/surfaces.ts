/**
 * Equirectangular surface maps for planets, gas giants and moons (albedo, specular mask,
 * night-side emission and bump slopes). Built once per body at game start from 3D noise on the
 * unit sphere, so the map wraps seamlessly as the body rotates.
 */
import { samplePalette, type RGB } from '../../core/color.ts';
import { TAU, clamp01, smoothstep } from '../../core/math.ts';
import { Rng, hashInt } from '../../core/rng.ts';
import type { BodyLook } from './looks.ts';
import { fbm3, makeNoise3, ridged3 } from './noise3.ts';

export interface SurfaceMap {
  tw: number;
  th: number;
  /** Albedo, 3 bytes per texel. */
  rgb: Uint8ClampedArray;
  /** Specular mask 0..255 (oceans, ice). */
  spec: Uint8Array;
  /** Night-side emission 0..255 (city lights, lava). */
  emit: Uint8Array;
  /** Height slopes toward east (+u) and toward screen-down (+v), scaled to ±127. */
  gu: Int8Array;
  gv: Int8Array;
}

interface Crater {
  x: number; y: number; z: number;
  /** cos of 1.5 × angular radius (cheap reject). */
  reach: number;
  rad: number;
  depth: number;
}

function craters(rng: Rng, count: number, minR: number, maxR: number): Crater[] {
  const out: Crater[] = [];
  for (let i = 0; i < count; i++) {
    const z = rng.range(-1, 1), a = rng.range(0, TAU), s = Math.sqrt(1 - z * z);
    // Many small, few large.
    const rad = minR + (maxR - minR) * Math.pow(rng.next(), 2.6);
    out.push({ x: s * Math.cos(a), y: z, z: s * Math.sin(a), rad, reach: Math.cos(Math.min(Math.PI, rad * 1.5)), depth: rng.range(0.6, 1) });
  }
  return out;
}

function craterHeight(list: readonly Crater[], px: number, py: number, pz: number): number {
  let h = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const d = c.x * px + c.y * py + c.z * pz;
    if (d < c.reach) continue;
    const t = Math.acos(Math.min(1, d)) / c.rad;
    if (t < 1) h += (t * t - 1) * 0.9 * c.depth;
    const rim = (t - 1) / 0.22;
    h += Math.exp(-rim * rim) * 0.35 * c.depth;
  }
  return h;
}

const mix = (a: RGB, b: RGB, t: number, out: RGB): RGB => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
};

/**
 * Builds the surface map for a body of world radius `radius` drawn at `ss` sprite px per world unit.
 */
export function buildSurface(look: BodyLook, seed: number, radius: number, ss: number): SurfaceMap {
  const job = surfaceJob(look, seed, radius, ss);
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}

/**
 * Incremental version of buildSurface: yields after every few texel rows so the caller can
 * spread the work over several frames; the generator's return value is the finished map.
 */
export function* surfaceJob(look: BodyLook, seed: number, radius: number, ss: number): Generator<void, SurfaceMap, void> {
  const density = look.style === 'gas' ? 0.5 : 0.75;
  const tw = Math.max(64, Math.round((TAU * radius * ss * density) / 2) * 2);
  const th = tw / 2;
  const n = makeNoise3(seed);
  const n2 = makeNoise3(hashInt(seed + 77));
  const rng = new Rng(hashInt(seed ^ 0x2c1b));
  const rgb = new Uint8ClampedArray(tw * th * 3);
  const spec = new Uint8Array(tw * th);
  const emit = new Uint8Array(tw * th);
  const H = new Float32Array(tw * th);
  const style = look.style;
  const isGas = style === 'gas';
  const crats = style === 'moon' ? craters(rng, 70, 0.04, 0.42)
    : style === 'arid' || style === 'lava' ? craters(rng, 18, 0.05, 0.22) : [];
  // Gas giant storm.
  const stormLon = rng.range(0, TAU), stormLat = rng.sign() * rng.range(0.2, 0.45);
  const stormA = rng.range(0.32, 0.5), stormB = stormA * rng.range(0.4, 0.55);
  const bandFreq = rng.range(5, 8.5), bandSeed = rng.range(0, 50);
  const col: RGB = [0, 0, 0], tmp: RGB = [0, 0, 0];
  const white: RGB = [246, 248, 255];

  for (let v = 0; v < th; v++) {
    if ((v & 7) === 7) yield;
    const lat = ((v + 0.5) / th - 0.5) * Math.PI; // -π/2 = top (north)
    const cl = Math.cos(lat), sl = Math.sin(lat);
    for (let u = 0; u < tw; u++) {
      const lon = ((u + 0.5) / tw) * TAU;
      const px = cl * Math.sin(lon), py = sl, pz = cl * Math.cos(lon);
      const i = v * tw + u;
      let h = 0, sp = 0, em = 0;
      if (isGas) {
        // Latitudinal bands with turbulent edges; streaks stretched along longitude.
        const turb = fbm3(n, px * 2.2, py * 3.5, pz * 2.2, 4) * 0.075;
        let b = sl * 0.5 + 0.5 + turb;
        // Storm: swirl the band coordinate inside an ellipse.
        let dl = lon - stormLon;
        if (dl > Math.PI) dl -= TAU;
        if (dl < -Math.PI) dl += TAU;
        const ex = (dl * cl) / stormA, ey = (lat - stormLat) / stormB;
        const ed = Math.sqrt(ex * ex + ey * ey);
        let storm = 0;
        if (ed < 1.8) {
          const sw = Math.max(0, 1.8 - ed) * 1.6;
          const rx = ex * Math.cos(sw) - ey * Math.sin(sw);
          b += rx * stormB * 0.06;
          storm = smoothstep(1.05, 0.35, ed);
        }
        const bt = fbm3(n2, b * bandFreq, bandSeed, 0.5, 3) * 0.5 + 0.5;
        const streak = n(px * 3, py * 38, pz * 3) * 0.06 + n2(px * 6, py * 70, pz * 6) * 0.03;
        samplePalette(look.ramp, clamp01(bt * 1.6 - 0.3 + streak), col);
        if (storm > 0) {
          mix(col, look.storm, storm * 0.9, col);
          const ee = (ed - 1) / 0.12;
          const edge = Math.exp(-ee * ee) * 0.25;
          col[0] *= 1 - edge; col[1] *= 1 - edge; col[2] *= 1 - edge;
        }
      } else if (style === 'moon') {
        h = craterHeight(crats, px, py, pz) + fbm3(n, px * 3, py * 3, pz * 3, 4) * 0.25;
        const mare = smoothstep(0.05, 0.35, fbm3(n2, px * 1.3, py * 1.3, pz * 1.3, 3));
        samplePalette(look.ramp, clamp01(0.55 + h * 0.35 - mare * 0.35 + n(px * 20, py * 20, pz * 20) * 0.05), col);
      } else {
        // Domain-warped continents.
        const wx = fbm3(n2, px * 1.4, py * 1.4, pz * 1.4, 3) * 0.45;
        const wy = fbm3(n2, px * 1.4 + 5.2, py * 1.4, pz * 1.4, 3) * 0.45;
        const qx = px + wx, qy = py + wy, qz = pz - wx * 0.5;
        h = fbm3(n, qx * 1.6, qy * 1.6, qz * 1.6, 6);
        const ridge = ridged3(n2, qx * 2.4, qy * 2.4, qz * 2.4, 4);
        if (crats.length) h += craterHeight(crats, px, py, pz) * 0.4;
        if (look.ocean && h < look.sea) {
          mix(look.ocean[0], look.ocean[1], smoothstep(look.sea - 0.3, look.sea, h), col);
          sp = 255;
          h = look.sea;
        } else {
          const land = look.ocean ? (h - look.sea) / (1 - look.sea) : h * 0.5 + 0.5;
          const moist = fbm3(n2, px * 3 + 9, py * 3, pz * 3, 3) * 0.18;
          let t = clamp01((look.ocean ? land * 1.35 : (land - 0.5) * 1.5 + 0.45) + moist + (style === 'terran' ? Math.abs(sl) * 0.18 : 0));
          if (style === 'arid') t = clamp01(t - ridge * 0.45 + 0.15);
          if (style === 'ice') { t = clamp01(t + 0.2 - ridge * 0.55); sp = 60; }
          samplePalette(look.ramp, t, col);
          h += ridge * 0.25;
          if (look.emit && style === 'terran' && land < 0.45) {
            const city = n(px * 34, py * 34, pz * 34) * 0.5 + n2(px * 70, py * 70, pz * 70) * 0.5;
            em = city > 0.28 ? clamp01((city - 0.28) * 3) * 255 : 0;
          }
          if (style === 'lava') {
            const crack = ridged3(n, px * 3.2, py * 3.2, pz * 3.2, 4);
            em = smoothstep(0.62, 0.9, crack) * 255;
            if (em > 40) mix(col, look.emit as RGB, (em / 255) * 0.85, col);
          }
        }
        if (look.cap) {
          const capEdge = look.capLat + fbm3(n, px * 4, py * 4, pz * 4, 3) * 0.08;
          const c = smoothstep(capEdge - 0.03, capEdge + 0.03, Math.abs(sl));
          if (c > 0) { mix(col, look.cap, c, col); sp = Math.max(sp, 90 * c); em *= 1 - c; }
        }
        if (look.clouds > 0) {
          const cx = qx * 2.6 + 3.1, cz = qz * 2.6;
          const cv = fbm3(n2, cx, qy * 4.2, cz, 5) + n(px * 9, py * 16, pz * 9) * 0.12;
          const lo = 0.74 - look.clouds * 0.32;
          const cloud = smoothstep(lo, lo + 0.17, cv * 0.5 + 0.5) * 0.9;
          if (cloud > 0) {
            mix(col, white, cloud, tmp);
            col[0] = tmp[0]; col[1] = tmp[1]; col[2] = tmp[2];
            sp *= 1 - cloud;
            em *= 1 - cloud * 0.8;
            h = h * (1 - cloud) + cloud * 0.4;
          }
        }
      }
      const k = i * 3;
      rgb[k] = col[0]; rgb[k + 1] = col[1]; rgb[k + 2] = col[2];
      spec[i] = sp;
      emit[i] = em;
      H[i] = h;
    }
  }

  // Bump slopes (central differences; longitude wraps).
  const gu = new Int8Array(tw * th), gv = new Int8Array(tw * th);
  const bump = isGas ? 0 : (style === 'moon' ? 2.4 : 0.6) * (tw / TAU) * 0.05;
  if (bump > 0) {
    for (let v = 0; v < th; v++) {
      const vu = Math.max(0, v - 1), vd = Math.min(th - 1, v + 1);
      const cl = Math.max(0.15, Math.cos(((v + 0.5) / th - 0.5) * Math.PI));
      for (let u = 0; u < tw; u++) {
        const i = v * tw + u;
        const ul = v * tw + ((u + tw - 1) % tw), ur = v * tw + ((u + 1) % tw);
        const su = ((H[ur] - H[ul]) / cl) * bump * 127;
        const sv = (H[vd * tw + u] - H[vu * tw + u]) * bump * 127;
        gu[i] = su > 127 ? 127 : su < -127 ? -127 : su;
        gv[i] = sv > 127 ? 127 : sv < -127 ? -127 : sv;
      }
    }
  }
  return { tw, th, rgb, spec, emit, gu, gv };
}
