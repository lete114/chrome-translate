import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      $: '/test/mocks/gm.ts',
    },
  },
  define: {
    __APP_VERSION__: JSON.stringify('0.0.4'),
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
