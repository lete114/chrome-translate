import type { BilingualStyle } from './config'

const BASE_STYLE = `
@keyframes ct-page-spin {
  to { transform: rotate(360deg); }
}
@keyframes ct-page-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.ct-bilingual-paragraph {
  animation: ct-page-fade-in 180ms cubic-bezier(0.2, 0, 0, 1);
}

.ct-bilingual-loading {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.85em;
  height: 0.85em;
  margin: 0 8px;
  vertical-align: middle;
  pointer-events: none;
}

.ct-bilingual-loading::before {
  content: "";
  display: block;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  border: 2px solid color-mix(in srgb, currentColor 18%, transparent);
  border-top-color: #00c4b6;
  border-radius: 50%;
  animation: ct-page-spin 0.9s linear infinite;
}
`.trim()

const PRESET_STYLES: Record<Exclude<BilingualStyle, 'custom'>, string> = {
  accent: `
.ct-bilingual-paragraph {
  margin: 6px 0 0;
  padding-left: 12px;
  border-left: 2px solid #00c4b6;
  border-radius: 0;
  background: transparent;
  font-size: 15px;
  line-height: 1.65;
  color: #59636e;
}

@media (prefers-color-scheme: dark) {
  .ct-bilingual-paragraph {
    color: #8b949e;
  }
}
`.trim(),
  plain: `
.ct-bilingual-paragraph {
  margin: 4px 0 0;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  font-size: 15px;
  line-height: 1.65;
  color: #6b7280;
}

@media (prefers-color-scheme: dark) {
  .ct-bilingual-paragraph {
    color: #9aa3ad;
  }
}
`.trim(),
  card: `
.ct-bilingual-paragraph {
  margin: 6px 0 0;
  padding: 8px 10px;
  border: none;
  border-radius: 6px;
  background: #f2f4f6;
  font-size: 14px;
  line-height: 1.6;
  color: #4b525a;
}

@media (prefers-color-scheme: dark) {
  .ct-bilingual-paragraph {
    background: #1f2328;
    color: #b3bac2;
  }
}
`.trim(),
  divider: `
.ct-bilingual-paragraph {
  margin: 6px 0 0;
  padding: 6px 0 0;
  border: none;
  border-top: 1px dashed #cfd4dc;
  border-radius: 0;
  background: transparent;
  font-size: 15px;
  line-height: 1.65;
  color: #59636e;
}

@media (prefers-color-scheme: dark) {
  .ct-bilingual-paragraph {
    border-top-color: #3a4047;
    color: #8b949e;
  }
}
`.trim(),
}

const INLINE_RESET_STYLE = `
font.ct-bilingual-paragraph {
  display: inline;
  margin: 0;
  padding: 0;
  border: none;
  border-top: none;
  border-left: none;
  border-radius: 0;
  background: transparent;
  font-size: inherit;
  line-height: inherit;
  color: inherit;
}
`.trim()

const REDUCED_MOTION_STYLE = `
@media (prefers-reduced-motion: reduce) {
  .ct-bilingual-paragraph {
    animation: none;
  }
  .ct-bilingual-loading::before {
    animation-duration: 2s;
  }
}
`.trim()

function scopeCustomCss(customCss: string): string {
  const trimmed = customCss.trim()
  if (!trimmed || /[{}]/.test(trimmed)) {
    return ''
  }
  return `.ct-bilingual-paragraph {\n${trimmed}\n}`
}

export function getPageStyleText(style: BilingualStyle = 'accent', customCss = ''): string {
  const preset = style === 'custom' ? 'accent' : style
  const custom = style === 'custom' ? scopeCustomCss(customCss) : ''
  return [
    BASE_STYLE,
    PRESET_STYLES[preset],
    custom,
    INLINE_RESET_STYLE,
    REDUCED_MOTION_STYLE,
  ].filter(Boolean).join('\n\n')
}

export const PAGE_STYLE_TEXT = getPageStyleText()
