# Chrome Translate

An immersive bilingual translation Chrome extension/userscript powered by Chrome's **Translator API** and **Language Detector API** (Chrome 138+), with an optional OpenAI-compatible API provider.

It adds a floating translate button to every webpage. Click it to translate visible text in batches into a bilingual reading view; click again to restore the original page.

> Text extraction logic in `src/core/textExtractor.ts` is adapted from [sxueck/open-translate — `src/core/textExtractor.js`](https://github.com/sxueck/open-translate/blob/925aa5ec14416cde8c6ffa98aab3ecfc33b04e81/src/core/textExtractor.js), with further modifications for this project.

## 🛠️ Installation

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Install the latest release: [lete114/chrome-translate/chrome-translate.user.js](https://github.com/lete114/chrome-translate/releases/latest/download/chrome-translate.user.js)
3. Requires Chrome 138 or later. Updates are checked automatically via the latest GitHub Release.

## 📸 Screenshot

![Chrome Translate settings dialog in dark Chinese and light English themes](assets/settings.png)

## ✨ Features

### Bilingual page translation

- Keeps the original text and appends translations inline
- Supports plain text and HTML translation modes
- Display as **Bilingual** (original + translation) or **Replace** (translation only)
- Selectable bilingual translation styles:
  - Accent line (default)
  - Plain
  - Card
  - Divider
  - Custom CSS declarations (scoped automatically to translated paragraphs)

### Translation providers

- **Chrome Built-in AI**
  - Uses the on-device Translator API
  - Language detection uses the Language Detector API first, with fallback to page language metadata
- **OpenAI API-compatible endpoint**
  - Supports OpenAI Chat Completions style APIs
  - Works with OpenAI and other OpenAI-compatible services
  - Configurable API Key, Base URL, model, prompt, temperature and max tokens
  - Provider configuration is available in **Settings → Translate → Provider**

### Language pack management

- Local translation models are managed through **Settings → Downloads**
- Displays the language packs required by the current translation pair
- Lists supported non-English language packs with search and status filters:
  - All
  - Downloaded
  - Not downloaded
- Supports pre-downloading language packs before translating
- Shows per-pack progress, ready state, failure state and retry
- Supports downloading the language detector model in advance
- Non-English language pairs are translated via English, so both non-English language packs may be required
- Language pack availability, progress and errors are surfaced on the floating button and in downloads
- Chrome manages model files internally; the page cannot cancel, list, delete or uninstall installed packs through the web API

### Selection translation

- Enable or disable in **Settings → Translate → Selection Translate**
- Select text (up to 2000 characters) and a translate button appears near the cursor after 500 ms
- The selection button uses the same visual style as the floating translate button
- Opens a popover near the button with:
  - Loading state
  - Provider/source/target info
  - Cache hit state
  - Error message and retry
  - Copy translation
  - Close button

### Floating controls

- Floating button can be dragged and snaps to the left or right edge
- Hovering expands a vertical capsule with the settings button
- States: ready, translating, translated, downloading and disabled
- While downloading, clicking the floating button or settings icon opens **Settings → Downloads**

### Cache and logs

- LFU translation cache shared across selection and page translation
- Cache management:
  - Search
  - Sort by frequency or recent
  - Edit translation
  - Delete entry
  - Clear all
- Runtime logs:
  - Filter by level: All / Info / Warn / Error
  - Refresh and clear

### Themes and interface language

- Appearance: **Auto / Light / Dark**
- Interface language: **Auto (Browser) / English / Simplified Chinese**
- Language names are localized according to the interface language

### Settings dialog

The settings dialog contains five tabs:

1. **Translate** — language pair, translation mode, display mode, bilingual style, selection translate, batch size, provider/OpenAI settings
2. **General** — appearance, interface language, reset settings
3. **Downloads** — required language packs, language pack list, detector model, filters and pre-download
4. **Cache** — search, sort, edit, delete and clear cache entries
5. **Logs** — filter, refresh and clear logs

## 🚀 How It Works

1. A floating button is injected into every supported webpage.
2. Click the button to start translating the page.
3. Text is extracted from visible page nodes and grouped into paragraphs.
4. Source language is resolved:
   - Fixed source language from settings, or
   - `Auto` → Language Detector API first, with page metadata fallback
5. Required Chrome language packs are checked/downloaded, or the configured OpenAI-compatible provider is used.
6. Paragraphs are translated in batches and cached.
7. Translations are inserted inline according to the selected bilingual style.
8. Click the button again to remove inserted translations and restore the original page.

## 📌 Notes and limitations

- Requires Chrome 138 or later for the Translator API and Language Detector API.
- Chrome's on-device language packs are downloaded and managed by Chrome.
- The Translator API does not expose an API to cancel an in-progress download, list installed packs, delete/uninstall packs, or bypass origin privacy rules for availability status.
- Chrome's translation language packs are English-centric: non-English ↔ English uses one pack, while non-English ↔ non-English uses two packs and pivots through English.
- OpenAI-compatible provider sends selected/translated text to the configured API endpoint; do not use it on sensitive pages unless you trust that endpoint.
- There is no onboarding dialog; language packs can be pre-downloaded from **Settings → Downloads**.

## 🧑‍💻 Development

```bash
pnpm install
pnpm dev
pnpm build
pnpm lint
pnpm test
```

- `pnpm build` builds the userscript to `dist/chrome-translate.user.js`.
- `pnpm test` runs the Vitest browser test suite using Chrome via Playwright.

## 🙏 Acknowledgements

- Text extraction reference: [sxueck/open-translate — `src/core/textExtractor.js`](https://github.com/sxueck/open-translate/blob/925aa5ec14416cde8c6ffa98aab3ecfc33b04e81/src/core/textExtractor.js)

## 📖 Related Documentation

- [Chrome Translator API](https://developer.chrome.com/docs/ai/translator-api)
- [Chrome Language Detector API](https://developer.chrome.com/docs/ai/language-detection)
- [Chrome Built-in AI overview](https://developer.chrome.com/docs/ai/built-in)
