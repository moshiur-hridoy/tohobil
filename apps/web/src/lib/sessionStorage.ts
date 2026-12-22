import { registerPlugin } from '@capacitor/core';
import { isAndroidApp } from './android';

const native = registerPlugin<{
  loadValues(): Promise<{ values: Record<string, string> }>;
  saveValue(input: { key: string; value: string | null }): Promise<void>;
}>('BarakahSession');
let values: Record<string, string> = {};

export async function loadAndroidSessionStorage(): Promise<void> {
  if (isAndroidApp()) values = (await native.loadValues()).values;
}

export function readSessionValue(key: string): string | null {
  if (isAndroidApp()) return values[key] ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSessionValue(key: string, value: string | null): Promise<void> | void {
  if (isAndroidApp()) {
    if (value === null) delete values[key];
    else values[key] = value;
    return native
      .saveValue({ key, value })
      .catch((error: unknown) => console.error('Android session storage write failed', error));
  }
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode may deny the PWA persistent storage.
  }
}
