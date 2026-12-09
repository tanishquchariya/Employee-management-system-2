/** Like loader.mjs, but swaps in the query-counting mongoose. */
const STUBS = {
  mongoose: 'stub-query-counter.mjs',
  winston: 'stub-winston.mjs',
  'winston-daily-rotate-file': 'stub-wdrf.mjs',
  dotenv: 'stub-dotenv.mjs',
  zod: 'stub-zod.mjs',
  bcryptjs: 'stub-bcryptjs.mjs',
  jsonwebtoken: 'stub-jsonwebtoken.mjs',
};
export async function resolve(specifier, context, next) {
  if (STUBS[specifier]) return next(new URL(STUBS[specifier], import.meta.url).href, context);
  return next(specifier, context);
}
