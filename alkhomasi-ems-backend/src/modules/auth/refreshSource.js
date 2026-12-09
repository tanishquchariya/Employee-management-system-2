import { logger } from '../../config/logger.js';

/**
 * Which mechanism each refresh actually used.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THIS IS THE INSTRUMENT STEP 5 OF FE-2 READS.
 *
 * The sequence removes the request-body copy of the refresh token in step 6.
 * That is safe only once no client is still relying on it — and "no client is
 * still relying on it" is not knowable by reasoning about deploys. It is a
 * measurement, and this is the thing that takes it.
 *
 * `bodyOnly` is the number that must reach zero. It counts refreshes where the
 * caller sent a token in the body and had **no cookie at all**, which is
 * exactly the population step 6 signs out.
 *
 * `bothPresent` is the transition population: clients that have a cookie and
 * still send the body. They are safe at step 6, and watching this fall tells
 * you the frontend rollout is reaching people, which `bodyOnly` alone does not.
 *
 * Counted in memory and therefore PER PROCESS. Behind a load balancer with more
 * than one instance, every instance has its own counts and they must be read
 * from each — a zero from one instance says nothing about the others. Stated
 * here because a zero read from the wrong place is how step 6 goes early.
 * ─────────────────────────────────────────────────────────────────────────
 */
const counts = { cookie: 0, bodyOnly: 0, bothPresent: 0, neither: 0 };

/** Set on the first body-only refresh, so the log line appears once. */
let bodyOnlyReported = false;

/**
 * Records how one refresh resolved its token, and returns the label.
 *
 * Takes the two presence booleans rather than the tokens themselves: this
 * module has no business holding a credential, and a counter that is handed one
 * is a counter that ends up logging one.
 */
export function recordRefreshSource({ hasCookie, hasBody }) {
  const source = hasCookie && hasBody ? 'bothPresent'
    : hasCookie ? 'cookie'
      : hasBody ? 'bodyOnly'
        : 'neither';

  counts[source] += 1;

  if (source === 'bodyOnly' && !bodyOnlyReported) {
    bodyOnlyReported = true;
    logger.warn(
      'A refresh arrived with a token in the request body and no cookie. '
      + 'That path is removed in FE-2 step 6, and this caller would be signed out by it. '
      + 'If this traffic cannot be attributed to a browser running an old bundle, stop before step 6.'
    );
  }

  return source;
}

export function refreshSourceCounts() {
  return { ...counts };
}

/** Test seam. */
export function resetRefreshSourceCounts() {
  counts.cookie = 0;
  counts.bodyOnly = 0;
  counts.bothPresent = 0;
  counts.neither = 0;
  bodyOnlyReported = false;
}

export default { recordRefreshSource, refreshSourceCounts, resetRefreshSourceCounts };
