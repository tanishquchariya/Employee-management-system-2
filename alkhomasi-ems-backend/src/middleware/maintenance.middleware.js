import { getSettings } from '../modules/settings/settings.service.js';
import { ROLES } from '../config/permissions.js';
import { logger } from '../config/logger.js';

/**
 * Maintenance mode.
 *
 * The setting has existed, validated and persisted, since the settings module
 * was written — and nothing read it. An administrator who enabled it believed
 * the platform was closed while every endpoint continued to serve, which is
 * worse than the feature being absent: it displaces a control someone would
 * otherwise have implemented.
 *
 * Placement is load-bearing. This runs AFTER `authenticate`, so the caller's
 * role is known and a Super Admin can still reach the settings endpoint to turn
 * it back off. Mounted before authentication, or without the Super Admin
 * exemption, enabling maintenance mode would lock out the person who enabled it
 * with no route back short of editing the database by hand.
 *
 * `/auth/*` and `/health` are mounted above this in the router and are
 * therefore never affected — an administrator must be able to sign in during
 * maintenance, and the health check must keep answering or an orchestrator will
 * cycle the container.
 */
export async function maintenanceMode(req, res, next) {
  /*
   * The Super Admin exemption is evaluated from the token BEFORE the settings
   * read, deliberately. If the read fails we deny everyone else — and an
   * administrator must still be able to get in and fix whatever is broken.
   * Ordering it after the read would mean a settings failure locks out the one
   * person who can recover from it.
   */
  const isSuperAdmin = req.user?.role === ROLES.SUPER_ADMIN;
  if (isSuperAdmin) return next();

  let settings;
  try {
    settings = await getSettings();
  } catch (error) {
    /*
     * Fails CLOSED.
     *
     * Treating a settings read failure as "maintenance is off" looks like the
     * safe availability choice in isolation, but it is backwards in context:
     * maintenance mode is usually enabled because something is already wrong,
     * and a failing settings read is exactly the symptom you would expect at
     * that moment. Failing open would admit traffic to the system that was
     * being closed, at the worst possible time.
     */
    logger.error(`Maintenance check could not read settings; denying non-admin traffic: ${error.message}`);
    return res.status(503).json({
      success: false,
      message: 'The system is temporarily unavailable. Please try again shortly.',
      code: 'MAINTENANCE_MODE',
      timestamp: new Date().toISOString(),
    });
  }

  const { maintenanceMode: enabled, maintenanceMessage } = settings.general ?? {};
  if (!enabled) return next();

  return res.status(503).json({
    success: false,
    message: maintenanceMessage?.trim()
      || 'The system is temporarily unavailable for scheduled maintenance. Please try again shortly.',
    code: 'MAINTENANCE_MODE',
    timestamp: new Date().toISOString(),
  });
}

export default maintenanceMode;
