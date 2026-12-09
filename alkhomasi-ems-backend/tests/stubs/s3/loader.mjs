/**
 * Maps the two AWS SDK packages the storage service loads lazily onto an
 * in-memory stand-in, so the real upload, download and delete paths run with
 * no SDK installed and no bucket. The stubs stand in for the packages, not for
 * the code under test.
 */
const STUBS = {
  '@aws-sdk/client-s3': 'stub-client-s3.mjs',
  '@aws-sdk/s3-request-presigner': 'stub-presigner.mjs',
};

export async function resolve(specifier, context, next) {
  if (STUBS[specifier]) return next(new URL(STUBS[specifier], import.meta.url).href, context);
  return next(specifier, context);
}
