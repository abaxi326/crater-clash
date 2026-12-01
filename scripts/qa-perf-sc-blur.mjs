import auto from './qa-perf-sc-auto.mjs';
export default async function (ctx) {
  if (process.env.QA_NOBLUR) await ctx.page.addStyleTag({ content: '*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}' });
  await ctx.sleep(1500);
  await ctx.measure(4000, 'idle ' + (process.env.QA_NOBLUR ? 'noblur' : 'blur'));
  await auto(ctx);
}
