/**
 * Every successful response on this API has the same envelope:
 *   { success, message, data, meta?, timestamp }
 * The frontend response interceptor relies on this shape, so it must not drift.
 */
export function sendSuccess(res, { statusCode = 200, message = 'Success', data = null, meta = undefined } = {}) {
  const payload = {
    success: true,
    message,
    data,
    timestamp: new Date().toISOString(),
  };
  if (meta !== undefined) payload.meta = meta;
  return res.status(statusCode).json(payload);
}

export function sendCreated(res, data, message = 'Resource created successfully') {
  return sendSuccess(res, { statusCode: 201, message, data });
}

export function sendPaginated(res, { data, meta, message = 'Success' }) {
  return sendSuccess(res, { statusCode: 200, message, data, meta });
}

export function sendNoContent(res) {
  return res.status(204).send();
}

export default { sendSuccess, sendCreated, sendPaginated, sendNoContent };
