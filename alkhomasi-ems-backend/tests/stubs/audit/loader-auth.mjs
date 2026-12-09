/** Like loader.mjs, but with a MUTATING store and a FUNCTIONAL jwt. See each stub. */
const STUBS = {
  mongoose: 'stub-session-db.mjs',
  winston: 'stub-winston.mjs',
  'winston-daily-rotate-file': 'stub-wdrf.mjs',
  dotenv: 'stub-dotenv.mjs',
  zod: 'stub-zod.mjs',
  bcryptjs: 'stub-bcryptjs-functional.mjs',
  jsonwebtoken: 'stub-jwt-functional.mjs',
};
export async function resolve(specifier, context, next) {
  if (STUBS[specifier]) return next(new URL(STUBS[specifier], import.meta.url).href, context);
  return next(specifier, context);
}
