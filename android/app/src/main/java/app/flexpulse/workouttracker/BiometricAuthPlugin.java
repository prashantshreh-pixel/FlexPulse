package app.flexpulse.workouttracker;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.Executor;

@CapacitorPlugin(name = "BiometricAuth")
public class BiometricAuthPlugin extends Plugin {
    private static final String VAULT_PREFS = "flexpulse_biometric_vault";
    private static final String KEY_ENABLED = "biometric_enabled";
    private static final String KEY_TOKEN = "saved_token";
    private static final String KEY_USERNAME = "saved_username";

    private int getAllowedAuthenticators() {
        return BiometricManager.Authenticators.BIOMETRIC_STRONG
            | BiometricManager.Authenticators.BIOMETRIC_WEAK
            | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        BiometricManager manager = BiometricManager.from(getContext());
        int bioStatus = manager.canAuthenticate(
            BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.BIOMETRIC_WEAK
        );
        int anyStatus = manager.canAuthenticate(getAllowedAuthenticators());

        SharedPreferences prefs = getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(KEY_ENABLED, false);
        boolean hasSavedSession = !prefs.getString(KEY_TOKEN, "").isEmpty();

        JSObject result = new JSObject();
        result.put("biometricAvailable", bioStatus == BiometricManager.BIOMETRIC_SUCCESS);
        result.put("available", anyStatus == BiometricManager.BIOMETRIC_SUCCESS);
        result.put("enabled", enabled);
        result.put("hasSavedSession", hasSavedSession);
        result.put("savedUsername", prefs.getString(KEY_USERNAME, ""));
        call.resolve(result);
    }

    @PluginMethod
    public void saveSession(PluginCall call) {
        String token = call.getString("token", "");
        String username = call.getString("username", "");
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));

        SharedPreferences prefs = getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
        prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putString(KEY_TOKEN, token)
            .putString(KEY_USERNAME, username)
            .apply();

        JSObject result = new JSObject();
        result.put("saved", true);
        call.resolve(result);
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        SharedPreferences prefs = getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply();

        JSObject result = new JSObject();
        result.put("enabled", enabled);
        call.resolve(result);
    }

    @PluginMethod
    public void clearSession(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
        prefs.edit().clear().apply();

        JSObject result = new JSObject();
        result.put("cleared", true);
        call.resolve(result);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String title = call.getString("title", "Unlock FlexPulse");
        String subtitle = call.getString("subtitle", "Use your fingerprint or face to sign in");
        boolean returnSession = Boolean.TRUE.equals(call.getBoolean("returnSession", false));

        getActivity().runOnUiThread(() -> {
            BiometricManager manager = BiometricManager.from(getContext());
            int status = manager.canAuthenticate(getAllowedAuthenticators());
            if (status != BiometricManager.BIOMETRIC_SUCCESS) {
                JSObject err = new JSObject();
                err.put("authenticated", false);
                err.put("error", "Biometric or device lock is not set up on this phone.");
                call.resolve(err);
                return;
            }

            Executor executor = ContextCompat.getMainExecutor(getContext());
            BiometricPrompt prompt = new BiometricPrompt(
                getActivity(),
                executor,
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult authResult) {
                        super.onAuthenticationSucceeded(authResult);
                        JSObject result = new JSObject();
                        result.put("authenticated", true);
                        if (returnSession) {
                            SharedPreferences prefs = getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
                            result.put("token", prefs.getString(KEY_TOKEN, ""));
                            result.put("username", prefs.getString(KEY_USERNAME, ""));
                        }
                        call.resolve(result);
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                        super.onAuthenticationError(errorCode, errString);
                        JSObject result = new JSObject();
                        result.put("authenticated", false);
                        result.put("error", errString.toString());
                        call.resolve(result);
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        super.onAuthenticationFailed();
                    }
                }
            );

            BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle)
                .setAllowedAuthenticators(getAllowedAuthenticators())
                .build();

            prompt.authenticate(promptInfo);
        });
    }
}
