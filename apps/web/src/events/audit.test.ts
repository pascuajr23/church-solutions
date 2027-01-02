// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { endFor } from '../lib';
import { fill, fillTemplate } from './fillTemplate';
import { clearOfflineQueue, readQueue, saveScan } from './offline';

describe('fillTemplate', () => {
  it('escapes XML entities including apostrophes and strips illegal control characters', () => {
    const out = fill('<t>{{name}}</t>', { name: `O'Brien & <Co>\x00\x07 "A"` });
    expect(out).toBe('<t>O&apos;Brien &amp; &lt;Co&gt; &quot;A&quot;</t>');
  });

  it('ignores Object.prototype keys instead of crashing', () => {
    const out = fill('<t>{{toString}} {{constructor}} {{ok}}</t>', { ok: 'yes' });
    expect(out).toBe('<t>{{toString}} {{constructor}} yes</t>');
  });

  it('rejects non-zip files cleanly', async () => {
    await expect(fillTemplate(new Uint8Array([1, 2, 3]), {})).rejects.toThrow(/Word or Excel/);
  });
});

describe('offline queue', () => {
  it('recovers from corrupt localStorage and drops expired entries', () => {
    localStorage.setItem('checkinQueue', '{broken');
    expect(readQueue()).toEqual([]);

    localStorage.setItem(
      'checkinQueue',
      JSON.stringify([
        { eventId: 'e1', scan: { method: 'qr', credential: 'OLD' }, key: 'k1', at: '2020-01-01T00:00:00Z' },
      ]),
    );
    expect(readQueue()).toEqual([]);

    saveScan('e1', { method: 'qr', credential: 'NEW' }, 'k2');
    expect(readQueue()).toHaveLength(1);
    clearOfflineQueue();
    expect(readQueue()).toEqual([]);
  });
});

describe('endFor', () => {
  it('clamps late-night clock times to 23:59 instead of wrapping past midnight', () => {
    expect(endFor('23:30', '')).toBe('23:59');
    expect(endFor('09:00', '')).toBe('09:59');
  });
});
