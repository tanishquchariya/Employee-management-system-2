/**
 * jsonwebtoken stand-in for the dependency-free harnesses.
 *
 * `utils/jwt.js` is imported transitively by auth.middleware.js. No harness here
 * signs or verifies a token, so both refuse rather than returning a fake one —
 * a test that silently "verified" a stub token would be worse than no test.
 */
const refuse = () => {
  throw new Error('jsonwebtoken is stubbed in this harness; no test here may sign or verify a token.');
};
export const sign = refuse;
export const verify = refuse;
export const decode = refuse;
export default { sign, verify, decode };
