import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // Placeholder bundle ID — replace with the real App Store ID before release.
  appId: 'com.example.glp1companion',
  // Placeholder name matching the current UI copy — replace before release.
  appName: 'GLP-1 companion',
  webDir: 'dist-launch',
  ios: {
    contentInset: 'never',
  },
};

export default config;
