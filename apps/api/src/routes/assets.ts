import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  assetCompleteSchema,
  assetCreateSchema,
  assetListQuerySchema,
  assetPaymentSchema,
  assetUpdateSchema,
  documentAttachSchema,
  mandateEndSchema,
  mandatePurchaseReverseSchema,
  mandatePurchaseSchema,
  partnerCreateSchema,
  partnerUpdateSchema,
  uuidSchema,
  valuationRequestSchema,
} from '@barakah/shared';
import { submitValuationRequest } from '../assets/valuation-requests';
import { addMandatePurchase, endMandate, listMandatePurchases, listMandates, requestPurchaseReversal } from '../assets/mandates';
import { requireAuth, type Guards } from '../auth/guards';
import { notFound } from '../lib/errors';
import type { AuthUser } from '../auth/service';
import {
  attachDocument,
  completeAcquisition,
  createAsset,
  getAsset,
  adoptAssets,
  createPartner,
  getPartner,
  listAssets,
  listPartners,
  updatePartner,
  listDocuments,
  listValuations,
  payAssetInstalment,
  updateAsset,
  type AssetDeps,
  type AssetActor,
} from '../assets/service';

const idParams = z.object({ id: uuidSchema });

function actorFrom(user: AuthUser, req: FastifyRequest): AssetActor {
  return { userId: user.id, ip: req.ip, deviceId: user.device_id };
}

export function assetRoutes(deps: AssetDeps, guards: Guards) {
  return async function register(instance: FastifyInstance): Promise<void> {
    const app = instance.withTypeProvider<ZodTypeProvider>();
    const { authenticate, requireRole, requireStepUp, requireWritable } = guards;
    const cashier = [authenticate, requireRole('cashier')];
    const cashierStepUp = [authenticate, requireRole('cashier'), requireStepUp];

    app.get(
      '/assets',
      { preValidation: authenticate, schema: { querystring: assetListQuerySchema } },
      async (req) => {
        const q = req.query;
        return listAssets(deps.pool, {
          status: q.status,
          kind: q.kind,
          limit: q.limit ?? 50,
          cursor: q.cursor,
        });
      },
    );

    app.post('/assets', { preValidation: cashier, schema: { body: assetCreateSchema } }, async (req) => {
      const user = requireAuth(req);
      const id = await createAsset(deps, actorFrom(user, req), req.body);
      const asset = await getAsset(deps.pool, id);
      if (!asset) throw notFound('asset.not_found', 'Asset not found');
      return asset;
    });

    app.get('/assets/:id', { preValidation: authenticate, schema: { params: idParams } }, async (req) => {
      const asset = await getAsset(deps.pool, req.params.id);
      if (!asset) throw notFound('asset.not_found', 'Asset not found');
      return asset;
    });

    app.patch('/assets/:id', { preValidation: cashier, schema: { params: idParams, body: assetUpdateSchema } }, async (req) => {
      const user = requireAuth(req);
      await updateAsset(deps, actorFrom(user, req), req.params.id, req.body);
      const asset = await getAsset(deps.pool, req.params.id);
      if (!asset) throw notFound('asset.not_found', 'Asset not found');
      return asset;
    });

    app.post(
      '/assets/:id/payments',
      { preValidation: cashierStepUp, schema: { params: idParams, body: assetPaymentSchema } },
      async (req) => payAssetInstalment(deps, actorFrom(requireAuth(req), req), req.params.id, req.body),
    );

    app.post(
      '/assets/:id/complete',
      { preValidation: cashierStepUp, schema: { params: idParams, body: assetCompleteSchema } },
      async (req) => {
        await completeAcquisition(deps, actorFrom(requireAuth(req), req), req.params.id, req.body);
        const asset = await getAsset(deps.pool, req.params.id);
        if (!asset) throw notFound('asset.not_found', 'Asset not found');
        return asset;
      },
    );

    app.get('/assets/:id/valuations', { preValidation: authenticate, schema: { params: idParams } }, async (req) =>
      listValuations(deps.pool, req.params.id),
    );

    app.post(
      '/assets/:id/documents',
      { preValidation: cashier, schema: { params: idParams, body: documentAttachSchema } },
      async (req, reply) => {
        const user = requireAuth(req);
        await attachDocument(deps, actorFrom(user, req), req.params.id, req.body);
        return reply.status(204).send();
      },
    );

    // Investment partners: a shop the fund invests with, its contract terms and everything bought there.
    app.get('/partners', { preValidation: authenticate }, async () => ({ items: await listPartners(deps.pool) }));

    app.post('/partners', { preValidation: cashier, schema: { body: partnerCreateSchema } }, async (req) => {
      const id = await createPartner(deps, actorFrom(requireAuth(req), req), req.body);
      const found = await getPartner(deps.pool, id, deps.clock.todayDhaka(), true);
      if (!found) throw notFound('partner.not_found', 'Investment partner not found');
      return found;
    });

    app.get('/partners/:id', { preValidation: authenticate, schema: { params: idParams } }, async (req) => {
      const viewer = requireAuth(req);
      const found = await getPartner(deps.pool, req.params.id, deps.clock.todayDhaka(), viewer.roles.includes('cashier') || viewer.roles.includes('auditor'));
      if (!found) throw notFound('partner.not_found', 'Investment partner not found');
      return found;
    });

    app.patch('/partners/:id', { preValidation: cashier, schema: { params: idParams, body: partnerUpdateSchema } }, async (req) => {
      await updatePartner(deps, actorFrom(requireAuth(req), req), req.params.id, req.body);
      const found = await getPartner(deps.pool, req.params.id, deps.clock.todayDhaka(), true);
      if (!found) throw notFound('partner.not_found', 'Investment partner not found');
      return found;
    });

    // The member who looks after the shop (or the cashier) sends its new value for review (ASSUMPTIONS 115).
    app.post(
      '/partners/:id/valuation-requests',
      { preValidation: [authenticate, requireWritable], schema: { params: idParams, body: valuationRequestSchema } },
      async (req, reply) => {
        const out = await submitValuationRequest(deps, requireAuth(req), req.params.id, req.body, { ip: req.ip });
        return reply.status(201).send(out);
      },
    );

    app.post('/partners/:id/adopt', { preValidation: cashier, schema: { params: idParams } }, async (req) =>
      adoptAssets(deps, actorFrom(requireAuth(req), req), req.params.id),
    );

    app.post(
      '/partners/:id/documents',
      { preValidation: cashier, schema: { params: idParams, body: documentAttachSchema } },
      async (req, reply) => {
        await attachDocument(deps, actorFrom(requireAuth(req), req), req.params.id, req.body, 'partner');
        return reply.status(204).send();
      },
    );

    app.get('/assets/:id/documents', { preValidation: authenticate, schema: { params: idParams } }, async (req) =>
      listDocuments(deps.pool, req.params.id),
    );

    // Standing investment approvals (ASSUMPTIONS 131): everyone sees them and what went to the shop.
    app.get('/mandates', { preValidation: authenticate, schema: { querystring: z.object({ partner_id: uuidSchema.optional() }) } }, async (req) =>
      listMandates(deps.pool, deps.clock.todayDhaka(), req.query.partner_id),
    );

    app.get('/mandates/:id/purchases', { preValidation: authenticate, schema: { params: idParams } }, async (req) =>
      listMandatePurchases(deps.pool, req.params.id),
    );

    app.post(
      '/mandates/:id/purchases',
      { preValidation: cashierStepUp, schema: { params: idParams, body: mandatePurchaseSchema } },
      async (req, reply) => {
        const out = await addMandatePurchase(deps, actorFrom(requireAuth(req), req), req.params.id, req.body);
        return reply.status(201).send(out);
      },
    );

    app.post(
      '/mandates/:id/end',
      { preValidation: [authenticate, requireRole('cashier', 'auditor'), requireStepUp], schema: { params: idParams, body: mandateEndSchema } },
      async (req, reply) => {
        await endMandate(deps, actorFrom(requireAuth(req), req), req.params.id, req.body.reason);
        return reply.status(204).send();
      },
    );

    app.post(
      '/mandate-purchases/:id/reverse-request',
      { preValidation: cashier, schema: { params: idParams, body: mandatePurchaseReverseSchema } },
      async (req, reply) => {
        const out = await requestPurchaseReversal(deps, actorFrom(requireAuth(req), req), req.params.id, req.body.reason);
        return reply.status(201).send(out);
      },
    );
  };
}
