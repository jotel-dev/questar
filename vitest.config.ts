import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    server: {
      deps: {
        inline: [
          '@creit.tech/stellar-wallets-kit',
          '@stellar/freighter-api',
          '@lobstrco/signer-extension-api',
        ],
      },
    },
  },
});
