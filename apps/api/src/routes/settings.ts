import { checkPending } from '../settings/features';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type pg from 'pg';
import { type Clock, settingsUpdateSchema, settingReadWhitelist } from '@barakah/shared';
import { requireAuth, type Guards } from '../auth/guards';
import { inTransaction } from '../lib/tx';
import { audit } from '../lib/audit';

export interface SettingsRouteDeps {
  pool: pg.Pool;
  clock: Clock;
}

/** Settings writes: cashier-only, step-up protected, audited (Phase 3, slice 1). */
export function settingsRoutes(deps: SettingsRouteDeps, guards: Guards) {
  return async function register(instance: FastifyInstance): Promise<void> {
    const app = instance.withTypeProvider<ZodTypeProvider>();
    const { authenticate, requireRole, requireStepUp } = guards;

    // Public whitelist of settings any member may read. Detailed values such as version defaults
    // are exposed through other endpoints (e.g. GET /app/version).
    app.get('/settings', { preValidation: authenticate }, async () => {
      const res = await deps.pool.query<{ key: string; value: unknown }>(
        `SELECT key, value FROM settings WHERE key = ANY($1)`,
        [settingReadWhitelist],
      );
      const out: Record<string, unknown> = {};
      for (const row of res.rows) out[row.key] = row.value;
      return out;
    });

    app.patch(
      '/settings',
      {
        preValidation: [authenticate, requireRole('cashier'), requireStepUp],
        schema: { body: settingsUpdateSchema },
      },
      async (req, reply) => {
        const user = requireAuth(req);
        const { key, value } = req.body;
        const before = await inTransaction(deps.pool, async (db) => {
          const existing = await db.query<{ value: unknown }>(
            `SELECT value FROM settings WHERE key = $1 FOR UPDATE`,
            [key],
          );
          if (value === false) await checkPending(db, key, deps.clock);
          const old = existing.rows[0]?.value ?? null;

          await db.query(
            `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
            [key, JSON.stringify(value), user.id],
          );

          await audit(db, {
            actor: user.id,
            action: 'settings.update',
            entityType: 'settings',
            entityId: key,
            before: old,
            after: value,
            ip: req.ip,
            deviceId: user.device_id,
          });
          return old;
        });
        return reply.status(200).send({ key, value, before });
      },
    );
  };
}
