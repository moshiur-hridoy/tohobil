// Builds the signed APK and AAB for the live Barakah Fund website.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const androidDir = resolve(webDir, 'android');
const required = [
  'ANDROID_KEYSTORE_PATH',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
  'ANDROID_VERSION_CODE',
  'CAPACITOR_SERVER_URL',
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

const missing = required.filter((name) => !process.env[name]);
if (missing.length) fail(`Missing environment variables: ${missing.join(', ')}`);

let origin;
try {
  origin = new URL(process.env.CAPACITOR_SERVER_URL);
} catch {
  fail('CAPACITOR_SERVER_URL must be an HTTPS origin.');
}
if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) {
  fail(
    'CAPACITOR_SERVER_URL must be an HTTPS origin with no path, credentials, query or fragment.',
  );
}
const versionCode = Number(process.env.ANDROID_VERSION_CODE);
if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000) {
  fail('ANDROID_VERSION_CODE must be a positive integer and increase for every APK release.');
}
const keystore = resolve(process.env.ANDROID_KEYSTORE_PATH);
if (!existsSync(keystore)) fail('The Android release keystore does not exist.');

const firebaseTarget = resolve(androidDir, 'app', 'google-services.json');
const firebaseSource = resolve(process.env.ANDROID_FIREBASE_CONFIG || firebaseTarget);
try {
  const config = JSON.parse(readFileSync(firebaseSource, 'utf8'));
  if (
    !config.client?.some(
      (client) => client.client_info?.android_client_info?.package_name === 'app.barakah.fund',
    )
  ) {
    fail('google-services.json must contain the Firebase Android app app.barakah.fund.');
  }
} catch {
  fail('Set ANDROID_FIREBASE_CONFIG to the downloaded google-services.json file.');
}
if (firebaseSource !== firebaseTarget) {
  copyFileSync(firebaseSource, firebaseTarget);
  chmodSync(firebaseTarget, 0o600);
}

const { version } = JSON.parse(readFileSync(resolve(webDir, 'package.json'), 'utf8'));
const env = {
  ...process.env,
  ANDROID_KEYSTORE_PATH: keystore,
  ANDROID_VERSION_NAME: version,
  CAPACITOR_SERVER_URL: origin.origin,
  VITE_DEMO: '',
};

function run(command, args, cwd = webDir) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', env });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('pnpm', ['build']);
run('pnpm', ['exec', 'cap', 'sync', 'android']);
const gradle = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
run(gradle, ['assembleRelease', 'bundleRelease'], androidDir);

console.log('Release APK: apps/web/android/app/build/outputs/apk/release/app-release.apk');
