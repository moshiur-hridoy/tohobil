package app.barakah.fund;

import android.os.Build;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import static androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG;
import static androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL;

@CapacitorPlugin(name = "BarakahAppLock")
public class AppLockPlugin extends Plugin {
    private PluginCall pending;

    private static int allowedAuthenticators() {
        // Android 10 and older use biometrics here. The app's PIN sign-in remains available.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ? BIOMETRIC_STRONG | DEVICE_CREDENTIAL
            : BIOMETRIC_STRONG;
    }

    private boolean canAuthenticate() {
        int result = BiometricManager.from(getContext()).canAuthenticate(allowedAuthenticators());
        return result == BiometricManager.BIOMETRIC_SUCCESS
            || result == BiometricManager.BIOMETRIC_STATUS_UNKNOWN;
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", canAuthenticate());
        call.resolve(result);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String title = call.getString("title", "").trim();
        String cancel = call.getString("cancel", "").trim();
        if (title.isEmpty() || cancel.isEmpty()) {
            call.reject("The app lock prompt requires a title and cancel label");
            return;
        }

        getActivity().runOnUiThread(() -> {
            if (pending != null || !canAuthenticate()) {
                resolveAuthentication(call, false);
                return;
            }
            pending = call;
            try {
                BiometricPrompt.PromptInfo.Builder info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(title)
                    .setAllowedAuthenticators(allowedAuthenticators());
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                    info.setNegativeButtonText(cancel);
                }
                BiometricPrompt prompt = new BiometricPrompt(
                    getActivity(),
                    ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            finish(call, true);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence message) {
                            finish(call, false);
                        }
                    }
                );
                prompt.authenticate(info.build());
            } catch (RuntimeException error) {
                finish(call, false);
            }
        });
    }

    private void finish(PluginCall call, boolean verified) {
        if (pending != call) return;
        pending = null;
        resolveAuthentication(call, verified);
    }

    private static void resolveAuthentication(PluginCall call, boolean verified) {
        JSObject result = new JSObject();
        result.put("verified", verified);
        call.resolve(result);
    }
}
