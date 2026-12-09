/**
 * Minimal zod stand-in.
 *
 * `error.middleware.js` imports `ZodError` only to branch on `instanceof`, so a
 * class with the right name is enough for the error-handler tests. Nothing here
 * validates anything, and nothing in src/ is replaced — the stub stands in for
 * the package, not for the code under test.
 */
export class ZodError extends Error {
  constructor(issues = []) {
    super('zod');
    this.issues = issues;
  }
}
export const z = new Proxy({}, { get: () => () => ({}) });
export default { z, ZodError };
