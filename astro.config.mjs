import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';

export default defineConfig({
  site: 'https://gpubreakeven.pages.dev',
  output: 'static',
  trailingSlash: 'never',
  integrations: [preact()],
  build: {
    format: 'directory',
  },
});
