import crypto from 'crypto';

/*
 * A client-supplied id ends up in log lines and immutable audit rows, so only
 * a UUID or a short token of safe characters is accepted; anything else is
 * replaced with a generated id.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_TOKEN = /^[A-Za-z0-9._-]{1,64}$/;

export function isAcceptableRequestId(value) {
  return typeof value === 'string' && (UUID.test(value) || SAFE_TOKEN.test(value));
}

/**
 * Attaches a correlation id to every request so a single user action can be
 * traced across access logs, error logs, and audit entries.
 */
export function requestContext(req, res, next) {
  const supplied = req.headers['x-request-id'];
  req.id = isAcceptableRequestId(supplied) ? supplied : crypto.randomUUID();
  req.startedAt = Date.now();
  res.setHeader('X-Request-Id', req.id);
  next();
}

export default requestContext;
