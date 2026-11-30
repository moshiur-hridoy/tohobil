import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type pg from 'pg';
import { DEFAULT_MEMBER_PAYMENT_METHODS, PAYMENT_METHODS, duesQuerySchema, fineCancellationsQuerySchema, finesQuerySchema, rulesQuerySchema, type Clock } from '@barakah/shared';
import { listAccountBalances } from '../accounts/service';
import type { Guards } from '../auth/guards';
import { listDues, listFines } from '../dues/queries';
import { listFineCancellations } from '../fines/service';
import { listRuleHistory, listRulesInForce } from '../lib/rules';

export interface ReferenceDeps {
  pool: pg.Pool;
  clock: Clock;
}

/**
 * Read-only reference data every logged-in member can see: rules, account balances, dues and fines
 * (spec 7, roles M). Writes to these tables happen only through proposals and jobs.
 */
export function referenceRoutes(deps: ReferenceDeps, guards: Guards) {
  return async function register(instance: FastifyInstance): Promise<void> {
    const app = instance.withTypeProvider<ZodTypeProvider>();
    const { authenticate, requireRole } = guards;

    app.get(
      '/rules',
      { preValidation: authenticate, schema: { querystring: rulesQuerySchema } },
      async (req) => {
        const { key, as_of, history } = req.query;
        if (history) return { as_of: null, items: await listRuleHistory(deps.pool, key) };
        const asOf = as_of ?? deps.clock.todayDhaka();
        return { as_of: asOf, items: await listRulesInForce(deps.pool, asOf, key) };
      },
    );

    // How to pay the fund (spec 8, /pay). Read-only here; the cashier edits it with the settings
    // routes. Only the known keys are returned, and `methods` falls back to the default three.
    app.get('/settings/payment-instructions', { preValidation: authenticate }, async () => {
      const res = await deps.pool.query(`SELECT value FROM settings WHERE key = 'payment_instructions'`);
      const value = (res.rows[0] as { value: Record<string, unknown> } | undefined)?.value ?? {};
      const text = (k: string): string => (typeof value[k] === 'string' ? (value[k] as string) : '');
      const listed = Array.isArray(value.methods) ? PAYMENT_METHODS.filter((m) => (value.methods as unknown[]).includes(m)) : [];
      return {
        bkash: text('bkash'),
        nagad: text('nagad'),
        bank: text('bank'),
        bank_account: text('bank_account'),
        bank_holder: text('bank_holder'),
        bank_branch: text('bank_branch'),
        methods: listed.length > 0 ? listed : [...DEFAULT_MEMBER_PAYMENT_METHODS],
      };
    });

    app.get('/accounts/balances', { preValidation: authenticate }, () =>
      listAccountBalances(deps.pool),
    );

    app.get(
      '/dues',
      { preValidation: authenticate, schema: { querystring: duesQuerySchema } },
      (req) => listDues(deps.pool, req.query),
    );

    app.get(
      '/fines',
      { preValidation: authenticate, schema: { querystring: finesQuerySchema } },
      (req) => listFines(deps.pool, req.query),
    );

    // Late fines cancelled because the money was on time (ASSUMPTIONS 130), for the auditor to check.
    app.get(
      '/fines/cancellations',
      {
        preValidation: [authenticate, requireRole('cashier', 'auditor')],
        schema: { querystring: fineCancellationsQuerySchema },
      },
      (req) => listFineCancellations(deps.pool, req.query),
    );

    /**
     * Simulated owner-decision conflicts (spec 18.12). The list is currently static and empty,
     * which keeps the client banner hidden. Persisting unresolved conflicts is a future phase.
     */
    app.get('/owner-conflicts', { preValidation: authenticate }, async () => ({
      items: [] as Array<{ id: string; title: string; description: string | null; status: 'open' | 'resolved'; raised_at: string }>,
    }));
  };
}
