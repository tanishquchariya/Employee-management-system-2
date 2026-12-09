/**
 * The API's own "no such route" 404, as opposed to a record that does not
 * exist. It means the web app called an endpoint this API server does not
 * have: a deployment mismatch, not something the user did. Returns the message
 * to show, or null when `message` is not that answer.
 */
const ROUTE_NOT_FOUND = /^Route (GET|POST|PUT|PATCH|DELETE) (\S+) does not exist on this API\.$/;

export function missingRouteMessage(message: string | undefined | null): string | null {
  const route = ROUTE_NOT_FOUND.exec(String(message ?? ''));
  if (!route) return null;
  const endpoint = route[2].replace(/^\/api\/v\d+/, '').split('?')[0];
  return `This feature is not available on the API server (${route[1]} ${endpoint}). `
    + 'The server is running an older version than this web app; it needs to be updated.';
}
