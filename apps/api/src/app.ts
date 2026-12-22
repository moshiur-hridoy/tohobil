import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import jwt from 'jsonwebtoken';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Logger } from 'pino';
import { createLogger } from './lib/logger';
import { healthRoutes } from './routes/health';
import { errorHandler, buildProblem } from './lib/error-handler';
import { AppError } from './lib/errors';
import { parseTrustProxy, type Env } from './lib/env';
import { systemClock, type Clock } from '@barakah/shared';
import type pg from 'pg';
import type { DbHandle } from './lib/db';
import { authRoutes } from './routes/auth';
import { memberRoutes } from './routes/members';
import { referenceRoutes } from './routes/reference';
import { fileRoutes } from './routes/files';
import { ledgerRoutes } from './routes/ledger';
import { paymentRoutes } from './routes/payments';
import { matrixRoutes } from './routes/matrix';
import { objectionRoutes } from './routes/objections';
import { notificationRoutes } from './routes/notifications';
import { assetRoutes } from './routes/assets';
import { rentRoutes } from './routes/rent';
import { navRoutes } from './routes/nav';
import { obligationRoutes } from './routes/obligations';
import { periodRoutes } from './routes/periods';
import { reportRoutes } from './routes/reports';
import { systemRoutes } from './routes/system';
import { proposalRoutes } from './routes/proposals';
import { settingsRoutes } from './routes/settings';
import { telegramRoutes } from './routes/telegram';
import { createTelegramService } from './telegram/service';
import { httpTelegramApi, type TelegramApi } from './telegram/client';
import { charityRoutes } from './routes/charity';
import { constitutionRoutes } from './routes/constitution';
import { meetingRoutes } from './routes/meetings';
import { FileStore } from './files/storage';
import { createGuards } from './auth/guards';
import { createSmsProvider } from './notifications/providers/sms';
import { createPushSender, vapidFromEnv } from './notifications/providers/push';
import type { PushSender } from './notifications/providers/push';
import type { SmsProvider } from './notifications/providers/sms';

  export interface BuildAppOptions {
  env: Env;
  db: DbHandle;
  logger?: Logger;
  clock?: Clock;
  pushSender?: PushSender;
  smsProvider?: SmsProvider;
  telegramApi?: TelegramApi;
}

/**
 * The largest request body (uploads have their own limit, `FILE_MAX_BYTES`). It bounds what checking one
 * request can cost; the longest real form is far below this (ASSUMPTIONS 152).
 */
export const JSON_BODY_LIMIT_BYTES = 128 * 1024;

/** Files that must never be served from cache, or users keep running a stale app (spec 8, PWA). */
const NO_CACHE_FILES = new Set([
  'index.html',
  'sw.js',
  'registerSW.js',
  'manifest.webmanifest',
  'offline.html',
]);

function isApiPath(url: string): boolean {
  const path = url.split('?')[0] ?? '';
  return path === '/api' || path.startsWith('/api/');
}

export async function buildApp({
  env,
  db,
  logger,
  clock = systemClock,
  pushSender: pushSenderOpt,
  smsProvider: smsProviderOpt,
  telegramApi = httpTelegramApi,
}: BuildAppOptions): Promise<FastifyInstance> {
  const log: FastifyBaseLogger = logger ?? createLogger(env.LOG_LEVEL);

  const appVersionDefaults = {
    min: env.APP_MIN_VERSION,
    latest: env.APP_LATEST_VERSION,
    download_url: env.APK_DOWNLOAD_URL,
  };

  const vapid = vapidFromEnv(env);
  const androidPushConfigured = existsSync(env.FCM_SERVICE_ACCOUNT_JSON_PATH);
  const pushSender =
    pushSenderOpt ??
    createPushSender({ fcmFile: env.FCM_SERVICE_ACCOUNT_JSON_PATH, vapid, log: log as unknown as Logger });
  const smsProvider =
    smsProviderOpt ??
    createSmsProvider(
      {
        provider: env.SMS_PROVIDER,
        httpUrl: env.SMS_HTTP_URL,
        apiKey: env.SMS_HTTP_API_KEY,
        senderId: env.SMS_SENDER_ID,
        bodyTemplate: env.SMS_HTTP_BODY_TEMPLATE,
      },
      log as unknown as Logger,
    );

  const app = Fastify({
    // Pass our pino instance so request.log works (with `logger: false` every request.log call,
    // including the 5xx error log, is a silent no-op).
    loggerInstance: log,
    // We log one line per request ourselves (path only, no query string), so switch off the defaults.
    logController: new LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
    // Only the tunnel network may set X-Forwarded-*; otherwise request.ip would be the proxy for
    // everyone, breaking rate limits and the audit log's ip column.
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    bodyLimit: JSON_BODY_LIMIT_BYTES,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);

  // The API description is built from the very zod schemas that validate requests, so it cannot drift.
  // It must be registered before the routes so it sees all of them.
  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'Barakah Fund API',
        version: env.APP_VERSION,
        description:
          'Money amounts are whole paisa written as decimal strings. Business dates are YYYY-MM-DD in Asia/Dhaka. Errors are RFC 7807 problems with a stable `code`.',
      },
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      security: [{ bearerAuth: [] }],
    },
    transform: jsonSchemaTransform,
  });

  // ---- Security (spec 11) ------------------------------------------------------------------
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // React sets inline style attributes through the CSSOM; stylesheets themselves are files.
        styleSrc: ["'self'"],
        styleSrcAttr: ["'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: true },
  });

  const origins = [
    env.PUBLIC_ORIGIN,
    ...env.CORS_EXTRA_ORIGINS.split(',').map((o) => o.trim()),
  ].filter(Boolean);
  await app.register(cors, {
    origin: origins,
    // Bearer tokens, not cookies: no credentialed requests are needed.
    credentials: false,
    // @fastify/cors defaults to GET,HEAD,POST, which would fail the preflight for PATCH/DELETE.
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key', 'x-step-up-pin'],
    exposedHeaders: ['x-request-id'],
    maxAge: 600,
  });

  await app.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    // A signed-in member is counted by who they are (spec 11: 120/min per user), so members behind one
    // shared Wi-Fi do not eat each other's allowance. The token is VERIFIED here: an unverified `sub`
    // would let a caller dodge the limit by inventing a new identity on every request. Anyone without a
    // valid token (login, activation, probes) is counted by IP.
    keyGenerator: (request) => {
      const header = request.headers.authorization;
      if (header?.startsWith('Bearer ')) {
        try {
          const claims = jwt.verify(header.slice(7), env.JWT_SECRET, { algorithms: ['HS256'] });
          if (typeof claims !== 'string' && typeof claims.sub === 'string') return `user:${claims.sub}`;
        } catch {
          /* fall through to the IP key */
        }
      }
      return `ip:${request.ip}`;
    },
    errorResponseBuilder: (_request, context) =>
      new AppError(429, 'rate_limit.exceeded', `Too many requests. Retry in ${context.after}.`),
  });

  app.addHook('onSend', async (request, reply) => {
    void reply.header('x-request-id', String(request.id));
    // API responses carry personal financial data: keep them out of shared/browser HTTP caches.
    if (isApiPath(request.url)) void reply.header('cache-control', 'no-store');
  });

  app.addHook('onResponse', async (request, reply) => {
    if (request.url.startsWith('/api/v1/health')) return;
    request.log.info(
      {
        method: request.method,
        // Path only, never the query string.
        path: request.url.split('?')[0],
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
      },
      'request',
    );
  });

  // ---- API routes --------------------------------------------------------------------------
  await app.register(healthRoutes(db, env.APP_VERSION), { prefix: '/api/v1' });

  // Routes that need transactions require a real pool; the health tests pass a bare fake.
  if (typeof (db as Partial<pg.Pool>).connect === 'function') {
    const deps = { pool: db as pg.Pool, env, clock };
    const guards = createGuards(deps);
    // For signed-in users only: it describes the API surface, which is not for the open internet.
    app.get('/api/v1/openapi.json', { preValidation: guards.authenticate, schema: { hide: true } }, () => app.swagger());
    await app.register(authRoutes(deps, guards), { prefix: '/api/v1' });
    await app.register(
      memberRoutes(
        { pool: deps.pool, clock: deps.clock, pushSender, smsProvider, log: log as unknown as Logger },
        guards,
      ),
      { prefix: '/api/v1' },
    );
    await app.register(referenceRoutes(deps, guards), { prefix: '/api/v1' });
    await app.register(settingsRoutes({ pool: deps.pool, clock }, guards), { prefix: '/api/v1' });
    await app.register(ledgerRoutes(deps, guards), { prefix: '/api/v1' });
    const paymentDeps = { ...deps, log: log as unknown as Logger, pushSender, smsProvider };
    const telegram = createTelegramService({
      pool: deps.pool,
      clock,
      log: log as unknown as Logger,
      api: telegramApi,
      payments: paymentDeps,
      encryptionKey: env.APP_ENCRYPTION_KEY,
      pepper: env.TOKEN_PEPPER,
      publicOrigin: env.PUBLIC_ORIGIN,
    });
    await app.register(
      paymentRoutes({ ...paymentDeps, onSubmitted: (id) => void telegram.notifyPending(id) }, guards),
      { prefix: '/api/v1' },
    );
    await app.register(telegramRoutes(telegram, guards, deps.pool), { prefix: '/api/v1' });
    await app.register(matrixRoutes(deps, guards), { prefix: '/api/v1' });
    await app.register(objectionRoutes(deps, guards), { prefix: '/api/v1' });
    await app.register(
      notificationRoutes(
        {
          pool: deps.pool,
          clock: deps.clock,
          appVersionDefaults,
          androidApkPath: env.ANDROID_APK_PATH,
          androidPushConfigured,
          pushSender,
          smsProvider,
          vapidPublicKey: vapid?.publicKey ?? null,
        },
        guards,
      ),
      { prefix: '/api/v1' },
    );
    await app.register(assetRoutes({ pool: deps.pool, clock: deps.clock }, guards), { prefix: '/api/v1' });
    await app.register(rentRoutes({ pool: deps.pool, clock: deps.clock }, guards), { prefix: '/api/v1' });
    await app.register(navRoutes({ pool: deps.pool, clock: deps.clock }, guards), { prefix: '/api/v1' });
    await app.register(obligationRoutes({ pool: deps.pool, clock: deps.clock }, guards), { prefix: '/api/v1' });
    const archiveStore = new FileStore(env.FILES_DIR);
    await app.register(
      periodRoutes({ pool: deps.pool, clock: deps.clock, archivesDir: env.ARCHIVES_DIR, files: archiveStore }, guards),
      { prefix: '/api/v1' },
    );
    await app.register(reportRoutes({ pool: deps.pool, clock: deps.clock, archivesDir: env.ARCHIVES_DIR }, guards), { prefix: '/api/v1' });
    await app.register(
      systemRoutes(
        { pool: deps.pool, clock: deps.clock, statusDir: env.STATUS_DIR, filesDir: env.FILES_DIR, alertSecret: env.INTERNAL_ALERT_SECRET },
        guards,
      ),
      { prefix: '/api/v1' },
    );
    await app.register(
      proposalRoutes({ pool: deps.pool, clock: deps.clock, pushSender, smsProvider, log: log as unknown as Logger }, guards),
      { prefix: '/api/v1' },
    );
    await app.register(charityRoutes({ pool: deps.pool, clock: deps.clock }, guards), { prefix: '/api/v1' });
    await app.register(
      meetingRoutes({ pool: deps.pool, clock: deps.clock, pushSender, smsProvider, log: log as unknown as Logger }, guards),
      { prefix: '/api/v1' },
    );
    await app.register(
      constitutionRoutes({ pool: deps.pool, clock: deps.clock }, guards),
      { prefix: '/api/v1' },
    );
    await app.register(
      fileRoutes(
        {
          ...deps,
          store: new FileStore(env.FILES_DIR),
          uploadsPerMinute: env.UPLOAD_RATE_LIMIT_PER_MINUTE,
        },
        guards,
      ),
      { prefix: '/api/v1' },
    );
  }

  // ---- Web app (the API image serves the built SPA at /, spec 12) ---------------------------
  const webRoot = resolve(env.WEB_DIST_DIR);
  const serveWeb = existsSync(resolve(webRoot, 'index.html'));

  if (serveWeb) {
    await app.register(fastifyStatic, {
      root: webRoot,
      wildcard: false,
      // Otherwise the plugin stamps its own `public, max-age=0` and our per-file policy below is lost.
      cacheControl: false,
      // @fastify/static >= 9 passes the Fastify reply (not the raw response) to setHeaders.
      setHeaders: (reply, filePath) => {
        const name = filePath.split(/[\\/]/).pop() ?? '';
        if (NO_CACHE_FILES.has(name)) {
          void reply.header('cache-control', 'no-cache');
        } else if (/[\\/]assets[\\/]/.test(filePath)) {
          void reply.header('cache-control', 'public, max-age=31536000, immutable'); // content-hashed
        } else {
          void reply.header('cache-control', 'public, max-age=3600');
        }
      },
    });

    // Android app links for the PWABuilder APK (docs/ANDROID.md): with this file the APK opens full
    // screen instead of showing an address bar. The static plugin skips dot folders, so it gets a route.
    if (existsSync(resolve(webRoot, '.well-known', 'assetlinks.json'))) {
      app.get('/.well-known/assetlinks.json', (_request, reply) => reply.sendFile('.well-known/assetlinks.json'));
    }
  }

  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0] ?? '/';
    const isNavigation =
      (request.method === 'GET' || request.method === 'HEAD') && !/\.[A-Za-z0-9]+$/.test(path);

    // SPA fallback for client-side routes only. A missing asset (…/chunk.js) must stay a 404:
    // answering with index.html would make the browser fail with a baffling syntax error.
    if (serveWeb && !isApiPath(request.url) && isNavigation) {
      return reply.sendFile('index.html');
    }
    return reply
      .status(404)
      .header('content-type', 'application/problem+json')
      .send(buildProblem(request, 404, 'not_found', 'Not found'));
  });

  return app;
}
