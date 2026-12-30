import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FONT_SIZE,
  FONT_SIZE_PRESETS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  normalizeFontSize,
} from '../../src/shared/appearance';

describe('appearance preferences', () => {
  it('offers the requested font-size presets', () => {
    expect([...FONT_SIZE_PRESETS]).toEqual([12, 14, 16, 20, 24]);
    expect(FONT_SIZE_PRESETS).toContain(DEFAULT_FONT_SIZE);
  });

  it('normalizes custom sizes to whole pixels within the supported range', () => {
    expect(normalizeFontSize(18)).toBe(18);
    expect(normalizeFontSize(12.6)).toBe(13);
    expect(normalizeFontSize(MIN_FONT_SIZE - 5)).toBe(MIN_FONT_SIZE);
    expect(normalizeFontSize(MAX_FONT_SIZE + 5)).toBe(MAX_FONT_SIZE);
    expect(normalizeFontSize(Number.NaN)).toBe(DEFAULT_FONT_SIZE);
    expect(normalizeFontSize('18')).toBe(DEFAULT_FONT_SIZE);
  });
});
