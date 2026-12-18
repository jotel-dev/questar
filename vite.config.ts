import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  define: {
    global: 'globalThis',
  },
  resolve: {
    alias: {
      buffer: 'buffer/',
    },
  },
  optimizeDeps: {
    include: [
      'buffer',
      '@stellar/freighter-api',
      '@lobstrco/signer-extension-api',
      '@creit.tech/stellar-wallets-kit',
      '@creit.tech/stellar-wallets-kit/modules/varial',
      '@creit.tech/stellar-wallets-kit/modules/xbull',
      '@creit.tech/stellar-wallets-kit/modules/lobstr',
      '@creit.tech/stellar-wallets-kit/modules/hana',
      '@creit.tech/stellar-wallets-kit/modules/klever',
    ],
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
