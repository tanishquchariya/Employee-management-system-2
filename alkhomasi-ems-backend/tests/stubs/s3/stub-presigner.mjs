/** Stand-in for `@aws-sdk/s3-request-presigner`: a deterministic URL carrying what was signed. */
export async function getSignedUrl(client, command, { expiresIn } = {}) {
  const { Bucket, Key, ResponseContentDisposition } = command.input;
  const params = new URLSearchParams({ 'X-Amz-Expires': String(expiresIn ?? '') });
  if (ResponseContentDisposition) params.set('response-content-disposition', ResponseContentDisposition);
  return `https://${Bucket}.s3.stub.invalid/${Key}?${params.toString()}`;
}

export default { getSignedUrl };
