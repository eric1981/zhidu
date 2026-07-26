import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.zhidu.reader',
  appName: '纸读',
  webDir: 'out',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1000,
    },
    CapacitorHttp: {
      enabled: true,
    },
  },
};

export default config;
