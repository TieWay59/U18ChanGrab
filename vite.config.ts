import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        name: 'Image Original Downloader Pro',
        namespace: 'https://tampermonkey.net/',
        version: '0.7.0',
        description: 'Image downloader with zip.js streaming backend',
        match: ['https://u18chan.com/board/*'],
        grant: ['GM_addStyle', 'GM_xmlhttpRequest', 'GM_getResourceText'],
        connect: ['u18chan.com', '*.u18chan.com'],
      },
    }),
  ],
});
