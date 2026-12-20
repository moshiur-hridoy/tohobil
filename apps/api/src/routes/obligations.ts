import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { financingPaySchema, levyExpenseSchema, levyExtendSchema, levyRemitSchema, periodSchema, uuidSchema } from '@barakah/shared';
import { requireAuth, type Guards } from '../auth/guards';
import {
  extendLevyDeadline,
  levySummary,
  listFinancing,
  listMovableCosts,
  moveCostsToLevy,
  payFinancingInstalment,
  recordLevyExpense,
  remitLevy,
  specialSummary,
  type ObligationDeps,
} from '../obligations/service';

const idParams = z.object({ id: uuidSchema });

/** The levy fund (running costs, ASSUMPTIONS 105), special contributions and deferred-purchase instalments (spec 18.7). Members read; the cashier pays. */
export function obligationRoutes(deps: ObligationDeps, guards: Guards) {
  return async function register(instance: FastifyInstance): Promise<void> {
    const app = instance.withTypeProvider<ZodTypeProvider>();
    const { authenticate, requireRole, requireStepUp } = guards;
    const cashierStepUp = [authenticate, requireRole('cashier'), requireStepUp];
    const actor = (req: Parameters<typeof requireAuth>[0]) => {
      const user = requireAuth(req);
      return { userId: user.id, ip: req.ip, deviceId: user.device_id };
    };

    app.get('/levy', { preValidation: authenticate }, () => levySummary(deps.pool, deps.clock.todayDhaka()));

    app.post(
      '/levy/expenses',
      { preValidation: cashierStepUp, schema: { body: levyExpenseSchema } },
      (req) => recordLevyExpense(deps, actor(req), req.body),
    );

    app.get(
      '/levy/movable-costs',
      { preValidation: [authenticate, requireRole('cashier', 'auditor')] },
      () => listMovableCosts(deps.pool),
    );

    app.post('/levy/move-old-costs', { preValidation: cashierStepUp }, (req) => moveCostsToLevy(deps, actor(req)));

    app.post(
      '/levy/remittances',
      { preValidation: cashierStepUp, schema: { body: levyRemitSchema } },
      (req) => remitLevy(deps, actor(req), req.body),
    );

    app.post(
      '/levy/:period/extend',
      { preValidation: cashierStepUp, schema: { params: z.object({ period: periodSchema }), body: levyExtendSchema } },
      (req) => extendLevyDeadline(deps, actor(req), req.params.period, req.body),
    );

    app.get('/special-contributions', { preValidation: authenticate }, () => specialSummary(deps.pool));

    app.get('/financing', { preValidation: authenticate }, () => listFinancing(deps.pool));

    app.post(
      '/financing/instalments/:id/pay',
      { preValidation: cashierStepUp, schema: { params: idParams, body: financingPaySchema } },
      (req) => payFinancingInstalment(deps, actor(req), req.params.id, req.body),
    );
  };
}
