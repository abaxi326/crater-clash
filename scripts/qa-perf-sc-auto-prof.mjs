import { readFileSync } from 'node:fs';
import auto from './qa-perf-sc-auto.mjs';
export default async function (ctx) {
  await ctx.page.evaluate(readFileSync(new URL('./qa-perf-prof.js', import.meta.url), 'utf8'));
  await auto(ctx);
  ctx.log('[prof-total]', JSON.stringify(await ctx.page.evaluate(() => __prof.report())));
}
