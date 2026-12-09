/**
 * Every route an Express router mounts, read from its layer stacks, with the
 * middleware chain in front of each handler. Used by GET /meta's compatibility
 * check and by the route-matrix and API-contract suites.
 */
import { authenticate } from '../middleware/auth.middleware.js';

function mountPrefix(layer) {
  if (layer.regexp?.fast_slash) return '';
  const source = layer.regexp?.source ?? '';
  const match = source.match(/^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)$/);
  if (!match) throw new Error(`Cannot read the mount path of router layer ${source}`);
  return `/${match[1].replace(/\\(.)/g, '$1')}`;
}

function walk(router, prefix, inherited, out, authenticated) {
  const before = [...inherited];
  let isAuthenticated = authenticated;
  for (const layer of router.stack) {
    if (layer.route) {
      const handlers = layer.route.stack.map((s) => s.handle);
      for (const method of Object.keys(layer.route.methods)) {
        if (!layer.route.methods[method] || method === '_all') continue;
        const chain = [...before, ...handlers];
        out.push({
          method: method.toUpperCase(),
          path: `${prefix}${layer.route.path}`,
          authenticated: isAuthenticated,
          gates: chain.filter((h) => h.rbacGate).map((h) => h.rbacGate),
          chain,
        });
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      walk(layer.handle, `${prefix}${mountPrefix(layer)}`, before, out, isAuthenticated);
    } else {
      if (layer.handle === authenticate) isAuthenticated = true;
      before.push(layer.handle);
    }
  }
}

/** `[{ method, path, authenticated, gates, chain }]` for every route under `router`. */
export function walkRoutes(router) {
  const out = [];
  walk(router, '', [], out, false);
  return out;
}
