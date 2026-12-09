export const MAX_PAGE_SIZE = 200;
export const DEFAULT_PAGE_SIZE = 20;

/**
 * Normalises page/limit query params into safe integers and computes the skip
 * offset. Callers should never trust raw req.query values for these.
 */
export function getPaginationParams(query = {}, { defaultLimit = DEFAULT_PAGE_SIZE } = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const requested = Number.parseInt(query.limit, 10) || defaultLimit;
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, requested));
  return { page, limit, skip: (page - 1) * limit };
}

export function buildPaginationMeta({ page, limit, totalItems }) {
  const totalPages = Math.ceil(totalItems / limit) || 1;
  return {
    page,
    limit,
    totalItems,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

/**
 * Translates ?sortBy=field&sortOrder=desc into a Mongoose sort object, refusing
 * any field that is not explicitly allow-listed by the caller.
 */
/**
 * Some sort keys the UI sends are composite — 'fullName' has no single stored
 * counterpart and must expand to first name then last name.
 */
const COMPOSITE_SORT_KEYS = {
  fullName: ['firstName', 'lastName'],
  employeeName: ['firstName', 'lastName'],
  name: ['firstName', 'lastName'],
};

export function buildSort(query = {}, allowedFields = [], fallback = { createdAt: -1 }) {
  const { sortBy, sortOrder } = query;
  if (!sortBy || !allowedFields.includes(sortBy)) return fallback;

  const direction = sortOrder === 'desc' ? -1 : 1;
  const expanded = COMPOSITE_SORT_KEYS[sortBy];
  if (expanded) return Object.fromEntries(expanded.map((field) => [field, direction]));

  return { [sortBy]: direction };
}

/** Escapes every regex metacharacter so user input matches literally. */
export function escapeRegex(value) {
  return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive exact match, safe for user-supplied names. */
export function exactMatchRegex(value) {
  return new RegExp(`^${escapeRegex(value)}$`, 'i');
}

/**
 * Builds a case-insensitive OR-regex filter across the given fields.
 * The search term is escaped so user input cannot inject regex operators.
 */
export function buildSearchFilter(search, fields = []) {
  if (!search || !fields.length) return null;
  // Each word must match some field, so "David Kim" finds first + last name.
  const words = String(search).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const clauses = words.map((word) => {
    const regex = new RegExp(escapeRegex(word), 'i');
    return { $or: fields.map((field) => ({ [field]: regex })) };
  });
  return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

export default { getPaginationParams, buildPaginationMeta, buildSort, buildSearchFilter, escapeRegex, exactMatchRegex };
