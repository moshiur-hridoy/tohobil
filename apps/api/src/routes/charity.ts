import { requireFeature } from '../settings/features';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type pg from 'pg';
import { type Clock, charityQuerySchema, charityStatementQuerySchema } from '@barakah/shared';
import type { Guards } from '../auth/guards';
import { listCharityDonations, charityStatement, listFundExpenses, type CharityDeps } from '../charity/service';

export interface CharityRouteDeps {
  pool: pg.Pool;
  clock: Clock;
}

export function charityRoutes(deps: CharityRouteDeps, guards: Guards) {
  const serviceDeps: CharityDeps = { pool: deps.pool, clock: deps.clock };

  return async function register(instance: FastifyInstance): Promise<void> {
    const app = instance.withTypeProvider<ZodTypeProvider>();
    const checkCharity = async () => requireFeature(deps.pool, 'feature_charity');
    const { authenticate, requireRole } = guards;

    app.get(
      '/charity/donations',
      { preValidation: [authenticate], preHandler: checkCharity, schema: { querystring: charityQuerySchema } },
      async (req) => {
        const out = await listCharityDonations(serviceDeps.pool, req.query.from, req.query.to);
        return out;
      },
    );

    app.get(
      '/charity/statement',
      { preValidation: [authenticate, requireRole('cashier', 'auditor')], preHandler: checkCharity, schema: { querystring: charityStatementQuerySchema } },
      async (req) => charityStatement(serviceDeps.pool, req.query.year),
    );

    app.get(
      '/charity/expenses',
      { preValidation: [authenticate, requireRole('cashier', 'auditor')] },
      async () => listFundExpenses(serviceDeps.pool),
    );
  };
}
