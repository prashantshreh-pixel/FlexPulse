import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.flexpulse.workouttracker',
  appName: 'FlexPulse',
  webDir: 'dist',
  backgroundColor: '#f8f7f4',
  android: {
    allowMixedContent: true,
    backgroundColor: '#f8f7f4',
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'disable',
    },
    StatusBar: {
      overlaysWebView: true,
      backgroundColor: '#f8f7f4',
      style: 'LIGHT',
    },
  },
};

export default config;
