import { randomInt } from 'crypto';

/** Cryptographically random 6-digit code (100000–999999). */
export function generateOtpCode(): string {
  return String(randomInt(100000, 1000000));
}
