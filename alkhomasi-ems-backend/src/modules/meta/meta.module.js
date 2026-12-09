/**
 * GET  /meta                  which API build is running (public, no data)
 * POST /meta/compatibility    which of the given endpoints this API does not serve
 *
 * Public, like /config: the web app asks before sign-in, and a deploy check
 * asks with no account. Neither returns anything a route list in the web app's
 * own JavaScript does not already show.
 */
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.middleware.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { API_BUILD } from '../../config/buildInfo.js';
import { walkRoutes } from '../../utils/routeTable.js';
import { contractRoutes, missingEndpoints } from '../../utils/apiContract.js';

const compatibilitySchema = {
  body: z.object({
    endpoints: z.array(z.object({
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
      path: z.string().trim().min(1).max(300).regex(/^\//, 'Paths start with /.'),
    })).max(3000),
    clientBuild: z.string().trim().max(80).optional(),
  }),
};

let resolveApiRouter = null;
let routes = null;
/** The API's routes, read once on first use (this router is mounted inside them). */
const table = () => (routes ??= contractRoutes(walkRoutes(resolveApiRouter())));

export function build(_req, res) {
  return sendSuccess(res, { message: 'API build.', data: { build: API_BUILD } });
}

export function compatibility(req, res) {
  const missing = missingEndpoints(req.body.endpoints, table());
  return sendSuccess(res, {
    message: missing.length ? `${missing.length} endpoint(s) the client needs are not served by this API.` : 'This API serves every endpoint the client needs.',
    data: { compatible: missing.length === 0, missing, checked: req.body.endpoints.length, build: API_BUILD },
  });
}

/** `apiRouter` returns the router this one is mounted in. */
export function createMetaRoutes(apiRouter) {
  resolveApiRouter = apiRouter;
  routes = null;
  const router = Router();
  router.get('/', build);
  router.post('/compatibility', validate(compatibilitySchema), compatibility);
  return router;
}

export default createMetaRoutes;
