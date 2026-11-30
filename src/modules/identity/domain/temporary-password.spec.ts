import {
  generateTemporaryPassword,
  TEMPORARY_PASSWORD_PATTERN,
  TEMPORARY_PASSWORD_TTL_DAYS,
  temporaryPasswordExpiry,
} from './temporary-password';

describe('temporary passwords', () => {
  it('are three groups of four easy-to-read symbols', () => {
    for (let i = 0; i < 200; i += 1) {
      expect(generateTemporaryPassword()).toMatch(TEMPORARY_PASSWORD_PATTERN);
    }
  });

  it('differ every time', () => {
    const seen = new Set(
      Array.from({ length: 500 }, () => generateTemporaryPassword()),
    );
    expect(seen.size).toBe(500);
  });

  it(`expire ${TEMPORARY_PASSWORD_TTL_DAYS} days after issue`, () => {
    const now = new Date('2026-11-30T10:00:00Z');
    expect(temporaryPasswordExpiry(now).toISOString()).toBe(
      '2026-12-07T10:00:00.000Z',
    );
  });
});
