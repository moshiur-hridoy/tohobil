package app.barakah.fund;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "BarakahSession")
public class SessionStoragePlugin extends Plugin {
    private static final String KEY_ALIAS = "barakah-session-v1";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private static final List<String> KEYS = Arrays.asList(
        "barakah.device_id", "barakah.install_id", "barakah.refresh_token",
        "barakah.member_ref", "barakah.accounts", "barakah.nativeAppLock"
    );

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(KEY_ALIAS, Context.MODE_PRIVATE);
    }

    private SecretKey encryptionKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.getKey(KEY_ALIAS, null) instanceof SecretKey key) return key;

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
            KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    @PluginMethod
    public synchronized void loadValues(PluginCall call) {
        try {
            JSObject values = new JSObject();
            for (String name : KEYS) {
                String entry = preferences().getString(name, null);
                if (entry == null) continue;
                byte[] packet = Base64.decode(entry, Base64.NO_WRAP);
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.DECRYPT_MODE, encryptionKey(), new GCMParameterSpec(128, packet, 0, IV_BYTES));
                cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
                values.put(name, new String(cipher.doFinal(packet, IV_BYTES, packet.length - IV_BYTES), StandardCharsets.UTF_8));
            }
            JSObject result = new JSObject();
            result.put("values", values);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not read Android session storage", error);
        }
    }

    @PluginMethod
    public synchronized void saveValue(PluginCall call) {
        String name = call.getString("key");
        if (name == null || !KEYS.contains(name)) {
            call.reject("Unknown session storage key");
            return;
        }
        try {
            SharedPreferences.Editor edit = preferences().edit();
            String value = call.getString("value");
            if (value == null) {
                edit.remove(name);
            } else {
                Cipher cipher = Cipher.getInstance(TRANSFORMATION);
                cipher.init(Cipher.ENCRYPT_MODE, encryptionKey());
                cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
                byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
                byte[] packet = Arrays.copyOf(cipher.getIV(), IV_BYTES + encrypted.length);
                System.arraycopy(encrypted, 0, packet, IV_BYTES, encrypted.length);
                edit.putString(name, Base64.encodeToString(packet, Base64.NO_WRAP));
            }
            if (!edit.commit()) {
                call.reject("Could not save Android session storage");
                return;
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not save Android session storage", error);
        }
    }
}
