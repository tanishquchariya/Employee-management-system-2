/**
 * Which of a client's endpoints this API does not serve.
 *
 * The web app is built with the list of endpoints it calls; it asks the API
 * (POST /meta/compatibility) which of them are missing, so a web app deployed
 * against an older API says so once, by name, instead of each page failing
 * with "Route ... does not exist on this API". The API-contract suite uses the
 * same function against the frontend source.
 */

const segments = (p) => String(p).split('?')[0].replace(/\/+$/, '').split('/').filter(Boolean);
const isParam = (seg) => seg.startsWith(':');

/** Route table → matcher entries, keeping each route's params schema when it validates them. */
export function contractRoutes(table) {
  return table.map((r) => ({
    method: r.method,
    path: r.path.replace(/\/+$/, '') || '/',
    segs: segments(r.path),
    paramsSchema: r.chain?.map((h) => h.schemas?.params).find(Boolean) ?? null,
  }));
}

/*
 * Segment by segment. A client parameter (`:x`) matches any segment. A client
 * LITERAL meeting a route parameter matches only if the route would accept it:
 * GET /invoices/summry must not pass as GET /invoices/:id, whose id is an
 * ObjectId. A route that does not validate its parameters accepts anything.
 */
export function routeFor(endpoint, routes) {
  const method = String(endpoint.method).toUpperCase();
  const c = segments(endpoint.path);
  return routes.find((r) => {
    if (r.method !== method || r.segs.length !== c.length) return false;
    const literal = {};
    for (const [i, seg] of r.segs.entries()) {
      if (seg === c[i] || isParam(c[i])) continue;
      if (!isParam(seg)) return false;
      literal[seg.slice(1)] = c[i];
    }
    if (!Object.keys(literal).length || !r.paramsSchema) return true;
    const shape = r.paramsSchema.shape ?? {};
    return Object.entries(literal).every(([k, v]) => !shape[k] || shape[k].safeParse(v).success);
  }) ?? null;
}

/** The endpoints (as given) that no route serves. */
export function missingEndpoints(endpoints, routes) {
  return endpoints.filter((e) => !routeFor(e, routes));
}

export default { contractRoutes, routeFor, missingEndpoints };
