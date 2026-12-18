import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import pkg from './package.json'

export default defineConfig({
  resolve: {
    alias: {
      $: '/test/mocks/gm.ts',
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: { channel: 'chrome' },
      }),
      instances: [
        {
          browser: 'chromium',
          viewport: { width: 900, height: 640 },
        },
      ],
    },
  },
})
