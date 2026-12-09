import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as controller from './auth.controller.js';
import * as schemas from './auth.validation.js';
import { validate } from '../../middleware/validate.middleware.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { env } from '../../config/env.js';
import { requireCsrfToken } from '../../middleware/csrf.middleware.js';
import { rateLimitStore } from '../../services/redis.service.js';

const router = Router();

/**
 * Credential endpoints get a much tighter rate limit than the rest of the API:
 * these are the routes worth brute-forcing.
 */
const credentialLimiter = rateLimit({
  windowMs: env.security.rateLimitWindowMs,
  max: env.security.authRateLimitMax,
  // Shared across instances when Redis is configured; refuses if Redis fails.
  store: rateLimitStore('auth'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many attempts from this address. Please wait a few minutes and try again.',
    code: 'RATE_LIMITED',
  },
});

router.post('/login', credentialLimiter, validate(schemas.loginSchema), controller.login);
/*
 * CSRF sits IN FRONT of the refresh handler, not inside it.
 *
 * `/auth/refresh` is the only route that authenticates from a cookie alone, so
 * it is the only one a cross-site page can cause the browser to make on the
 * user's behalf. Every other authenticated route needs the Authorization
 * header, which an attacker's page cannot set.
 *
 * Report-only until CSRF_ENFORCE — see the middleware.
 */
router.post('/refresh', requireCsrfToken, validate(schemas.refreshSchema), controller.refresh);
router.post('/forgot-password', credentialLimiter, validate(schemas.forgotPasswordSchema), controller.forgotPassword);
router.post('/reset-password', credentialLimiter, validate(schemas.resetPasswordSchema), controller.resetPassword);

router.use(authenticate);
router.get('/me', controller.me);
router.post('/logout', controller.logout);
router.post('/logout-all', controller.logoutAll);
router.post('/change-password', validate(schemas.changePasswordSchema), controller.changePassword);
router.get('/sessions', controller.sessions);

export default router;
