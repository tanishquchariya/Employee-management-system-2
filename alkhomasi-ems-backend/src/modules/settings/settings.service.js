import { SystemSettings } from '../../models/settings.model.js';
import { DEFAULT_SETTINGS } from './settings.defaults.js';
import { ApiError } from '../../utils/ApiError.js';
import { createCache } from '../../services/cache.service.js';

/**
 * Settings are read on nearly every rules-engine call, so the singleton is
 * cached with a short TTL (shared across instances when Redis is configured).
 * Any write path invalidates it on every instance, so an administrator's
 * change takes effect on the next request.
 */
const CACHE_TTL_MS = 30_000;
const CACHE_KEY = 'SYSTEM';
const cache = createCache({ namespace: 'settings', ttlMs: CACHE_TTL_MS });

/** Clears this process at once and other instances via pub/sub. */
export function invalidateSettingsCache() {
  return cache.invalidate();
}

export async function getSettings({ fresh = false } = {}) {
  if (!fresh) {
    const hit = await cache.get(CACHE_KEY);
    if (hit) return hit;
  }

  let doc = await SystemSettings.findOne({ key: 'SYSTEM' }).lean();
  if (!doc) {
    doc = (await SystemSettings.create({ key: 'SYSTEM', ...DEFAULT_SETTINGS })).toObject();
  }

  return cache.set(CACHE_KEY, doc);
}

export async function getAttendanceRules() {
  return (await getSettings()).attendanceRules;
}

export async function getPayrollRules() {
  return (await getSettings()).payrollRules;
}

export async function getLeaveRules() {
  return (await getSettings()).leaveRules;
}

/** Replaces one top-level settings section (organization, theme, payrollRules, ...). */
export async function updateSection(section, payload, actorName = 'System') {
  /*
   * DERIVED from DEFAULT_SETTINGS, not listed.
   *
   * This was a hand-written array, which made adding a settings section a
   * four-place change — model, defaults, the module's `sectionSchemas`, and
   * here — with the fourth invisible until someone tried to save. The failure
   * was not loud either: `PUT /settings/auditRetention` returned a 400 saying
   * the section was not valid, in a build where it plainly was. One source now.
   *
   * `rolePermissions` is absent from DEFAULT_SETTINGS by design — it is owned
   * by the Role collection and written through the RBAC screen, not here — so
   * deriving the list also keeps it out, which the hand-written array did by
   * coincidence rather than on purpose.
   */
  const allowed = Object.keys(DEFAULT_SETTINGS);
  if (!allowed.includes(section)) {
    throw ApiError.badRequest(`"${section}" is not a valid settings section.`);
  }

  const updated = await SystemSettings.findOneAndUpdate(
    { key: 'SYSTEM' },
    { $set: { [section]: payload, updatedByName: actorName } },
    { new: true, upsert: true, runValidators: true }
  ).lean();

  await invalidateSettingsCache();
  return updated;
}

export async function replaceAll(payload, actorName = 'System') {
  const updated = await SystemSettings.findOneAndUpdate(
    { key: 'SYSTEM' },
    { $set: { ...payload, key: 'SYSTEM', updatedByName: actorName } },
    { new: true, upsert: true, runValidators: true }
  ).lean();
  await invalidateSettingsCache();
  return updated;
}

export async function resetToDefaults(actorName = 'System') {
  await SystemSettings.deleteOne({ key: 'SYSTEM' });
  await invalidateSettingsCache();
  const created = await SystemSettings.create({ key: 'SYSTEM', ...DEFAULT_SETTINGS, updatedByName: actorName });
  await invalidateSettingsCache();
  return created.toObject();
}

export default { getSettings, getAttendanceRules, getPayrollRules, getLeaveRules, updateSection, replaceAll, resetToDefaults, invalidateSettingsCache };
