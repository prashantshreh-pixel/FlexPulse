import { registerPlugin } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isNativeApp } from './api';

interface SystemThemePluginInterface {
  setTheme(options: { dark: boolean }): Promise<void>;
}

export interface BiometricAvailability {
  available: boolean;
  biometricAvailable: boolean;
  enabled: boolean;
  hasSavedSession: boolean;
  savedUsername: string;
}

export interface BiometricAuthResult {
  authenticated: boolean;
  token?: string;
  username?: string;
  error?: string;
}

interface BiometricAuthPluginInterface {
  isAvailable(): Promise<BiometricAvailability>;
  saveSession(options: { token: string; username: string; enabled: boolean }): Promise<{ saved: boolean }>;
  setEnabled(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  clearSession(): Promise<{ cleared: boolean }>;
  authenticate(options: {
    title?: string;
    subtitle?: string;
    returnSession?: boolean;
  }): Promise<BiometricAuthResult>;
}

const SystemTheme = registerPlugin<SystemThemePluginInterface>('SystemTheme');
const BiometricAuth = registerPlugin<BiometricAuthPluginInterface>('BiometricAuth');

export async function syncNativeSystemTheme(isDark: boolean): Promise<void> {
  const color = isDark ? '#121212' : '#f8f7f4';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', color);
  }

  if (!isNativeApp()) return;

  try {
    await SystemTheme.setTheme({ dark: isDark });
  } catch {
    // Fallback to Capacitor StatusBar plugin if custom plugin unavailable
  }

  try {
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color });
  } catch {
    // Ignore unsupported status bar APIs
  }
}

export async function getBiometricStatus(): Promise<BiometricAvailability> {
  if (!isNativeApp()) {
    return {
      available: false,
      biometricAvailable: false,
      enabled: false,
      hasSavedSession: false,
      savedUsername: '',
    };
  }
  try {
    return await BiometricAuth.isAvailable();
  } catch {
    return {
      available: false,
      biometricAvailable: false,
      enabled: false,
      hasSavedSession: false,
      savedUsername: '',
    };
  }
}

export async function saveBiometricSession(
  token: string,
  username: string,
  enabled = true
): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await BiometricAuth.saveSession({ token, username, enabled });
  } catch {
    // Ignore vault error
  }
}

export async function setBiometricLockEnabled(enabled: boolean): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await BiometricAuth.setEnabled({ enabled });
  } catch {
    // Ignore vault error
  }
}

export async function clearBiometricSession(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await BiometricAuth.clearSession();
  } catch {
    // Ignore vault error
  }
}

export async function authenticateWithBiometrics(options?: {
  title?: string;
  subtitle?: string;
  returnSession?: boolean;
}): Promise<BiometricAuthResult> {
  if (!isNativeApp()) {
    return { authenticated: false, error: 'Biometric login is available on Android devices.' };
  }
  try {
    return await BiometricAuth.authenticate({
      title: options?.title || 'Unlock FlexPulse',
      subtitle: options?.subtitle || 'Use your fingerprint or face to continue',
      returnSession: Boolean(options?.returnSession),
    });
  } catch (err) {
    return {
      authenticated: false,
      error: err instanceof Error ? err.message : 'Authentication cancelled.',
    };
  }
}
