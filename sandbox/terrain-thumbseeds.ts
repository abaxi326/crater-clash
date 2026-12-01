// Prints the preview seed the setup thumbnails use per layout (mirrors src/render/core/layoutThumb.ts).
import { hashInt } from '../src/core/rng.ts';
import { TERRAIN_LAYOUTS } from '../src/core/layouts.ts';
console.log(TERRAIN_LAYOUTS.map(l => `${l}=${(7 ^ hashInt(l.length * 131 + l.charCodeAt(0))) >>> 0}`).join(' '));
