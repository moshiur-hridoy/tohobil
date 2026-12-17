import { describe, expect, it } from 'vitest';
import { settingsUpdateSchema } from './settings';

describe('fund switches', () => {
  it.each(['meetings', 'charity', 'rent', 'telegram'])('accepts only booleans for %s', (name) => {
    const key = 'feature_' + name;
    for (const value of [true, false]) expect(settingsUpdateSchema.parse({ key, value })).toEqual({ key, value });
    expect(settingsUpdateSchema.safeParse({ key, value: 'false' }).success).toBe(false);
  });

  it.each(['members', 'payments', 'ledger', 'voting', 'constitution', 'backups'])('cannot switch off %s', (name) => {
    expect(settingsUpdateSchema.safeParse({ key: 'feature_' + name, value: false }).success).toBe(false);
  });
});
