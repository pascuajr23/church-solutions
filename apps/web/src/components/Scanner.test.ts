import { expect, test } from 'vitest';
import { brightness } from './Scanner';

test('brightness averages the light of the pixels', () => {
  expect(brightness(new Uint8ClampedArray(64 * 4).fill(255))).toBeCloseTo(255);
  expect(brightness(new Uint8ClampedArray(64 * 4))).toBe(0);
});
