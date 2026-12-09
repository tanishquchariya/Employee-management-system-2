/**
 * Minimal user-agent parsing for audit display.
 *
 * Deliberately hand-rolled and deliberately small. Three display fields
 * (browser, operating system, device type) do not justify a parsing dependency
 * and the maintenance stream that comes with one — UA strings change constantly
 * and a library is only as current as its last release.
 *
 * BEST-EFFORT BY DESIGN. It will misread unusual clients, and that is
 * acceptable because nothing depends on the result: the raw `userAgent` is
 * stored alongside, so a better parser later loses nothing and can re-derive
 * these fields from what was kept.
 *
 * Order matters. Edge identifies as Chrome, Chrome identifies as Safari, and
 * most things claim to be Mozilla — so the most specific token is tested first.
 */

const BROWSERS = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
  [/curl\//i, 'curl'],
  [/PostmanRuntime/i, 'Postman'],
  [/axios\/|node-fetch|okhttp/i, 'HTTP client'],
];

const OPERATING_SYSTEMS = [
  [/Windows NT 10\.0/, 'Windows 10/11'],
  [/Windows NT/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/**
 * Device type.
 *
 * Tablet is checked before mobile: an iPad's UA contains neither "Mobile" nor
 * "Android" in a way that distinguishes it from a phone without looking for
 * the tablet tokens first.
 */
function deviceTypeOf(ua) {
  if (/iPad|Tablet|PlayBook|Silk/.test(ua)) return 'Tablet';
  if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/.test(ua)) return 'Mobile';
  if (/curl|Postman|axios|node-fetch|okhttp|python-requests/i.test(ua)) return 'API client';
  if (!ua) return 'Unknown';
  return 'Desktop';
}

function firstMatch(table, ua, fallback) {
  for (const [pattern, label] of table) {
    if (pattern.test(ua)) return label;
  }
  return fallback;
}

/**
 * Returns `{ browser, operatingSystem, deviceType }`.
 *
 * Never throws and never returns undefined fields — an audit row with
 * "Unknown" is honest; one that failed to write because a UA string was odd is
 * a lost audit record.
 */
export function parseUserAgent(userAgent) {
  const ua = String(userAgent ?? '');
  return {
    browser: firstMatch(BROWSERS, ua, ua ? 'Unknown' : ''),
    operatingSystem: firstMatch(OPERATING_SYSTEMS, ua, ua ? 'Unknown' : ''),
    deviceType: deviceTypeOf(ua),
  };
}

export default { parseUserAgent };
