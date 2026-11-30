import { describe, expect, it } from 'vitest';
import { fitWithin, renamedFor, shouldShrink, SHRINK_MIN_BYTES } from './shrinkImage';

describe('shrinkImage rules', () => {
  it('keeps the longest side within 2048 and never enlarges', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(1080, 2400)).toEqual({ width: 922, height: 2048 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('shrinks only pictures the server takes, and only big ones', () => {
    expect(shouldShrink({ type: 'image/png', size: 2_000_000 })).toBe(true);
    expect(shouldShrink({ type: 'image/jpeg', size: SHRINK_MIN_BYTES - 1 })).toBe(false);
    expect(shouldShrink({ type: 'application/pdf', size: 5_000_000 })).toBe(false);
    expect(shouldShrink({ type: 'image/heic', size: 5_000_000 })).toBe(false);
  });

  it('names the file after what it now is', () => {
    expect(renamedFor('screenshot.png', 'image/webp')).toBe('screenshot.webp');
    expect(renamedFor('IMG_1234.JPG', 'image/jpeg')).toBe('IMG_1234.jpg');
    expect(renamedFor('receipt', 'image/jpeg')).toBe('receipt.jpg');
    expect(renamedFor('.png', 'image/webp')).toBe('image.webp');
  });
});
