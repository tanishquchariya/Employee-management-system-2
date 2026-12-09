/**
 * bcryptjs stand-in for the dependency-free harnesses.
 *
 * `user.model.js` imports it for a password pre-save hook, which nothing in the
 * permission or audit harnesses exercises. Hashing is NOT reimplemented — these
 * throw if called, so a test that accidentally depends on real hashing fails
 * loudly instead of silently comparing a fake digest.
 */
const refuse = () => {
  throw new Error('bcryptjs is stubbed in this harness; no test here may depend on password hashing.');
};
export const hash = refuse;
export const hashSync = refuse;
export const compare = refuse;
export const compareSync = refuse;
export const genSalt = refuse;
export const genSaltSync = refuse;
export default { hash, hashSync, compare, compareSync, genSalt, genSaltSync };
