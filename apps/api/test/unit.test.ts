import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCharacter, newIdBody, parseChurchId } from '../src/lib/church-id.js';
import { newTotpSecret, seal, totpCode, unseal, verifyTotp } from '../src/lib/crypto.js';
import { toCsv } from '../src/lib/csv.js';
import { ageOn, mask, normalizePhone } from '../src/lib/people.js';
import { availability, type OpenEvent } from '../src/events/registrations.service.js';
import { clientIp } from '../src/lib/rate-limit.js';

test('Church ID survives real-world typing', () => {
  const body = newIdBody();
  const shown = `CH-${body.slice(0, 5)}-${body.slice(5, 10)}-${body[10]}`;
  for (const typed of [
    shown,
    shown.toLowerCase(),
    shown.replace(/-/g, ' '),
    body,
    shown.replace(/0/g, 'O').replace(/1/g, 'l'),
    'QCNOR' + shown.slice(2),
  ])
    assert.equal(parseChurchId(typed), body, typed);
  for (const bad of ['', 'CH', 'hello world', body.slice(1), 'U'.repeat(11)])
    assert.equal(parseChurchId(bad), null);
});

test('check character catches every single-character mistake', () => {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  for (let n = 0; n < 50; n++) {
    const body = newIdBody();
    for (let i = 0; i < 11; i++)
      for (const c of alphabet)
        if (c !== body[i]) assert.equal(parseChurchId(body.slice(0, i) + c + body.slice(i + 1)), null);
  }
  assert.equal(checkCharacter('0000000000'), '0');
});

test('phone numbers match however they are typed', () => {
  for (const p of ['09171234567', '0917 123 4567', '+63 917-123-4567', '639171234567', '9171234567'])
    assert.equal(normalizePhone(p), '+639171234567');
  assert.equal(normalizePhone('(02) 8123 4567'), '+63281234567');
  assert.equal(normalizePhone('+1 415 555 0100'), '+14155550100');
  assert.equal(normalizePhone(''), null);
});

test('age turns 18 on the birthday in Manila time', () => {
  assert.equal(ageOn('2008-12-29', new Date('2026-12-28T15:59:00Z')), 17);
  assert.equal(ageOn('2008-12-29', new Date('2026-12-28T16:00:00Z')), 18);
});

test('masking hides all but initials', () => assert.equal(mask('Juan  Dela Cruz'), 'J*** D*** C***'));

test('TOTP matches RFC 6238 and codes work once', () => {
  const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpCode(rfcSecret, 1), '287082');
  assert.equal(totpCode(rfcSecret, Math.floor(1111111109 / 30)), '081804');
  const secret = newTotpSecret();
  const step = Math.floor(Date.now() / 30_000);
  assert.equal(verifyTotp(secret, totpCode(secret, step), 0), step);
  assert.equal(verifyTotp(secret, totpCode(secret, step), step), null);
});

test('sealed values cannot be altered or opened with another key', () => {
  const sealed = seal('key', 'hello');
  assert.equal(unseal('key', sealed), 'hello');
  assert.equal(unseal('other', sealed), null);
  // Flip one bit of the ciphertext; swapping a character could leave it unchanged.
  const raw = Buffer.from(sealed, 'base64url');
  raw[raw.length - 1] ^= 1;
  assert.equal(unseal('key', raw.toString('base64url')), null);
  assert.equal(unseal('key', 'x'), null);
});

test('CSV quotes text and disarms formulas', () => {
  assert.equal(toCsv([['a,b', 'say "hi"', '=1+1', null, 5]]), '\uFEFF"a,b","say ""hi""",\'=1+1,,5\r\n');
});

test('registration availability', () => {
  const base: OpenEvent = {
    id: '',
    branchId: '',
    status: 'published',
    capacity: 2,
    registeredCount: 1,
    regOpensAt: new Date('2026-01-01'),
    regClosesAt: new Date('2026-02-01'),
  };
  const during = new Date('2026-01-15');
  assert.equal(availability(base, during), 'open');
  assert.equal(availability({ ...base, registeredCount: 2 }, during), 'full');
  assert.equal(availability({ ...base, capacity: null, registeredCount: 9999 }, during), 'open');
  assert.equal(availability(base, new Date('2025-12-31')), 'not_open');
  assert.equal(availability(base, new Date('2026-02-01')), 'closed');
  assert.equal(availability({ ...base, status: 'closed' }, during), 'closed');
  assert.equal(availability({ ...base, status: 'cancelled' }, during), 'cancelled');
});

test('Cloudflare visitor header is trusted only from Cloudflare', () => {
  const req = (xff: string, remoteAddress?: string, cf = '1.2.3.4') =>
    ({
      headers: { 'x-forwarded-for': xff, 'cf-connecting-ip': cf },
      socket: { remoteAddress },
    }) as never;
  assert.equal(clientIp(req('172.70.1.1')), '1.2.3.4');
  assert.equal(clientIp(req('9.9.9.9')), '9.9.9.9');
  assert.equal(clientIp(req('172.70.1.1, 9.9.9.9')), '9.9.9.9');
  assert.equal(clientIp(req('not-an-ip')), 'not-an-ip');
  assert.equal(clientIp(req('172.70.1.1', '10.251.21.1')), '1.2.3.4');
  assert.equal(clientIp(req('172.70.1.1', '::ffff:100.97.1.2')), '1.2.3.4');
  assert.equal(clientIp(req('172.70.1.1', '203.0.113.5')), '203.0.113.5');
  assert.equal(clientIp(req('172.70.1.1', '10.251.21.1', 'not-an-ip')), '172.70.1.1');
});

test('import reads what spreadsheets write', async () => {
  const { parseCsv, parseMinistries } = await import('../src/attendees/import.service.js');
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"Peña, Jr","say ""hi""\nthere"\n\nlast'), [
    ['a', 'b'],
    ['Peña, Jr', 'say "hi"\nthere'],
    [''],
    ['last'],
  ]);
  assert.deepEqual(parseCsv(toCsv([['x', '+63 917']])), [['x', "'+63 917"]]);
  assert.deepEqual(parseMinistries(' Worship: Singer, Guitar ; Ushers;'), [
    { name: 'Worship', roles: ['Singer', 'Guitar'] },
    { name: 'Ushers', roles: [] },
  ]);
});
