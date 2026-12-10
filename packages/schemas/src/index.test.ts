import { describe, expect, it } from 'vitest';
import { DEFAULT_TEST_SHEET, TestSheetParamsSchema } from './index';

describe('TestSheetParamsSchema', () => {
  it('accepts the defaults', () => {
    expect(TestSheetParamsSchema.parse(DEFAULT_TEST_SHEET)).toEqual(DEFAULT_TEST_SHEET);
  });

  it('rejects an inverted thickness range', () => {
    const r = TestSheetParamsSchema.safeParse({ ...DEFAULT_TEST_SHEET, tMin: 3, tMax: 1 });
    expect(r.success).toBe(false);
  });

  it('rejects a pitch below the supported minimum', () => {
    expect(TestSheetParamsSchema.safeParse({ ...DEFAULT_TEST_SHEET, pitch: 0.01 }).success).toBe(
      false,
    );
  });
});
