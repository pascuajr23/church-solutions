/** Philippine mobile numbers become +639XXXXXXXXX, so 0917..., 917... and +63917... all match. */
export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (/^0\d{9,10}$/.test(digits)) return '+63' + digits.slice(1);
  if (/^9\d{9}$/.test(digits)) return '+63' + digits;
  return '+' + digits;
}

export const mask = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0] + '***')
    .join(' ');

export function ageOn(birthDate: string, now = new Date()): number {
  const today = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Manila' });
  return (
    Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4)) - (today.slice(5) < birthDate.slice(5) ? 1 : 0)
  );
}
export const isMinor = (birthDate: string) => ageOn(birthDate) < 18;
