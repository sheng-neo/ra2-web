import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Placeholder bundle ID — replace with the real App Store ID before release.
  appId: 'com.example.glp1companion',
  appName: 'PlainDose',
  webDir: 'dist-launch',
  ios: {
    contentInset: 'never',
  },
};

export default config;
