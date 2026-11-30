import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type pg from 'pg';
import type { Logger } from 'pino';
import { z } from 'zod';
import {
  proposalCancelSchema,
  proposalCreateSchema,
  proposalExecuteSchema,
  proposalOpenSchema,
  proposalReopenSchema,
  proposalsQuerySchema,
  uuidSchema,
  voteSchema,
  type Clock,
} from '@barakah/shared';
import { requireAuth, type Guards } from '../auth/guards';
import type { AuthUser } from '../auth/service';
import {
  cancelProposal,
  closeEarlyProposal,
  createProposal,
  executeProposal,
  getProposal,
  listProposalPolicies,
  listProposals,
  openProposal,
  remindNonVoters,
  reopenProposal,
  voteOnProposal,
  type ProposalDeps,
} from '../proposals/service';
import { createLogger } from '../lib/logger';
import type { PushSender } from '../notifications/providers/push';
import type { SmsProvider } from '../notifications/providers/sms';

export interface ProposalRouteDeps {
  pool: pg.Pool;
  clock: Clock;
  pushSender: PushSender;
  smsProvider: SmsProvider;
  log?: Logger;
}

interface ClientCtx {
  ip?: string;
  user: AuthUser;
}

function ctx(req: FastifyRequest): ClientCtx {
  return { ip: req.ip, user: requireAuth(req) };
}

export function proposalRoutes(deps: ProposalRouteDeps, guards: Guards) {
  const serviceDeps: ProposalDeps = { pool: deps.pool, clock: deps.clock };
  const notifications = {
    pool: deps.pool,
    clock: deps.clock,
    log: deps.log ?? createLogger('silent'),
    pushSender: deps.pushSender,
    smsProvider: deps.smsProvider,
  };

  return async function register(instance: FastifyInstance): Promise<void> {
    const app = instance.withTypeProvider<ZodTypeProvider>();
    const { authenticate, requireWritable, requireRole, requireStepUp } = guards;
    const privileged = [authenticate, requireRole('cashier', 'auditor')];

    app.get(
      '/proposals',
      { preValidation: authenticate, schema: { querystring: proposalsQuerySchema } },
      (req) => listProposals(serviceDeps, requireAuth(req), req.query),
    );

    app.get('/proposals/policies', { preValidation: authenticate }, () => listProposalPolicies(deps.pool));

    app.get('/proposals/:id', { preValidation: authenticate, schema: { params: z.object({ id: uuidSchema }) } }, (req) =>
      getProposal(serviceDeps, requireAuth(req), req.params.id),
    );

    app.post(
      '/proposals',
      { preValidation: [authenticate, requireWritable], schema: { body: proposalCreateSchema } },
      (req) => createProposal(serviceDeps, requireAuth(req), req.body, ctx(req)),
    );

    app.post(
      '/proposals/:id/open',
      {
        preValidation: privileged,
        schema: { params: z.object({ id: uuidSchema }), body: proposalOpenSchema },
      },
      (req) => openProposal(serviceDeps, requireAuth(req), req.params.id, req.body, ctx(req)),
    );

    app.post(
      '/proposals/:id/close-early',
      { preValidation: privileged, schema: { params: z.object({ id: uuidSchema }) } },
      (req) => closeEarlyProposal(serviceDeps, requireAuth(req), req.params.id, ctx(req)),
    );

    app.post(
      '/proposals/:id/remind',
      { preValidation: privileged, schema: { params: z.object({ id: uuidSchema }) } },
      (req) => remindNonVoters({ ...serviceDeps, notifications }, requireAuth(req), req.params.id, ctx(req)),
    );

    app.post(
      '/proposals/:id/cancel',
      { preValidation: privileged, schema: { params: z.object({ id: uuidSchema }), body: proposalCancelSchema } },
      (req) => cancelProposal(serviceDeps, requireAuth(req), req.params.id, req.body, ctx(req)),
    );

    app.post(
      '/proposals/:id/reopen',
      { preValidation: privileged, schema: { params: z.object({ id: uuidSchema }), body: proposalReopenSchema } },
      (req) => reopenProposal(serviceDeps, requireAuth(req), req.params.id, req.body, ctx(req)),
    );

    app.post(
      '/proposals/:id/vote',
      {
        preValidation: [authenticate, requireWritable],
        schema: { params: z.object({ id: uuidSchema }), body: voteSchema },
      },
      (req) => voteOnProposal(serviceDeps, requireAuth(req), req.params.id, req.body, ctx(req)),
    );

    app.post(
      '/proposals/:id/execute',
      {
        preValidation: [authenticate, requireRole('cashier', 'auditor'), requireStepUp],
        schema: { params: z.object({ id: uuidSchema }), body: proposalExecuteSchema },
      },
      (req) => executeProposal(serviceDeps, requireAuth(req), req.params.id, req.body, ctx(req)),
    );
  };
}
