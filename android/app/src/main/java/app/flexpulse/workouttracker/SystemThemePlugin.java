package app.flexpulse.workouttracker;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SystemTheme")
public class SystemThemePlugin extends Plugin {
    private static final String PREFS_NAME = "flexpulse_prefs";
    private static final String KEY_DARK_MODE = "is_dark_mode";
    public static final int COLOR_DARK_BG = 0xFF121212;
    public static final int COLOR_LIGHT_BG = 0xFFF8F7F4;

    public static boolean isSavedDarkMode(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_DARK_MODE, false);
    }

    @SuppressWarnings("deprecation")
    public static void applyThemeToActivity(Activity activity, boolean isDark) {
        if (activity == null) return;
        int bgColor = isDark ? COLOR_DARK_BG : COLOR_LIGHT_BG;
        Window window = activity.getWindow();
        if (window == null) return;

        View decorView = window.getDecorView();
        decorView.setBackgroundColor(bgColor);

        View contentView = activity.findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(bgColor);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
            window.setStatusBarContrastEnforced(false);
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            window.setStatusBarColor(bgColor);
            window.setNavigationBarColor(bgColor);
        }

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isDark);
            controller.setAppearanceLightNavigationBars(!isDark);
        }
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        boolean isDark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_DARK_MODE, isDark).apply();

        getActivity().runOnUiThread(() -> {
            applyThemeToActivity(getActivity(), isDark);
            call.resolve();
        });
    }
}
