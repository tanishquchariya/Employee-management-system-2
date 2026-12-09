/**
 * Reference data for clients and projects: Indian states with their GST state
 * codes, the countries and currencies a client may bill in, and the GSTIN and
 * SAC checks. The frontend keeps a mirror (src/config/billingReference.ts);
 * verify-projects.mjs asserts the two agree.
 */

/** GST state codes (first two digits of a GSTIN), per the GST state code list. */
export const INDIAN_STATES = Object.freeze([
  { name: 'Jammu and Kashmir', gstCode: '01' },
  { name: 'Himachal Pradesh', gstCode: '02' },
  { name: 'Punjab', gstCode: '03' },
  { name: 'Chandigarh', gstCode: '04' },
  { name: 'Uttarakhand', gstCode: '05' },
  { name: 'Haryana', gstCode: '06' },
  { name: 'Delhi', gstCode: '07' },
  { name: 'Rajasthan', gstCode: '08' },
  { name: 'Uttar Pradesh', gstCode: '09' },
  { name: 'Bihar', gstCode: '10' },
  { name: 'Sikkim', gstCode: '11' },
  { name: 'Arunachal Pradesh', gstCode: '12' },
  { name: 'Nagaland', gstCode: '13' },
  { name: 'Manipur', gstCode: '14' },
  { name: 'Mizoram', gstCode: '15' },
  { name: 'Tripura', gstCode: '16' },
  { name: 'Meghalaya', gstCode: '17' },
  { name: 'Assam', gstCode: '18' },
  { name: 'West Bengal', gstCode: '19' },
  { name: 'Jharkhand', gstCode: '20' },
  { name: 'Odisha', gstCode: '21' },
  { name: 'Chhattisgarh', gstCode: '22' },
  { name: 'Madhya Pradesh', gstCode: '23' },
  { name: 'Gujarat', gstCode: '24' },
  { name: 'Dadra and Nagar Haveli and Daman and Diu', gstCode: '26' },
  { name: 'Maharashtra', gstCode: '27' },
  { name: 'Karnataka', gstCode: '29' },
  { name: 'Goa', gstCode: '30' },
  { name: 'Lakshadweep', gstCode: '31' },
  { name: 'Kerala', gstCode: '32' },
  { name: 'Tamil Nadu', gstCode: '33' },
  { name: 'Puducherry', gstCode: '34' },
  { name: 'Andaman and Nicobar Islands', gstCode: '35' },
  { name: 'Telangana', gstCode: '36' },
  { name: 'Andhra Pradesh', gstCode: '37' },
  { name: 'Ladakh', gstCode: '38' },
]);

export const INDIAN_STATE_NAMES = Object.freeze(INDIAN_STATES.map((s) => s.name));

export function gstCodeOfState(name) {
  return INDIAN_STATES.find((s) => s.name === name)?.gstCode ?? null;
}

/** ISO 3166-1 alpha-2 codes of countries an export client may be billed in. */
export const COUNTRIES = Object.freeze([
  { code: 'IN', name: 'India' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'AU', name: 'Australia' },
  { code: 'BH', name: 'Bahrain' },
  { code: 'CA', name: 'Canada' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'IE', name: 'Ireland' },
  { code: 'JP', name: 'Japan' },
  { code: 'KW', name: 'Kuwait' },
  { code: 'MY', name: 'Malaysia' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'NZ', name: 'New Zealand' },
  { code: 'OM', name: 'Oman' },
  { code: 'QA', name: 'Qatar' },
  { code: 'SA', name: 'Saudi Arabia' },
  { code: 'SE', name: 'Sweden' },
  { code: 'SG', name: 'Singapore' },
  { code: 'US', name: 'United States' },
  { code: 'ZA', name: 'South Africa' },
]);

export const COUNTRY_CODES = Object.freeze(COUNTRIES.map((c) => c.code));

/** ISO 4217 currencies a project may be billed in. INR is the only domestic currency. */
export const CURRENCIES = Object.freeze(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'CHF', 'JPY', 'SAR', 'QAR']);
export const EXPORT_CURRENCIES = Object.freeze(CURRENCIES.filter((c) => c !== 'INR'));

/** GSTIN shape: state code, PAN, entity number, 'Z', checksum. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The checksum character (15th) for the first 14 characters of a GSTIN. */
export function gstinCheckDigit(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = GSTIN_CHARSET.indexOf(first14[i]);
    if (value < 0) return null;
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARSET[(36 - (sum % 36)) % 36];
}

/**
 * Every reason a GSTIN is unacceptable for a client billed in `stateName`,
 * or [] when it is valid. A GSTIN's state code must match the billing state.
 */
export function gstinProblems(gstin, stateName = null) {
  const value = String(gstin ?? '').trim().toUpperCase();
  if (!GSTIN_PATTERN.test(value)) {
    return ['GSTIN must be 15 characters: 2-digit state code, 10-character PAN, entity number, Z, check character (e.g. 23ABCDE1234F1Z5).'];
  }
  const problems = [];
  const stateCode = value.slice(0, 2);
  if (!INDIAN_STATES.some((s) => s.gstCode === stateCode)) problems.push(`GSTIN state code ${stateCode} is not a valid GST state code.`);
  if (stateName) {
    const expected = gstCodeOfState(stateName);
    if (expected && expected !== stateCode) {
      problems.push(`GSTIN state code ${stateCode} does not match the billing state ${stateName} (${expected}).`);
    }
  }
  if (gstinCheckDigit(value.slice(0, 14)) !== value[14]) problems.push('GSTIN check character is wrong; re-check the number.');
  return problems;
}

/** SAC (services accounting code): six digits, services chapter 99. */
export const SAC_PATTERN = /^99[0-9]{4}$/;

export default {
  INDIAN_STATES, INDIAN_STATE_NAMES, gstCodeOfState, COUNTRIES, COUNTRY_CODES, CURRENCIES, EXPORT_CURRENCIES,
  GSTIN_PATTERN, gstinCheckDigit, gstinProblems, SAC_PATTERN,
};
