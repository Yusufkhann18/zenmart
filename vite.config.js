import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, normalizePath } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.data/**', '**/lib/**', '**/server.mjs',
        ...(process.env.ZENMART_DATA_FILE ? [normalizePath(resolve(process.env.ZENMART_DATA_FILE))] : []),
        ...(process.env.ZENMART_PRODUCT_UPLOAD_DIR ? [normalizePath(resolve(process.env.ZENMART_PRODUCT_UPLOAD_DIR)) + '/**'] : [])],
    },
  },
});
