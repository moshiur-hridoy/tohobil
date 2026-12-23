# Android release

Members can use the PWA or the earlier PWABuilder APK while the Capacitor build is being set up. The earlier APK (package `space.moshiur.app.twa`) remains available at its existing GitHub link. The Capacitor package is `app.barakah.fund`, so Android installs it separately.

The Android shell opens the same HTTPS site as the PWA, as specified in Doc.md section 8. The WebView loads the current React UI when it starts, and only the browser registers the PWA service worker. Members already using the app finish the current session with the loaded UI. Capacitor documents remote `server.url` as a development setting. This build uses it for the self-distributed app with a fixed trusted origin and no external-navigation allowlist. Review that choice before using an app store.

## One-time setup

1. Install JDK 21, Android SDK Platform 36 and Build Tools 35.0.0. Set `JAVA_HOME` and `ANDROID_HOME`.
2. In [Firebase Console](https://console.firebase.google.com/), open or create the project owned by the fund. Go to **Project settings → General → Your apps → Add app → Android**. Enter `app.barakah.fund` and download `google-services.json`. Keep the file outside the repository and set `ANDROID_FIREBASE_CONFIG` to its path for the build. The release script copies it into the ignored Android app directory.
3. For **server-side delivery**, go to **Project settings → Service accounts → Generate new private key** in the same Firebase project. Treat this second JSON file as a server secret. For the default ZimaOS setup, install it using the steps below. On another deployment, mount it read-only and set `FCM_SERVICE_ACCOUNT_JSON_PATH` to its path inside the API container. Never include the service-account file in an APK or publish it.
4. Make a release keystore once if this package has never been signed for members. Back up the keystore and passwords as described in [RECOVERY-KIT.md](RECOVERY-KIT.md). Give the key and keystore the same password if using the command below with the default PKCS12 format.

```sh
keytool -genkeypair -keystore "$HOME/barakah-release.jks" -alias barakah-release -keyalg RSA -keysize 4096 -validity 36500
```

## Build

Set the signing passwords in the environment using the password manager or shell prompts. Both password variables are required.

On the owner’s Mac, the first Capacitor release key is in the ignored `private/android-release/barakah-release.jks` file. Its password is in the login Keychain as `Barakah Fund Android release signing` (service `app.barakah.fund.android-signing`). To use that key for another release from this checkout, run:

```sh
export ANDROID_KEYSTORE_PATH="$PWD/private/android-release/barakah-release.jks"
export ANDROID_KEYSTORE_PASSWORD="$(security find-generic-password -w -s app.barakah.fund.android-signing -a "$USER")"
export ANDROID_KEY_PASSWORD="$ANDROID_KEYSTORE_PASSWORD"
```

```sh
export ANDROID_KEYSTORE_PATH="${ANDROID_KEYSTORE_PATH:-$HOME/barakah-release.jks}"
export ANDROID_KEY_ALIAS=barakah-release
export ANDROID_FIREBASE_CONFIG="$HOME/Downloads/google-services.json"
export ANDROID_VERSION_CODE=1
export CAPACITOR_SERVER_URL=https://app.moshiur.space
pnpm android:release
```

The APK is written to `apps/web/android/app/build/outputs/apk/release/app-release.apk`. The AAB is under `apps/web/android/app/build/outputs/bundle/release/`. Increase `ANDROID_VERSION_CODE` for each new binary. Keep the same app ID and release keystore for subsequent APKs so members can install them over the previous version.

## Publish to signed-in members

Both production Compose files mount `/DATA/AppData/barakah/android` on the server as `/run/barakah-android` in the API container, read-only. Use `ANDROID_RELEASE_DIR` in Portainer if that directory lives elsewhere. Keep the directory outside publicly shared folders.

Transfer the signed APK and server credential to a private location on ZimaOS. In the server terminal, run these commands from the directory holding those two files, with the Firebase server JSON named `service-account.json` and the signed APK named `barakah.apk`. The production API runs as UID 1000.

```sh
sudo install -d -o 1000 -g 1000 -m 0700 /DATA/AppData/barakah/android
sudo install -o 1000 -g 1000 -m 0600 service-account.json /DATA/AppData/barakah/android/service-account.json.new
sudo mv /DATA/AppData/barakah/android/service-account.json.new /DATA/AppData/barakah/android/service-account.json
sudo install -o 1000 -g 1000 -m 0644 barakah.apk /DATA/AppData/barakah/android/barakah.apk.new
sudo mv /DATA/AppData/barakah/android/barakah.apk.new /DATA/AppData/barakah/android/barakah.apk
```

Apply the updated [Portainer stack](../infra/docker-compose.portainer.yml) with the release tag containing the Android changes. If the stack already overrides `FCM_SERVICE_ACCOUNT_JSON_PATH`, set it to `/run/barakah-android/service-account.json` when using this mount. Recreate the API container after replacing the Firebase credential so it starts with the new key. If scheduled jobs are off, set `SEND_NOTIFICATIONS=on` to deliver queued notices.

The **Download Android app** row appears in the authenticated member menu once the APK is present. The API checks the session on every download. For a deployment without these Compose files, point `ANDROID_APK_PATH` to a readable APK outside the static web directory.

The member downloads the APK in their Android browser, opens it and follows Android's install prompt. Future web deploys supply the new UI on the next full app launch. A native change still requires a signed APK release.

The Android app lock uses the system biometric prompt. On Android 11 and later it also accepts the device's screen lock. Members first sign in with their member ID and PIN, then enable the lock from the menu. The phone verifies the user when enabling the lock, on a fresh launch, and after the app has been in the background for at least a minute. The web release and an APK with the native app lock plugin must both be available for the switch to work in Android.

## Check before sharing

- Confirm a signed-out request to `/api/v1/app/android/download` returns 401. Sign in to a staging or local account and download through the member menu.
- Install the signed APK on a test Android phone with Google Play services. Sign in, then switch on phone notifications in the menu and accept the Android permission prompt.
- Send a test notice using a staging Firebase project and server. Check foreground and background delivery, then tap the notification and check that the inbox opens and the notice is marked read.
- Stage a visible web-only change and open the app again to confirm it displays the new UI with the same APK.
