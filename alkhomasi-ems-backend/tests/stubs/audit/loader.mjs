/**
 * Module-resolution loader for verify-audit-record.mjs.
 *
 * Maps the four external packages that `audit.service.js` transitively needs
 * (mongoose via the model, winston + winston-daily-rotate-file + dotenv via
 * the logger and env) to local stubs, so the REAL `record()` and the REAL
 * AuditLog schema can be executed with no node_modules and no database.
 *
 * Nothing in src/ is modified or re-implemented: the stubs stand in for the
 * packages, not for the code under test. The mongoose stub deliberately
 * reproduces `strict: true` by DROPPING undeclared paths, which is the whole
 * point — that behaviour is what has silently swallowed three fields in this
 * codebase already.
 */
const STUBS = {
  mongoose: 'stub-mongoose.mjs',
  winston: 'stub-winston.mjs',
  'winston-daily-rotate-file': 'stub-wdrf.mjs',
  dotenv: 'stub-dotenv.mjs',
  zod: 'stub-zod.mjs',
  bcryptjs: 'stub-bcryptjs.mjs',
  jsonwebtoken: 'stub-jsonwebtoken.mjs',
};
export async function resolve(specifier, context, next) {
  if (STUBS[specifier]) {
    return next(new URL(STUBS[specifier], import.meta.url).href, context);
  }
  return next(specifier, context);
}
