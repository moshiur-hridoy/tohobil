import { type Clock, FEATURE_KEYS, type FeatureKey } from '@barakah/shared';
import { conflict, forbidden } from '../lib/errors';
import type { Db } from '../lib/tx';

export async function features(db: Db) {
  const result = await db.query<{ key: FeatureKey; value: boolean }>(
    'SELECT key, value FROM settings WHERE key = ANY($1)', [FEATURE_KEYS],
  );
  return Object.fromEntries(result.rows.map(({ key, value }) => [key, value]));
}

export async function enabled(db: Db, key: FeatureKey): Promise<boolean> {
  // In entry transactions this lock lasts until commit, serializing with PATCH /settings.
  const result = await db.query<{ value: boolean }>('SELECT value FROM settings WHERE key = $1 FOR SHARE', [key]);
  return result.rows[0]?.value !== false;
}

export async function requireFeature(db: Db, key: FeatureKey) {
  if (!(await enabled(db, key))) throw forbidden('feature.disabled', 'Feature disabled');
}

// Called after locking the setting FOR UPDATE. Telegram is an optional channel for core payments.
export async function checkPending(db: Db, key: string, clock: Clock) {
  const sql = key === 'feature_rent' ? 'SELECT 1 FROM rent_expected WHERE received_paisa < amount_paisa'
    : key === 'feature_meetings' ? "SELECT 1 FROM meetings WHERE status IN ('draft','scheduled')"
    : key === 'feature_charity' ? "SELECT 1 FROM proposals WHERE type = 'charity_donation' AND status IN ('draft','open','approved')"
    : key === 'feature_telegram' ? "SELECT 1 FROM settings WHERE key = 'telegram' AND (value #>> '{link,expires_at}')::timestamptz > $1"
    : null;
  if (sql && (await db.query(sql + ' LIMIT 1', key === 'feature_telegram' ? [clock.now()] : [])).rows.length) {
    throw conflict('feature.pending', 'Resolve pending work first');
  }
}
