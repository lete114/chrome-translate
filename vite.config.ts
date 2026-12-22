import { defineConfig } from 'vite'
import monkey from 'vite-plugin-monkey'
import pkg from './package.json'

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    monkey({
      entry: 'src/main.ts',
      userscript: {
        icon: 'https://github.com/lete114/chrome-translate/blob/main/src/assets/logo.svg?raw=true',
        namespace: 'lete114/chrome-translate',
        match: ['*://*/*'],
        connect: ['*'],
        updateURL: 'https://github.com/lete114/chrome-translate/releases/latest/download/chrome-translate.meta.js',
        downloadURL: 'https://github.com/lete114/chrome-translate/releases/latest/download/chrome-translate.user.js',
      },
      build: {
        metaFileName: true,
      },
    }),
  ],
})
