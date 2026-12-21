import { describe, expect, it } from 'vitest';
import { owingByMonth } from './owing';

describe('owingByMonth', () => {
  it('puts a month together, oldest first, with the fine after the dues', () => {
    expect(
      owingByMonth([
        { period: '2026-12', kind: 'levy', paisa: '20000', late: false },
        { period: null, kind: 'fine', paisa: '100', late: true },
        { period: '2026-10', kind: 'fine', paisa: '50000', late: true },
        { period: '2026-10', kind: 'monthly', paisa: '500000', late: true },
      ]),
    ).toEqual([
      { period: '2026-10', total: 550000n, late: true, parts: [{ kind: 'monthly', paisa: 500000n }, { kind: 'fine', paisa: 50000n }] },
      { period: '2026-12', total: 20000n, late: false, parts: [{ kind: 'levy', paisa: 20000n }] },
      { period: null, total: 100n, late: true, parts: [{ kind: 'fine', paisa: 100n }] },
    ]);
  });
});
