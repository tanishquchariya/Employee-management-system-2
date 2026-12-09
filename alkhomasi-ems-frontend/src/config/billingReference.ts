/**
 * Client and project reference data. Mirrors the backend's
 * src/config/billing.reference.js; verify-projects.mjs asserts the two agree.
 */

export interface IndianState {
  name: string;
  gstCode: string;
}

/** GST state codes (the first two digits of a GSTIN). */
export const INDIAN_STATES: IndianState[] = [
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
];

export interface Country {
  code: string;
  name: string;
}

/** ISO 3166-1 alpha-2. */
export const COUNTRIES: Country[] = [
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
];

/** ISO 4217 billing currencies; INR is the only domestic one. */
export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'CHF', 'JPY', 'SAR', 'QAR'] as const;
export const EXPORT_CURRENCIES = CURRENCIES.filter((c) => c !== 'INR');

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const SAC_PATTERN = /^99[0-9]{4}$/;
export const PIN_PATTERN = /^[1-9][0-9]{5}$/;

export const gstCodeOfState = (name: string | null | undefined): string | null =>
  INDIAN_STATES.find((s) => s.name === name)?.gstCode ?? null;

export const countryName = (code: string | null | undefined): string =>
  COUNTRIES.find((c) => c.code === code)?.name ?? (code || '—');

/** The same check as the server, so a typo is caught while typing; the server still decides. */
export function gstinCheckCharacter(first14: string): string | null {
  const charset = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = charset.indexOf(first14[i]);
    if (value < 0) return null;
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return charset[(36 - (sum % 36)) % 36];
}
