/**
 * Reading while the server cannot be reached (no internet, server down).
 *
 * Each successful read of an allowlisted path is kept on the device. When the same read later fails
 * because of the connection or the server, the kept copy is returned and the app says it is offline.
 * Only reads: nothing is ever queued to be sent later, because a payment or vote that leaves the
 * phone hours afterwards is worse than one that visibly fails.
 *
 * The copy belongs to the signed-in member and is removed when the session ends (`clearSaved`).
 * It is an allowlist on purpose. Never kept: auth, files (payment proofs), reports, devices,
 * payments (raw SMS), notifications and health (which must always reflect reality).
 */
import { useSyncExternalStore } from 'react';

const CACHE = 'barakah-offline-v1';
const stale = new Map<string, number>();
let owner = '';
export function setCacheOwner(device: string | null) {
  if (owner !== (device ?? '')) {
    generation++;
    stale.clear();
  }
  owner = device ?? '';
}
/** The service worker kept its own copy before this module; drop it with ours. */
const OLD_CACHE = 'api-cache-v1';
export const SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A read that has a kept copy does not wait longer than this for a slow server. */
export const SLOW_AFTER_MS = 8_000;

const READABLE =
  /^\/(me$|(members|dues|fines|matrix|ledger|accounts|nav|assets|rent|proposals|rules|constitution|share-register|settlements|partners|meetings\/next|settings\/payment-instructions)(\/|\?|$))/;

export function isOfflineReadable(path: string): boolean {
  // A ledger check is a live verdict: an old "all good" must never stand in for it.
  return READABLE.test(path) && !path.startsWith('/ledger/verify') && !path.split('?')[0]?.includes('..');
}

export interface Connection {
  offline: boolean;
  /** When the oldest kept copy shown since going offline was saved; null if none was needed. */
  savedAt: number | null;
}

let connection: Connection = { offline: false, savedAt: null };
const listeners = new Set<() => void>();
const reconnectListeners = new Set<() => void>();

export const getConnection = (): Connection => connection;

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function set(next: Connection): void {
  if (next.offline === connection.offline && next.savedAt === connection.savedAt) return;
  connection = next;
  listeners.forEach((fn) => fn());
}

export function markOffline(savedAt: number | null = null): void {
  const oldest = savedAt === null ? connection.savedAt : Math.min(savedAt, connection.savedAt ?? savedAt);
  set({ offline: true, savedAt: oldest });
}

export function beginRetry() {
  // Only active screens will be fetched again. Keep controls disabled until a read succeeds.
  stale.clear();
}

export function showSaved(path: string, at: number) {
  stale.set(path, at);
  markOffline(at);
}

// An unrelated successful request cannot make saved figures current.
function fresh(path: string) {
  stale.delete(path);
  if (!stale.size) markOnline();
  else set({ offline: true, savedAt: Math.min(...stale.values()) });
}

export function markOnline(): void {
  stale.clear();
  const was = connection.offline;
  set({ offline: false, savedAt: null });
  if (was) reconnectListeners.forEach((fn) => fn());
}

/** Called each time the server answers again after being unreachable. */
export function onReconnect(fn: () => void): () => void {
  reconnectListeners.add(fn);
  return () => reconnectListeners.delete(fn);
}

export function useConnection(): Connection {
  return useSyncExternalStore(subscribe, getConnection, getConnection);
}

const statusOf = (err: unknown): number | null => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
};
/** Nothing answered, or only a proxy in front of a stopped server did. */
const isUnreachable = (err: unknown): boolean =>
  statusOf(err) === 0 || (err as { code?: unknown } | null)?.code === 'server.unreachable' || [502, 503, 504].includes(statusOf(err) ?? -1);
/** A failure that says nothing about the request itself, so a kept copy may stand in. */
const isServerTrouble = (err: unknown): boolean => {
  const status = statusOf(err);
  return status === null || status === 0 || status === 408 || status >= 500;
};

/** Note from any other request whether the server answered. */
export async function trackConnection<T>(load: () => Promise<T>): Promise<T> {
  try {
    const result = await load();
    if (!stale.size && connection.savedAt === null) markOnline();
    return result;
  } catch (err) {
    const status = statusOf(err);
    if (isUnreachable(err)) markOffline();
    else if (status !== null && status < 500 && !connection.savedAt) markOnline();
    throw err;
  }
}

// Raised when the copy is cleared, so an answer still on its way cannot put the old member's data back.
let generation = 0;

// The Cache API exists only in secure contexts (https and localhost); elsewhere nothing is kept.
const available = (): boolean => typeof caches !== 'undefined';
const keyOf = (path: string): string => `/api/v1${path}`;

// Purge expired entries even when the member never revisits their original pages.
export async function pruneSaved() {
  if (!available()) return;
  try {
    await caches.delete(OLD_CACHE);
    const cache = await caches.open(CACHE);
    const cutoff = Date.now() - SAVED_MAX_AGE_MS;
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      if (response && !(Number(response.headers.get('x-saved-at')) > cutoff)) await cache.delete(request);
    }
  } catch {
    // Offline storage is optional in private browsing.
  }
}

export async function readSaved<T>(path: string): Promise<{ body: T; at: number } | null> {
  if (!available() || !isOfflineReadable(path)) return null;
  try {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(keyOf(path));
    if (!hit || hit.headers.get('x-device') !== owner) return null;
    const at = Number(hit.headers.get('x-saved-at'));
    if (!(at > 0 && Date.now() - at < SAVED_MAX_AGE_MS)) {
      await cache.delete(keyOf(path));
      return null;
    }
    return { body: (await hit.json()) as T, at };
  } catch {
    return null;
  }
}

async function save(path: string, body: unknown, startedIn: number): Promise<void> {
  if (!available() || !isOfflineReadable(path) || body === undefined || startedIn !== generation) return;
  try {
    const cache = await caches.open(CACHE);
    if (startedIn !== generation) return;
    await cache.put(keyOf(path), new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'x-saved-at': String(Date.now()), 'x-device': owner } }));
  } catch {
    // Storage full or blocked: the app still works, only without the offline copy.
  }
}

export async function clearSaved(): Promise<void> {
  generation += 1;
  stale.clear();
  set({ offline: connection.offline, savedAt: null });
  if (!available()) return;
  try {
    await Promise.all([caches.delete(CACHE), caches.delete(OLD_CACHE)]);
  } catch {
    // Blocked storage: nothing could have been kept either.
  }
}

/** A read that keeps what it gets and falls back to it when the server is unreachable or very slow. */
export async function readThrough<T>(path: string, load: () => Promise<T>, slowAfterMs = SLOW_AFTER_MS): Promise<T> {
  if (!isOfflineReadable(path)) return trackConnection(load);
  const startedIn = generation;
  const saved = await readSaved<T>(path);
  if (startedIn !== generation) throw new Error('Session changed');
  let gaveUp = false;
  const network = load().then(
    async (body) => {
      await save(path, body, startedIn);
      // A late answer is kept for next time but says nothing new about what is on the screen.
      if (!gaveUp && startedIn === generation) fresh(path);
      return body;
    },
    (err: unknown) => {
      if (!isServerTrouble(err) && statusOf(err) !== null && !connection.savedAt) markOnline();
      throw err;
    },
  );
  if (!saved) {
    return network.catch((err: unknown) => {
      if (isUnreachable(err)) markOffline();
      throw err;
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      if (startedIn !== generation) return;
      gaveUp = true;
      showSaved(path, saved.at);
      resolve(saved.body);
    }, slowAfterMs);
  });
  try {
    return await Promise.race([network, slow]);
  } catch (err) {
    if (startedIn !== generation || !isServerTrouble(err)) throw err;
    showSaved(path, saved.at);
    return saved.body;
  } finally {
    clearTimeout(timer);
    // If the kept copy won the race, a later failure has nobody left to tell.
    network.catch(() => undefined);
  }
}
