import { randomBytes } from 'crypto';

// One-time passwords Locoomo emails to accounts it creates for someone
// else (sellers a platform partner registers). They only work to choose a
// real password at POST /auth/first-sign-in, within this many days.
export const TEMPORARY_PASSWORD_TTL_DAYS = 7;

// Upper case without I and O, digits without 0 and 1: easy to read off a
// phone screen. 32 symbols divide 256 evenly, so `byte % 32` has no bias.
const SYMBOLS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GROUPS = 3;
const GROUP_LENGTH = 4;

export const TEMPORARY_PASSWORD_PATTERN =
  /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/;

// e.g. "K7QM-2XRA-9PTW": 12 random symbols, 60 bits. Short-lived, single
// purpose and behind the login lockout and throttles.
export function generateTemporaryPassword(): string {
  const symbols = [...randomBytes(GROUPS * GROUP_LENGTH)].map(
    (byte) => SYMBOLS[byte % SYMBOLS.length],
  );
  const groups: string[] = [];
  for (let i = 0; i < GROUPS; i += 1) {
    groups.push(
      symbols.slice(i * GROUP_LENGTH, (i + 1) * GROUP_LENGTH).join(''),
    );
  }
  return groups.join('-');
}

export function temporaryPasswordExpiry(now = new Date()): Date {
  return new Date(now.getTime() + TEMPORARY_PASSWORD_TTL_DAYS * 86_400_000);
}
