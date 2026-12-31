import { defineConfig } from '@playwright/test';

const production = process.env.E2E_PRODUCTION === '1';
const productionPort = 4198;

export default defineConfig({
  testDir: 'e2e',
  testMatch: production ? '**/*.production.spec.ts' : undefined,
  testIgnore: production ? undefined : '**/*.production.spec.ts',
  timeout: 60000,
  workers: process.env.CI ? 1 : 4,
  use: {
    baseURL: production ? `http://localhost:${productionPort}` : 'http://localhost:5173',
    headless: true,
  },
  webServer: production
    ? {
        command: 'pnpm start',
        port: productionPort,
        reuseExistingServer: false,
        env: { PORT: String(productionPort), NODE_ENV: 'production' },
      }
    : [
        {
          command: 'pnpm exec tsx server/src/index.ts',
          port: 3001,
          reuseExistingServer: !process.env.CI,
          env: {
            E2E_TESTS: '1',
            WEREWOLVES_ADMIN_TOKEN: process.env.WEREWOLVES_ADMIN_TOKEN ?? 'e2e-admin-token',
          },
        },
        {
          command: 'pnpm -C ui-vue dev',
          port: 5173,
          reuseExistingServer: !process.env.CI,
          env: {
            E2E_TESTS: '1',
          },
        },
      ],
});
