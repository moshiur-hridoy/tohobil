/**
 * Minimal API client: bearer token in memory, one transparent refresh-and-retry on an expired
 * access token, RFC 7807 problems surfaced as ApiError with the stable `code` (spec 4, 8).
 */

import { STEP_UP_PIN_HEADER } from '@barakah/shared';
import { getConnection, isOfflineReadable, readThrough, trackConnection } from './offline';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let accessToken: string | null = null;
let refresher: (() => Promise<boolean>) | null = null;
let inflightRefresh: Promise<boolean> | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** The auth layer registers how to refresh; the client stays free of storage concerns. */
export function setRefresher(fn: (() => Promise<boolean>) | null): void {
  refresher = fn;
}

let stepUpAsker: (() => Promise<boolean>) | null = null;
let inflightStepUp: Promise<boolean> | null = null;

/**
 * The step-up prompt registers how to ask for the authenticator code. When a privileged request
 * answers `auth.step_up_required`, the client asks right there and sends the same request again,
 * so the cashier never has to leave the open dialog. A 403 means nothing was done, so the retry is safe.
 */
export function setStepUpAsker(fn: (() => Promise<boolean>) | null): void {
  stepUpAsker = fn;
}

/**
 * Sends the same request again with the PIN typed by the auditor. The prompt calls it once per try,
 * so a wrong PIN can be shown and retried without losing the request.
 */
export type PinAttempt = (pin: string) => Promise<Response>;
let pinAsker: ((attempt: PinAttempt) => Promise<Response | null>) | null = null;

/**
 * The auditor confirms each privileged action by typing their PIN again (ASSUMPTIONS.md 117).
 * When a request answers `auth.pin_required`, the client asks right there; the prompt resolves with
 * the final response, or null on cancel (the original error is then shown). Nothing is remembered.
 */
export function setPinAsker(fn: ((attempt: PinAttempt) => Promise<Response | null>) | null): void {
  pinAsker = fn;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** JSON body, or a FormData for an upload (the browser then sets the multipart boundary). */
  body?: unknown;
  headers?: Record<string, string>;
  /** false for login/activation/refresh, which carry no bearer token. */
  auth?: boolean;
}

async function send(path: string, opts: RequestOptions): Promise<Response> {
  // The public UI demo answers from recorded data instead of a server (docs/DEMO.md).
  // Normal builds drop this branch and never load the demo code.
  if (import.meta.env.VITE_DEMO === '1') return (await import('../demo/mock')).demoFetch(path, opts);
  const headers: Record<string, string> = { ...opts.headers };
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  if (opts.body !== undefined && !isForm) headers['content-type'] = 'application/json';
  if (opts.auth !== false && accessToken) headers.authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(`/api/v1${path}`, {
      method: opts.method ?? 'GET',
      headers,
      ...(opts.body !== undefined
        ? { body: isForm ? (opts.body as FormData) : JSON.stringify(opts.body) }
        : {}),
    });
  } catch {
    throw new ApiError(0, 'network', 'Network error');
  }
}

export async function toError(res: Response): Promise<ApiError> {
  const problem = (await res.json().catch(() => null)) as {
    code?: string;
    title?: string;
    request_id?: string;
    [k: string]: unknown;
  } | null;
  // A 5xx without a problem body comes from the proxy, not the API: the API is down or unreachable.
  if (!problem && res.status >= 500) return new ApiError(res.status, 'server.unreachable', res.statusText);
  const { code, title, request_id, ...rest } = problem ?? {};
  return new ApiError(res.status, code ?? 'request.invalid', title ?? res.statusText, request_id, rest);
}

async function sendWithRefresh(path: string, opts: RequestOptions): Promise<Response> {
  let res = await send(path, opts);

  if (res.status === 401 && path !== '/auth/logout' && opts.auth !== false && refresher) {
    const body = (await res.clone().json().catch(() => null)) as { code?: string } | null;
    if (body?.code === 'auth.token_expired' || body?.code === 'auth.unauthorized') {
      inflightRefresh ??= refresher().finally(() => {
        inflightRefresh = null;
      });
      if (await inflightRefresh) res = await send(path, opts);
    }
  }

  if (res.status === 403 && stepUpAsker) {
    const body = (await res.clone().json().catch(() => null)) as { code?: string } | null;
    if (body?.code === 'auth.step_up_required') {
      inflightStepUp ??= stepUpAsker().finally(() => {
        inflightStepUp = null;
      });
      if (await inflightStepUp) res = await send(path, opts);
    }
  }

  if (res.status === 403 && pinAsker) {
    const body = (await res.clone().json().catch(() => null)) as { code?: string } | null;
    if (body?.code === 'auth.pin_required') {
      const answered = await pinAsker((pin) =>
        send(path, { ...opts, headers: { ...opts.headers, [STEP_UP_PIN_HEADER]: pin } }),
      );
      if (answered) res = answered;
    }
  }
  return res;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  // Every upload goes through here: pictures are made smaller first, once, before any retry.
  if (typeof FormData !== 'undefined' && opts.body instanceof FormData) {
    const { shrinkForm } = await import('./shrinkImage');
    opts = { ...opts, body: await shrinkForm(opts.body) };
  }
  const load = async () => {
    const offline = getConnection().offline;
    const write = (opts.method ?? 'GET') !== 'GET';
    if (offline && write && (path === '/payments' || path === '/payments/cashier-entry' || path.endsWith('/vote'))) {
      throw new ApiError(0, 'network', 'Offline');
    }
    // A saved profile can open while refresh is pending. Avoid a burst of unauthenticated
    // requests. Only the profile probe needs to resume the session on retry or focus.
    if (!accessToken && offline && opts.auth !== false && refresher && !write) {
      if (path !== '/me' || !(await refresher())) throw new ApiError(0, 'network', 'Offline');
    }
    return request<T>(path, opts);
  };
  // Some reads are kept on the device and shown when the server cannot be reached (lib/offline.ts).
  return opts.auth !== false && (opts.method ?? 'GET') === 'GET' && isOfflineReadable(path) ? readThrough(path, load) : trackConnection(load);
}

async function request<T>(path: string, opts: RequestOptions): Promise<T> {
  const res = await sendWithRefresh(path, opts);
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

/** An authenticated binary download (proof thumbnails): `<img src>` cannot send a bearer token. */
export async function apiBlob(path: string): Promise<Blob> {
  const res = await sendWithRefresh(path, {});
  if (!res.ok) throw await toError(res);
  return res.blob();
}
