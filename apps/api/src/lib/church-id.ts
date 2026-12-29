import { randomInt } from 'node:crypto';

// Crockford base32: no I, L, O or U, so an ID can be read aloud and typed without mix-ups.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Luhn mod 32: catches any single wrong character and most swapped neighbours. */
export function checkCharacter(body: string): string {
  let sum = 0;
  [...body].reverse().forEach((char, i) => {
    const n = ALPHABET.indexOf(char) * (i % 2 === 0 ? 2 : 1);
    sum += Math.floor(n / 32) + (n % 32);
  });
  return ALPHABET[(32 - (sum % 32)) % 32]!;
}

export function newIdBody(): string {
  const body = Array.from({ length: 10 }, () => ALPHABET[randomInt(32)]).join('');
  return body + checkCharacter(body);
}

/** Returns the 11-character body of a typed or scanned Church ID, or null. The satellite prefix may be left out. */
export function parseChurchId(input: string): string | null {
  const body = input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(-11)
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (body.length !== 11 || [...body].some((c) => !ALPHABET.includes(c))) return null;
  return checkCharacter(body.slice(0, 10)) === body[10] ? body : null;
}
