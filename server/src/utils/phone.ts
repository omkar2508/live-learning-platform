import { env } from '../config/env.js';

const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Normalizes user-entered phone numbers to E.164 so the same number is always
 * stored and looked up identically. Returns null when the input is not a valid number.
 *
 *   "98765 43210"     -> "+919876543210" (default country code)
 *   "09876543210"     -> "+919876543210"
 *   "+1 (415) 555-0100" -> "+14155550100"
 */
export function normalizePhone(input: string, defaultCountryCode = env.DEFAULT_COUNTRY_CODE): string | null {
  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;

  let candidate: string;
  if (hasPlus) {
    candidate = `+${digits}`;
  } else if (trimmed.startsWith('00')) {
    candidate = `+${digits.slice(2)}`;
  } else if (digits.length === 10) {
    candidate = `+${defaultCountryCode}${digits}`;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    candidate = `+${defaultCountryCode}${digits.slice(1)}`;
  } else if (digits.startsWith(defaultCountryCode) && digits.length === defaultCountryCode.length + 10) {
    candidate = `+${digits}`;
  } else {
    return null;
  }
  return E164.test(candidate) ? candidate : null;
}
