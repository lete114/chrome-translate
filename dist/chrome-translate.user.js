// ==UserScript==
// @name         chrome-translate
// @namespace    lete114/chrome-translate
// @version      0.0.5
// @author       Lete114 <me@imlete.cn>
// @license      MIT
// @icon         https://github.com/lete114/chrome-translate/blob/main/src/assets/logo.svg?raw=true
// @homepage     https://github.com/lete114/chrome-translate#readme
// @homepageURL  https://github.com/lete114/chrome-translate#readme
// @source       https://github.com/lete114/chrome-translate.git
// @supportURL   https://github.com/lete114/chrome-translate/issues
// @downloadURL  https://github.com/lete114/chrome-translate/releases/latest/download/chrome-translate.user.js
// @updateURL    https://github.com/lete114/chrome-translate/releases/latest/download/chrome-translate.meta.js
// @match        *://*/*
// @grant        GM_getValue
// @grant        GM_setClipboard
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// ==/UserScript==

(function () {
  'use strict';

  function clampPercent(value) {
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.max(0, Math.min(100, Math.round(value)));
  }
  class DownloadManager {
    constructor() {
      this.tasks = new Map();
      this.listeners = new Set();
    }
    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }
    emit() {
      for (const listener of this.listeners) {
        listener();
      }
    }
    getTasks() {
      return Array.from(this.tasks.values()).sort((a, b) => b.updatedAt - a.updatedAt).map((task) => ({ ...task }));
    }
    getTask(id) {
      const task = this.tasks.get(id);
      return task ? { ...task } : void 0;
    }
    start(id, meta) {
      const task = {
        id,
        type: meta.type,
        from: meta.from,
        to: meta.to,
        percent: 0,
        status: "downloading",
        updatedAt: Date.now()
      };
      this.tasks.set(id, task);
      this.emit();
      return {
        update: (percent) => {
          const current = this.tasks.get(id);
          if (!current || current.status !== "downloading") {
            return;
          }
          current.percent = clampPercent(percent);
          current.updatedAt = Date.now();
          this.emit();
        },
        complete: () => {
          const current = this.tasks.get(id);
          if (!current || current.status !== "downloading") {
            return;
          }
          current.percent = 100;
          current.status = "done";
          current.error = void 0;
          current.updatedAt = Date.now();
          this.emit();
        },
        fail: (error) => {
          const current = this.tasks.get(id);
          if (!current || current.status !== "downloading") {
            return;
          }
          current.status = "error";
          current.error = error;
          current.updatedAt = Date.now();
          this.emit();
        }
      };
    }
    remove(id) {
      if (this.tasks.delete(id)) {
        this.emit();
      }
    }
    clear() {
      if (this.tasks.size === 0) {
        return;
      }
      this.tasks.clear();
      this.emit();
    }
  }
  const downloadManager = new DownloadManager();
  function canonicalLanguagePair(from, to) {
    return from <= to ? [from, to] : [to, from];
  }
  function translatorTaskId(from, to) {
    const [source, target] = canonicalLanguagePair(from, to);
    return `translator:${source}:${target}`;
  }
  function requiredPackLanguages(from, to) {
    const languages = [];
    for (const language of [from, to]) {
      if (!language || language === "auto") {
        continue;
      }
      const base = language.toLowerCase().split("-")[0];
      if (base === "en" || languages.includes(language)) {
        continue;
      }
      languages.push(language);
    }
    return languages;
  }
  const DETECTOR_TASK_ID = "detector:auto";
  const LANGUAGE_PACK_CODES = [
    "zh-CN",
    "zh-TW",
    "ja",
    "ko",
    "es",
    "fr",
    "de",
    "ar",
    "bn",
    "hi",
    "it",
    "nl",
    "pl",
    "pt",
    "ru",
    "th",
    "tr",
    "vi",
    "bg",
    "cs",
    "da",
    "el",
    "fi",
    "hr",
    "hu",
    "id",
    "he",
    "lt",
    "no",
    "ro",
    "sk",
    "sl",
    "sv",
    "uk",
    "kn",
    "ta",
    "te",
    "mr"
  ];
  function getScrollbarInfo() {
    return {
      ...getScrollbarPosition(),
      ...getScrollbarWidthAndHeight()
    };
  }
  function getScrollbarWidthAndHeight() {
    const overflow = window.getComputedStyle(document.body).overflow;
    if (overflow === "hidden") {
      return {
        width: 0,
        height: 0
      };
    }
    return {
      width: window.innerWidth - document.documentElement.clientWidth,
      height: window.innerHeight - document.documentElement.clientHeight
    };
  }
  function getScrollbarPosition() {
    const container = document.createElement("div");
    container.style.cssText = `
    width: 100px;
    height: 100px;
    overflow: scroll;
    position: absolute;
    top: -9999px;
    left: -9999px;
    direction: ltr;
  `;
    const inner = document.createElement("div");
    inner.style.cssText = `
    width: 200px;
    height: 200px;
  `;
    container.appendChild(inner);
    document.body.appendChild(container);
    const containerRect = container.getBoundingClientRect();
    const innerRect = inner.getBoundingClientRect();
    const vertical = innerRect.left > containerRect.left ? "left" : "right";
    const horizontal = innerRect.top > containerRect.top ? "top" : "bottom";
    document.body.removeChild(container);
    return {
      vertical,
      horizontal
    };
  }
  function watchScrollbarChange(callback) {
    let lastInfo = getScrollbarInfo();
    const check = debounce(() => {
      const newInfo = getScrollbarInfo();
      if (newInfo.width !== lastInfo.width || newInfo.height !== lastInfo.height || newInfo.vertical !== lastInfo.vertical || newInfo.horizontal !== lastInfo.horizontal) {
        lastInfo = newInfo;
        callback(newInfo);
      }
    }, 100);
    window.addEventListener("resize", check);
    const resizeObserver = new ResizeObserver(check);
    resizeObserver.observe(document.documentElement);
    resizeObserver.observe(document.body);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", check);
      check.cancel();
    };
  }
  function clamp(v, min, max) {
    return Math.min(Math.max(v, min), max);
  }
  function checkStartEndSpaces(text) {
    return [text.startsWith(" "), text.endsWith(" ")];
  }
  function applySpaces([first, last], text) {
    const start = first ? " " : "";
    const end = last ? " " : "";
    return `${start}${text}${end}`;
  }
  function debounce(func, wait, immediate = false) {
    let timeout = null;
    const debounced = function(...args) {
      if (timeout) {
        clearTimeout(timeout);
      }
      if (immediate) {
        const callNow = !timeout;
        timeout = setTimeout(() => {
          timeout = null;
        }, wait);
        if (callNow) {
          func.apply(this, args);
        }
      } else {
        timeout = setTimeout(() => {
          func.apply(this, args);
        }, wait);
      }
    };
    debounced.cancel = () => {
      if (timeout) {
        clearTimeout(timeout);
        timeout = null;
      }
    };
    return debounced;
  }
  function isExcludedElement(element, excludeSelectors = []) {
    if (!element || !element.matches) {
      return true;
    }
    const tagName = element.tagName.toLowerCase();
    if (element.contentEditable === "true") {
      return true;
    }
    if (["input", "textarea", "button"].includes(tagName)) {
      return true;
    }
    if (tagName === "select") {
      return true;
    }
    const allSelectors = [...DOM_SELECTORS.EXCLUDE_DEFAULT, ...excludeSelectors];
    return allSelectors.some((selector) => {
      try {
        if (selector.startsWith("[") || selector.startsWith(".") || selector.startsWith("#")) {
          return element.matches(selector);
        }
        return tagName === selector;
      } catch {
        return false;
      }
    });
  }
  function hasSignificantText(text) {
    if (!text || typeof text !== "string") {
      return false;
    }
    const trimmed = text.trim();
    if (trimmed.length < TEXT_PROCESSING.MIN_TEXT_LENGTH) {
      return false;
    }
    if (REGEX_PATTERNS.PURE_NUMBERS_SYMBOLS.test(trimmed)) {
      return false;
    }
    if (trimmed.length === TEXT_PROCESSING.MIN_SIGNIFICANT_LENGTH && !REGEX_PATTERNS.CHINESE_CHARS.test(trimmed)) {
      return false;
    }
    return true;
  }
  function parseCacheKey(key) {
    const match = key.match(/^([a-z-]+)->([a-z-]+):(.*)$/i);
    if (!match) {
      return null;
    }
    return { from: match[1], to: match[2], text: match[3] };
  }
  function formatSize(bytes) {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(2)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  const PREFIX = "ct";
  const STORAGE_CONFIG_KEY = `${PREFIX}-config`;
  const BILINGUAL_CONTAINER = `${PREFIX}-bilingual-container`;
  const BILINGUAL_PARAGRAPH = `${PREFIX}-bilingual-paragraph`;
  const BILINGUAL_LOADING = `${PREFIX}-bilingual-loading`;
  const PAGE_STYLE_ID = `${PREFIX}-page-style`;
  const TRANSLATE_ATTR = `data-${PREFIX}-translate`;
  const ORIGINAL_ATTR = `data-${PREFIX}-original`;
  const SCROLLBAR_INFO = getScrollbarInfo();
  const DOM_SELECTORS = {
    EXCLUDE_DEFAULT: [
      "script",
      "style",
      "noscript",
      "iframe",
      "object",
      "embed",
      "canvas",
      "svg",
      "math",
      "pre code",
      "pre",
      "code",
      "kbd",
      "samp",
      "var",
      '[data-translate="no"]',
      ".notranslate",
      '[translate="no"]',
      ".tooltip",
      ".alt-text",
      '[role="tooltip"]',
      'input[type="hidden"]',
      "input[placeholder]",
      "[title]:empty",
      "[alt]:empty"
    ],
    BLOCK_ELEMENTS: [
      "div",
      "p",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "article",
      "section",
      "header",
      "footer",
      "main",
      "aside",
      "nav",
      "blockquote",
      "pre",
      "li",
      "td",
      "th"
    ],
    INLINE_ELEMENTS: [
      "a",
      "b",
      "strong",
      "span",
      "em",
      "i",
      "u",
      "small",
      "sub",
      "sup",
      "font",
      "mark",
      "cite",
      "q",
      "abbr",
      "time",
      "ruby",
      "bdi",
      "bdo",
      "img",
      "br",
      "wbr",
      "svg",
      "var",
      "code",
      "big",
      "tt",
      "kbd",
      "samp"
    ],
    NON_TRANSLATABLE_TAGS: [
      "script",
      "style",
      "code",
      "pre",
      "samp",
      "kbd",
      "var",
      "textarea",
      "input",
      "select",
      "option",
      "noscript",
      "template",
      "svg",
      "canvas",
      "math",
      "iframe",
      "object",
      "embed",
      "meta",
      "link",
      "head",
"title"
    ],
    BILINGUAL_CONTAINER: `.${BILINGUAL_CONTAINER}`,
    BILINGUAL_PARAGRAPH: `.${BILINGUAL_PARAGRAPH}`
  };
  const TEXT_PROCESSING = {
    MIN_TEXT_LENGTH: 1,
    MIN_SIGNIFICANT_LENGTH: 1
  };
  const REGEX_PATTERNS = {
    PURE_NUMBERS_SYMBOLS: /^[\d\W]*$/,
    CHINESE_CHARS: /[\u4E00-\u9FFF\u3400-\u4DBF]/
  };
  const LANGUAGES = [
{ label: "EN", value: "en" },
    { label: "ZH-CN", value: "zh-CN" },
    { label: "ZH-TW", value: "zh-TW" },
    { label: "ES", value: "es" },
    { label: "FR", value: "fr" },
    { label: "DE", value: "de" },
    { label: "JA", value: "ja" },
    { label: "KO", value: "ko" },
    { label: "RU", value: "ru" },
    { label: "AR", value: "ar" },
    { label: "PT", value: "pt" },
    { label: "IT", value: "it" },
{ label: "HI", value: "hi" },
    { label: "BN", value: "bn" },
    { label: "UR", value: "ur" },
    { label: "TH", value: "th" },
    { label: "VI", value: "vi" },
    { label: "ID", value: "id" },
    { label: "MS", value: "ms" },
    { label: "TL", value: "fil" },
    { label: "TA", value: "ta" },
    { label: "TE", value: "te" },
    { label: "ML", value: "ml" },
    { label: "KN", value: "kn" },
    { label: "MR", value: "mr" },
    { label: "NE", value: "ne" },
    { label: "MY", value: "my" },
    { label: "SI", value: "si" },
{ label: "NL", value: "nl" },
    { label: "PL", value: "pl" },
    { label: "TR", value: "tr" },
    { label: "EL", value: "el" },
    { label: "SV", value: "sv" },
    { label: "DA", value: "da" },
    { label: "NO", value: "no" },
    { label: "FI", value: "fi" },
    { label: "HU", value: "hu" },
    { label: "CS", value: "cs" },
    { label: "SK", value: "sk" },
    { label: "SL", value: "sl" },
    { label: "HR", value: "hr" },
    { label: "SR", value: "sr" },
    { label: "RO", value: "ro" },
    { label: "BG", value: "bg" },
    { label: "UK", value: "uk" },
    { label: "LV", value: "lv" },
    { label: "LT", value: "lt" },
    { label: "ET", value: "et" },
{ label: "FA", value: "fa" },
    { label: "SW", value: "sw" },
    { label: "AF", value: "af" },
    { label: "HE", value: "he" },
{ label: "CA", value: "ca" },
    { label: "GL", value: "gl" },
    { label: "IS", value: "is" },
    { label: "MK", value: "mk" },
    { label: "KA", value: "ka" },
    { label: "KK", value: "kk" },
    { label: "MN", value: "mn" }
  ];
  var _GM_getValue = (() => typeof GM_getValue != "undefined" ? GM_getValue : void 0)();
  var _GM_setClipboard = (() => typeof GM_setClipboard != "undefined" ? GM_setClipboard : void 0)();
  var _GM_setValue = (() => typeof GM_setValue != "undefined" ? GM_setValue : void 0)();
  var _GM_xmlhttpRequest = (() => typeof GM_xmlhttpRequest != "undefined" ? GM_xmlhttpRequest : void 0)();
  const MAX_BILINGUAL_CUSTOM_CSS_LENGTH = 5e3;
  const DEFAULT_BILINGUAL_CUSTOM_CSS = "color: #5b6470;\nborder-left-color: #7c3aed;";
  const DEFAULT_CONFIG = {
    position: { x: "", y: "" },
    side: "right",
    language: { from: "auto", to: "" },
    provider: "chrome",
    mode: "text",
    displayMode: "bilingual",
    bilingualStyle: "accent",
    bilingualCustomCss: DEFAULT_BILINGUAL_CUSTOM_CSS,
    selectionTranslate: true,
    batchSize: 6,
    theme: "auto",
    uiLocale: "auto",
    openai: {
      apiKey: "",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      prompt: "You are a professional translator. Translate the following text from {from} to {to}. Return only the translated text, no explanation, no notes. The text contains critical markup tags like <c1>, <c2>, <c3> etc. Each tag's opening <cN> and closing </cN> wrap a single contiguous text span. You MUST preserve ALL of these tags exactly as-is, in the exact same order and position, and keep each tag's content as one continuous segment. Never split a tag's inner content across different parts of the sentence. Never remove, merge, reorder, or restructure any of these tags in any circumstance.",
      temperature: 0.3,
      maxTokens: 1024
    }
  };
  function isTheme(value) {
    return value === "auto" || value === "light" || value === "dark";
  }
  function isLocale(value) {
    return value === "auto" || value === "en" || value === "zh";
  }
  function isBilingualStyle(value) {
    return value === "accent" || value === "plain" || value === "card" || value === "divider" || value === "custom";
  }
  function normalizeConfig(raw) {
    const input = raw ?? {};
    return {
      ...DEFAULT_CONFIG,
      ...input,
      position: { ...DEFAULT_CONFIG.position, ...input.position },
      language: { ...DEFAULT_CONFIG.language, ...input.language },
      openai: { ...DEFAULT_CONFIG.openai, ...input.openai },
      side: input.side === "left" ? "left" : "right",
      provider: input.provider === "openai" ? "openai" : "chrome",
      mode: input.mode === "html" ? "html" : "text",
      displayMode: input.displayMode === "replace" ? "replace" : "bilingual",
      bilingualStyle: isBilingualStyle(input.bilingualStyle) ? input.bilingualStyle : DEFAULT_CONFIG.bilingualStyle,
      bilingualCustomCss: typeof input.bilingualCustomCss === "string" && input.bilingualCustomCss.trim() ? input.bilingualCustomCss.slice(0, MAX_BILINGUAL_CUSTOM_CSS_LENGTH) : DEFAULT_CONFIG.bilingualCustomCss,
      batchSize: typeof input.batchSize === "number" && Number.isFinite(input.batchSize) ? input.batchSize : DEFAULT_CONFIG.batchSize,
      selectionTranslate: input.selectionTranslate !== false,
      theme: isTheme(input.theme) ? input.theme : DEFAULT_CONFIG.theme,
      uiLocale: isLocale(input.uiLocale) ? input.uiLocale : DEFAULT_CONFIG.uiLocale
    };
  }
  function loadConfig() {
    return normalizeConfig(_GM_getValue(STORAGE_CONFIG_KEY, {}));
  }
  function saveConfig(config) {
    _GM_setValue(STORAGE_CONFIG_KEY, config);
  }
  const padStart = (param) => param.toString().padStart(2, "0");
  const oneDigit = (param) => param.startsWith("0") ? param.slice(-1) : param;
  function tinyDateFormat(format = "HH:mm:ss", timestamp = Date.now()) {
    const date = new Date(timestamp);
    const year = date.getFullYear().toString();
    const month = padStart(date.getMonth() + 1);
    const day = padStart(date.getDate());
    const week = date.getDay();
    const hours = date.getHours();
    const hours12 = hours % 12 || 12;
    const minutes = padStart(date.getMinutes());
    const seconds = padStart(date.getSeconds());
    const replacements = {
      YY: year.slice(-2),
      YYYY: year,
      M: oneDigit(month),
      MM: month,
      MMM: date.toLocaleString("default", { month: "short" }),
      MMMM: date.toLocaleString("default", { month: "long" }),
      D: oneDigit(day),
      DD: day,
      d: week ? week : 7,
      H: hours,
      HH: padStart(hours),
      h: hours12,
      hh: padStart(hours12),
      m: oneDigit(minutes),
      mm: minutes,
      s: oneDigit(seconds),
      ss: seconds
    };
    const reg = /YY(?:YY)?|M{1,4}|D{1,2}|d|H{1,2}|h{1,2}|m{1,2}|s{1,2}/g;
    return format.replace(reg, (match) => replacements[match]);
  }
  const MAX_LOGS = 500;
  const logs = [];
  let nextId = 0;
  function add(level, message) {
    logs.push({
      id: nextId++,
      timestamp: Date.now(),
      level,
      message,
      formattedTime: tinyDateFormat()
    });
    if (logs.length > MAX_LOGS) {
      logs.shift();
    }
  }
  const logger = {
    info: (msg) => add("info", msg),
    warn: (msg) => add("warn", msg),
    error: (msg) => add("error", msg),
    getAll: () => logs,
    clear: () => {
      logs.length = 0;
      nextId = 0;
    }
  };
  class ChromeTranslator {
    constructor(options = {}) {
      this.translatorCacheMap = new Map();
      this.downloads = options.downloads ?? downloadManager;
    }
    async availability(from, to) {
      const api = window.Translator;
      if (!api) {
        return "unsupported";
      }
      try {
        const availability = await api.availability({
          sourceLanguage: from,
          targetLanguage: to
        });
        return availability ?? "unavailable";
      } catch {
        return "unavailable";
      }
    }
    async prepare(from, to) {
      await this.getTranslator({ from, to });
    }
    async translate(options) {
      const translator = await this.getTranslator({ from: options.from, to: options.to });
      return translator.translate(options.text);
    }
    async createTranslator(options) {
      const api = window.Translator;
      if (!api) {
        throw new Error("Translator API is not available (requires Chrome 138+)");
      }
      const languages = {
        sourceLanguage: options.from,
        targetLanguage: options.to
      };
      const availability = await this.availability(options.from, options.to);
      logger.info(`Chrome translator: availability=${availability} (${options.from}→${options.to})`);
      if (availability === "unavailable" || availability === "unsupported") {
        throw new Error(`Translation from ${options.from} to ${options.to} is not supported by Chrome API`);
      }
      if (availability === "available") {
        return api.create(languages);
      }
      const [pairFrom, pairTo] = canonicalLanguagePair(options.from, options.to);
      const task = this.downloads.start(translatorTaskId(options.from, options.to), {
        type: "translator",
        from: pairFrom,
        to: pairTo
      });
      try {
        const translator = await api.create({
          ...languages,
          monitor: (monitor) => {
            monitor.addEventListener("downloadprogress", (e) => {
              task.update(Math.round(e.loaded * 100));
            });
          }
        });
        task.complete();
        return translator;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        task.fail(msg);
        throw err;
      }
    }
    async getTranslator(options) {
      const key = Object.values(options).join("-");
      let translatorPromise = this.translatorCacheMap.get(key);
      if (!translatorPromise) {
        translatorPromise = this.createTranslator(options).catch((err) => {
          this.translatorCacheMap.delete(key);
          throw err;
        });
        this.translatorCacheMap.set(key, translatorPromise);
      }
      return translatorPromise;
    }
  }
  class OpenAITranslator {
    constructor() {
      this.useDeveloperRole = true;
    }
    updateConfig(config) {
      Object.assign(this.config ??= {}, config);
    }
    get ready() {
      return (this.config?.apiKey?.length ?? 0) > 0;
    }
    async translate(options) {
      const { text, from, to } = options;
      const role = this.useDeveloperRole ? "developer" : "system";
      logger.info(`OpenAI translate (${role}): ${text.slice(0, 40)}...`);
      try {
        return await this.sendRequest(role, text, from, to);
      } catch (err) {
        if (this.useDeveloperRole && err instanceof Error && err.message.includes("400")) {
          logger.warn("OpenAI 400 error, retrying with system role");
          this.useDeveloperRole = false;
          return await this.sendRequest("system", text, from, to);
        }
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`OpenAI translate error: ${msg}`);
        throw err;
      }
    }
    sendRequest(role, text, from, to) {
      return new Promise((resolve, reject) => {
        _GM_xmlhttpRequest({
          method: "POST",
          url: `${this.config.baseUrl.replace(/\/+$/, "")}/chat/completions`,
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${this.config.apiKey}`
          },
          data: JSON.stringify({
            model: this.config.model,
            messages: [
              {
                role,
                content: this.config.prompt.replaceAll("{from}", from).replaceAll("{to}", to)
              },
              {
                role: "user",
                content: text
              }
            ],
            temperature: this.config.temperature ?? 0.3,
            ...(this.config.maxTokens ?? 0) > 0 ? { max_tokens: this.config.maxTokens } : {}
          }),
          onload: (resp) => {
            if (resp.status < 200 || resp.status >= 300) {
              reject(new Error(`OpenAI API error ${resp.status}: ${resp.responseText}`));
              return;
            }
            try {
              const data = JSON.parse(resp.responseText);
              const content = data.choices?.[0]?.message?.content;
              if (content === void 0 || content === null) {
                reject(new Error("OpenAI API returned empty response"));
                return;
              }
              resolve(content.trim());
            } catch {
              reject(new Error("OpenAI API returned invalid JSON"));
            }
          },
          onerror: () => {
            reject(new Error("OpenAI API network error"));
          }
        });
      });
    }
    async fetchModels() {
      const url = `${this.config.baseUrl.replace(/\/+$/, "")}/models`;
      logger.info("Fetching models...");
      return new Promise((resolve, reject) => {
        _GM_xmlhttpRequest({
          method: "GET",
          url,
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`
          },
          onload: (resp) => {
            if (resp.status < 200 || resp.status >= 300) {
              const msg = `Failed to fetch models (${resp.status})`;
              logger.error(msg);
              reject(new Error(msg));
              return;
            }
            try {
              const data = JSON.parse(resp.responseText);
              const models = (data.data ?? []).map((m) => m.id).sort();
              logger.info(`Fetched ${models.length} models`);
              resolve(models);
            } catch {
              const msg = "Failed to parse models response";
              logger.error(msg);
              reject(new Error(msg));
            }
          },
          onerror: () => {
            const msg = "Network error fetching models";
            logger.error(msg);
            reject(new Error(msg));
          }
        });
      });
    }
  }
  const LANGUAGE_TAG_ALIASES = {
    "zh": "zh-CN",
    "zh-hans": "zh-CN",
    "zh-hans-cn": "zh-CN",
    "zh-cn": "zh-CN",
    "zh-sg": "zh-CN",
    "zh-hant": "zh-TW",
    "zh-hant-tw": "zh-TW",
    "zh-tw": "zh-TW",
    "zh-hk": "zh-TW",
    "zh-mo": "zh-TW"
  };
  function normalizeLanguageTag(tag) {
    const raw = (tag ?? "").trim();
    if (!raw) {
      return "";
    }
    const lower = raw.toLowerCase().replace(/_/g, "-");
    if (LANGUAGE_TAG_ALIASES[lower]) {
      return LANGUAGE_TAG_ALIASES[lower];
    }
    const base = lower.split("-")[0];
    if (base === "zh") {
      if (lower.includes("hant") || lower.includes("-tw") || lower.includes("-hk") || lower.includes("-mo")) {
        return "zh-TW";
      }
      return "zh-CN";
    }
    return base || raw;
  }
  function collectPageSample() {
    const root = document.querySelector("main, article") ?? document.body;
    if (!root) {
      return "";
    }
    const text = (root instanceof HTMLElement ? root.innerText : root.textContent) ?? "";
    return text.replace(/\s+/g, " ").trim().slice(0, 3e3);
  }
  class Translator {
    constructor(options = {}) {
      this.providers = new Map();
      this.current = "chrome";
      this.detectorPromise = null;
      this.downloads = options.downloads ?? downloadManager;
    }
    registerProvider(name, provider) {
      this.providers.set(name, provider);
    }
    setProvider(name) {
      if (!this.providers.has(name)) {
        throw new Error(`Provider "${name}" not registered`);
      }
      this.current = name;
    }
    get providerName() {
      return this.current;
    }
    getProvider(name) {
      return this.providers.get(name);
    }
    get currentProvider() {
      const provider = this.providers.get(this.current);
      if (!provider) {
        throw new Error(`Current provider "${this.current}" not found`);
      }
      return provider;
    }
    async translate(options) {
      return this.currentProvider.translate(options);
    }
    async getDetectorAvailability() {
      const api = window.LanguageDetector;
      if (!api) {
        return "unsupported";
      }
      try {
        const availability = await api.availability();
        return availability ?? "unavailable";
      } catch {
        return "unavailable";
      }
    }
    async prepareLanguageDetector() {
      await this.getDetector();
    }
    async createDetector() {
      const api = window.LanguageDetector;
      if (!api) {
        throw new Error("LanguageDetector is not available");
      }
      const availability = await this.getDetectorAvailability();
      if (availability === "unavailable" || availability === "unsupported") {
        throw new Error("LanguageDetector is not available");
      }
      if (availability === "available") {
        return api.create({});
      }
      const task = this.downloads.start(DETECTOR_TASK_ID, { type: "detector" });
      try {
        const detector = await api.create({
          monitor: (monitor) => {
            monitor.addEventListener("downloadprogress", (e) => {
              task.update(Math.round(e.loaded * 100));
            });
          }
        });
        task.complete();
        return detector;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        task.fail(msg);
        throw err;
      }
    }
    async getDetector() {
      if (!this.detectorPromise) {
        this.detectorPromise = this.createDetector().catch((err) => {
          this.detectorPromise = null;
          throw err;
        });
      }
      return this.detectorPromise;
    }
    async detectLanguageDetailed(text) {
      const detector = await this.getDetector();
      const results = await detector.detect(text);
      return Array.isArray(results) ? results : [];
    }
    async detectLanguage(text) {
      const results = await this.detectLanguageDetailed(text);
      const top = results[0];
      if (!top?.detectedLanguage) {
        throw new Error("Language detection returned no result");
      }
      return normalizeLanguageTag(top.detectedLanguage);
    }
    getFallbackPageLanguage() {
      const lang = normalizeLanguageTag(document.documentElement.lang);
      if (lang) {
        return lang;
      }
      const meta = document.querySelector('meta[http-equiv="content-language"], meta[name="content-language"]');
      const content = normalizeLanguageTag(meta?.content?.split(",")[0]);
      if (content) {
        return content;
      }
      return "en";
    }
    async detectPageLanguage(options = {}) {
      const sample = collectPageSample();
      if (sample) {
        try {
          if (options.allowDownload === false) {
            const availability = await this.getDetectorAvailability();
            if (availability !== "available") {
              logger.info(`Language detector is ${availability}, using page metadata fallback`);
              return this.getFallbackPageLanguage();
            }
          }
          const results = await this.detectLanguageDetailed(sample);
          const top = results[0];
          if (top?.detectedLanguage && (top.confidence ?? 0) >= 0.5) {
            return normalizeLanguageTag(top.detectedLanguage);
          }
          if (top?.detectedLanguage) {
            logger.info(`Language detector confidence low (${top.confidence ?? 0}), using page metadata fallback`);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          logger.info(`Language detector unavailable, using page metadata fallback: ${msg}`);
        }
      }
      return this.getFallbackPageLanguage();
    }
  }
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
`.trim();
  const PRESET_STYLES = {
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
`.trim()
  };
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
`.trim();
  const REDUCED_MOTION_STYLE = `
@media (prefers-reduced-motion: reduce) {
  .ct-bilingual-paragraph {
    animation: none;
  }
  .ct-bilingual-loading::before {
    animation-duration: 2s;
  }
}
`.trim();
  function scopeCustomCss(customCss) {
    const trimmed = customCss.trim();
    if (!trimmed || /[{}]/.test(trimmed)) {
      return "";
    }
    return `.ct-bilingual-paragraph {
${trimmed}
}`;
  }
  function getPageStyleText(style = "accent", customCss = "") {
    const preset = style === "custom" ? "accent" : style;
    const custom = style === "custom" ? scopeCustomCss(customCss) : "";
    return [
      BASE_STYLE,
      PRESET_STYLES[preset],
      custom,
      INLINE_RESET_STYLE,
      REDUCED_MOTION_STYLE
    ].filter(Boolean).join("\n\n");
  }
  getPageStyleText();
  class Renderer {
    constructor(options) {
      this.useHTML = false;
      this.mode = "bilingual";
      this.bilingualStyle = "accent";
      this.bilingualCustomCss = "";
      this.isRunning = false;
      this.batchSize = 6;
      this.activeCount = 0;
      this.pendingQueue = [];
      this.lastBusy = false;
      this.pageStyleEl = null;
      this.translateElements = [];
      this.translateContainers = [];
      this.translateLoadingElements = [];
      this.textExtractor = options.textExtractor;
      this.translator = options.translator;
      this.translateCache = options.LFUCache;
      this.language = { from: options.from, to: options.to };
      this.el = options.el || document.body;
      this.useHTML = options.useHTML || false;
      this.bilingualStyle = options.bilingualStyle ?? "accent";
      this.bilingualCustomCss = options.bilingualCustomCss ?? "";
    }
    async translate({ textNodes, from, to }) {
      const translationPromises = textNodes.map(async (node) => {
        if (node.translate) {
          return;
        }
        const key = `${from}->${to}:${node.text}`;
        if (this.translateCache.has(key)) {
          const text = this.translateCache.get(key);
          node.translate = text;
          logger.info(`Cache hit: ${from}→${to}:${node.text.slice(0, 40)}`);
          return;
        }
        logger.info(`Cache miss: ${key.slice(0, 60)}`);
        node.translate = node.originalText;
        if (!isExcludedElement(node.parent)) {
          const options = { text: node.text, from, to };
          const translation = await this.translator.translate(options);
          this.translateCache.set(key, translation);
          node.translate = translation;
          node.translate = applySpaces(node.spaces, node.translate);
        }
      });
      await Promise.all(translationPromises);
      return textNodes;
    }
    async translateHTML({ from, to, map, text }) {
      const key = `${from}->${to}:${text}`;
      if (this.translateCache.has(key)) {
        logger.info(`Cache hit: ${key.slice(0, 60)}`);
        return this.translateCache.get(key);
      }
      logger.info(`Cache miss: ${key.slice(0, 60)}`);
      const translate = await this.translator.translate({ text, from, to });
      const innerHTML = this.textExtractor.parseTextWithInlineTags(translate, map);
      this.translateCache.set(key, innerHTML);
      return innerHTML;
    }
    setLanguage({ from, to }) {
      if (from === this.language.from && to === this.language.to) {
        return;
      }
      this.language = { from, to };
    }
    setMode(mode) {
      this.mode = mode;
    }
    clear() {
      this.clearCache();
      this.clearElements();
      this.clearLoading();
    }
    clearCache() {
      this.translateCache.clear();
    }
    clearLoading() {
      this.translateLoadingElements.forEach((el) => {
        el.remove();
      });
      this.translateLoadingElements = [];
    }
    clearElements() {
      this.translateElements.forEach((el) => {
        el.remove();
      });
      this.translateContainers.forEach((el) => {
        const original = el.getAttribute(ORIGINAL_ATTR);
        if (original) {
          el.innerHTML = original;
          el.removeAttribute(ORIGINAL_ATTR);
        }
        el.classList.remove(BILINGUAL_CONTAINER);
        el.removeAttribute(TRANSLATE_ATTR);
      });
      this.translateElements = [];
      this.translateContainers = [];
      this.clearLoading();
      logger.info("Translated elements cleared");
    }
    getGroupTextNodesByParagraph(rootElement) {
      return this.textExtractor.groupTextNodesByParagraph(
        this.textExtractor.extractTextNodes(rootElement)
      );
    }
    get isBusy() {
      return this.pendingQueue.length > 0 || this.activeCount > 0;
    }
    notifyBusy() {
      const busy = this.isBusy;
      if (busy === this.lastBusy) {
        return;
      }
      this.lastBusy = busy;
      this.onBusyChange?.(busy);
    }
    setBilingualStyle(style, customCss = "") {
      this.bilingualStyle = style;
      this.bilingualCustomCss = customCss;
      const text = getPageStyleText(style, customCss);
      if (this.pageStyleEl?.isConnected) {
        this.pageStyleEl.textContent = text;
        return;
      }
      const existing = document.getElementById(PAGE_STYLE_ID);
      if (existing) {
        existing.textContent = text;
        this.pageStyleEl = existing;
      }
    }
    ensurePageStyle() {
      let el = document.getElementById(PAGE_STYLE_ID);
      if (!el) {
        el = document.createElement("style");
        el.id = PAGE_STYLE_ID;
        document.head.appendChild(el);
      }
      el.textContent = getPageStyleText(this.bilingualStyle, this.bilingualCustomCss);
      this.pageStyleEl = el;
    }
    stop() {
      this.isRunning = false;
      this.pendingQueue = [];
      this.activeCount = 0;
      this.notifyBusy();
      this.observer?.disconnect();
      this.mutationObserver?.disconnect();
      this.observer = void 0;
      this.mutationObserver = void 0;
      logger.info("Translation stopped");
    }
    start() {
      if (this.language.from === this.language.to) {
        return;
      }
      this.stop();
      this.ensurePageStyle();
      this.isRunning = true;
      const groupedNodes = new Map();
      const paragraphs = this.getGroupTextNodesByParagraph(this.el);
      logger.info(`Translation started, ${paragraphs.length} paragraphs found`);
      const observerCallback = (entries, observer) => {
        entries.forEach(async (entry) => {
          if (this.isRunning && entry.isIntersecting) {
            const node = entry.target;
            if (node.hasAttribute(TRANSLATE_ATTR)) {
              return;
            }
            const textParagraph = groupedNodes.get(node);
            if (!textParagraph) {
              return;
            }
            node.setAttribute(TRANSLATE_ATTR, "");
            const cancelLoading = this.createLodingDisplay(node);
            this.enqueueTranslation({ textParagraph, cancelLoading });
            observer.unobserve(node);
          }
        });
      };
      this.observer = new IntersectionObserver(observerCallback, {
        root: null,
        rootMargin: "50px",
        threshold: 0.1
});
      paragraphs.forEach((group) => {
        groupedNodes.set(group.container, group);
        this.observer?.observe(group.container);
      });
      const mutationCallback = (mutations, _observer) => {
        mutations.forEach((mutation) => {
          mutation.addedNodes.forEach((node) => {
            if (node.nodeType === Node.ELEMENT_NODE) {
              this.getGroupTextNodesByParagraph(this.el).forEach((group) => {
                if (!groupedNodes.has(group.container)) {
                  groupedNodes.set(group.container, group);
                  this.observer?.observe(group.container);
                }
              });
            }
          });
        });
      };
      this.mutationObserver = new MutationObserver(debounce(mutationCallback, 500));
      this.mutationObserver.observe(this.el, { childList: true, subtree: true });
    }
    enqueueTranslation(item) {
      this.pendingQueue.push(item);
      this.notifyBusy();
      this.processQueue();
    }
    processQueue() {
      while (this.isRunning && this.activeCount < this.batchSize && this.pendingQueue.length > 0) {
        const item = this.pendingQueue.shift();
        this.activeCount++;
        this.processItem(item).finally(() => {
          this.activeCount--;
          this.notifyBusy();
          this.processQueue();
        });
      }
    }
    async processItem(item) {
      const { textParagraph, cancelLoading } = item;
      try {
        if (this.useHTML) {
          const translateOptions = { from: this.language.from, to: this.language.to, map: textParagraph.combinedTextMap, text: textParagraph.combinedText };
          textParagraph.translate = await this.translateHTML(translateOptions);
          cancelLoading();
          if (this.mode === "bilingual") {
            this.isRunning && this.createParagraphBilingualDisplayHTML(textParagraph);
          } else {
            this.isRunning && this.createParagraphReplaceDisplay(textParagraph);
          }
        } else {
          const translateOptions = { textNodes: textParagraph.textNodes, from: this.language.from, to: this.language.to };
          textParagraph.textNodes = await this.translate(translateOptions);
          cancelLoading();
          if (this.mode === "bilingual") {
            this.isRunning && this.createParagraphBilingualDisplay(textParagraph);
          } else {
            this.isRunning && this.createParagraphReplaceDisplay(textParagraph);
          }
        }
        const preview = (textParagraph.combinedText ?? textParagraph.textNodes[0]?.text ?? "").slice(0, 50);
        logger.info(`Translated: ${preview}...`);
      } catch (error) {
        cancelLoading();
        const msg = error instanceof Error ? error.message : String(error);
        logger.error(`Translation error: ${msg}`);
        console.error("Translation error:", error);
      }
    }
    createLodingDisplay(el) {
      this.ensurePageStyle();
      const loading = document.createElement("span");
      loading.className = BILINGUAL_LOADING;
      loading.setAttribute("aria-hidden", "true");
      el.appendChild(loading);
      this.translateLoadingElements.push(loading);
      return () => {
        loading.remove();
        const index = this.translateLoadingElements.indexOf(loading);
        if (index !== -1) {
          this.translateLoadingElements.splice(index, 1);
        }
      };
    }
    createInlineBilingualWrapper(textParagraph) {
      let wrap = document.createElement("div");
      const node = textParagraph.textNodes[0];
      if (DOM_SELECTORS.INLINE_ELEMENTS.includes(
        node.parent.tagName.toLocaleLowerCase()
      )) {
        wrap = document.createElement("font");
        const nbsp = " ";
        const text = document.createTextNode(nbsp + nbsp);
        wrap.appendChild(text);
      }
      wrap.classList.add(BILINGUAL_PARAGRAPH);
      this.translateElements.push(wrap);
      return wrap;
    }
    createParagraphBilingualWrapper(textParagraph) {
      const wrap = document.createElement("div");
      wrap.classList.add(BILINGUAL_PARAGRAPH);
      this.translateElements.push(wrap);
      const container = textParagraph.container;
      container.classList.add(BILINGUAL_CONTAINER);
      this.translateContainers.push(container);
      if (isExcludedElement(container)) {
        return;
      }
      return wrap;
    }
    createInlineBilingualDisplay(textParagraph) {
      const wrap = this.createInlineBilingualWrapper(textParagraph);
      const node = textParagraph.textNodes[0];
      const translate = node.translate;
      if (translate && translate.toLocaleLowerCase() === node.originalText?.toLocaleLowerCase()) {
        return;
      }
      if (translate) {
        wrap.appendChild(document.createTextNode(translate));
        node.parent.appendChild(wrap);
      }
    }
    async createParagraphBilingualDisplay(textParagraph) {
      const wrap = this.createParagraphBilingualWrapper(textParagraph);
      if (!wrap) {
        return;
      }
      if (textParagraph.textNodes.length === 1) {
        this.createInlineBilingualDisplay(textParagraph);
        return;
      }
      const container = textParagraph.container;
      const cloneEl = container.cloneNode(true);
      const walker = document.createTreeWalker(cloneEl, NodeFilter.SHOW_TEXT);
      let textNode = walker.nextNode();
      while (textNode) {
        const matchEl = textParagraph.textNodes.find(
          (info) => info.originalText === textNode.textContent
        );
        if (matchEl?.translate && matchEl.translate.toLocaleLowerCase() !== matchEl.originalText.toLocaleLowerCase()) {
          textNode.textContent = matchEl.translate;
        }
        textNode = walker.nextNode();
      }
      while (cloneEl.firstChild) {
        wrap.appendChild(cloneEl.firstChild);
      }
      container.appendChild(wrap);
    }
    createInlineBilingualDisplayHTML(textParagraph) {
      const wrap = this.createInlineBilingualWrapper(textParagraph);
      const node = textParagraph.textNodes[0];
      if (textParagraph.translate?.toLocaleLowerCase() === textParagraph.combinedText?.toLocaleLowerCase()) {
        return;
      }
      const el = document.createElement("div");
      el.innerHTML = textParagraph.translate;
      while (el.firstChild) {
        wrap.appendChild(el.firstChild);
      }
      node.parent.appendChild(wrap);
    }
    async createParagraphBilingualDisplayHTML(textParagraph) {
      const wrap = this.createParagraphBilingualWrapper(textParagraph);
      if (!wrap) {
        return;
      }
      if (textParagraph.textNodes.length === 1) {
        this.createInlineBilingualDisplayHTML(textParagraph);
        return;
      }
      const container = textParagraph.container;
      const el = document.createElement("div");
      el.innerHTML = textParagraph.translate;
      while (el.firstChild) {
        wrap.appendChild(el.firstChild);
      }
      container.appendChild(wrap);
    }
    createParagraphReplaceDisplay(textParagraph) {
      const container = textParagraph.container;
      container.setAttribute(ORIGINAL_ATTR, container.innerHTML);
      if (textParagraph.translate) {
        container.innerHTML = textParagraph.translate;
      } else {
        for (const info of textParagraph.textNodes) {
          const { node, translate, originalText } = info;
          if (translate && translate !== originalText) {
            node.textContent = translate;
          }
        }
      }
      this.translateContainers.push(container);
    }
  }
  class TextExtractor {
    constructor(options = {}) {
      this.excludeSelectors = [...DOM_SELECTORS.EXCLUDE_DEFAULT];
      this.blockElements = DOM_SELECTORS.BLOCK_ELEMENTS;
      this.prefix = options.prefix || PREFIX;
    }
extractTextNodes(rootElement = document.body) {
      const textNodes = [];
      const excludeSelectors = this.excludeSelectors;
      const walker = this.createOptimizedWalker(rootElement, excludeSelectors);
      let node = walker.nextNode();
      while (node) {
        if (hasSignificantText(node.textContent)) {
          textNodes.push(this.createTextNodeInfo(node));
        }
        node = walker.nextNode();
      }
      return textNodes;
    }
findParagraphContainer(element) {
      let current = element;
      if (current && current.tagName && current.tagName.toLowerCase() === "option") {
        return current;
      }
      const paragraphElements = [
        "p",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "li",
        "td",
        "th",
        "blockquote",
        "pre",
        "div",
        "article",
        "section",
        "option"
      ];
      while (current && current !== document.body) {
        const tagName = current.tagName.toLowerCase();
        if (paragraphElements.includes(tagName)) {
          return current;
        }
        current = current.parentElement;
      }
      return element;
    }
groupTextNodesByParagraph(textNodes) {
      const paragraphGroups = new Map();
      textNodes.forEach((textNode) => {
        const paragraph = this.findParagraphContainer(textNode.parent);
        const paragraphId = this.getElementId(paragraph);
        if (!paragraphGroups.has(paragraphId)) {
          paragraphGroups.set(paragraphId, {
            id: paragraphId,
            container: paragraph,
            textNodes: [],
            combinedText: "",
            combinedTextMap: new Map(),
            htmlContent: "",
            translate: ""
          });
        }
        const group = paragraphGroups.get(paragraphId);
        group.textNodes.push(textNode);
        group.combinedText += (group.combinedText ? " " : "") + textNode.text;
      });
      paragraphGroups.forEach((group) => {
        group.htmlContent = this.extractHtmlContent(group.container);
        if (group.htmlContent && this.shouldUseHtmlContent(group.container, group.combinedText)) {
          const [content, map] = this.extractTextFromHtml(group.htmlContent);
          group.combinedText = content;
          group.combinedTextMap = map;
        }
      });
      const paragraphs = Array.from(paragraphGroups.values());
      return paragraphs.filter((item) => {
        return !paragraphs.some((other) => {
          return item !== other && item.container.contains(other.container);
        });
      });
    }
extractHtmlContent(container) {
      if (!container) {
        return "";
      }
      const clone = container.cloneNode(true);
      const selected = [
        DOM_SELECTORS.BILINGUAL_CONTAINER,
        DOM_SELECTORS.BILINGUAL_PARAGRAPH
      ].join(", ");
      const existingTranslations = clone.querySelectorAll(selected);
      existingTranslations.forEach((el) => el.remove());
      return clone.innerHTML.trim();
    }
shouldUseHtmlContent(container, plainText) {
      if (!container || !plainText) {
        return false;
      }
      const htmlElements = container.querySelectorAll(
        DOM_SELECTORS.INLINE_ELEMENTS.join(", ")
      );
      if (htmlElements.length === 0) {
        return false;
      }
      let hasSignificantHtmlText = false;
      htmlElements.forEach((el) => {
        const text = el.textContent?.trim();
        if (text && text.length > 0 && hasSignificantText(text) || el.hasAttribute("href") || el.classList.length > 0) {
          hasSignificantHtmlText = true;
        }
      });
      const htmlContent = this.extractHtmlContent(container);
      const plainTextLength = plainText.replace(/\s+/g, " ").trim().length;
      const htmlContentLength = htmlContent.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().length;
      const hasStructuralDifference = htmlContent.includes("<") && htmlContentLength > plainTextLength * 0.8;
      return hasSignificantHtmlText || hasStructuralDifference;
    }
extractTextFromHtml(htmlContent) {
      const tempDiv = document.createElement("div");
      tempDiv.innerHTML = htmlContent;
      return this.getTextWithInlineTags(tempDiv);
    }
getTextWithInlineTags(element, counter = 0) {
      let content = "";
      const map = new Map();
      for (const node of Array.from(element.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) {
          content += node.textContent;
          continue;
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
          const el = node;
          const tagName = el.tagName.toLowerCase();
          if (DOM_SELECTORS.INLINE_ELEMENTS.includes(tagName)) {
            counter++;
            const textContent = el.textContent || "";
            const attrs = Array.from(el.attributes).map(
              (attr) => `${attr.name}="${this.escapeAttributeValue(attr.value)}"`
            ).join(" ");
            const [innerText, _map] = this.getTextWithInlineTags(el, counter);
            _map.forEach((value, key) => map.set(key, value));
            const tag = `c${counter}`;
            map.set(tag, { tagName, attrs, textContent });
            content += `<${tag}>${innerText}</${tag}>`;
          } else {
            const [innerText, _map] = this.getTextWithInlineTags(el);
            _map.forEach((value, key) => map.set(key, value));
            content += innerText;
          }
        }
      }
      return [content, map];
    }
parseTextWithInlineTags(text, map) {
      for (const [tag, { tagName, attrs, textContent }] of map) {
        if (DOM_SELECTORS.NON_TRANSLATABLE_TAGS.includes(tagName)) {
          const reg = new RegExp(`<${tag}>(.*?)</${tag}>`, "g");
          text = text.replaceAll(
            reg,
            `<${tagName} ${attrs}>${textContent}</${tagName}>`
          );
        } else {
          text = text.replaceAll(`<${tag}>`, `<${tagName} ${attrs}>`).replaceAll(`</${tag}>`, `</${tagName}>`);
        }
      }
      return text;
    }
getImportantAttributes(element) {
      let attrs = "";
      ["href", "class", "id", "target", "rel"].forEach((attr) => {
        if (element.hasAttribute(attr)) {
          const value = element.getAttribute(attr);
          if (value) {
            attrs += ` ${attr}="${this.escapeAttributeValue(value)}"`;
          }
        }
      });
      Array.from(element.attributes).forEach((attr) => {
        if (attr.name.startsWith("data-") || attr.name.startsWith("aria-")) {
          attrs += ` ${attr.name}="${this.escapeAttributeValue(attr.value)}"`;
        }
      });
      return attrs;
    }
escapeAttributeValue(value) {
      if (!value) {
        return "";
      }
      return value.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }
getElementId(element) {
      if (element.id) {
        return element.id;
      }
      const path = [];
      let current = element;
      while (current && current !== document.body) {
        const tagName = current.tagName.toLowerCase();
        const siblings = Array.from(current.parentElement?.children || []).filter(
          (el) => el.tagName.toLowerCase() === tagName
        );
        const index = siblings.indexOf(current);
        path.unshift(`${tagName}${siblings.length > 1 ? `[${index}]` : ""}`);
        current = current.parentElement;
      }
      return path.join(">");
    }
createTextNodeInfo(node) {
      return {
        id: this.generateNodeId(node),
        node,
        text: node.textContent.trim(),
        parent: node.parentElement,
        originalText: node.textContent,
        spaces: checkStartEndSpaces(node.textContent)
      };
    }
generateNodeId(node) {
      const parent = node.parentElement;
      const siblings = Array.from(parent.childNodes).filter(
        (n) => n.nodeType === Node.TEXT_NODE
      );
      const index = siblings.indexOf(node);
      return `${parent.tagName.toLowerCase()}-${index}-${Date.now()}`;
    }
createOptimizedWalker(rootElement, excludeSelectors) {
      return document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
          return this.isTranslatableTextNode(
            node,
            excludeSelectors
          ) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
      });
    }
isTranslatableTextNode(node, excludeSelectors = this.excludeSelectors) {
      if (!node || !node.parentElement) {
        return false;
      }
      if (node.parentElement.closest(DOM_SELECTORS.BILINGUAL_CONTAINER) || node.parentElement.closest(DOM_SELECTORS.BILINGUAL_PARAGRAPH)) {
        return false;
      }
      if (node.parentElement.classList.contains(BILINGUAL_PARAGRAPH) || node.parentElement.querySelector(DOM_SELECTORS.BILINGUAL_PARAGRAPH)) {
        return false;
      }
      if (this.isInNonDisplayAttribute(node)) {
        return false;
      }
      const codeParent = node.parentElement.closest("code");
      if (codeParent) {
        if (codeParent.closest("pre")) {
          return false;
        }
        return true;
      }
      if (!this.isElementVisible(node.parentElement)) {
        return false;
      }
      const linkParent = node.parentElement.closest("a[href]");
      if (linkParent) {
        const text = node.textContent.trim();
        if (text.length < 10 && !/[.!?。！？]/.test(text) && !/[\u4E00-\u9FFF]/.test(text)) {
          return false;
        }
      }
      return !this.isStrictlyExcludedElement(node.parentElement, excludeSelectors);
    }
isInNonDisplayAttribute(node) {
      if (!node || !node.parentElement) {
        return false;
      }
      const parent = node.parentElement;
      if (parent.tagName && parent.tagName.toLowerCase() === "input") {
        const inputType = parent.getAttribute("type");
        if (inputType === "hidden" || parent.hasAttribute("placeholder")) {
          return true;
        }
      }
      if (parent.classList.contains("tooltip") || parent.classList.contains("title") || parent.classList.contains("alt-text") || parent.hasAttribute("role") && parent.getAttribute("role") === "tooltip") {
        return true;
      }
      try {
        const computedStyle = window.getComputedStyle(parent, "::before");
        if (computedStyle && computedStyle.content && computedStyle.content !== "none" && computedStyle.content !== '""') {
          return true;
        }
        const afterStyle = window.getComputedStyle(parent, "::after");
        if (afterStyle && afterStyle.content && afterStyle.content !== "none" && afterStyle.content !== '""') {
          return true;
        }
      } catch {
      }
      if (parent.style.display === "none" || parent.style.visibility === "hidden" || parent.hasAttribute("hidden")) {
        return true;
      }
      return false;
    }
isElementVisible(element) {
      if (!element) {
        return false;
      }
      if (element.style.display === "none" || element.style.visibility === "hidden" || element.hasAttribute("hidden") || element.getAttribute("aria-hidden") === "true") {
        return false;
      }
      try {
        const computedStyle = window.getComputedStyle(element);
        if (computedStyle.display === "none" || computedStyle.visibility === "hidden" || computedStyle.opacity === "0") {
          return false;
        }
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          return false;
        }
      } catch {
        return true;
      }
      return true;
    }
isStrictlyExcludedElement(element, excludeSelectors = []) {
      if (!element || !element.matches) {
        return true;
      }
      const tagName = element.tagName.toLowerCase();
      const strictExcludeElements = [
        "script",
        "style",
        "noscript",
        "iframe",
        "object",
        "embed",
        "canvas",
        "svg",
        "math",
        "pre",
        "kbd",
        "samp",
        "var"
      ];
      if (strictExcludeElements.includes(tagName)) {
        return true;
      }
      if (element.matches('[data-translate="no"], .notranslate, [translate="no"]')) {
        return true;
      }
      if (element.contentEditable === "true") {
        return true;
      }
      if (["input", "textarea", "button", "select"].includes(tagName)) {
        return true;
      }
      if (excludeSelectors.length > 0) {
        return excludeSelectors.some((selector) => {
          try {
            if (selector.startsWith("[") || selector.startsWith(".") || selector.startsWith("#")) {
              return element.matches(selector);
            }
            return tagName === selector;
          } catch {
            return false;
          }
        });
      }
      return false;
    }
  }
  class LFUCache {
    #cache;
#storageKey;
#maxSizeBytes;

constructor(storageKey = "lfu_cache", maxSizeKB = 512) {
      this.#storageKey = storageKey;
      this.#maxSizeBytes = maxSizeKB * 1024;
      this.#cache = new Map();
      this.#load();
    }
#load() {
      const raw = _GM_getValue(this.#storageKey, {});
      try {
        for (const [key, item] of Object.entries(raw)) {
          this.#cache.set(key, item);
        }
      } catch (e) {
        console.warn("[LFUCache] Load failed:", e);
        this.#cache.clear();
      }
    }
#save() {
      const obj = {};
      for (const [key, item] of this.#cache.entries()) {
        obj[key] = item;
      }
      _GM_setValue(this.#storageKey, obj);
    }
#getSizeBytes() {
      const obj = {};
      for (const [key, item] of this.#cache.entries()) {
        obj[key] = item;
      }
      return new Blob([JSON.stringify(obj)]).size;
    }
#evictIfNeeded() {
      let size = this.#getSizeBytes();
      if (size <= this.#maxSizeBytes) {
        return;
      }
      const entries = Array.from(this.#cache.entries());
      entries.sort((a, b) => {
        const A = a[1];
        const B = b[1];
        if (A.freq === B.freq) {
          return A.timestamp - B.timestamp;
        }
        return A.freq - B.freq;
      });
      for (const [key] of entries) {
        if (size <= this.#maxSizeBytes) {
          break;
        }
        this.#cache.delete(key);
        size = this.#getSizeBytes();
      }
    }
get(key) {
      const item = this.#cache.get(key);
      if (!item) {
        return;
      }
      item.freq += 1;
      item.timestamp = Date.now();
      this.#cache.set(key, item);
      this.#save();
      return item.value;
    }
set(key, value, initialFreq) {
      const existing = this.#cache.get(key);
      const item = {
        value,
        freq: initialFreq ?? (existing ? existing.freq + 1 : 1),
        timestamp: Date.now()
      };
      this.#cache.set(key, item);
      this.#evictIfNeeded();
      this.#save();
    }
clear() {
      this.#cache.clear();
      _GM_setValue(this.#storageKey, {});
    }
remove(key) {
      this.#cache.delete(key);
      this.#save();
    }
has(key) {
      return this.#cache.has(key);
    }
size() {
      return this.#cache.size;
    }
info() {
      const usedBytes = this.#getSizeBytes();
      const maxBytes = this.#maxSizeBytes;
      const sortedItems = Array.from(this.#cache.entries()).sort((a, b) => {
        const A = a[1];
        const B = b[1];
        if (B.freq === A.freq) {
          return B.timestamp - A.timestamp;
        }
        return B.freq - A.freq;
      }).map(([key, item]) => ({
        key,
        value: item.value,
        freq: item.freq,
        timestamp: item.timestamp
      }));
      return {
        totalItems: this.#cache.size,
        maxSize: formatSize(maxBytes),
        usedSize: formatSize(usedBytes),
        freeSize: formatSize(maxBytes - usedBytes),
        usedBytes,
        maxBytes,
        items: sortedItems
      };
    }
  }
  const textExtractorInstance = new TextExtractor();
  const translatorInstance = new Translator({ downloads: downloadManager });
  translatorInstance.registerProvider("chrome", new ChromeTranslator({ downloads: downloadManager }));
  const cache = new LFUCache();
  let rendererInstance = null;
  async function useTranslate(options = {}) {
    if (rendererInstance) {
      return {
        instance: rendererInstance,
        isTranslating: () => !!rendererInstance?.isRunning,
        isBusy: () => !!rendererInstance?.isBusy,
        start: () => rendererInstance?.start(),
        stop: () => rendererInstance?.stop?.()
      };
    }
    if (!options.from) {
      options.from = "auto";
    }
    if (!options.to) {
      options.to = normalizeLanguageTag(navigator.languages[0]) || "en";
    }
    rendererInstance = new Renderer({
      textExtractor: textExtractorInstance,
      translator: translatorInstance,
      LFUCache: cache,
      from: options.from,
      to: options.to
    });
    const start = () => {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
          rendererInstance?.start();
        });
      } else {
        rendererInstance?.start();
      }
    };
    return {
      instance: rendererInstance,
      isTranslating: () => !!rendererInstance?.isRunning,
      isBusy: () => !!rendererInstance?.isBusy,
      start,
      stop: () => rendererInstance?.stop?.()
    };
  }
  function useWatchUrlChange(callback, interval = 500) {
    let lastUrl = location.href;
    const timer = window.setInterval(() => {
      const currentUrl = location.href;
      if (currentUrl !== lastUrl) {
        const oldUrl = lastUrl;
        lastUrl = currentUrl;
        callback(currentUrl, oldUrl);
      }
    }, interval);
    return function stopWatching() {
      clearInterval(timer);
    };
  }
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === void 0 || value === null || value === false) {
          continue;
        }
        if (key === "class") {
          el.className = String(value);
        } else if (key === "style") {
          if (typeof value === "string") {
            el.style.cssText = value;
          } else {
            Object.assign(el.style, value);
          }
        } else if (key === "dataset") {
          Object.assign(el.dataset, value);
        } else if (key.startsWith("on") && typeof value === "function") {
          el.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (key === "value" || key === "checked" || key === "disabled" || key === "readOnly" || key === "hidden" || key === "tabIndex" || key === "selected" || key === "type") {
          el[key] = value;
        } else if (value === true) {
          el.setAttribute(key, "");
        } else {
          el.setAttribute(key, String(value));
        }
      }
    }
    appendChildren(el, children);
    return el;
  }
  function appendChildren(parent, children) {
    for (const child of children) {
      if (child === null || child === void 0 || child === false) {
        continue;
      }
      if (Array.isArray(child)) {
        appendChildren(parent, child);
      } else if (child instanceof Node) {
        parent.appendChild(child);
      } else {
        parent.appendChild(document.createTextNode(String(child)));
      }
    }
  }
  function clear(el) {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }
  function svgFromString(markup) {
    const tpl = document.createElement("template");
    tpl.innerHTML = markup;
    return tpl.content.firstElementChild;
  }
  function setText(el, text) {
    if (el && el.textContent !== text) {
      el.textContent = text;
    }
  }
  function setHidden(el, hidden) {
    el.classList.toggle("hidden", hidden);
  }
  const en = {
    tab_translate: "Translate",
    tab_general: "General",
    tab_downloads: "Downloads",
    tab_cache: "Cache",
    tab_logs: "Logs",
    sec_translation: "Translation",
    sec_translation_desc: "Configure the language pair, translation mode, display mode and selection behavior.",
    sec_general: "Appearance & Language",
    sec_general_desc: "Follow system appearance or lock a theme, and choose the interface language.",
    reset_desc: "Restore all settings to default values.",
    ui_theme: "Appearance",
    ui_theme_desc: "Follow system preference or lock light/dark theme",
    theme_auto: "System",
    theme_light: "Light",
    theme_dark: "Dark",
    ui_lang: "Interface Language",
    ui_lang_desc: "Display language for extension panels and prompts",
    src_lang: "Source Language",
    dst_lang: "Target Language",
    trans_mode: "Translation Mode",
    trans_mode_desc: "HTML preserves inline links and formatting tags",
    mode_text: "Text",
    mode_html: "HTML",
    disp_mode: "Display Mode",
    disp_mode_desc: "Show translation below original or replace in place",
    display_bilingual: "Bilingual",
    display_replace: "Replace",
    bilingual_style: "Bilingual style",
    bilingual_style_desc: "Choose how translated text appears below the original.",
    bilingual_style_accent: "Accent",
    bilingual_style_plain: "Plain",
    bilingual_style_card: "Card",
    bilingual_style_divider: "Divider",
    bilingual_style_custom: "Custom",
    bilingual_preview: "Preview",
    bilingual_preview_original: "The quick brown fox jumps over the lazy dog.",
    bilingual_preview_translated: "敏捷的棕色狐狸跳过了懒狗。",
    bilingual_custom_css: "Custom CSS",
    bilingual_custom_css_desc: "Enter only CSS declarations; no selector is needed. Styles are scoped to bilingual translations.",
    bilingual_custom_css_placeholder: "color: #5b6470;\nborder-left-color: #7c3aed;",
    sel_trans: "Selection Translate",
    sel_trans_desc: "Show quick translate button 500ms after selecting text",
    batch_size: "Batch Size",
    batch_size_desc: "Paragraphs sent per translation request",
    sec_provider: "Translation Provider",
    sec_provider_desc: "Choose between local Chrome AI or an OpenAI-compatible endpoint.",
    active_provider: "Active Provider",
    clear_all: "Clear All",
    refresh: "Refresh",
    clear: "Clear",
    close_settings: "Close Settings",
    toggle_theme: "Toggle Theme",
    reset_config: "Reset Config",
    reset_title: "Reset Settings",
    reset_message: "Reset all settings to default values?",
    reset_confirm: "Reset",
    language_auto: "Auto Detect",
    provider_chrome: "Chrome Built-in AI",
    provider_openai: "OpenAI API",
    api_key: "API Key",
    base_url: "Base URL",
    model: "Model",
    loading_models: "Loading models…",
    temperature: "Temperature",
    max_tokens: "Max Tokens",
    system_prompt: "System Prompt",
    show_key: "Show/Hide API Key",
    search_cache: "Search cache",
    search_placeholder: "Search source or translation...",
    sort_freq: "Sort: Frequency",
    sort_recent: "Sort: Recent",
    cache_entry_one: "{n} entry",
    cache_entry_many: "{n} entries",
    log_one: "{n} log",
    log_many: "{n} logs",
    cache_empty_title: "No cached translations yet",
    cache_empty_sub: "Translations will appear here automatically as you browse.",
    cache_search_empty_title: "No matching entries",
    cache_search_empty_sub: "Try a different keyword or clear the search filter.",
    clear_search: "Clear Search",
    cache_edit: "Edit entry",
    cache_delete: "Delete entry",
    cache_removed: "Cache entry removed",
    cache_updated: "Cache entry updated",
    cache_cleared: "Cache cleared",
    edit_cache_title: "Edit Cache Entry",
    edit_used_times: "Used {n} times",
    edit_source: "Source Text",
    edit_translated: "Translated Text",
    cancel: "Cancel",
    save_changes: "Save Changes",
    confirm_clear_title: "Clear all cached entries?",
    confirm_clear_message: "This will permanently remove all saved translations from local cache. Future translations will be fetched again.",
    log_all: "All",
    log_info: "Info",
    log_warn: "Warn",
    log_error: "Error",
    log_empty_title: "No logs recorded",
    log_empty_sub: "Activity and translation events will appear here.",
    log_filter_empty_title: "No logs match this level",
    log_filter_empty_sub: "Try switching the filter back to All.",
    logs_cleared: "Logs cleared",
    toast_page_translated: "Page translated",
    toast_restored: "Restored original text",
    toast_disabled: "Translation is disabled on this page",
    toast_copied: "Copied to clipboard",
    theme_toast_auto: "Appearance: Follow System",
    theme_toast_light: "Appearance: Light",
    theme_toast_dark: "Appearance: Dark",
    ball_translate: "Translate Page",
    ball_stop: "Stop Translation",
    ball_translating: "Translating page...",
    ball_restore: "Restore original",
    ball_disabled: "Translation unavailable on this page",
    ball_settings: "Open Settings",
    selection_translate: "Translate Selection",
    selection_result: "Translation Result",
    selection_copy: "Copy translation",
    close: "Close",
    translating: "Translating...",
    retry: "Retry",
    cached: "Cached",
    translated: "Translated",
    selection_error: "Translation failed. Check your provider configuration.",
    downloads_sec: "Local Translation",
    downloads_sec_desc: "Chrome downloads on-device language packs on demand. Each non-English language has one pack shared with English in both directions; translating between two non-English languages needs both packs. Chrome manages these files; they cannot be listed or removed here.",
    downloads_required_packs: "Required language packs",
    downloads_pivot_note: "Non-English language pairs are translated via English, so both language packs are required.",
    downloads_pack_after_detection: "Determined after language detection",
    downloads_pack_none: "No language pack needed",
    downloads_packs_title: "Language Packs",
    downloads_packs_desc: "Download language packs ahead of time; they will be used automatically when translating.",
    downloads_pack_search_placeholder: "Search languages...",
    downloads_pack_empty: "No matching language packs",
    pack_filter_all: "All",
    pack_filter_downloaded: "Downloaded",
    pack_filter_not_downloaded: "Not downloaded",
    downloads_other_models: "Other Models",
    pack_name: "{lang} language pack",
    list_separator: ", ",
    pack_badge_target: "Target language",
    pack_badge_source: "Source language",
    pack_status_ready: "Ready",
    pack_status_not_ready: "Not ready",
    pack_status_downloading: "Downloading {percent}%",
    pack_status_checking: "Checking...",
    pack_status_unsupported: "Not supported",
    downloads_status_checking: "Checking language pack status...",
    downloads_status_available: "Language pack ready",
    downloads_status_downloadable: "Language pack needs to be downloaded or initialized",
    downloads_status_downloading: "Downloading language pack...",
    downloads_status_unavailable: "Not supported by Chrome Translate",
    downloads_detector_missing: "Language detector model not downloaded",
    downloads_detector_downloading: "Downloading language detector model...",
    downloads_detector_unavailable: "Language detector is not available",
    downloads_openai_info: "OpenAI does not require local language packs",
    downloads_task_detector: "Language detector model",
    downloads_task_error: "Download failed",
    action_download: "Download language pack",
    action_download_pack: "Download",
    action_download_detector: "Download detector",
    action_retry: "Retry",
    ball_downloading: "Downloading language pack...",
    toast_model_ready: "Language pack downloaded. Click translate to start.",
    toast_download_failed: "Language pack download failed. Open Downloads to retry.",
    toast_download_started: "Downloading language pack...",
    toast_language_detected: "Detected page language: {lang}. Click translate to continue.",
    toast_pair_unsupported: "This language pair is not supported by Chrome Translate.",
    reset_done: "Settings reset to default"
  };
  const zh = {
    tab_translate: "翻译设置",
    tab_general: "通用设置",
    tab_downloads: "下载管理",
    tab_cache: "缓存管理",
    tab_logs: "运行日志",
    sec_translation: "翻译",
    sec_translation_desc: "配置翻译语言、翻译模式、显示方式与划词行为。",
    sec_general: "外观与语言",
    sec_general_desc: "跟随系统外观或固定主题，并选择界面语言。",
    reset_desc: "将所有设置恢复为默认值。",
    ui_theme: "外观主题",
    ui_theme_desc: "跟随系统浅色/深色设置，或手动固定主题",
    theme_auto: "跟随系统",
    theme_light: "浅色",
    theme_dark: "深色",
    ui_lang: "界面语言",
    ui_lang_desc: "设置扩展弹窗与提示信息的显示语言",
    src_lang: "源语言",
    dst_lang: "目标语言",
    trans_mode: "翻译模式",
    trans_mode_desc: "HTML 模式可保留行内链接与文本格式标签",
    mode_text: "纯文本",
    mode_html: "HTML",
    disp_mode: "显示方式",
    disp_mode_desc: "在原文下方显示双语对照，或直接替换原文",
    display_bilingual: "双语",
    display_replace: "替换",
    bilingual_style: "双语样式",
    bilingual_style_desc: "控制译文在原文下方的显示样式。",
    bilingual_style_accent: "强调线",
    bilingual_style_plain: "简洁",
    bilingual_style_card: "卡片",
    bilingual_style_divider: "分隔线",
    bilingual_style_custom: "自定义",
    bilingual_preview: "预览",
    bilingual_preview_original: "The quick brown fox jumps over the lazy dog.",
    bilingual_preview_translated: "敏捷的棕色狐狸跳过了懒狗。",
    bilingual_custom_css: "自定义 CSS",
    bilingual_custom_css_desc: "只需填写 CSS 声明，无需写选择器；样式会自动限定到双语译文。",
    bilingual_custom_css_placeholder: "color: #5b6470;\nborder-left-color: #7c3aed;",
    sel_trans: "划词翻译",
    sel_trans_desc: "选中网页文本 500ms 后显示快捷翻译按钮",
    batch_size: "批处理大小",
    batch_size_desc: "单次翻译请求合并发送的段落数量",
    sec_provider: "翻译服务",
    sec_provider_desc: "选择本地 Chrome 内置 AI 或 OpenAI 兼容接口。",
    active_provider: "当前服务",
    clear_all: "清空全部",
    refresh: "刷新",
    clear: "清空",
    close_settings: "关闭设置",
    toggle_theme: "切换主题",
    reset_config: "重置配置",
    reset_title: "重置设置",
    reset_message: "将所有设置恢复为默认值？",
    reset_confirm: "重置",
    language_auto: "自动检测",
    provider_chrome: "Chrome 内置 AI",
    provider_openai: "OpenAI API",
    api_key: "API 密钥",
    base_url: "Base URL",
    model: "模型",
    loading_models: "正在加载模型…",
    temperature: "温度",
    max_tokens: "最大 Token 数",
    system_prompt: "系统提示词",
    show_key: "显示/隐藏 API 密钥",
    search_cache: "搜索缓存",
    search_placeholder: "搜索原文或译文...",
    sort_freq: "排序：频率",
    sort_recent: "排序：最近",
    cache_entry_one: "{n} 条",
    cache_entry_many: "{n} 条",
    log_one: "{n} 条",
    log_many: "{n} 条",
    cache_empty_title: "暂无缓存译文",
    cache_empty_sub: "浏览网页时翻译结果会自动出现在这里。",
    cache_search_empty_title: "没有匹配的条目",
    cache_search_empty_sub: "尝试其他关键词或清空搜索条件。",
    clear_search: "清空搜索",
    cache_edit: "编辑条目",
    cache_delete: "删除条目",
    cache_removed: "缓存条目已删除",
    cache_updated: "缓存条目已更新",
    cache_cleared: "缓存已清空",
    edit_cache_title: "编辑缓存条目",
    edit_used_times: "已使用 {n} 次",
    edit_source: "原文",
    edit_translated: "译文",
    cancel: "取消",
    save_changes: "保存修改",
    confirm_clear_title: "清空所有缓存条目？",
    confirm_clear_message: "这将永久删除本地缓存中的所有已保存译文，后续翻译会重新获取。",
    log_all: "全部",
    log_info: "信息",
    log_warn: "警告",
    log_error: "错误",
    log_empty_title: "暂无日志",
    log_empty_sub: "操作与翻译事件会记录在这里。",
    log_filter_empty_title: "该级别下没有日志",
    log_filter_empty_sub: "尝试将过滤器切回全部。",
    logs_cleared: "日志已清空",
    toast_page_translated: "页面已翻译",
    toast_restored: "已恢复原文",
    toast_disabled: "当前页面无法翻译",
    toast_copied: "已复制到剪贴板",
    theme_toast_auto: "外观：跟随系统",
    theme_toast_light: "外观：浅色模式",
    theme_toast_dark: "外观：深色模式",
    ball_translate: "翻译页面",
    ball_stop: "停止翻译",
    ball_translating: "正在翻译页面...",
    ball_restore: "恢复原文",
    ball_disabled: "当前页面无法翻译",
    ball_settings: "打开设置",
    selection_translate: "翻译选中文本",
    selection_result: "翻译结果",
    selection_copy: "复制译文",
    close: "关闭",
    translating: "翻译中...",
    retry: "重试",
    cached: "已缓存",
    translated: "已翻译",
    selection_error: "翻译失败，请检查服务商配置。",
    downloads_sec: "本地翻译",
    downloads_sec_desc: "Chrome 会按需下载本地语言包。每种非英语语言对应一个语言包，与英语双向共用；两个非英语语言互译时需要两个语言包。这些文件由 Chrome 管理，无法在此列出或删除。",
    downloads_required_packs: "需要的语言包",
    downloads_pivot_note: "非英语语言互译会经英语中转，因此需要两个语言包。",
    downloads_pack_after_detection: "检测页面语言后确定",
    downloads_pack_none: "无需语言包",
    downloads_packs_title: "语言包",
    downloads_packs_desc: "可以提前下载语言包，翻译时会自动使用。",
    downloads_pack_search_placeholder: "搜索语言...",
    downloads_pack_empty: "没有匹配的语言包",
    pack_filter_all: "全部",
    pack_filter_downloaded: "已下载",
    pack_filter_not_downloaded: "未下载",
    downloads_other_models: "其他模型",
    pack_name: "{lang}语言包",
    list_separator: "、",
    pack_badge_target: "目标语言",
    pack_badge_source: "源语言",
    pack_status_ready: "已就绪",
    pack_status_not_ready: "未就绪",
    pack_status_downloading: "下载中 {percent}%",
    pack_status_checking: "检查中...",
    pack_status_unsupported: "不支持",
    downloads_status_checking: "正在检查语言包状态...",
    downloads_status_available: "语言包已就绪",
    downloads_status_downloadable: "需要下载或初始化语言包",
    downloads_status_downloading: "正在下载语言包...",
    downloads_status_unavailable: "Chrome 翻译不支持该语言对",
    downloads_detector_missing: "语言检测模型未下载",
    downloads_detector_downloading: "正在下载语言检测模型...",
    downloads_detector_unavailable: "语言检测模型不可用",
    downloads_openai_info: "OpenAI 不需要本地语言包",
    downloads_task_detector: "语言检测模型",
    downloads_task_error: "下载失败",
    action_download: "下载语言包",
    action_download_pack: "下载",
    action_download_detector: "下载语言检测模型",
    action_retry: "重试",
    ball_downloading: "正在下载语言包...",
    toast_model_ready: "语言包已下载完成，再次点击即可翻译。",
    toast_download_failed: "语言包下载失败，请在“下载管理”中重试。",
    toast_download_started: "正在下载语言包...",
    toast_language_detected: "已检测页面语言：{lang}，请再次点击翻译。",
    toast_pair_unsupported: "Chrome 翻译暂不支持该语言对。",
    reset_done: "设置已恢复默认"
  };
  const DICTIONARIES = { en, zh };
  let currentLocale = "auto";
  function resolveLocale(locale) {
    if (locale === "en" || locale === "zh") {
      return locale;
    }
    const language = (typeof navigator === "undefined" ? "en" : navigator.language || "en").toLowerCase();
    if (language.startsWith("zh")) {
      return "zh";
    }
    return "en";
  }
  function getLocale() {
    return currentLocale;
  }
  function setLocale(locale) {
    currentLocale = locale;
  }
  function t(key, params) {
    const dictionary = DICTIONARIES[resolveLocale(currentLocale)];
    let message = dictionary[key] ?? en[key] ?? key;
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        message = message.replaceAll(`{${name}}`, String(value));
      }
    }
    return message;
  }
  function applyI18n(root) {
    root.querySelectorAll("[data-i18n]").forEach((el) => {
      setText(el, t(el.dataset.i18n));
    });
    root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.placeholder = t(el.dataset.i18nPlaceholder);
    });
    root.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const text = t(el.dataset.i18nTitle);
      el.setAttribute("title", text);
      if (el.hasAttribute("aria-label")) {
        el.setAttribute("aria-label", text);
      }
    });
    root.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
      el.setAttribute("aria-label", t(el.dataset.i18nAriaLabel));
    });
  }
  class AppController {
    constructor(options = {}) {
      this.openaiProvider = new OpenAITranslator();
      this.listeners = new Set();
      this.detectedFrom = null;
      this.detectionPromise = null;
      this.destroyed = false;
      this.lastDownloadSignature = "";
      this.modelStatusRequestId = 0;
      this.packStatusRequestId = 0;
      this.onDocumentMouseDown = (e) => {
        clearTimeout(this.selectionTimer);
        if (this.state.selection.phase === "hidden") {
          return;
        }
        if (this.isEventInsideHost(e)) {
          return;
        }
        this.hideSelection();
      };
      this.onDocumentMouseUp = (e) => {
        if (this.state.selection.phase !== "hidden") {
          return;
        }
        if (!this.state.config.selectionTranslate) {
          return;
        }
        if (this.isEventInsideHost(e)) {
          return;
        }
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) {
          return;
        }
        const text = sel.toString().trim();
        if (!text || text.length > 2e3) {
          return;
        }
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (!rect || rect.width === 0 && rect.height === 0) {
          return;
        }
        const cursorX = e.clientX;
        const cursorY = e.clientY;
        clearTimeout(this.selectionTimer);
        this.selectionTimer = setTimeout(() => {
          this.state.selection.selectedText = text;
          const vw = document.documentElement.clientWidth || window.innerWidth;
          const vh = document.documentElement.clientHeight || window.innerHeight;
          const buttonSize = 40;
          const margin = 6;
          const offset = 8;
          this.state.selection.posX = clamp(cursorX + offset, margin, Math.max(margin, vw - buttonSize - margin));
          this.state.selection.posY = clamp(cursorY + offset, margin, Math.max(margin, vh - buttonSize - margin));
          this.state.selection.phase = "button";
          logger.info(`Selection translate button shown (${text.length} chars)`);
          this.notify();
        }, 500);
      };
      this.onDocumentKeyDown = (e) => {
        if (e.key !== "Escape") {
          return;
        }
        if (this.state.confirm.open) {
          this.closeConfirm();
        } else if (this.state.edit.open) {
          this.closeEdit();
        } else if (this.state.settingsOpen) {
          this.closeSettings();
        } else if (this.state.selection.phase !== "hidden") {
          this.hideSelection();
        }
      };
      this.onViewportChange = () => {
        clearTimeout(this.selectionTimer);
        if (this.state.selection.phase !== "hidden") {
          this.hideSelection();
        }
      };
      const config = options.config ?? loadConfig();
      this.host = options.host;
      const initialDownloads = downloadManager.getTasks();
      const activeDownloads = initialDownloads.filter((task) => task.status === "downloading");
      this.lastDownloadSignature = initialDownloads.map((task) => `${task.id}:${task.status}`).join("|");
      this.state = {
        config,
        uiLocale: config.uiLocale,
        activeTab: "translate",
        settingsOpen: false,
        cacheSearch: "",
        cacheSort: "freq",
        packSearch: "",
        packFilter: "all",
        logFilter: "ALL",
        edit: { open: false, key: "", from: "", to: "", text: "", value: "", freq: 0 },
        confirm: { open: false, title: "", message: "", confirmText: "", cancelText: "", danger: false },
        toast: { visible: false, message: "" },
        ball: {
          busy: false,
          translated: false,
          disabled: false,
          downloading: activeDownloads.length > 0,
          downloadPercent: activeDownloads.length > 0 ? Math.max(...activeDownloads.map((task) => task.percent)) : 0
        },
        selection: {
          phase: "hidden",
          selectedText: "",
          translatedText: "",
          loading: false,
          error: "",
          posX: 0,
          posY: 0,
          cached: false,
          from: "",
          to: ""
        },
        models: { list: [], loading: false, error: "" },
        apiKeyVisible: false,
        cacheVersion: 0,
        logVersion: 0,
        downloads: initialDownloads,
        modelStatus: {
          loading: false,
          provider: config.provider,
          from: config.language.from,
          to: config.language.to,
          availability: "unknown"
        },
        packAvailability: {
          loading: false,
          checked: false,
          byLang: {}
        }
      };
      setLocale(config.uiLocale);
      this.openaiProvider.updateConfig(config.openai);
      this.bindDocumentEvents();
      this.unsubscribeDownloads = downloadManager.subscribe(() => this.onDownloadsChange());
      void this.initTranslate();
    }
    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }
    notify() {
      if (this.destroyed) {
        return;
      }
      for (const listener of this.listeners) {
        listener();
      }
    }
    save() {
      saveConfig(this.state.config);
    }
    get translator() {
      return this.renderer?.instance.translator;
    }
    async initTranslate() {
      const options = {
        from: this.state.config.language.from || "auto",
        to: this.state.config.language.to || normalizeLanguageTag(navigator.languages[0]) || "en"
      };
      const ctrl = await useTranslate(options);
      if (this.destroyed) {
        return;
      }
      this.renderer = ctrl;
      this.state.cache = ctrl.instance.translateCache;
      ctrl.instance.useHTML = this.state.config.mode === "html";
      ctrl.instance.batchSize = this.state.config.batchSize;
      ctrl.instance.mode = this.state.config.displayMode;
      ctrl.instance.bilingualStyle = this.state.config.bilingualStyle;
      ctrl.instance.bilingualCustomCss = this.state.config.bilingualCustomCss;
      ctrl.instance.onBusyChange = (busy) => {
        const wasBusy = this.state.ball.busy;
        this.state.ball.busy = busy;
        if (wasBusy && !busy && this.state.ball.translated) {
          this.showToast(t("toast_page_translated"));
        }
        this.notify();
      };
      const translator = ctrl.instance.translator;
      translator.registerProvider("openai", this.openaiProvider);
      if (this.state.config.provider === "openai") {
        translator.setProvider("openai");
      }
      if (!this.state.config.language.to) {
        this.state.config.language = { ...this.state.config.language, to: ctrl.instance.language.to };
      }
      this.updateDisabled();
      this.state.ball.busy = ctrl.isBusy();
      this.cleanupUrlWatch = useWatchUrlChange((newUrl, oldUrl) => {
        if (newUrl === oldUrl) {
          return;
        }
        this.detectedFrom = null;
        if (!this.state.ball.translated) {
          return;
        }
        void (async () => {
          if (this.state.config.language.from === "auto") {
            const detected = await this.resolvePageLanguage(false);
            if (!detected || this.destroyed || !this.state.ball.translated) {
              return;
            }
          }
          ctrl.instance.clearElements();
          ctrl.start();
          this.state.ball.busy = ctrl.isBusy();
          this.notify();
        })();
      });
      logger.info(`Translation engine initialized, from=${options.from ?? "auto"}, to=${options.to}`);
      this.notify();
    }
    updateDisabled() {
      const language = this.renderer?.instance.language;
      const from = language?.from ?? this.state.config.language.from;
      const to = language?.to ?? this.state.config.language.to;
      this.state.ball.disabled = !to || !!from && from !== "auto" && from === to;
    }
    getChromeTranslator() {
      const provider = this.translator?.getProvider("chrome");
      return provider instanceof ChromeTranslator ? provider : void 0;
    }
    detectPageLanguage(allowDownload) {
      const translator = this.translator;
      if (!translator) {
        return Promise.reject(new Error("Translation engine not initialized"));
      }
      if (this.detectedFrom) {
        return Promise.resolve(this.detectedFrom);
      }
      if (!this.detectionPromise) {
        this.detectionPromise = translator.detectPageLanguage({ allowDownload }).then((language) => {
          this.detectedFrom = language;
          return language;
        }).finally(() => {
          this.detectionPromise = null;
        });
      }
      return this.detectionPromise;
    }
    bindDocumentEvents() {
      document.addEventListener("mousedown", this.onDocumentMouseDown);
      document.addEventListener("mouseup", this.onDocumentMouseUp);
      document.addEventListener("keydown", this.onDocumentKeyDown);
      window.addEventListener("scroll", this.onViewportChange, true);
      window.addEventListener("resize", this.onViewportChange);
    }
    destroy() {
      this.destroyed = true;
      this.unsubscribeDownloads?.();
      document.removeEventListener("mousedown", this.onDocumentMouseDown);
      document.removeEventListener("mouseup", this.onDocumentMouseUp);
      document.removeEventListener("keydown", this.onDocumentKeyDown);
      window.removeEventListener("scroll", this.onViewportChange, true);
      window.removeEventListener("resize", this.onViewportChange);
      clearTimeout(this.toastTimer);
      clearTimeout(this.selectionTimer);
      this.cleanupUrlWatch?.();
      this.listeners.clear();
    }
    isEventInsideHost(e) {
      return !!this.host && e.composedPath().includes(this.host);
    }
    hideSelection() {
      clearTimeout(this.selectionTimer);
      this.state.selection.phase = "hidden";
      this.notify();
    }


toggleTranslate() {
      void this.handleBallClick();
    }
    async handleBallClick() {
      if (this.state.ball.disabled) {
        this.showToast(t("toast_disabled"));
        return;
      }
      if (this.state.ball.downloading) {
        this.openSettings("downloads");
        return;
      }
      const ctrl = this.renderer;
      if (!ctrl) {
        return;
      }
      if (ctrl.isTranslating()) {
        ctrl.stop();
        ctrl.instance.clearElements();
        this.state.ball.translated = false;
        this.state.ball.busy = false;
        this.showToast(t("toast_restored"));
        logger.info("Translate stopped (toggle off)");
        this.notify();
        return;
      }
      if (this.state.config.provider === "chrome") {
        const ready = await this.ensureModelForTranslation();
        if (!ready) {
          return;
        }
      } else if (this.state.config.language.from === "auto") {
        const detected = await this.resolvePageLanguage(false);
        if (!detected) {
          return;
        }
        if (this.state.ball.disabled) {
          this.showToast(t("toast_disabled"));
          return;
        }
      }
      this.startPageTranslation();
    }
    async resolvePageLanguage(allowDownload) {
      const ctrl = this.renderer;
      const translator = this.translator;
      if (!ctrl || !translator) {
        return null;
      }
      try {
        const detected = await this.detectPageLanguage(allowDownload);
        this.detectedFrom = detected;
        const to = this.state.config.language.to;
        if (to) {
          ctrl.instance.setLanguage({ from: detected, to });
        }
        this.updateDisabled();
        this.notify();
        return detected;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`Language detection failed: ${msg}`);
        this.showToast(t("toast_download_failed"));
        return null;
      }
    }
    startPageTranslation() {
      const ctrl = this.renderer;
      if (!ctrl) {
        return;
      }
      ctrl.start();
      this.state.ball.translated = true;
      this.state.ball.busy = ctrl.isBusy();
      logger.info(`Translate started (${ctrl.instance.language.from}→${ctrl.instance.language.to})`);
      this.notify();
    }
    async ensureModelForTranslation() {
      const ctrl = this.renderer;
      const translator = this.translator;
      if (!ctrl || !translator) {
        return false;
      }
      const to = this.state.config.language.to;
      if (!to) {
        return false;
      }
      let from = this.state.config.language.from;
      if (from === "auto") {
        const detectorAvailability = await translator.getDetectorAvailability();
        const needsDetectorDownload = detectorAvailability === "downloadable" || detectorAvailability === "downloading";
        const detected = await this.resolvePageLanguage(true);
        if (!detected) {
          return false;
        }
        from = detected;
        if (needsDetectorDownload) {
          this.showToast(t("toast_language_detected", { lang: from.toUpperCase() }));
          void this.refreshModelStatus();
          this.notify();
          return false;
        }
        if (this.state.ball.disabled) {
          this.showToast(t("toast_disabled"));
          return false;
        }
      }
      const chrome = this.getChromeTranslator();
      if (!chrome) {
        return true;
      }
      const availability = await chrome.availability(from, to);
      if (availability === "available") {
        return true;
      }
      if (availability === "downloadable" || availability === "downloading") {
        const requiredPacks = requiredPackLanguages(from, to);
        const packsReady = requiredPacks.length > 0 && requiredPacks.every((language) => this.state.packAvailability.byLang[language] === "available");
        if (packsReady) {
          try {
            await chrome.prepare(from, to);
            return true;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logger.error(`Preparing translator failed: ${msg}`);
            return false;
          }
        }
        void chrome.prepare(from, to).catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          logger.error(`Model download failed: ${msg}`);
        });
        this.showToast(t("toast_download_started"));
        void this.refreshModelStatus();
        return false;
      }
      this.showToast(t("toast_pair_unsupported"));
      return false;
    }
    onDownloadsChange() {
      if (this.destroyed) {
        return;
      }
      const previous = this.state.downloads;
      const tasks = downloadManager.getTasks();
      const active = tasks.filter((task) => task.status === "downloading");
      this.state.downloads = tasks;
      this.state.ball.downloading = active.length > 0;
      this.state.ball.downloadPercent = active.length > 0 ? Math.max(...active.map((task) => task.percent)) : 0;
      const signature = tasks.map((task) => `${task.id}:${task.status}`).join("|");
      if (signature !== this.lastDownloadSignature) {
        const previousById = new Map(previous.map((task) => [task.id, task]));
        this.lastDownloadSignature = signature;
        for (const task of tasks) {
          const old = previousById.get(task.id);
          const wasActive = !old || old.status === "downloading";
          if (wasActive && task.status === "done") {
            if (task.type === "translator") {
              const byLang = { ...this.state.packAvailability.byLang };
              for (const language of requiredPackLanguages(task.from, task.to)) {
                byLang[language] = "available";
              }
              this.state.packAvailability = { ...this.state.packAvailability, byLang };
              this.showToast(t("toast_model_ready"));
            } else {
              this.state.packAvailability = { ...this.state.packAvailability, detectorAvailability: "available" };
            }
            void this.refreshModelStatus();
          } else if (wasActive && task.status === "error") {
            this.showToast(t("toast_download_failed"));
            void this.refreshModelStatus();
          }
        }
      }
      this.notify();
    }
    async refreshModelStatus() {
      const translator = this.translator;
      if (!translator || this.destroyed) {
        return;
      }
      const config = this.state.config;
      const fromConfig = config.language.from;
      const to = config.language.to;
      const provider = config.provider;
      const requestId = ++this.modelStatusRequestId;
      let effectiveFrom = fromConfig;
      let detectorAvailability;
      this.state.modelStatus = {
        loading: true,
        provider,
        from: fromConfig,
        to,
        availability: this.state.modelStatus.availability,
        detectorAvailability: this.state.modelStatus.detectorAvailability
      };
      this.notify();
      try {
        if (provider === "chrome" && fromConfig === "auto") {
          detectorAvailability = await translator.getDetectorAvailability();
          if (detectorAvailability === "downloadable" || detectorAvailability === "downloading") {
            effectiveFrom = this.detectedFrom ?? "";
          } else {
            effectiveFrom = await this.detectPageLanguage(false);
          }
        }
        let availability = "unknown";
        if (provider === "openai") {
          availability = "unsupported";
        } else if (effectiveFrom && to) {
          const chrome = this.getChromeTranslator();
          availability = chrome ? await chrome.availability(effectiveFrom, to) : "unsupported";
        }
        if (requestId !== this.modelStatusRequestId || this.destroyed) {
          return;
        }
        this.state.modelStatus = {
          loading: false,
          provider,
          from: effectiveFrom || fromConfig,
          to,
          availability,
          detectorAvailability
        };
      } catch (err) {
        if (requestId !== this.modelStatusRequestId || this.destroyed) {
          return;
        }
        this.state.modelStatus = {
          loading: false,
          provider,
          from: effectiveFrom || fromConfig,
          to,
          availability: "unavailable",
          detectorAvailability,
          error: err instanceof Error ? err.message : String(err)
        };
      }
      this.notify();
    }
    maybeRefreshModelStatus() {
      if (this.state.settingsOpen && this.state.activeTab === "downloads") {
        void this.refreshModelStatus();
        void this.refreshPackStatus();
      }
    }
    async refreshPackStatus() {
      const translator = this.translator;
      if (!translator || this.destroyed) {
        return;
      }
      const chrome = this.getChromeTranslator();
      const requestId = ++this.packStatusRequestId;
      this.state.packAvailability = { ...this.state.packAvailability, loading: true };
      this.notify();
      try {
        const results = await Promise.all(LANGUAGE_PACK_CODES.map(async (language) => {
          const availability = chrome ? await chrome.availability("en", language) : "unsupported";
          return [language, availability];
        }));
        const detectorAvailability = await translator.getDetectorAvailability();
        if (requestId !== this.packStatusRequestId || this.destroyed) {
          return;
        }
        const byLang = { ...this.state.packAvailability.byLang };
        for (const [language, availability] of results) {
          if (availability !== "downloadable" || byLang[language] !== "available") {
            byLang[language] = availability;
          }
        }
        this.state.packAvailability = {
          loading: false,
          checked: true,
          byLang,
          detectorAvailability
        };
      } catch (err) {
        if (requestId !== this.packStatusRequestId || this.destroyed) {
          return;
        }
        logger.error(`Pack status check failed: ${err instanceof Error ? err.message : String(err)}`);
        this.state.packAvailability = { ...this.state.packAvailability, loading: false, checked: true };
      }
      this.notify();
    }
    async downloadLanguagePack(language) {
      const chrome = this.getChromeTranslator();
      if (!chrome) {
        return;
      }
      try {
        await chrome.prepare("en", language);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`Language pack download failed (${language}): ${msg}`);
      }
      await this.refreshModelStatus();
      this.maybeRefreshModelStatus();
    }
    async downloadDetector() {
      const translator = this.translator;
      if (!translator) {
        return;
      }
      try {
        await translator.prepareLanguageDetector();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`Language detector download failed: ${msg}`);
      }
      await this.refreshModelStatus();
      this.maybeRefreshModelStatus();
    }
    async downloadCurrentModel() {
      const translator = this.translator;
      if (!translator) {
        return;
      }
      const config = this.state.config;
      const status = this.state.modelStatus;
      try {
        if (config.provider !== "chrome") {
          return;
        }
        const needsDetectorDownload = status.detectorAvailability === "downloadable" || status.detectorAvailability === "downloading";
        if (config.language.from === "auto" && needsDetectorDownload) {
          await translator.prepareLanguageDetector();
          this.detectedFrom = null;
          await this.refreshModelStatus();
          if (!this.detectedFrom) {
            this.detectedFrom = await this.detectPageLanguage(false);
          }
          return;
        }
        const from = status.from && status.from !== "auto" ? status.from : this.detectedFrom ?? "";
        const chrome = this.getChromeTranslator();
        if (from && config.language.to && chrome) {
          await chrome.prepare(from, config.language.to);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`Download failed: ${msg}`);
        this.showToast(t("toast_download_failed"));
      }
      await this.refreshModelStatus();
    }
    async retryDownload(task) {
      const operator = task.type === "detector" ? "Language detector" : "Language pack";
      try {
        if (task.type === "detector") {
          await this.translator?.prepareLanguageDetector();
          this.detectedFrom = null;
        } else if (task.from && task.to) {
          await this.getChromeTranslator()?.prepare(task.from, task.to);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`${operator} retry failed: ${msg}`);
        this.showToast(t("toast_download_failed"));
      }
      await this.refreshModelStatus();
      this.maybeRefreshModelStatus();
    }
    setBallDock(side, topPct) {
      const pct = clamp(Math.round(topPct), 8, 92);
      this.state.config.side = side;
      this.state.config.position = { x: "", y: `${pct}%` };
      this.save();
      this.notify();
    }


setTheme(theme) {
      this.state.config.theme = theme;
      this.save();
      this.notify();
    }
    cycleTheme() {
      const order = ["auto", "light", "dark"];
      const next = order[(order.indexOf(this.state.config.theme) + 1) % order.length];
      this.setTheme(next);
      const key = next === "auto" ? "theme_toast_auto" : next === "light" ? "theme_toast_light" : "theme_toast_dark";
      this.showToast(t(key));
    }
    setLocale(locale) {
      this.state.uiLocale = locale;
      this.state.config.uiLocale = locale;
      saveConfig(this.state.config);
      setLocale(locale);
      this.notify();
    }
    get resolvedLocale() {
      return resolveLocale(this.state.uiLocale);
    }


openSettings(tab) {
      if (tab) {
        this.state.activeTab = tab;
      }
      this.state.settingsOpen = true;
      this.state.cacheVersion++;
      this.state.logVersion++;
      this.notify();
      if (this.state.activeTab === "downloads") {
        void this.refreshModelStatus();
        void this.refreshPackStatus();
      }
      if (this.state.config.provider === "openai" && this.state.models.list.length === 0) {
        void this.fetchModels();
      }
    }
    closeSettings() {
      this.state.settingsOpen = false;
      this.notify();
    }
    setTab(tab) {
      this.state.activeTab = tab;
      if (tab === "cache") {
        this.state.cacheVersion++;
      }
      if (tab === "logs") {
        this.state.logVersion++;
      }
      this.notify();
      if (tab === "downloads") {
        void this.refreshModelStatus();
        void this.refreshPackStatus();
      }
    }
    async setLanguage(target, value) {
      this.state.config.language = { ...this.state.config.language, [target]: value };
      if (target === "from") {
        this.detectedFrom = value === "auto" ? null : value;
      }
      this.save();
      logger.info(`Language changed: ${target}=${value}`);
      const ctrl = this.renderer;
      if (!ctrl) {
        this.updateDisabled();
        this.notify();
        return;
      }
      const fromConfig = this.state.config.language.from;
      const to = target === "to" ? value : this.state.config.language.to;
      const from = fromConfig === "auto" ? this.detectedFrom ?? "auto" : fromConfig;
      if (target === "to" && fromConfig === "auto" && !this.detectedFrom) {
        this.detectedFrom = null;
      }
      ctrl.instance.setLanguage({ from, to });
      this.updateDisabled();
      this.notify();
      this.maybeRefreshModelStatus();
    }
    setMode(mode) {
      this.state.config.mode = mode;
      if (this.renderer) {
        this.renderer.instance.useHTML = mode === "html";
      }
      this.save();
      this.notify();
    }
    setDisplayMode(mode) {
      this.state.config.displayMode = mode;
      if (this.renderer) {
        this.renderer.instance.mode = mode;
      }
      this.save();
      this.notify();
    }
    setBilingualStyle(style) {
      if (style === "custom" && !this.state.config.bilingualCustomCss.trim()) {
        this.state.config.bilingualCustomCss = DEFAULT_BILINGUAL_CUSTOM_CSS;
      }
      this.state.config.bilingualStyle = style;
      this.renderer?.instance.setBilingualStyle(style, this.state.config.bilingualCustomCss);
      this.save();
      this.notify();
    }
    setBilingualCustomCss(css) {
      const value = css.slice(0, MAX_BILINGUAL_CUSTOM_CSS_LENGTH);
      this.state.config.bilingualCustomCss = value;
      this.renderer?.instance.setBilingualStyle(this.state.config.bilingualStyle, value);
      this.save();
      this.notify();
    }
    setBatchSize(value) {
      const size = clamp(Math.round(value || 1), 1, 50);
      this.state.config.batchSize = size;
      if (this.renderer) {
        this.renderer.instance.batchSize = size;
      }
      this.save();
      this.notify();
    }
    setSelectionTranslate(value) {
      this.state.config.selectionTranslate = value;
      if (!value) {
        this.hideSelection();
      }
      this.save();
      this.notify();
    }
    setProvider(value) {
      this.state.config.provider = value;
      this.translator?.setProvider(value);
      this.save();
      if (value === "openai") {
        void this.fetchModels();
      }
      this.notify();
      this.maybeRefreshModelStatus();
    }
    setOpenAIField(field, value) {
      const openai = this.state.config.openai;
      if (field === "temperature" || field === "maxTokens") {
        const num = Number(value);
        if (Number.isFinite(num)) {
          openai[field] = num;
        }
      } else {
        openai[field] = value;
      }
      this.openaiProvider.updateConfig(openai);
      this.save();
      this.notify();
    }
    toggleApiKeyVisible() {
      this.state.apiKeyVisible = !this.state.apiKeyVisible;
      this.notify();
    }
    async fetchModels() {
      if (this.state.models.loading) {
        return;
      }
      this.state.models.loading = true;
      this.state.models.error = "";
      this.notify();
      try {
        const list = await this.openaiProvider.fetchModels();
        this.state.models.list = list;
        if (list.length > 0 && !list.includes(this.state.config.openai.model)) {
          this.setOpenAIField("model", list[0]);
        }
      } catch (err) {
        this.state.models.error = err instanceof Error ? err.message : "Unknown error";
      } finally {
        this.state.models.loading = false;
        this.notify();
      }
    }
    resetToDefault() {
      this.showConfirm({
        title: t("reset_title"),
        message: t("reset_message"),
        confirmText: t("reset_confirm"),
        cancelText: t("cancel"),
        danger: true,
        onConfirm: () => {
          const defaults = structuredClone(DEFAULT_CONFIG);
          defaults.language.to = defaults.language.to || normalizeLanguageTag(navigator.languages[0]) || "en";
          this.state.config = defaults;
          saveConfig(defaults);
          this.openaiProvider.updateConfig(defaults.openai);
          this.detectedFrom = null;
          const ctrl = this.renderer;
          if (ctrl) {
            ctrl.instance.useHTML = defaults.mode === "html";
            ctrl.instance.batchSize = defaults.batchSize;
            ctrl.instance.mode = defaults.displayMode;
            ctrl.instance.setBilingualStyle(defaults.bilingualStyle, defaults.bilingualCustomCss);
            ctrl.instance.translator.setProvider("chrome");
            if (ctrl.isTranslating()) {
              ctrl.stop();
              ctrl.instance.clearElements();
            }
            ctrl.instance.setLanguage({ from: defaults.language.from, to: defaults.language.to });
          }
          this.state.ball.translated = false;
          this.state.ball.busy = false;
          this.state.models = { list: [], loading: false, error: "" };
          this.state.apiKeyVisible = false;
          this.state.uiLocale = defaults.uiLocale;
          this.state.packSearch = "";
          this.state.packFilter = "all";
          this.state.modelStatus = {
            loading: false,
            provider: defaults.provider,
            from: defaults.language.from,
            to: defaults.language.to,
            availability: "unknown"
          };
          setLocale(defaults.uiLocale);
          this.state.settingsOpen = false;
          this.updateDisabled();
          this.showToast(t("reset_done"));
          logger.info("Settings reset to default");
          this.notify();
        }
      });
    }


showConfirm(options) {
      this.state.confirm = { ...options, open: true };
      this.notify();
    }
    closeConfirm() {
      this.state.confirm = { ...this.state.confirm, open: false, onConfirm: void 0 };
      this.notify();
    }
    confirmOk() {
      const callback = this.state.confirm.onConfirm;
      this.state.confirm = { ...this.state.confirm, open: false, onConfirm: void 0 };
      this.notify();
      callback?.();
    }
    showToast(message) {
      this.state.toast = { visible: true, message };
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => {
        this.state.toast.visible = false;
        this.notify();
      }, 2400);
      this.notify();
    }
    openEdit(key) {
      const cache2 = this.state.cache;
      if (!cache2) {
        return;
      }
      const item = cache2.info().items.find((entry) => entry.key === key);
      const parsed = parseCacheKey(key);
      if (!item || !parsed) {
        return;
      }
      this.state.edit = {
        open: true,
        key,
        from: parsed.from,
        to: parsed.to,
        text: parsed.text,
        value: item.value,
        freq: item.freq
      };
      this.notify();
    }
    closeEdit() {
      this.state.edit = { ...this.state.edit, open: false };
      this.notify();
    }
    saveEdit(value) {
      const cache2 = this.state.cache;
      const edit = this.state.edit;
      if (!cache2 || !edit.open) {
        return;
      }
      const nextValue = value.trim() || edit.value;
      cache2.set(edit.key, nextValue, edit.freq);
      this.state.edit = { ...edit, open: false };
      this.state.cacheVersion++;
      this.showToast(t("cache_updated"));
      this.notify();
    }
    deleteCacheEntry(key) {
      const cache2 = this.state.cache;
      if (!cache2) {
        return;
      }
      cache2.remove(key);
      this.state.cacheVersion++;
      this.showToast(t("cache_removed"));
      this.notify();
    }
    clearCache() {
      const cache2 = this.state.cache;
      if (!cache2 || cache2.info().totalItems === 0) {
        return;
      }
      this.showConfirm({
        title: t("confirm_clear_title"),
        message: t("confirm_clear_message"),
        confirmText: t("clear_all"),
        cancelText: t("cancel"),
        danger: true,
        onConfirm: () => {
          cache2.clear();
          this.state.cacheVersion++;
          this.showToast(t("cache_cleared"));
          this.notify();
        }
      });
    }
    clearLogs() {
      logger.clear();
      this.state.logVersion++;
      this.showToast(t("logs_cleared"));
      this.notify();
    }
    refreshLogs() {
      this.state.logVersion++;
      this.notify();
    }


openSelectionPopover(anchor) {
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      this.state.selection.posX = clamp(anchor.left, 12, Math.max(12, vw - 356));
      this.state.selection.posY = clamp(anchor.bottom + 8, 64, Math.max(64, vh - 220));
      this.state.selection.phase = "popover";
      this.state.selection.loading = true;
      this.state.selection.error = "";
      this.state.selection.translatedText = "";
      this.state.selection.cached = false;
      this.notify();
      void this.performSelectionTranslate();
    }
    retrySelection() {
      this.state.selection.loading = true;
      this.state.selection.error = "";
      this.notify();
      void this.performSelectionTranslate();
    }
    async performSelectionTranslate() {
      const selection = this.state.selection;
      const language = this.state.config.language;
      if (!language?.to) {
        selection.loading = false;
        selection.error = t("selection_error");
        this.notify();
        return;
      }
      try {
        let from = language.from;
        if (from === "auto") {
          from = this.detectedFrom ?? await this.detectPageLanguage(this.state.config.provider === "chrome");
        }
        selection.from = from ?? "";
        selection.to = language.to;
        if (from && from === language.to) {
          selection.translatedText = selection.selectedText;
          selection.loading = false;
          this.notify();
          return;
        }
        logger.info(`Selection translate started (${from}→${language.to})`);
        const translator = this.translator;
        let openaiProvider = translator.getProvider("openai");
        if (!openaiProvider) {
          openaiProvider = new OpenAITranslator();
          translator.registerProvider("openai", openaiProvider);
        }
        openaiProvider.updateConfig(this.state.config.openai);
        translator.setProvider(this.state.config.provider);
        const cache2 = this.state.cache;
        const cacheKey = `${from}->${language.to}:${selection.selectedText}`;
        const cached = cache2?.get(cacheKey);
        if (cached) {
          selection.translatedText = cached;
          selection.cached = true;
          selection.loading = false;
          logger.info(`Selection translate cache hit (${from}→${language.to})`);
          this.notify();
          return;
        }
        const result = await translator.translate({
          from,
          to: language.to,
          text: selection.selectedText
        });
        cache2?.set(cacheKey, result);
        this.state.cacheVersion++;
        selection.translatedText = result;
        selection.cached = false;
        selection.loading = false;
        logger.info(`Selection translate completed (${from}→${language.to})`);
        this.notify();
      } catch (e) {
        const msg = typeof e === "string" ? e : e?.message ?? "";
        selection.loading = false;
        selection.error = msg || t("selection_error");
        logger.error(`Selection translate failed: ${msg}`);
        this.notify();
      }
    }
    copySelection() {
      const text = this.state.selection.translatedText;
      if (!text) {
        return;
      }
      try {
        _GM_setClipboard(text, "text");
      } catch {
        void navigator.clipboard?.writeText(text).catch(() => {
        });
      }
      this.showToast(t("toast_copied"));
    }
    closeSelection() {
      this.state.selection.phase = "hidden";
      this.notify();
    }


getLogs() {
      return logger.getAll();
    }
  }
  const SVG = {
    translate: '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 3.6h7.2M5.1 1.75V3.6"/><path d="M7.1 3.6c-.55 3-2.25 5.3-4.85 6.55"/><path d="M3.25 6.2c.85 1.35 2.1 2.4 3.55 3.05"/><path d="M8.3 14.25 11.4 6.6l3.1 7.65M9.3 12h4.2"/></svg>',
    translateSm: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 3.6h7.2M5.1 1.75V3.6"/><path d="M7.1 3.6c-.55 3-2.25 5.3-4.85 6.55"/><path d="M3.25 6.2c.85 1.35 2.1 2.4 3.55 3.05"/><path d="M8.3 14.25 11.4 6.6l3.1 7.65M9.3 12h4.2"/></svg>',
    loader: '<svg class="ct-icon-spin" width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="8" cy="8" r="5.5" stroke-opacity="0.22"/><path d="M8 2.5A5.5 5.5 0 0 1 13.5 8"/></svg>',
    setting: '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7.22 1.85L8.78 1.85L9.09 3.48L10.43 4.04L11.80 3.10L12.90 4.20L11.96 5.57L12.52 6.91L14.15 7.22L14.15 8.78L12.52 9.09L11.96 10.43L12.90 11.80L11.80 12.90L10.43 11.96L9.09 12.52L8.78 14.15L7.22 14.15L6.91 12.52L5.57 11.96L4.20 12.90L3.10 11.80L4.04 10.43L3.48 9.09L1.85 8.78L1.85 7.22L3.48 6.91L4.04 5.57L3.10 4.20L4.20 3.10L5.57 4.04L6.91 3.48Z"/><circle cx="8" cy="8" r="2.1"/></svg>',
    copy: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2"/></svg>',
    close: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    closeMd: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    database: '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v4c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8v4c0 1.1 2.2 2 5 2s5-.9 5-2V8"/></svg>',
    logs: '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M3 8h10M3 11.5h6"/></svg>',
    download: '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.25v7.25"/><path d="M4.75 6.5 8 9.75l3.25-3.25"/><path d="M2.75 12.75h10.5"/></svg>',
    tabDownloads: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.25v7.25"/><path d="M4.75 6.5 8 9.75l3.25-3.25"/><path d="M2.75 12.75h10.5"/></svg>',
    tabGeneral: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7.22 1.85L8.78 1.85L9.09 3.48L10.43 4.04L11.80 3.10L12.90 4.20L11.96 5.57L12.52 6.91L14.15 7.22L14.15 8.78L12.52 9.09L11.96 10.43L12.90 11.80L11.80 12.90L10.43 11.96L9.09 12.52L8.78 14.15L7.22 14.15L6.91 12.52L5.57 11.96L4.20 12.90L3.10 11.80L4.04 10.43L3.48 9.09L1.85 8.78L1.85 7.22L3.48 6.91L4.04 5.57L3.10 4.20L4.20 3.10L5.57 4.04L6.91 3.48Z"/><circle cx="8" cy="8" r="2.1"/></svg>',
    tabTranslate: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h7M6 2.5V4M8 4c-.4 2.4-1.8 4.4-4 5.5M4.8 6.5c.8 1.2 2 2.2 3.4 2.8"/><path d="M9.5 13.5 11.8 8l2.2 5.5M10.2 11.8h3.1"/></svg>',
    tabCache: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v4c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8v4c0 1.1 2.2 2 5 2s5-.9 5-2V8"/></svg>',
    tabLogs: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M3 8h10M3 11.5h6"/></svg>',
    moon: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 9.8A5.5 5.5 0 0 1 6.2 2.5 5.5 5.5 0 1 0 13.5 9.8Z"/></svg>',
    chevron: '<svg class="ct-select-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6.5 8 10l3.5-3.5"/></svg>',
    chevronSm: '<svg class="ct-select-chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6.5 8 10l3.5-3.5"/></svg>',
    eye: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="1.8"/></svg>',
    search: '<svg class="ct-input-prefix" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>',
    refresh: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7M13.5 2.5v2.8h-2.8"/></svg>',
    edit: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11.3 2.7a1.5 1.5 0 0 1 2.1 2.1L5.8 12.4 3 13l.6-2.8 7.7-7.5Z"/></svg>',
    trash: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5"/></svg>',
    alert: '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.5"/><path d="M8 5v3.5M8 11h.01"/></svg>'
  };
  function icon(name) {
    return svgFromString(SVG[name]);
  }
  const styles = ':host{all:initial;display:contents}:host,:host([data-theme="light"]){--ct-font-sans: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;--ct-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;--ct-text-xs: 12px;--ct-leading-xs: 16px;--ct-text-sm: 13px;--ct-leading-sm: 20px;--ct-text-base: 16px;--ct-leading-base: 24px;--ct-text-lg: 20px;--ct-leading-lg: 28px;--ct-font-regular: 400;--ct-font-medium: 500;--ct-font-semibold: 600;--ct-space-1: 4px;--ct-space-2: 8px;--ct-space-3: 12px;--ct-space-4: 16px;--ct-space-5: 20px;--ct-space-6: 24px;--ct-space-8: 32px;--ct-radius-control: 8px;--ct-radius-panel: 12px;--ct-radius-full: 9999px;--ct-duration-fast: .12s;--ct-duration-normal: .18s;--ct-ease-standard: cubic-bezier(.2, 0, 0, 1);--ct-ease-snap: cubic-bezier(.22, 1.08, .36, 1);--ct-bg-surface: #ffffff;--ct-bg-subtle: #f6f7f8;--ct-bg-muted: #eceef1;--ct-bg-active: #e2e5e9;--ct-bg-backdrop: rgba(15, 23, 32, .36);--ct-border-subtle: #e6e8ec;--ct-border-default: #cfd4dc;--ct-border-strong: #9aa2ad;--ct-text-primary: #181a1c;--ct-text-secondary: #4b525a;--ct-text-tertiary: #676f78;--ct-text-disabled: #9ba3ad;--ct-accent-brand: #00c4b6;--ct-accent-solid: #00857b;--ct-accent-solid-hover: #007269;--ct-accent-solid-active: #006159;--ct-accent-text: #007a71;--ct-accent-tint: rgba(0, 196, 182, .12);--ct-on-accent: #ffffff;--ct-focus-ring: rgba(0, 196, 182, .35);--ct-success-text: #157347;--ct-success-bg: #eaf6ef;--ct-warning-text: #9a5b00;--ct-warning-bg: #fef5e6;--ct-error-text: #c22727;--ct-error-bg: #fdf0f0;--ct-info-text: #1a5fb4;--ct-info-bg: #eef4fc;--ct-shadow-sm: 0 2px 8px rgba(15, 23, 32, .1), 0 1px 2px rgba(15, 23, 32, .06);--ct-shadow-md: 0 12px 32px rgba(15, 23, 32, .14), 0 2px 6px rgba(15, 23, 32, .08);--ct-glass-bg: rgba(255, 255, 255, .74);--ct-glass-shadow: 0 1px 0 var(--ct-border-subtle), 0 8px 20px rgba(15, 23, 32, .06);--host-bg: #fafbfc;--host-card: #ffffff;--host-text: #1f2328;--host-muted: #59636e;--host-border: #d8dee4}@media (prefers-color-scheme: dark){:host([data-theme="auto"]),:host(:not([data-theme])){--ct-bg-surface: #1a1c1e;--ct-bg-subtle: #222528;--ct-bg-muted: #2c3035;--ct-bg-active: #353a40;--ct-bg-backdrop: rgba(0, 0, 0, .6);--ct-border-subtle: #2c3036;--ct-border-default: #3d424a;--ct-border-strong: #5c636e;--ct-text-primary: #f0f2f4;--ct-text-secondary: #adb5bd;--ct-text-tertiary: #818992;--ct-text-disabled: #555c64;--ct-accent-brand: #00c4b6;--ct-accent-solid: #00c4b6;--ct-accent-solid-hover: #14d3c5;--ct-accent-solid-active: #00b0a3;--ct-accent-text: #2dd4c6;--ct-accent-tint: rgba(0, 196, 182, .16);--ct-on-accent: #092220;--ct-focus-ring: rgba(45, 212, 198, .4);--ct-success-text: #4ade80;--ct-success-bg: rgba(74, 222, 128, .14);--ct-warning-text: #fbbf24;--ct-warning-bg: rgba(251, 191, 36, .14);--ct-error-text: #f87171;--ct-error-bg: rgba(248, 113, 113, .14);--ct-info-text: #60a5fa;--ct-info-bg: rgba(96, 165, 250, .14);--ct-shadow-sm: 0 2px 10px rgba(0, 0, 0, .4), 0 0 0 1px var(--ct-border-subtle);--ct-shadow-md: 0 16px 40px rgba(0, 0, 0, .56), 0 0 0 1px var(--ct-border-default);--ct-glass-bg: rgba(26, 28, 30, .74);--ct-glass-shadow: 0 1px 0 var(--ct-border-subtle), 0 8px 20px rgba(0, 0, 0, .28);--host-bg: #111315;--host-card: #16181b;--host-text: #e6edf3;--host-muted: #8b949e;--host-border: #262b31}}:host([data-theme="dark"]){--ct-bg-surface: #1a1c1e;--ct-bg-subtle: #222528;--ct-bg-muted: #2c3035;--ct-bg-active: #353a40;--ct-bg-backdrop: rgba(0, 0, 0, .6);--ct-border-subtle: #2c3036;--ct-border-default: #3d424a;--ct-border-strong: #5c636e;--ct-text-primary: #f0f2f4;--ct-text-secondary: #adb5bd;--ct-text-tertiary: #818992;--ct-text-disabled: #555c64;--ct-accent-brand: #00c4b6;--ct-accent-solid: #00c4b6;--ct-accent-solid-hover: #14d3c5;--ct-accent-solid-active: #00b0a3;--ct-accent-text: #2dd4c6;--ct-accent-tint: rgba(0, 196, 182, .16);--ct-on-accent: #092220;--ct-focus-ring: rgba(45, 212, 198, .4);--ct-success-text: #4ade80;--ct-success-bg: rgba(74, 222, 128, .14);--ct-warning-text: #fbbf24;--ct-warning-bg: rgba(251, 191, 36, .14);--ct-error-text: #f87171;--ct-error-bg: rgba(248, 113, 113, .14);--ct-info-text: #60a5fa;--ct-info-bg: rgba(96, 165, 250, .14);--ct-shadow-sm: 0 2px 10px rgba(0, 0, 0, .4), 0 0 0 1px var(--ct-border-subtle);--ct-shadow-md: 0 16px 40px rgba(0, 0, 0, .56), 0 0 0 1px var(--ct-border-default);--ct-glass-bg: rgba(26, 28, 30, .74);--ct-glass-shadow: 0 1px 0 var(--ct-border-subtle), 0 8px 20px rgba(0, 0, 0, .28);--host-bg: #111315;--host-card: #16181b;--host-text: #e6edf3;--host-muted: #8b949e;--host-border: #262b31}@media (prefers-reduced-motion: reduce){*,*:before,*:after{animation-duration:.01ms!important;transition-duration:.01ms!important}}*,*:before,*:after{box-sizing:border-box}.ct-root{font-family:var(--ct-font-sans);font-size:var(--ct-text-sm);line-height:var(--ct-leading-sm);color:var(--ct-text-primary);-webkit-font-smoothing:antialiased}.ct-root button,.ct-root input,.ct-root select,.ct-root textarea{font-family:inherit}.ct-focus:focus-visible,.ct-btn:focus-visible,.ct-tab:focus-visible,.ct-switch:focus-visible,.ct-seg-btn:focus-visible{outline:2px solid var(--ct-accent-brand);outline-offset:2px}.ct-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:var(--ct-radius-control);font-size:var(--ct-text-sm);font-weight:var(--ct-font-medium);line-height:1;border:1px solid transparent;cursor:pointer;-webkit-user-select:none;user-select:none;white-space:nowrap;transition:background var(--ct-duration-fast) var(--ct-ease-standard),border-color var(--ct-duration-fast) var(--ct-ease-standard),color var(--ct-duration-fast) var(--ct-ease-standard),transform var(--ct-duration-fast) var(--ct-ease-standard)}.ct-btn:active:not(:disabled){transform:scale(.98)}.ct-btn:disabled{opacity:.45;pointer-events:none}.ct-btn-sm{height:28px;padding:0 10px;font-size:var(--ct-text-xs)}.ct-btn-icon{width:28px;height:28px;padding:0}.ct-btn-icon-md{width:32px;height:32px;padding:0}.ct-btn-primary{background:var(--ct-accent-solid);color:var(--ct-on-accent)}.ct-btn-primary:hover:not(:disabled){background:var(--ct-accent-solid-hover)}.ct-btn-primary:active:not(:disabled){background:var(--ct-accent-solid-active)}.ct-btn-secondary{background:var(--ct-bg-surface);border-color:var(--ct-border-default);color:var(--ct-text-primary)}.ct-btn-secondary:hover:not(:disabled){background:var(--ct-bg-subtle);border-color:var(--ct-border-strong)}.ct-btn-secondary:active:not(:disabled){background:var(--ct-bg-muted)}.ct-btn-ghost{background:transparent;color:var(--ct-text-secondary)}.ct-btn-ghost:hover:not(:disabled){background:var(--ct-bg-muted);color:var(--ct-text-primary)}.ct-btn-ghost:active:not(:disabled){background:var(--ct-bg-active)}.ct-btn-danger{background:transparent;color:var(--ct-text-secondary)}.ct-btn-danger:hover:not(:disabled){background:var(--ct-error-bg);color:var(--ct-error-text)}.ct-input,.ct-select,.ct-textarea{width:100%;background:var(--ct-bg-surface);color:var(--ct-text-primary);border:1px solid var(--ct-border-default);border-radius:var(--ct-radius-control);font-size:var(--ct-text-sm);line-height:var(--ct-leading-sm);transition:border-color var(--ct-duration-fast) var(--ct-ease-standard),box-shadow var(--ct-duration-fast) var(--ct-ease-standard)}.ct-input,.ct-select{height:32px;padding:0 10px}.ct-select{appearance:none;padding-right:30px;cursor:pointer}.ct-select-wrap{position:relative;display:flex;align-items:center}.ct-select-chevron{position:absolute;right:9px;pointer-events:none;color:var(--ct-text-tertiary)}.ct-textarea{min-height:84px;padding:8px 10px;resize:vertical}.ct-input::placeholder,.ct-textarea::placeholder{color:var(--ct-text-tertiary)}.ct-input:hover:not(:disabled):not(:read-only),.ct-select:hover:not(:disabled),.ct-textarea:hover:not(:disabled):not(:read-only){border-color:var(--ct-border-strong)}.ct-input:focus,.ct-select:focus,.ct-textarea:focus{outline:none;border-color:var(--ct-accent-brand);box-shadow:0 0 0 3px var(--ct-focus-ring)}.ct-input:read-only,.ct-textarea:read-only{background:var(--ct-bg-subtle);color:var(--ct-text-secondary);cursor:default}.ct-switch{position:relative;width:36px;height:20px;border-radius:var(--ct-radius-full);border:none;padding:0;background:var(--ct-border-strong);cursor:pointer;flex-shrink:0;transition:background var(--ct-duration-fast) var(--ct-ease-standard)}.ct-switch[aria-checked=true]{background:var(--ct-accent-brand)}.ct-switch-thumb{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:var(--ct-radius-full);background:#fff;box-shadow:0 1px 2px #0003;transition:transform var(--ct-duration-fast) var(--ct-ease-standard)}.ct-switch[aria-checked=true] .ct-switch-thumb{transform:translate(16px)}.ct-seg{display:inline-flex;padding:3px;border-radius:var(--ct-radius-control);background:var(--ct-bg-subtle);border:1px solid var(--ct-border-subtle);gap:2px}.ct-seg-btn{height:26px;padding:0 10px;border:none;border-radius:6px;background:transparent;color:var(--ct-text-secondary);font-size:var(--ct-text-xs);font-weight:var(--ct-font-medium);cursor:pointer;transition:background var(--ct-duration-fast) var(--ct-ease-standard),color var(--ct-duration-fast) var(--ct-ease-standard),box-shadow var(--ct-duration-fast) var(--ct-ease-standard)}.ct-seg-btn:hover:not([aria-checked=true]){color:var(--ct-text-primary)}.ct-seg-btn[aria-checked=true]{background:var(--ct-bg-surface);color:var(--ct-text-primary);box-shadow:0 1px 2px #00000014}.ct-fab{--fab-size: 40px;--fab-expanded: 79px;--fab-radius: 20px;--fab-gap: 4px;--fab-main-size: 30px;--fab-sub-size: 28px;position:relative;display:inline-flex;flex-direction:column;align-items:center;box-sizing:border-box;width:var(--fab-size);height:var(--fab-size);padding:5px;border-radius:var(--fab-radius);background:var(--ct-bg-surface);border:none;box-shadow:var(--ct-shadow-sm);color:var(--ct-accent-text);overflow:hidden;-webkit-user-select:none;user-select:none;touch-action:none;cursor:grab;-webkit-tap-highlight-color:transparent;transform:translateZ(0) scale(1);transition:height var(--ct-duration-normal) var(--ct-ease-standard),background var(--ct-duration-fast) var(--ct-ease-standard),border-radius var(--ct-duration-fast) var(--ct-ease-standard),box-shadow var(--ct-duration-normal) var(--ct-ease-standard),transform var(--ct-duration-normal) var(--ct-ease-standard),opacity var(--ct-duration-fast) var(--ct-ease-standard)}.ct-fab[data-vdir=up]{flex-direction:column-reverse}.ct-fab[data-side=right]{transform-origin:right center}.ct-fab[data-side=left]{transform-origin:left center}.ct-fab-main,.ct-fab-settings{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;padding:0;border:none;border-radius:9999px;background:transparent;cursor:pointer;outline:none;transition:background var(--ct-duration-fast) var(--ct-ease-standard),color var(--ct-duration-fast) var(--ct-ease-standard),opacity var(--ct-duration-fast) var(--ct-ease-standard),transform var(--ct-duration-normal) var(--ct-ease-standard)}.ct-fab-main{width:var(--fab-main-size);height:var(--fab-main-size);background:var(--ct-accent-brand);color:#fff}.ct-fab-main svg,.ct-fab-main span{display:inline-flex;align-items:center;justify-content:center}.ct-fab-main:hover{background:#00b0a3}.ct-fab-main:active{transform:scale(.94)}.ct-fab-settings{width:var(--fab-sub-size);height:var(--fab-sub-size);color:var(--ct-text-secondary);opacity:0;pointer-events:none;margin-top:var(--fab-gap);transform:translateY(-6px) scale(.92)}.ct-fab[data-vdir=up] .ct-fab-settings{margin-top:0;margin-bottom:var(--fab-gap);transform:translateY(6px) scale(.92)}.ct-fab-settings:hover{background:var(--ct-bg-muted);color:var(--ct-text-primary)}.ct-fab-settings:active{transform:translateY(0) scale(.92);background:var(--ct-bg-active)}.ct-fab-divider{width:16px;height:1px;background:var(--ct-border-subtle);flex-shrink:0;margin-top:4px;opacity:0;transition:opacity var(--ct-duration-fast) var(--ct-ease-standard)}.ct-fab[data-vdir=up] .ct-fab-divider{margin-top:0;margin-bottom:4px}.ct-fab:not([data-dragging=true]):not([data-hover-suppressed=true]):hover,.ct-fab:not([data-dragging=true]):has(:focus-visible),.ct-fab[data-expanded=true]{height:var(--fab-expanded);box-shadow:var(--ct-shadow-md)}.ct-fab:not([data-dragging=true]):not([data-hover-suppressed=true]):hover .ct-fab-settings,.ct-fab:not([data-dragging=true]):has(:focus-visible) .ct-fab-settings,.ct-fab[data-expanded=true] .ct-fab-settings{opacity:1;pointer-events:auto;transform:translateY(0) scale(1)}.ct-fab:not([data-dragging=true]):not([data-hover-suppressed=true]):hover .ct-fab-divider,.ct-fab:not([data-dragging=true]):has(:focus-visible) .ct-fab-divider,.ct-fab[data-expanded=true] .ct-fab-divider{opacity:1}.ct-fab[data-dragging=true]{height:var(--fab-size)!important;border-radius:var(--fab-radius)!important;cursor:grabbing;transform:translateZ(0) scale(1.06);box-shadow:var(--ct-shadow-md);opacity:.94;transition:height var(--ct-duration-fast) var(--ct-ease-standard),box-shadow var(--ct-duration-fast) var(--ct-ease-standard),border-radius var(--ct-duration-fast) var(--ct-ease-standard),transform var(--ct-duration-fast) var(--ct-ease-standard),opacity var(--ct-duration-fast) var(--ct-ease-standard)}.ct-fab[data-dragging=true] .ct-fab-settings,.ct-fab[data-dragging=true] .ct-fab-divider{opacity:0!important;pointer-events:none!important}.ct-fab[data-snapping=true]{transition:left .26s var(--ct-ease-snap),top .22s var(--ct-ease-standard),transform .22s var(--ct-ease-snap),box-shadow .22s var(--ct-ease-standard),height var(--ct-duration-normal) var(--ct-ease-standard),border-radius var(--ct-duration-fast) var(--ct-ease-standard)}.ct-fab[data-state=translating] .ct-fab-main{background:var(--ct-accent-brand);color:#fff}.ct-fab[data-state=translated] .ct-fab-main{background:#009e92;color:#fff}.ct-fab[data-state=disabled]{background:var(--ct-bg-subtle);box-shadow:none;opacity:.78}.ct-fab[data-state=disabled] .ct-fab-main{background:var(--ct-bg-muted);color:var(--ct-text-disabled);cursor:not-allowed}.ct-fab[data-state=disabled] .ct-fab-main:hover{background:var(--ct-bg-muted)}.ct-fab[data-state=disabled] .ct-fab-main:active{transform:none}.ct-fab-main:focus-visible,.ct-fab-settings:focus-visible{outline:2px solid var(--ct-accent-brand);outline-offset:2px;box-shadow:0 0 0 4px var(--ct-focus-ring)}.ct-fab[data-state=translating] .ct-fab-main:focus-visible,.ct-fab[data-state=translating] .ct-fab-settings:focus-visible{outline-color:var(--ct-on-accent);box-shadow:none}.ct-fab-live{position:fixed;z-index:200;right:0;top:52%}.ct-fab-live[data-side=right]{border-radius:var(--fab-radius) 0 0 var(--fab-radius)}.ct-fab-live[data-side=left]{right:auto;left:0;border-radius:0 var(--fab-radius) var(--fab-radius) 0}.ct-icon-spin{animation:ctSpin .85s linear infinite}@media (prefers-reduced-motion: reduce){.ct-fab,.ct-fab *,.ct-fab:before,.ct-fab:after{transition-duration:.01ms!important;animation-duration:.01ms!important}.ct-fab .ct-icon-spin{animation:none!important;opacity:.85}}.ct-sel-btn{position:fixed;z-index:210;width:40px;height:40px;padding:5px;box-sizing:border-box;border:none;border-radius:9999px;appearance:none;-webkit-appearance:none;background:var(--ct-bg-surface);color:#fff;box-shadow:var(--ct-shadow-sm);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;outline:none;animation:ctPopIn var(--ct-duration-fast) var(--ct-ease-standard)}.ct-sel-btn-core{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:9999px;background:var(--ct-accent-brand);color:#fff;transition:background var(--ct-duration-fast) var(--ct-ease-standard),color var(--ct-duration-fast) var(--ct-ease-standard),opacity var(--ct-duration-fast) var(--ct-ease-standard),transform var(--ct-duration-normal) var(--ct-ease-standard)}.ct-sel-btn svg{display:inline-flex;align-items:center;justify-content:center}.ct-sel-btn:hover .ct-sel-btn-core{background:#00b0a3}.ct-sel-btn:active .ct-sel-btn-core{transform:scale(.94)}.ct-sel-btn:focus-visible{outline:none}.ct-sel-btn:focus-visible .ct-sel-btn-core{outline:2px solid var(--ct-accent-brand);outline-offset:2px;box-shadow:0 0 0 4px var(--ct-focus-ring)}@media (prefers-reduced-motion: reduce){.ct-sel-btn{animation-duration:.01ms!important}.ct-sel-btn-core{transition-duration:.01ms!important}}.ct-popover{position:fixed;z-index:220;width:340px;max-width:calc(100vw - 24px);max-height:320px;overflow-y:auto;padding:12px 14px;border-radius:var(--ct-radius-panel);background:var(--ct-bg-surface);border:1px solid var(--ct-border-subtle);box-shadow:var(--ct-shadow-md);animation:ctPopIn var(--ct-duration-normal) var(--ct-ease-standard)}@media (prefers-color-scheme: dark){:host([data-theme="auto"]) .ct-popover,:host(:not([data-theme])) .ct-popover{background:var(--ct-bg-subtle)}}:host([data-theme="dark"]) .ct-popover{background:var(--ct-bg-subtle)}.ct-popover-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.ct-popover-lang{font-size:var(--ct-text-xs);font-weight:var(--ct-font-medium);color:var(--ct-text-tertiary)}.ct-popover-body{font-size:var(--ct-text-sm);line-height:var(--ct-leading-sm);color:var(--ct-text-primary)}.ct-popover-foot{display:flex;align-items:center;justify-content:space-between;margin-top:10px;padding-top:8px;border-top:1px solid var(--ct-border-subtle);font-size:var(--ct-text-xs);color:var(--ct-text-tertiary)}.ct-skeleton{height:14px;border-radius:4px;background:var(--ct-bg-muted);animation:ctPulse 1.2s ease-in-out infinite}.ct-notice-error{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-radius:var(--ct-radius-control);background:var(--ct-error-bg);color:var(--ct-error-text);font-size:var(--ct-text-xs)}.ct-backdrop{position:fixed;inset:0;z-index:300;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--ct-bg-backdrop);animation:ctFadeIn var(--ct-duration-normal) var(--ct-ease-standard)}.ct-backdrop-high{z-index:350}.ct-dialog{width:800px;max-width:96vw;height:600px;max-height:88vh;display:flex;border-radius:var(--ct-radius-panel);background:var(--ct-bg-surface);box-shadow:var(--ct-shadow-md);overflow:hidden;animation:ctScaleIn var(--ct-duration-normal) var(--ct-ease-standard)}.ct-dialog-sm{width:440px;max-width:94vw;height:auto;flex-direction:column;padding:20px}.ct-sidebar{width:168px;flex-shrink:0;display:flex;flex-direction:column;background:var(--ct-bg-subtle);border-right:1px solid var(--ct-border-subtle);padding:16px 10px 12px}.ct-brand{padding:0 10px 16px;font-size:var(--ct-text-sm);font-weight:var(--ct-font-semibold);color:var(--ct-text-primary);letter-spacing:-.01em;white-space:nowrap}.ct-tablist{display:flex;flex-direction:column;gap:4px;flex:1}.ct-tab{position:relative;display:flex;align-items:center;gap:8px;width:100%;height:36px;padding:0 10px;border:none;border-radius:var(--ct-radius-control);background:transparent;color:var(--ct-text-secondary);font-size:var(--ct-text-sm);font-weight:var(--ct-font-medium);text-align:left;cursor:pointer;transition:background var(--ct-duration-fast) var(--ct-ease-standard),color var(--ct-duration-fast) var(--ct-ease-standard)}.ct-tab:hover:not([aria-selected=true]){background:var(--ct-bg-muted);color:var(--ct-text-primary)}.ct-tab[aria-selected=true]{background:var(--ct-accent-tint);color:var(--ct-accent-text)}.ct-tab[aria-selected=true]:before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:3px;border-radius:2px;background:var(--ct-accent-brand)}.ct-sidebar-foot{display:flex;align-items:center;justify-content:space-between;padding:8px 6px 0;border-top:1px solid var(--ct-border-subtle);font-size:var(--ct-text-xs);color:var(--ct-text-tertiary)}.ct-main{flex:1;min-width:0;display:flex;flex-direction:column;background:var(--ct-bg-surface);overflow-y:auto;overscroll-behavior:contain;position:relative}.ct-main-head{position:sticky;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;padding:18px 24px 12px;flex-shrink:0;background:var(--ct-bg-surface);transition:background-color var(--ct-duration-normal) var(--ct-ease-standard),box-shadow var(--ct-duration-normal) var(--ct-ease-standard)}.ct-main-head.is-scrolled{background:var(--ct-glass-bg);-webkit-backdrop-filter:blur(12px) saturate(1.3);backdrop-filter:blur(12px) saturate(1.3);box-shadow:var(--ct-glass-shadow)}@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))){.ct-main-head.is-scrolled{background:var(--ct-bg-surface)}}.ct-main-title{margin:0;font-size:var(--ct-text-lg);line-height:var(--ct-leading-lg);font-weight:var(--ct-font-semibold);color:var(--ct-text-primary)}.ct-main-body{flex:1 0 auto;padding:4px 24px 24px}.ct-section-head{margin-bottom:12px}.ct-section-title{margin:0;font-size:14px;font-weight:var(--ct-font-semibold);color:var(--ct-text-primary)}.ct-section-desc{margin:2px 0 0;font-size:var(--ct-text-xs);color:var(--ct-text-tertiary)}.ct-divider{height:1px;background:var(--ct-border-subtle);margin:20px 0}.ct-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px}.ct-field-label{display:block;font-size:var(--ct-text-xs);font-weight:var(--ct-font-medium);color:var(--ct-text-secondary);margin-bottom:6px}.ct-row{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:36px;margin-bottom:12px}.ct-row-info{min-width:0}.ct-row-title{font-size:var(--ct-text-sm);font-weight:var(--ct-font-medium);color:var(--ct-text-primary)}.ct-row-sub{font-size:var(--ct-text-xs);color:var(--ct-text-tertiary)}.ct-provider-card{margin-top:12px;padding:14px;border-radius:var(--ct-radius-control);background:var(--ct-bg-subtle);border:1px solid var(--ct-border-subtle)}.ct-input-icon-wrap{position:relative;display:flex;align-items:center;flex:1}.ct-input-prefix{position:absolute;left:10px;color:var(--ct-text-tertiary);pointer-events:none}.ct-input-with-prefix{padding-left:32px}.ct-input-suffix-btn{position:absolute;right:4px}.ct-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:12px}.ct-panel-cache>.ct-toolbar,.ct-panel-logs>.ct-toolbar{position:sticky;top:var(--ct-head-height, 62px);z-index:1;background:var(--ct-bg-surface);padding-top:8px;padding-bottom:12px;margin-top:-4px;margin-bottom:0}.ct-main.is-scrolled .ct-panel-cache>.ct-toolbar,.ct-main.is-scrolled .ct-panel-logs>.ct-toolbar{box-shadow:0 1px 0 var(--ct-border-subtle)}.ct-count-pill{padding:0 8px;height:24px;display:inline-flex;align-items:center;border-radius:var(--ct-radius-control);background:var(--ct-bg-subtle);color:var(--ct-text-secondary);font-size:var(--ct-text-xs);font-weight:var(--ct-font-medium)}.ct-list-box{border:1px solid var(--ct-border-subtle);border-radius:var(--ct-radius-control);overflow:hidden}.ct-cache-item{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-bottom:1px solid var(--ct-border-subtle);transition:background var(--ct-duration-fast) var(--ct-ease-standard)}.ct-cache-item:last-child{border-bottom:none}.ct-cache-item:hover,.ct-cache-item:focus-within{background:var(--ct-bg-subtle)}.ct-cache-main{flex:1;min-width:0}.ct-cache-top{display:flex;align-items:center;gap:8px;margin-bottom:2px}.ct-cache-src{font-size:var(--ct-text-sm);font-weight:var(--ct-font-medium);color:var(--ct-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ct-lang-badge{flex-shrink:0;padding:1px 6px;border-radius:6px;background:var(--ct-accent-tint);color:var(--ct-accent-text);font-size:11px;font-weight:var(--ct-font-medium)}.ct-freq-badge{flex-shrink:0;font-size:var(--ct-text-xs);color:var(--ct-text-tertiary)}.ct-cache-dst{font-size:var(--ct-text-xs);color:var(--ct-text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ct-cache-actions{display:flex;align-items:center;gap:4px;flex-shrink:0}.ct-cache-actions .ct-btn{color:var(--ct-text-tertiary)}.ct-cache-item:hover .ct-cache-actions .ct-btn,.ct-cache-item:focus-within .ct-cache-actions .ct-btn{color:var(--ct-text-secondary)}.ct-log-item{display:flex;align-items:baseline;gap:10px;padding:8px 12px;border-bottom:1px solid var(--ct-border-subtle);font-family:var(--ct-font-mono);font-size:var(--ct-text-xs);line-height:18px}.ct-log-item:last-child{border-bottom:none}.ct-log-time{color:var(--ct-text-tertiary);flex-shrink:0}.ct-log-level{width:46px;text-align:center;padding:1px 4px;border-radius:5px;font-weight:var(--ct-font-semibold);font-size:11px;flex-shrink:0}.ct-lvl-info{background:var(--ct-info-bg);color:var(--ct-info-text)}.ct-lvl-warn{background:var(--ct-warning-bg);color:var(--ct-warning-text)}.ct-lvl-error{background:var(--ct-error-bg);color:var(--ct-error-text)}.ct-log-msg{color:var(--ct-text-primary);word-break:break-word}.ct-empty{padding:40px 20px;text-align:center;color:var(--ct-text-tertiary)}.ct-empty-icon{display:inline-flex;margin-bottom:8px;color:var(--ct-text-tertiary)}.ct-empty-title{font-size:var(--ct-text-sm);font-weight:var(--ct-font-medium);color:var(--ct-text-primary);margin-bottom:4px}.ct-empty-sub{font-size:var(--ct-text-xs);margin-bottom:12px}.ct-toast-layer{position:fixed;right:0;bottom:24px;left:0;z-index:400;display:flex;justify-content:center;padding:0 16px;pointer-events:none}.ct-toast{display:inline-flex;align-items:center;gap:10px;max-width:min(420px,calc(100vw - 32px));padding:10px 16px 10px 12px;border-radius:12px;background:var(--ct-bg-surface);color:var(--ct-text-primary);border:1px solid var(--ct-border-subtle);box-shadow:var(--ct-shadow-md);font-size:13px;font-weight:var(--ct-font-medium);line-height:20px;opacity:0;visibility:hidden;transform:translateY(10px) scale(.98);transition:opacity .16s var(--ct-ease-standard),transform .2s var(--ct-ease-snap),visibility 0s linear .2s;pointer-events:none}.ct-toast-layer[data-visible=true] .ct-toast{opacity:1;visibility:visible;transform:translateY(0) scale(1);transition:opacity .18s var(--ct-ease-standard),transform .22s var(--ct-ease-snap),visibility 0s linear 0s}.ct-toast-icon{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:24px;height:24px;border-radius:9999px;background:var(--ct-accent-brand);color:#fff;transform:scale(.86);transition:transform .22s var(--ct-ease-snap)}.ct-toast-layer[data-visible=true] .ct-toast-icon{transform:scale(1)}.ct-toast-icon svg{display:block;width:14px;height:14px}.ct-toast-text{min-width:0;overflow-wrap:anywhere}@media (prefers-reduced-motion: reduce){.ct-toast,.ct-toast-layer[data-visible=true] .ct-toast{transform:none;transition:opacity .12s linear,visibility 0s linear .12s}.ct-toast-layer[data-visible=true] .ct-toast{transition:opacity .12s linear,visibility 0s linear 0s}.ct-toast-icon,.ct-toast-layer[data-visible=true] .ct-toast-icon{transform:none;transition:none}}.hidden{display:none!important}.ct-popover-body{white-space:pre-wrap;overflow-wrap:anywhere}@media (max-width: 640px){.ct-dialog:not(.ct-dialog-sm){flex-direction:column;height:88vh}.ct-sidebar{width:100%;flex-direction:row;align-items:center;justify-content:space-between;border-right:none;border-bottom:1px solid var(--ct-border-subtle);padding:8px 12px}.ct-brand,.ct-sidebar-foot{display:none}.ct-tablist{flex-direction:row}.ct-tab{width:auto;height:32px}.ct-tab[aria-selected=true]:before{display:none}.ct-grid-2{grid-template-columns:1fr}}@keyframes ctFadeIn{0%{opacity:0}to{opacity:1}}@keyframes ctScaleIn{0%{opacity:0;transform:scale(.98)}to{opacity:1;transform:scale(1)}}@keyframes ctPopIn{0%{opacity:0;transform:translateY(4px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}@keyframes ctPulse{0%,to{opacity:.45}50%{opacity:.9}}@keyframes ctSpin{to{transform:rotate(360deg)}}.ct-spin{animation:ctSpin .9s linear infinite}@media (prefers-reduced-motion: reduce){.ct-spin,.ct-skeleton{animation:none!important}}.ct-fab[data-state=downloading] .ct-fab-main{position:relative;background:var(--ct-accent-tint);color:var(--ct-accent-text)}.ct-fab[data-state=downloading] .ct-fab-main:before{content:"";position:absolute;inset:-1px;border-radius:9999px;background:conic-gradient(var(--ct-accent-brand) calc(var(--download-progress, 0) * 1%),transparent 0);-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 2px),#000 calc(100% - 1.5px));mask:radial-gradient(farthest-side,transparent calc(100% - 2px),#000 calc(100% - 1.5px));pointer-events:none}.ct-fab[data-state=downloading] .ct-fab-main>span{position:relative;z-index:1}.ct-fab[data-state=downloading] .ct-fab-main:hover{background:var(--ct-accent-tint)}.ct-icon-download{animation:ctDownloadBounce 1.1s ease-in-out infinite}@keyframes ctDownloadBounce{0%,to{transform:translateY(-1px)}50%{transform:translateY(2px)}}.ct-bilingual-settings{margin-bottom:12px}.ct-bilingual-settings .ct-row{margin-bottom:10px}.ct-bilingual-preview{margin-bottom:10px;padding:10px 12px;border:1px solid var(--ct-border-subtle);border-radius:var(--ct-radius-control);background:var(--ct-bg-subtle)}.ct-bilingual-preview-label{margin-bottom:6px;font-size:var(--ct-text-xs);color:var(--ct-text-tertiary)}.ct-bilingual-preview-original{font-size:var(--ct-text-sm);line-height:var(--ct-leading-sm);color:var(--ct-text-primary)}.ct-bilingual-preview-translation{margin-top:6px;padding-left:12px;border-left:2px solid var(--ct-accent-brand);font-size:14px;line-height:1.65;color:var(--ct-text-secondary)}.ct-bilingual-preview-translation[data-preview-style=plain]{margin-top:4px;padding-left:0;border-left:none;color:var(--ct-text-tertiary)}.ct-bilingual-preview-translation[data-preview-style=card]{margin-top:6px;padding:8px 10px;border-left:none;border-radius:6px;background:var(--ct-bg-muted);font-size:13px;line-height:1.6;color:var(--ct-text-secondary)}.ct-bilingual-preview-translation[data-preview-style=divider]{margin-top:6px;padding:6px 0 0;border-left:none;border-top:1px dashed var(--ct-border-default);color:var(--ct-text-secondary)}.ct-bilingual-custom{margin-bottom:12px}.ct-bilingual-custom .ct-textarea{min-height:84px;font-family:var(--ct-font-mono);font-size:var(--ct-text-xs);line-height:18px}.ct-bilingual-custom-hint{margin-top:4px;font-size:var(--ct-text-xs);color:var(--ct-text-tertiary)}.ct-download-bar{width:100%;height:8px;border-radius:var(--ct-radius-full);background:var(--ct-bg-muted);overflow:hidden}.ct-download-fill{height:100%;border-radius:var(--ct-radius-full);background:var(--ct-accent-solid);transition:width var(--ct-duration-normal) var(--ct-ease-standard)}.ct-download-item{display:flex;flex-direction:column;gap:6px}.ct-download-item-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:var(--ct-text-xs);line-height:var(--ct-leading-xs)}.ct-download-item-title{font-weight:var(--ct-font-medium);color:var(--ct-text-primary)}.ct-download-item-meta{flex-shrink:0;color:var(--ct-text-tertiary)}.ct-downloads-card{margin-bottom:18px;padding:14px;border-radius:var(--ct-radius-control);background:var(--ct-bg-subtle);border:1px solid var(--ct-border-subtle)}.ct-downloads-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}.ct-downloads-card-title{font-size:var(--ct-text-sm);line-height:var(--ct-leading-sm);font-weight:var(--ct-font-medium);color:var(--ct-text-primary)}.ct-downloads-status{font-size:var(--ct-text-xs);line-height:var(--ct-leading-xs);color:var(--ct-text-secondary);margin-bottom:10px}.ct-downloads-actions{display:flex;align-items:center;gap:8px;margin-top:10px}.ct-downloads-note{margin-bottom:8px;font-size:var(--ct-text-xs);line-height:var(--ct-leading-xs);color:var(--ct-text-tertiary)}.ct-section-head-spaced{margin-top:20px}.ct-downloads-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px}.ct-downloads-toolbar .ct-input-icon-wrap{min-width:140px}.ct-downloads-toolbar .ct-seg{flex-shrink:0}.ct-pack-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-bottom:1px solid var(--ct-border-subtle);transition:background var(--ct-duration-fast) var(--ct-ease-standard)}.ct-pack-row:last-child{border-bottom:none}.ct-pack-row:hover,.ct-pack-row:focus-within{background:var(--ct-bg-subtle)}.ct-pack-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}.ct-pack-title-line{display:flex;align-items:center;flex-wrap:wrap;gap:6px}.ct-pack-name{font-size:var(--ct-text-sm);line-height:var(--ct-leading-sm);font-weight:var(--ct-font-medium);color:var(--ct-text-primary)}.ct-pack-badge{flex-shrink:0}.ct-pack-status{font-size:var(--ct-text-xs);line-height:var(--ct-leading-xs);color:var(--ct-text-tertiary)}.ct-pack-status.is-ready{color:var(--ct-success-text)}.ct-pack-status.is-error{color:var(--ct-error-text)}.ct-pack-status.is-unsupported{color:var(--ct-text-tertiary)}.ct-pack-bar{margin-top:2px;max-width:260px;height:6px}.ct-pack-action{flex-shrink:0;min-width:64px;justify-content:center}.ct-pack-list .ct-empty{padding:24px 16px}@media (prefers-reduced-motion: reduce){.ct-icon-download{animation:none!important}}';
  const LANGUAGE_NAME_OVERRIDES = {
    en: {
      "zh-CN": "Chinese (Simplified)",
      "zh-TW": "Chinese (Traditional)",
      "fil": "Filipino"
    },
    zh: {
      "zh-CN": "简体中文",
      "zh-TW": "繁体中文",
      "fil": "菲律宾语"
    }
  };
  const displayNamesCache = new Map();
  function getDisplayNames(locale) {
    if (displayNamesCache.has(locale)) {
      return displayNamesCache.get(locale) ?? null;
    }
    let instance = null;
    if (typeof Intl !== "undefined" && "DisplayNames" in Intl) {
      try {
        instance = new Intl.DisplayNames([locale], { type: "language", fallback: "code" });
      } catch {
        instance = null;
      }
    }
    displayNamesCache.set(locale, instance);
    return instance;
  }
  function languageName(code, locale = resolveLocale(getLocale())) {
    if (!code) {
      return "";
    }
    const override = LANGUAGE_NAME_OVERRIDES[locale]?.[code];
    if (override) {
      return override;
    }
    try {
      return getDisplayNames(locale)?.of(code) ?? code.toUpperCase();
    } catch {
      return code.toUpperCase();
    }
  }
  function optionList(select, options, value, formatExtra) {
    const signature = options.map((o) => `${o.value}:${o.label}:${o.disabled ? 1 : 0}`).join("|");
    if (select.dataset.signature !== signature) {
      clear(select);
      for (const option of options) {
        select.appendChild(h("option", { value: option.value, disabled: option.disabled }, option.label));
      }
      select.dataset.signature = signature;
    }
    if (value && !options.some((o) => o.value === value) && !Array.from(select.options).some((o) => o.value === value)) {
      select.appendChild(h("option", { value }, formatExtra ? formatExtra(value) : value));
    }
    if (select.value !== value) {
      select.value = value;
    }
  }
  function setInputValue(el, value) {
    if (el.value !== value) {
      el.value = value;
    }
  }
  function buildSegGroup(name, items) {
    const buttons = new Map();
    const el = h("div", { "class": "ct-seg", "role": "radiogroup", "aria-label": name });
    for (const item of items) {
      const button = h("button", {
        "type": "button",
        "class": "ct-seg-btn",
        "role": "radio",
        "aria-checked": "false",
        [item.attr]: item.value,
        ...item.i18n ? { "data-i18n": item.i18n } : {}
      }, item.label ?? "");
      buttons.set(item.value, button);
      el.appendChild(button);
    }
    return { el, buttons };
  }
  function buildSelectWrap(select, width) {
    return h("div", { class: "ct-select-wrap", ...width ? { style: `width:${width};` } : {} }, select, icon("chevron"));
  }
  function buildTranslatePanel(controller) {
    const srcSelect = h("select", { class: "ct-select", id: "ct-src-lang" });
    srcSelect.addEventListener("change", () => void controller.setLanguage("from", srcSelect.value));
    const dstSelect = h("select", { class: "ct-select", id: "ct-dst-lang" });
    dstSelect.addEventListener("change", () => void controller.setLanguage("to", dstSelect.value));
    const modeGroup = buildSegGroup("Translation Mode", [
      { value: "text", i18n: "mode_text", attr: "data-val" },
      { value: "html", i18n: "mode_html", attr: "data-val" }
    ]);
    modeGroup.el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-val]");
      if (btn?.dataset.val) {
        controller.setMode(btn.dataset.val);
      }
    });
    const displayGroup = buildSegGroup("Display Mode", [
      { value: "bilingual", i18n: "display_bilingual", attr: "data-val" },
      { value: "replace", i18n: "display_replace", attr: "data-val" }
    ]);
    displayGroup.el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-val]");
      if (btn?.dataset.val) {
        controller.setDisplayMode(btn.dataset.val);
      }
    });
    const bilingualStyleGroup = buildSegGroup("Bilingual Style", [
      { value: "accent", i18n: "bilingual_style_accent", attr: "data-bstyle" },
      { value: "plain", i18n: "bilingual_style_plain", attr: "data-bstyle" },
      { value: "card", i18n: "bilingual_style_card", attr: "data-bstyle" },
      { value: "divider", i18n: "bilingual_style_divider", attr: "data-bstyle" },
      { value: "custom", i18n: "bilingual_style_custom", attr: "data-bstyle" }
    ]);
    bilingualStyleGroup.el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-bstyle]");
      if (btn?.dataset.bstyle) {
        controller.setBilingualStyle(btn.dataset.bstyle);
      }
    });
    const bilingualPreviewTranslation = h("div", {
      "class": "ct-bilingual-preview-translation",
      "data-preview-style": "accent",
      "data-i18n": "bilingual_preview_translated"
    });
    const bilingualPreview = h("div", { class: "ct-bilingual-preview" }, h("div", { "class": "ct-bilingual-preview-label", "data-i18n": "bilingual_preview" }), h("div", { "class": "ct-bilingual-preview-original", "data-i18n": "bilingual_preview_original" }), bilingualPreviewTranslation);
    const bilingualCustomInput = h("textarea", {
      "class": "ct-textarea",
      "id": "ct-bilingual-custom-css",
      "maxlength": String(MAX_BILINGUAL_CUSTOM_CSS_LENGTH),
      "data-i18n-placeholder": "bilingual_custom_css_placeholder",
      "aria-label": "Custom CSS"
    });
    bilingualCustomInput.addEventListener("input", () => controller.setBilingualCustomCss(bilingualCustomInput.value));
    const bilingualCustomWrap = h("div", { class: "ct-bilingual-custom hidden" }, h("label", { "class": "ct-field-label", "for": "ct-bilingual-custom-css", "data-i18n": "bilingual_custom_css" }), bilingualCustomInput, h("div", { "class": "ct-bilingual-custom-hint", "data-i18n": "bilingual_custom_css_desc" }));
    const bilingualBlock = h("div", { class: "ct-bilingual-settings" }, h("div", { class: "ct-row" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "bilingual_style" }), h("div", { "class": "ct-row-sub", "data-i18n": "bilingual_style_desc" })), bilingualStyleGroup.el), bilingualPreview, bilingualCustomWrap);
    const selectionSwitch = h("button", {
      "type": "button",
      "class": "ct-switch",
      "role": "switch",
      "aria-checked": "true",
      "aria-label": "Selection Translate"
    }, h("span", { class: "ct-switch-thumb" }));
    selectionSwitch.addEventListener("click", () => {
      controller.setSelectionTranslate(selectionSwitch.getAttribute("aria-checked") !== "true");
    });
    const batchInput = h("input", {
      "type": "number",
      "class": "ct-input",
      "id": "ct-batch-size",
      "min": "1",
      "max": "50",
      "style": "width:84px;text-align:center;",
      "aria-label": "Batch Size"
    });
    batchInput.addEventListener("change", () => controller.setBatchSize(Number(batchInput.value)));
    const providerGroup = buildSegGroup("Active Provider", [
      { value: "chrome", i18n: "provider_chrome", attr: "data-val" },
      { value: "openai", i18n: "provider_openai", attr: "data-val" }
    ]);
    providerGroup.el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-val]");
      if (btn?.dataset.val) {
        controller.setProvider(btn.dataset.val);
      }
    });
    const apiKeyInput = h("input", {
      type: "password",
      class: "ct-input",
      id: "ct-api-key",
      style: "padding-right:34px;"
    });
    apiKeyInput.addEventListener("input", () => controller.setOpenAIField("apiKey", apiKeyInput.value));
    const toggleKeyBtn = h("button", {
      "type": "button",
      "class": "ct-btn ct-btn-ghost ct-btn-icon ct-input-suffix-btn",
      "data-i18n-title": "show_key",
      "aria-label": "Show/Hide API Key"
    }, icon("eye"));
    toggleKeyBtn.addEventListener("click", () => controller.toggleApiKeyVisible());
    const baseUrlInput = h("input", { type: "text", class: "ct-input", id: "ct-base-url" });
    baseUrlInput.addEventListener("input", () => controller.setOpenAIField("baseUrl", baseUrlInput.value));
    const modelSelect = h("select", { class: "ct-select", id: "ct-model" });
    modelSelect.addEventListener("change", () => controller.setOpenAIField("model", modelSelect.value));
    const temperatureInput = h("input", { type: "number", class: "ct-input", id: "ct-temp", step: "0.1", min: "0", max: "2" });
    temperatureInput.addEventListener("change", () => controller.setOpenAIField("temperature", temperatureInput.value));
    const maxTokensInput = h("input", { type: "number", class: "ct-input", id: "ct-max-tokens", step: "128", min: "128" });
    maxTokensInput.addEventListener("change", () => controller.setOpenAIField("maxTokens", maxTokensInput.value));
    const promptInput = h("textarea", { class: "ct-textarea", id: "ct-prompt" });
    promptInput.addEventListener("input", () => controller.setOpenAIField("prompt", promptInput.value));
    const providerCard = h("div", { class: "ct-provider-card" }, h("div", { class: "ct-grid-2" }, h("div", null, h("label", { "class": "ct-field-label", "for": "ct-api-key", "data-i18n": "api_key" }), h("div", { class: "ct-input-icon-wrap" }, apiKeyInput, toggleKeyBtn)), h("div", null, h("label", { "class": "ct-field-label", "for": "ct-base-url", "data-i18n": "base_url" }), baseUrlInput)), h("div", { class: "ct-grid-2" }, h("div", null, h("label", { "class": "ct-field-label", "for": "ct-model", "data-i18n": "model" }), buildSelectWrap(modelSelect)), h("div", { style: "display:grid;grid-template-columns:1fr 1fr;gap:8px;" }, h("div", null, h("label", { "class": "ct-field-label", "for": "ct-temp", "data-i18n": "temperature" }), temperatureInput), h("div", null, h("label", { "class": "ct-field-label", "for": "ct-max-tokens", "data-i18n": "max_tokens" }), maxTokensInput))), h("div", null, h("label", { "class": "ct-field-label", "for": "ct-prompt", "data-i18n": "system_prompt" }), promptInput));
    const el = h("div", { "class": "ct-panel-translate", "role": "tabpanel", "aria-labelledby": "ct-tab-translate" }, h("div", { class: "ct-section-head" }, h("h3", { "class": "ct-section-title", "data-i18n": "sec_translation" }), h("p", { "class": "ct-section-desc", "data-i18n": "sec_translation_desc" })), h("div", { class: "ct-grid-2" }, h("div", null, h("label", { "class": "ct-field-label", "for": "ct-src-lang", "data-i18n": "src_lang" }), buildSelectWrap(srcSelect)), h("div", null, h("label", { "class": "ct-field-label", "for": "ct-dst-lang", "data-i18n": "dst_lang" }), buildSelectWrap(dstSelect))), h("div", { class: "ct-row" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "trans_mode" }), h("div", { "class": "ct-row-sub", "data-i18n": "trans_mode_desc" })), modeGroup.el), h("div", { class: "ct-row" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "disp_mode" }), h("div", { "class": "ct-row-sub", "data-i18n": "disp_mode_desc" })), displayGroup.el), bilingualBlock, h("div", { class: "ct-row" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "sel_trans" }), h("div", { "class": "ct-row-sub", "data-i18n": "sel_trans_desc" })), selectionSwitch), h("div", { class: "ct-row" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "batch_size" }), h("div", { "class": "ct-row-sub", "data-i18n": "batch_size_desc" })), batchInput), h("div", { class: "ct-divider" }), h("div", { class: "ct-section-head" }, h("h3", { "class": "ct-section-title", "data-i18n": "sec_provider" }), h("p", { "class": "ct-section-desc", "data-i18n": "sec_provider_desc" })), h("div", { class: "ct-row", style: "margin-bottom:0;" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "active_provider" })), providerGroup.el), providerCard);
    return {
      el,
      srcSelect,
      dstSelect,
      modeGroup: modeGroup.el,
      displayGroup: displayGroup.el,
      bilingualBlock,
      bilingualStyleGroup: bilingualStyleGroup.el,
      bilingualPreviewTranslation,
      bilingualCustomWrap,
      bilingualCustomInput,
      selectionSwitch,
      batchInput,
      providerGroup: providerGroup.el,
      providerCard,
      apiKeyInput,
      toggleKeyBtn,
      baseUrlInput,
      modelSelect,
      temperatureInput,
      maxTokensInput,
      promptInput
    };
  }
  function buildGeneralPanel(controller) {
    const themeGroup = buildSegGroup("Appearance", [
      { value: "auto", i18n: "theme_auto", attr: "data-theme-val" },
      { value: "light", i18n: "theme_light", attr: "data-theme-val" },
      { value: "dark", i18n: "theme_dark", attr: "data-theme-val" }
    ]);
    themeGroup.el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-theme-val]");
      if (btn?.dataset.themeVal) {
        controller.setTheme(btn.dataset.themeVal);
      }
    });
    const localeSelect = h("select", { "class": "ct-select", "aria-label": "Interface Language" }, h("option", { value: "auto" }, "Auto (Browser)"), h("option", { value: "en" }, "English"), h("option", { value: "zh" }, "简体中文"));
    localeSelect.addEventListener("change", () => controller.setLocale(localeSelect.value));
    const resetBtn = h("button", {
      "type": "button",
      "class": "ct-btn ct-btn-danger ct-btn-sm",
      "data-i18n": "reset_config"
    });
    resetBtn.addEventListener("click", () => controller.resetToDefault());
    const el = h("div", { "class": "ct-panel-general hidden", "role": "tabpanel", "aria-labelledby": "ct-tab-general" }, h("div", { class: "ct-section-head" }, h("h3", { "class": "ct-section-title", "data-i18n": "sec_general" }), h("p", { "class": "ct-section-desc", "data-i18n": "sec_general_desc" })), h("div", { class: "ct-row" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "ui_theme" }), h("div", { "class": "ct-row-sub", "data-i18n": "ui_theme_desc" })), themeGroup.el), h("div", { class: "ct-row" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "ui_lang" }), h("div", { "class": "ct-row-sub", "data-i18n": "ui_lang_desc" })), buildSelectWrap(localeSelect, "168px")), h("div", { class: "ct-divider" }), h("div", { class: "ct-row", style: "margin-bottom:0;" }, h("div", { class: "ct-row-info" }, h("div", { "class": "ct-row-title", "data-i18n": "reset_title" }), h("div", { "class": "ct-row-sub", "data-i18n": "reset_desc" })), resetBtn));
    return { el, themeGroup: themeGroup.el, localeSelect, resetBtn };
  }
  function formatPackList(languages, locale) {
    return languages.map((language) => t("pack_name", { lang: languageName(language, locale) || language })).join(t("list_separator"));
  }
  function downloadTaskTitle(task, locale) {
    if (task.type === "detector") {
      return t("downloads_task_detector");
    }
    const packs = requiredPackLanguages(task.from, task.to);
    if (packs.length > 0) {
      return formatPackList(packs, locale);
    }
    const fallback = task.to ?? task.from ?? "";
    return t("pack_name", { lang: languageName(fallback, locale) || fallback });
  }
  function buildPackRow(options) {
    const titleLine = h("div", { class: "ct-pack-title-line" }, h("span", { class: "ct-pack-name" }, options.title), options.badge ? h("span", { class: "ct-lang-badge ct-pack-badge" }, options.badge) : null);
    const status = h("div", {
      class: `ct-pack-status${options.statusClass ? ` ${options.statusClass}` : ""}`
    }, options.status);
    const bar = typeof options.percent === "number" ? h("div", { class: "ct-download-bar ct-pack-bar" }, h("div", { class: "ct-download-fill", style: `width:${options.percent}%` })) : null;
    const actionBtn = options.actionLabel && options.onAction ? h("button", {
      type: "button",
      class: `ct-btn ct-btn-secondary ct-btn-sm ct-pack-action${options.actionType === "retry" ? " ct-pack-retry" : " ct-pack-download"}`
    }, options.actionLabel) : null;
    actionBtn?.addEventListener("click", () => options.onAction?.());
    return h("div", {
      "class": "ct-pack-row",
      "data-pack-key": options.key,
      "data-pack-kind": options.kind
    }, h("div", { class: "ct-pack-main" }, titleLine, status, bar), actionBtn);
  }
  function buildDownloadsPanel(controller) {
    const packLabel = h("span", { class: "ct-lang-badge" });
    const packHint = h("div", { "class": "ct-downloads-note hidden", "data-i18n": "downloads_pivot_note" });
    const statusText = h("div", { class: "ct-downloads-status" });
    const progressFill = h("div", { class: "ct-download-fill", style: "width:0%;" });
    const progressBar = h("div", { class: "ct-download-bar" }, progressFill);
    const percentText = h("span", { class: "ct-download-item-meta" });
    const progressRow = h("div", { class: "ct-download-item hidden" }, h("div", { class: "ct-download-item-head" }, h("span", { class: "ct-download-item-title" }), percentText), progressBar);
    const actionBtn = h("button", { type: "button", class: "ct-btn ct-btn-primary ct-btn-sm hidden" });
    actionBtn.addEventListener("click", () => void controller.downloadCurrentModel());
    const searchInput = h("input", {
      "type": "text",
      "class": "ct-input ct-input-with-prefix",
      "data-i18n-placeholder": "downloads_pack_search_placeholder",
      "aria-label": "Search language packs"
    });
    searchInput.addEventListener("input", () => {
      controller.state.packSearch = searchInput.value;
      controller.notify();
    });
    const listBox = h("div", { class: "ct-list-box ct-pack-list" });
    const detectorBox = h("div", { class: "ct-list-box ct-detector-list" });
    const filterGroup = buildSegGroup("Language pack filter", [
      { value: "all", i18n: "pack_filter_all", attr: "data-filter" },
      { value: "downloaded", i18n: "pack_filter_downloaded", attr: "data-filter" },
      { value: "not_downloaded", i18n: "pack_filter_not_downloaded", attr: "data-filter" }
    ]);
    filterGroup.el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-filter]");
      if (btn?.dataset.filter) {
        controller.state.packFilter = btn.dataset.filter;
        controller.notify();
      }
    });
    const el = h("div", { "class": "ct-panel-downloads hidden", "role": "tabpanel", "aria-labelledby": "ct-tab-downloads" }, h("div", { class: "ct-section-head" }, h("h3", { "class": "ct-section-title", "data-i18n": "downloads_sec" }), h("p", { "class": "ct-section-desc", "data-i18n": "downloads_sec_desc" })), h("div", { class: "ct-downloads-card" }, h("div", { class: "ct-downloads-card-head" }, h("span", { "class": "ct-downloads-card-title", "data-i18n": "downloads_required_packs" }), packLabel), packHint, statusText, progressRow, h("div", { class: "ct-downloads-actions" }, actionBtn)), h("div", { class: "ct-section-head ct-section-head-spaced" }, h("h3", { "class": "ct-section-title", "data-i18n": "downloads_packs_title" }), h("p", { "class": "ct-section-desc", "data-i18n": "downloads_packs_desc" })), h("div", { class: "ct-downloads-toolbar" }, h("div", { class: "ct-input-icon-wrap" }, icon("search"), searchInput), filterGroup.el), listBox, h("div", { class: "ct-section-head ct-section-head-spaced" }, h("h3", { "class": "ct-section-title", "data-i18n": "downloads_other_models" })), detectorBox);
    return { el, packLabel, packHint, statusText, progressRow, progressFill, percentText, actionBtn, searchInput, filterGroup: filterGroup.el, listBox, detectorBox };
  }
  function buildCachePanel(controller) {
    const countPill = h("span", { class: "ct-count-pill" });
    const searchInput = h("input", {
      "type": "text",
      "class": "ct-input ct-input-with-prefix",
      "data-i18n-placeholder": "search_placeholder",
      "aria-label": "Search cache"
    });
    searchInput.addEventListener("input", () => {
      controller.state.cacheSearch = searchInput.value;
      controller.notify();
    });
    const sortSelect = h("select", { "class": "ct-select", "aria-label": "Sort cache" }, h("option", { "value": "freq", "data-i18n": "sort_freq" }), h("option", { "value": "recent", "data-i18n": "sort_recent" }));
    sortSelect.addEventListener("change", () => {
      controller.state.cacheSort = sortSelect.value === "recent" ? "recent" : "freq";
      controller.notify();
    });
    const clearBtn = h("button", { "type": "button", "class": "ct-btn ct-btn-danger ct-btn-sm", "data-i18n": "clear_all" });
    clearBtn.addEventListener("click", () => controller.clearCache());
    const listBox = h("div", { class: "ct-list-box" });
    listBox.addEventListener("click", (e) => {
      const target = e.target;
      if (target.closest(".ct-clear-search")) {
        controller.state.cacheSearch = "";
        controller.notify();
        return;
      }
      const row = target.closest(".ct-cache-item");
      if (!row?.dataset.key) {
        return;
      }
      if (target.closest(".ct-del-cache")) {
        controller.deleteCacheEntry(row.dataset.key);
      } else if (target.closest(".ct-edit-cache")) {
        controller.openEdit(row.dataset.key);
      }
    });
    const el = h("div", { "class": "ct-panel-cache hidden", "role": "tabpanel", "aria-labelledby": "ct-tab-cache" }, h("div", { class: "ct-toolbar" }, countPill, h("div", { class: "ct-input-icon-wrap" }, icon("search"), searchInput), buildSelectWrap(sortSelect, "128px"), clearBtn), listBox);
    return { el, countPill, searchInput, sortSelect, clearBtn, listBox };
  }
  function buildLogsPanel(controller) {
    const filter = buildSegGroup("Log Level Filter", [
      { value: "ALL", i18n: "log_all", attr: "data-level" },
      { value: "INFO", i18n: "log_info", attr: "data-level" },
      { value: "WARN", i18n: "log_warn", attr: "data-level" },
      { value: "ERROR", i18n: "log_error", attr: "data-level" }
    ]);
    filter.el.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-level]");
      if (btn?.dataset.level) {
        controller.state.logFilter = btn.dataset.level;
        controller.notify();
      }
    });
    const countPill = h("span", { class: "ct-count-pill" });
    const refreshBtn = h("button", { type: "button", class: "ct-btn ct-btn-secondary ct-btn-sm" }, icon("refresh"), h("span", { "data-i18n": "refresh" }));
    refreshBtn.addEventListener("click", () => controller.refreshLogs());
    const clearBtn = h("button", { "type": "button", "class": "ct-btn ct-btn-danger ct-btn-sm", "data-i18n": "clear" });
    clearBtn.addEventListener("click", () => controller.clearLogs());
    const listBox = h("div", { class: "ct-list-box" });
    const el = h("div", { "class": "ct-panel-logs hidden", "role": "tabpanel", "aria-labelledby": "ct-tab-logs" }, h("div", { class: "ct-toolbar", style: "justify-content:space-between;" }, h("div", { style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap;" }, filter.el, countPill), h("div", { style: "display:flex;align-items:center;gap:6px;" }, refreshBtn, clearBtn)), listBox);
    return { el, filterGroup: filter.el, filterButtons: filter.buttons, countPill, refreshBtn, clearBtn, listBox };
  }
  function buildSettings(controller) {
    const title = h("h2", { class: "ct-main-title", id: "ct-settings-title" });
    const closeBtn = h("button", {
      "type": "button",
      "class": "ct-btn ct-btn-ghost ct-btn-icon-md",
      "data-i18n-title": "close_settings",
      "aria-label": "Close Settings"
    }, icon("closeMd"));
    closeBtn.addEventListener("click", () => controller.closeSettings());
    const tabItems = [
      { tab: "translate", i18n: "tab_translate", iconName: "tabTranslate" },
      { tab: "general", i18n: "tab_general", iconName: "tabGeneral" },
      { tab: "downloads", i18n: "tab_downloads", iconName: "tabDownloads" },
      { tab: "cache", i18n: "tab_cache", iconName: "tabCache" },
      { tab: "logs", i18n: "tab_logs", iconName: "tabLogs" }
    ];
    const tabs = new Map();
    const tablist = h("div", { "class": "ct-tablist", "role": "tablist", "aria-orientation": "vertical" });
    for (const item of tabItems) {
      const button = h("button", {
        "type": "button",
        "class": "ct-tab",
        "role": "tab",
        "id": `ct-tab-${item.tab}`,
        "aria-selected": item.tab === "translate" ? "true" : "false",
        "aria-controls": `ct-panel-${item.tab}`,
        "tabIndex": item.tab === "translate" ? 0 : -1,
        "data-tab": item.tab
      }, icon(item.iconName), h("span", { "data-i18n": item.i18n }));
      button.addEventListener("click", () => controller.setTab(item.tab));
      tabs.set(item.tab, button);
      tablist.appendChild(button);
    }
    tablist.addEventListener("keydown", (e) => {
      const buttons = Array.from(tablist.querySelectorAll(".ct-tab"));
      const rootNode = tablist.getRootNode();
      const active = rootNode.activeElement ?? document.activeElement;
      const idx = active ? buttons.indexOf(active) : -1;
      if (idx === -1) {
        return;
      }
      let next = -1;
      if (e.key === "ArrowDown") {
        next = (idx + 1) % buttons.length;
      } else if (e.key === "ArrowUp") {
        next = (idx - 1 + buttons.length) % buttons.length;
      } else if (e.key === "Home") {
        next = 0;
      } else if (e.key === "End") {
        next = buttons.length - 1;
      }
      if (next !== -1) {
        e.preventDefault();
        buttons[next].focus();
        controller.setTab(buttons[next].dataset.tab);
      }
    });
    const themeCycleBtn = h("button", {
      "type": "button",
      "class": "ct-btn ct-btn-ghost ct-btn-icon",
      "data-i18n-title": "toggle_theme",
      "aria-label": "Toggle Theme"
    }, icon("moon"));
    themeCycleBtn.addEventListener("click", () => controller.cycleTheme());
    const version = h("span", { class: "ct-version" }, `v${"0.0.5"}`);
    const translate = buildTranslatePanel(controller);
    const general = buildGeneralPanel(controller);
    const downloads = buildDownloadsPanel(controller);
    const cache2 = buildCachePanel(controller);
    const logs2 = buildLogsPanel(controller);
    translate.el.id = "ct-panel-translate";
    general.el.id = "ct-panel-general";
    downloads.el.id = "ct-panel-downloads";
    cache2.el.id = "ct-panel-cache";
    logs2.el.id = "ct-panel-logs";
    const head = h("div", { class: "ct-main-head" }, title, closeBtn);
    const main = h("section", { class: "ct-main" }, head, h("div", { class: "ct-main-body" }, translate.el, general.el, downloads.el, cache2.el, logs2.el));
    let scrollRaf = 0;
    const onScroll = () => {
      if (scrollRaf) {
        return;
      }
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        const scrolled = main.scrollTop > 4;
        head.classList.toggle("is-scrolled", scrolled);
        main.classList.toggle("is-scrolled", scrolled);
      });
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    const cleanup = () => {
      main.removeEventListener("scroll", onScroll);
      if (scrollRaf) {
        cancelAnimationFrame(scrollRaf);
        scrollRaf = 0;
      }
    };
    const backdrop = h("div", { class: "ct-backdrop hidden", role: "presentation" }, h("div", { "class": "ct-dialog", "role": "dialog", "aria-modal": "true", "aria-labelledby": "ct-settings-title" }, h(
      "aside",
      { class: "ct-sidebar" },
      h("div", { class: "ct-brand" }, "Chrome Translate"),
      tablist,
      h("div", { class: "ct-sidebar-foot" }, version, themeCycleBtn)
    ), main));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        controller.closeSettings();
      }
    });
    return { backdrop, closeBtn, title, tabs, tablist, themeCycleBtn, version, translate, general, downloads, cache: cache2, logs: logs2, main, head, cleanup };
  }
  function buildEditDialog(controller) {
    const title = h("h3", { "style": "margin:0;font-size:16px;font-weight:600;", "id": "ct-edit-title", "data-i18n": "edit_cache_title" });
    const closeBtn = h("button", { "type": "button", "class": "ct-btn ct-btn-ghost ct-btn-icon", "aria-label": "Close" }, icon("close"));
    const lang = h("span", { class: "ct-lang-badge" });
    const freq = h("span", { class: "ct-freq-badge" });
    const src = h("textarea", { class: "ct-textarea", id: "ct-edit-src", readOnly: true, style: "min-height:68px;" });
    const dst = h("textarea", { class: "ct-textarea", id: "ct-edit-dst", style: "min-height:96px;" });
    const cancelBtn = h("button", { "type": "button", "class": "ct-btn ct-btn-secondary", "data-i18n": "cancel" });
    const saveBtn = h("button", { "type": "button", "class": "ct-btn ct-btn-primary", "data-i18n": "save_changes" });
    closeBtn.addEventListener("click", () => controller.closeEdit());
    cancelBtn.addEventListener("click", () => controller.closeEdit());
    saveBtn.addEventListener("click", () => controller.saveEdit(dst.value));
    const backdrop = h(
      "div",
      { class: "ct-backdrop ct-backdrop-high hidden", role: "presentation" },
      h("div", { "class": "ct-dialog ct-dialog-sm", "role": "dialog", "aria-modal": "true", "aria-labelledby": "ct-edit-title" }, h("div", { style: "display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;" }, title, closeBtn), h("div", { style: "display:flex;align-items:center;gap:8px;margin-bottom:14px;" }, lang, freq), h("div", { style: "margin-bottom:12px;" }, h("label", { "class": "ct-field-label", "for": "ct-edit-src", "data-i18n": "edit_source" }), src), h("div", null, h("label", { "class": "ct-field-label", "for": "ct-edit-dst", "data-i18n": "edit_translated" }), dst), h("div", { style: "display:flex;justify-content:flex-end;gap:8px;margin-top:18px;" }, cancelBtn, saveBtn))
    );
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        controller.closeEdit();
      }
    });
    return { backdrop, title, closeBtn, lang, freq, src, dst, cancelBtn, saveBtn };
  }
  function buildConfirmDialog(controller) {
    const title = h("h3", { style: "margin:0;font-size:16px;font-weight:600;", id: "ct-confirm-title" });
    const message = h("p", { style: "margin:0 0 18px;font-size:13px;color:var(--ct-text-secondary);" });
    const cancelBtn = h("button", { type: "button", class: "ct-btn ct-btn-secondary" });
    const okBtn = h("button", { type: "button", class: "ct-btn ct-btn-primary", style: "background:var(--ct-error-text);color:#ffffff;" });
    cancelBtn.addEventListener("click", () => controller.closeConfirm());
    okBtn.addEventListener("click", () => controller.confirmOk());
    const backdrop = h(
      "div",
      { class: "ct-backdrop ct-backdrop-high hidden", role: "presentation" },
      h("div", { "class": "ct-dialog ct-dialog-sm", "role": "dialog", "aria-modal": "true", "aria-labelledby": "ct-confirm-title" }, h("div", { style: "display:flex;align-items:center;gap:10px;margin-bottom:8px;" }, h("span", { style: "color:var(--ct-error-text);display:inline-flex;" }, icon("alert")), title), message, h("div", { style: "display:flex;justify-content:flex-end;gap:8px;" }, cancelBtn, okBtn))
    );
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        controller.closeConfirm();
      }
    });
    return { backdrop, title, message, cancelBtn, okBtn };
  }
  class AppView {
    constructor(host, root, controller) {
      this.lastSettingsOpen = false;
      this.lastEditOpen = false;
      this.lastEditKey = "";
      this.lastCacheSignature = "";
      this.lastLogSignature = "";
      this.lastDownloadsSignature = "";
      this.lastIconState = "";
      this.dragState = null;
      this.snapping = false;
      this.suppressClick = false;
      this.hoverSuppressed = false;
      this.onWindowResize = () => {
        if (!this.dragState && !this.snapping) {
          this.updateBall();
        }
      };
      this.onSettingsWheel = (e) => {
        if (!this.controller.state.settingsOpen) {
          return;
        }
        const main = this.settings.main;
        if (!e.composedPath().includes(main)) {
          e.preventDefault();
          return;
        }
        const noScroll = main.scrollHeight <= main.clientHeight;
        const atTop = main.scrollTop <= 0;
        const atBottom = main.scrollTop + main.clientHeight >= main.scrollHeight - 1;
        if (noScroll || e.deltaY < 0 && atTop || e.deltaY > 0 && atBottom) {
          e.preventDefault();
        }
      };
      this.onDocumentPointerMove = () => {
        document.removeEventListener("pointermove", this.onDocumentPointerMove);
        if (this.hoverSuppressed && !this.dragState) {
          this.setHoverSuppressed(false);
        }
      };
      this.host = host;
      this.root = root;
      this.controller = controller;
      this.ballIconSlot = h("span", null, icon("translate"));
      this.ballMain = h("button", {
        "type": "button",
        "class": "ct-fab-main",
        "title": "Translate Page",
        "aria-label": "Translate Page"
      }, this.ballIconSlot);
      this.ballSettings = h("button", {
        "type": "button",
        "class": "ct-fab-settings",
        "title": "Open Settings",
        "aria-label": "Open Settings"
      }, icon("setting"));
      this.ballWrap = h("div", {
        "class": "ct-fab ct-fab-live",
        "data-state": "ready",
        "data-side": "right",
        "data-vdir": "down",
        "role": "region",
        "aria-label": "Chrome Translate Floating Controls"
      }, this.ballMain, h("span", { "class": "ct-fab-divider", "aria-hidden": "true" }), this.ballSettings);
      this.bindBallEvents();
      window.addEventListener("resize", this.onWindowResize);
      this.cleanupScrollbarWatch = watchScrollbarChange((info) => {
        Object.assign(SCROLLBAR_INFO, info);
        this.updateBall();
      });
      const selCore = h("span", { class: "ct-sel-btn-core" }, icon("translate"));
      this.selBtn = h("button", {
        "type": "button",
        "class": "ct-sel-btn hidden",
        "title": "Translate Selection",
        "aria-label": "Translate Selection"
      }, selCore);
      this.selBtn.addEventListener("click", () => {
        const rect = this.selBtn.getBoundingClientRect();
        this.controller.openSelectionPopover({ left: rect.left, bottom: rect.bottom });
      });
      this.popoverLang = h("span", { class: "ct-popover-lang" });
      this.popoverCopyBtn = h("button", {
        "type": "button",
        "class": "ct-btn ct-btn-ghost ct-btn-icon",
        "title": "Copy translation",
        "aria-label": "Copy translation"
      }, icon("copy"));
      this.popoverCopyBtn.addEventListener("click", () => this.controller.copySelection());
      this.popoverCloseBtn = h("button", {
        "type": "button",
        "class": "ct-btn ct-btn-ghost ct-btn-icon",
        "title": "Close",
        "aria-label": "Close"
      }, icon("close"));
      this.popoverCloseBtn.addEventListener("click", () => this.controller.closeSelection());
      this.popoverBody = h("div", { class: "ct-popover-body" });
      this.popoverProvider = h("span");
      this.popoverStatus = h("span");
      this.popoverFoot = h("div", { class: "ct-popover-foot" }, this.popoverProvider, this.popoverStatus);
      this.popover = h("div", {
        "class": "ct-popover hidden",
        "role": "dialog",
        "aria-label": "Translation Result"
      }, h("div", { class: "ct-popover-head" }, this.popoverLang, h("div", { style: "display:flex;gap:2px;" }, this.popoverCopyBtn, this.popoverCloseBtn)), this.popoverBody, this.popoverFoot);
      this.settings = buildSettings(controller);
      this.settings.backdrop.addEventListener("wheel", this.onSettingsWheel, { passive: false });
      this.edit = buildEditDialog(controller);
      this.confirm = buildConfirmDialog(controller);
      this.toastText = h("span", { class: "ct-toast-text" });
      this.toastLayer = h(
        "div",
        { "class": "ct-toast-layer", "data-visible": "false" },
        h("div", { "class": "ct-toast", "role": "status", "aria-live": "polite", "aria-atomic": "true" }, h("span", { "class": "ct-toast-icon", "aria-hidden": "true" }, icon("translate")), this.toastText)
      );
      appendChildren(this.root, [
        this.ballWrap,
        this.selBtn,
        this.popover,
        this.settings.backdrop,
        this.edit.backdrop,
        this.confirm.backdrop,
        this.toastLayer
      ]);
    }
    setHoverSuppressed(value) {
      this.hoverSuppressed = value;
      if (value) {
        this.ballWrap.dataset.hoverSuppressed = "true";
      } else {
        delete this.ballWrap.dataset.hoverSuppressed;
      }
    }
    blurBallFocus() {
      const root = this.ballWrap.getRootNode();
      const active = root.activeElement;
      active?.blur();
    }
    getViewportSize() {
      const doc = document.documentElement;
      return {
        width: doc.clientWidth || window.innerWidth,
        height: doc.clientHeight || window.innerHeight
      };
    }
    destroy() {
      window.removeEventListener("resize", this.onWindowResize);
      document.removeEventListener("pointermove", this.onDocumentPointerMove);
      this.settings.backdrop.removeEventListener("wheel", this.onSettingsWheel);
      this.settings.cleanup();
      this.cleanupScrollbarWatch?.();
      if (this.snapTimer) {
        clearTimeout(this.snapTimer);
        this.snapTimer = void 0;
      }
    }
    bindBallEvents() {
      const ball = this.ballWrap;
      const onPointerMove = (e) => {
        const drag = this.dragState;
        if (!drag || e.pointerId !== drag.pointerId) {
          return;
        }
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) < 5) {
          return;
        }
        if (!drag.moved) {
          drag.moved = true;
          try {
            ball.setPointerCapture(e.pointerId);
          } catch {
          }
          if (this.snapTimer) {
            clearTimeout(this.snapTimer);
            this.snapTimer = void 0;
            this.snapping = false;
            ball.removeAttribute("data-snapping");
          }
          ball.setAttribute("data-dragging", "true");
          ball.removeAttribute("data-snapping");
          ball.style.right = "auto";
          ball.style.removeProperty("bottom");
        }
        const viewport = this.getViewportSize();
        const maxLeft = Math.max(0, viewport.width - 40);
        const nextLeft = Math.min(maxLeft, Math.max(0, e.clientX - drag.offsetX));
        const nextTop = Math.min(viewport.height - 48, Math.max(8, e.clientY - drag.offsetY));
        ball.style.left = `${nextLeft}px`;
        ball.style.top = `${nextTop}px`;
      };
      const onPointerUp = (e) => {
        const drag = this.dragState;
        if (!drag || e.pointerId !== drag.pointerId) {
          return;
        }
        if (drag.moved) {
          try {
            if (ball.hasPointerCapture(e.pointerId)) {
              ball.releasePointerCapture(e.pointerId);
            }
          } catch {
          }
        }
        this.dragState = null;
        if (!drag.moved) {
          return;
        }
        this.suppressClick = true;
        setTimeout(() => {
          this.suppressClick = false;
        }, 120);
        this.setHoverSuppressed(true);
        this.blurBallFocus();
        document.addEventListener("pointermove", this.onDocumentPointerMove);
        ball.removeAttribute("data-dragging");
        const rect = ball.getBoundingClientRect();
        const styleLeft = Number.parseFloat(ball.style.left);
        const styleTop = Number.parseFloat(ball.style.top);
        const currentLeft = Number.isFinite(styleLeft) ? styleLeft : rect.left;
        const currentTop = Number.isFinite(styleTop) ? styleTop : rect.top;
        const viewport = this.getViewportSize();
        const centerX = currentLeft + rect.width / 2;
        const nextSide = centerX < viewport.width / 2 ? "left" : "right";
        const targetLeft = nextSide === "left" ? 0 : viewport.width - 40;
        const clampedTop = Math.min(viewport.height - 48, Math.max(8, currentTop));
        const topPct = clampedTop / viewport.height * 100;
        ball.dataset.side = nextSide;
        ball.setAttribute("data-snapping", "true");
        ball.style.right = "auto";
        ball.style.removeProperty("bottom");
        ball.style.left = `${targetLeft}px`;
        ball.style.top = `${clampedTop}px`;
        this.snapping = true;
        if (this.snapTimer) {
          clearTimeout(this.snapTimer);
        }
        this.snapTimer = setTimeout(() => {
          this.snapTimer = void 0;
          this.snapping = false;
          ball.removeAttribute("data-snapping");
          ball.style.removeProperty("left");
          ball.style.removeProperty("right");
          ball.style.removeProperty("top");
          this.controller.setBallDock(nextSide, topPct);
          this.updateBall();
        }, 270);
      };
      const onPointerDown = (e) => {
        if (e.button !== 0) {
          return;
        }
        if (this.snapTimer) {
          clearTimeout(this.snapTimer);
          this.snapTimer = void 0;
          this.snapping = false;
          ball.removeAttribute("data-snapping");
          const side = ball.dataset.side || this.controller.state.config.side;
          const styleTop = Number.parseFloat(ball.style.top);
          const top = Number.isFinite(styleTop) ? styleTop : ball.getBoundingClientRect().top;
          ball.style.removeProperty("left");
          ball.style.removeProperty("right");
          ball.style.removeProperty("top");
          this.controller.setBallDock(side, top / this.getViewportSize().height * 100);
          this.updateBall();
        }
        const rect = ball.getBoundingClientRect();
        this.dragState = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          offsetX: e.clientX - rect.left,
          offsetY: e.clientY - rect.top,
          moved: false
        };
      };
      ball.addEventListener("pointerdown", onPointerDown);
      ball.addEventListener("pointermove", onPointerMove);
      ball.addEventListener("pointerup", onPointerUp);
      ball.addEventListener("pointercancel", onPointerUp);
      this.ballMain.addEventListener("click", (e) => {
        if (this.suppressClick) {
          return;
        }
        if (e.detail > 0) {
          this.blurBallFocus();
        }
        this.controller.toggleTranslate();
      });
      this.ballSettings.addEventListener("click", (e) => {
        if (this.suppressClick) {
          return;
        }
        if (e.detail > 0) {
          this.blurBallFocus();
        }
        if (this.controller.state.ball.downloading) {
          this.controller.openSettings("downloads");
        } else {
          this.controller.openSettings();
        }
      });
    }
    update() {
      const state = this.controller.state;
      const config = state.config;
      this.host.setAttribute("data-theme", config.theme);
      const pageLang = document.documentElement.lang || "en";
      this.root.setAttribute("lang", pageLang);
      applyI18n(this.root);
      this.updateBall();
      this.updateSelection();
      this.updateSettings();
      this.updateEdit();
      this.updateConfirm();
      this.updateToast();
      setLocale(state.uiLocale);
    }
    getBallBaseTop() {
      const { height } = this.getViewportSize();
      const y = this.controller.state.config.position.y;
      if (y.endsWith("%")) {
        const pct = Number.parseFloat(y);
        if (Number.isFinite(pct)) {
          return pct / 100 * height;
        }
      }
      if (y) {
        const px = Number.parseFloat(y);
        if (Number.isFinite(px)) {
          return px;
        }
      }
      return height * 0.52;
    }
    updateBall() {
      const state = this.controller.state;
      const ball = state.ball;
      const wrap = this.ballWrap;
      const stateName = ball.downloading ? "downloading" : ball.busy ? "translating" : ball.disabled ? "disabled" : ball.translated ? "translated" : "ready";
      wrap.dataset.state = stateName;
      if (stateName === "downloading") {
        wrap.style.setProperty("--download-progress", String(ball.downloadPercent));
      } else {
        wrap.style.removeProperty("--download-progress");
      }
      if (!this.dragState && !this.snapping) {
        wrap.dataset.side = state.config.side;
        const viewport = this.getViewportSize();
        const baseTop = this.getBallBaseTop();
        const expanded = 79;
        const canExpandUp = baseTop - (expanded - 40) >= 8;
        const expandUp = baseTop + expanded > viewport.height - 8 && canExpandUp;
        wrap.dataset.vdir = expandUp ? "up" : "down";
        if (expandUp) {
          wrap.style.top = "auto";
          wrap.style.bottom = `${Math.max(0, viewport.height - (baseTop + 40))}px`;
        } else {
          wrap.style.removeProperty("bottom");
          if (state.config.position.y) {
            wrap.style.top = state.config.position.y;
          } else {
            wrap.style.removeProperty("top");
          }
        }
      }
      const label = stateName === "downloading" ? t("ball_downloading") : stateName === "disabled" ? t("ball_disabled") : stateName === "translating" ? t("ball_translating") : stateName === "translated" ? t("ball_restore") : t("ball_translate");
      this.ballMain.title = label;
      this.ballMain.setAttribute("aria-label", label);
      this.ballMain.setAttribute("aria-busy", String(stateName === "translating" || stateName === "downloading"));
      this.ballMain.setAttribute("aria-disabled", String(stateName === "disabled"));
      this.ballSettings.title = t("ball_settings");
      this.ballSettings.setAttribute("aria-label", t("ball_settings"));
      const iconState = stateName === "downloading" ? "download" : stateName === "translating" ? "loader" : "translate";
      if (iconState !== this.lastIconState) {
        this.lastIconState = iconState;
        clear(this.ballIconSlot);
        const iconEl = icon(iconState);
        if (iconState === "download") {
          iconEl.classList.add("ct-icon-download");
        }
        this.ballIconSlot.appendChild(iconEl);
      }
    }
    updateSelection() {
      const state = this.controller.state;
      const selection = state.selection;
      const isButton = selection.phase === "button";
      const isPopover = selection.phase === "popover";
      setHidden(this.selBtn, !isButton);
      if (isButton) {
        this.selBtn.style.left = `${selection.posX}px`;
        this.selBtn.style.top = `${selection.posY}px`;
      }
      this.selBtn.title = t("selection_translate");
      this.selBtn.setAttribute("aria-label", t("selection_translate"));
      setHidden(this.popover, !isPopover);
      if (isPopover) {
        this.popover.style.left = `${selection.posX}px`;
        this.popover.style.top = `${selection.posY}px`;
      }
      this.popover.setAttribute("aria-label", t("selection_result"));
      this.popoverCopyBtn.title = t("selection_copy");
      this.popoverCopyBtn.setAttribute("aria-label", t("selection_copy"));
      this.popoverCloseBtn.title = t("close");
      this.popoverCloseBtn.setAttribute("aria-label", t("close"));
      this.popoverLang.textContent = selection.from && selection.to ? `${selection.from.toUpperCase()} → ${selection.to.toUpperCase()}` : "";
      const provider = state.config.provider === "chrome" ? t("provider_chrome") : `OpenAI · ${state.config.openai.model}`;
      this.popoverProvider.textContent = provider;
      this.popoverStatus.textContent = selection.cached || selection.loading ? t("cached") : t("translated");
      setHidden(this.popoverFoot, !!selection.error);
      const signature = `${selection.loading ? 1 : 0}|${selection.error}|${selection.translatedText}|${this.controller.resolvedLocale}`;
      if (this.popover.dataset.signature !== signature) {
        this.popover.dataset.signature = signature;
        clear(this.popoverBody);
        if (selection.loading) {
          appendChildren(this.popoverBody, [
            h("div", { class: "ct-skeleton", style: "width:92%;margin-bottom:8px;" }),
            h("div", { class: "ct-skeleton", style: "width:68%;" })
          ]);
        } else if (selection.error) {
          const retryBtn = h("button", { type: "button", class: "ct-btn ct-btn-ghost ct-btn-sm" }, t("retry"));
          retryBtn.addEventListener("click", () => this.controller.retrySelection());
          appendChildren(this.popoverBody, [
            h("div", { class: "ct-notice-error" }, h("span", null, selection.error), retryBtn)
          ]);
        } else {
          this.popoverBody.textContent = selection.translatedText;
        }
      }
    }
    updateSettings() {
      const state = this.controller.state;
      const config = state.config;
      const s = this.settings;
      setHidden(s.backdrop, !state.settingsOpen);
      if (state.settingsOpen) {
        s.main.style.setProperty("--ct-head-height", `${s.head.offsetHeight}px`);
      }
      if (state.settingsOpen && !this.lastSettingsOpen) {
        s.main.scrollTop = 0;
        s.head.classList.remove("is-scrolled");
        s.main.classList.remove("is-scrolled");
        s.closeBtn.focus();
      }
      this.lastSettingsOpen = state.settingsOpen;
      if (this.lastActiveTab !== void 0 && this.lastActiveTab !== state.activeTab) {
        s.main.scrollTop = 0;
        s.head.classList.remove("is-scrolled");
        s.main.classList.remove("is-scrolled");
      }
      this.lastActiveTab = state.activeTab;
      const titleKey = state.activeTab === "translate" ? "tab_translate" : state.activeTab === "general" ? "tab_general" : state.activeTab === "downloads" ? "tab_downloads" : state.activeTab === "cache" ? "tab_cache" : "tab_logs";
      setText(s.title, t(titleKey));
      for (const [tab, button] of s.tabs) {
        const selected = tab === state.activeTab;
        button.setAttribute("aria-selected", String(selected));
        button.tabIndex = selected ? 0 : -1;
      }
      setHidden(s.translate.el, state.activeTab !== "translate");
      setHidden(s.general.el, state.activeTab !== "general");
      setHidden(s.downloads.el, state.activeTab !== "downloads");
      setHidden(s.cache.el, state.activeTab !== "cache");
      setHidden(s.logs.el, state.activeTab !== "logs");
      const gen = s.general;
      for (const button of gen.themeGroup.querySelectorAll("[data-theme-val]")) {
        button.setAttribute("aria-checked", String(button.dataset.themeVal === config.theme));
      }
      if (gen.localeSelect.value !== config.uiLocale) {
        gen.localeSelect.value = config.uiLocale;
      }
      const tr = s.translate;
      const locale = this.controller.resolvedLocale;
      const fromOptions = [{ label: t("language_auto"), value: "auto" }, ...LANGUAGES.map((l) => ({ label: languageName(l.value, locale), value: l.value }))];
      const toOptions = LANGUAGES.map((l) => ({ label: languageName(l.value, locale), value: l.value }));
      optionList(tr.srcSelect, fromOptions, config.language.from, (value) => languageName(value, locale));
      optionList(tr.dstSelect, toOptions, config.language.to, (value) => languageName(value, locale));
      for (const button of tr.modeGroup.querySelectorAll("[data-val]")) {
        button.setAttribute("aria-checked", String(button.dataset.val === config.mode));
      }
      for (const button of tr.displayGroup.querySelectorAll("[data-val]")) {
        button.setAttribute("aria-checked", String(button.dataset.val === config.displayMode));
      }
      for (const button of tr.bilingualStyleGroup.querySelectorAll("[data-bstyle]")) {
        button.setAttribute("aria-checked", String(button.dataset.bstyle === config.bilingualStyle));
      }
      setHidden(tr.bilingualBlock, config.displayMode !== "bilingual");
      tr.bilingualPreviewTranslation.dataset.previewStyle = config.bilingualStyle === "custom" ? "accent" : config.bilingualStyle;
      if (config.bilingualStyle === "custom") {
        tr.bilingualPreviewTranslation.style.cssText = config.bilingualCustomCss;
      } else {
        tr.bilingualPreviewTranslation.removeAttribute("style");
      }
      setHidden(tr.bilingualCustomWrap, config.bilingualStyle !== "custom");
      setInputValue(tr.bilingualCustomInput, config.bilingualCustomCss);
      tr.selectionSwitch.setAttribute("aria-checked", String(config.selectionTranslate));
      setInputValue(tr.batchInput, String(config.batchSize));
      for (const button of tr.providerGroup.querySelectorAll("[data-val]")) {
        button.setAttribute("aria-checked", String(button.dataset.val === config.provider));
      }
      setHidden(tr.providerCard, config.provider !== "openai");
      tr.apiKeyInput.type = state.apiKeyVisible ? "text" : "password";
      setInputValue(tr.apiKeyInput, config.openai.apiKey);
      setInputValue(tr.baseUrlInput, config.openai.baseUrl);
      const modelOptions = (state.models.list.length > 0 ? state.models.list : [config.openai.model]).map((m) => ({ label: m, value: m }));
      optionList(tr.modelSelect, modelOptions, config.openai.model);
      tr.modelSelect.disabled = state.models.loading;
      setInputValue(tr.temperatureInput, String(config.openai.temperature));
      setInputValue(tr.maxTokensInput, String(config.openai.maxTokens));
      setInputValue(tr.promptInput, config.openai.prompt);
      if (state.activeTab === "downloads") {
        this.updateDownloadsPanel();
      }
      if (state.activeTab === "cache") {
        this.updateCachePanel();
      }
      if (state.activeTab === "logs") {
        this.updateLogsPanel();
      }
    }
    updateDownloadsPanel() {
      const state = this.controller.state;
      const refs = this.settings.downloads;
      const locale = this.controller.resolvedLocale;
      const status = state.modelStatus;
      const tasks = state.downloads;
      const packs = requiredPackLanguages(status.from, status.to);
      let packLabelText = "";
      if (status.provider === "openai") {
        packLabelText = t("downloads_pack_none");
      } else if (packs.length > 0) {
        packLabelText = formatPackList(packs, locale);
      } else if (state.config.language.from === "auto" || status.from === "auto") {
        packLabelText = t("downloads_pack_after_detection");
      } else {
        packLabelText = t("downloads_pack_none");
      }
      setText(refs.packLabel, packLabelText);
      setHidden(refs.packHint, !(status.provider === "chrome" && packs.length > 1));
      const fromAuto = state.config.language.from === "auto" && status.provider === "chrome";
      const activeDetectorTask = tasks.find((task) => task.type === "detector" && task.status === "downloading");
      const detectorNeeds = fromAuto && (status.detectorAvailability === "downloadable" || status.detectorAvailability === "downloading" || !!activeDetectorTask);
      const pairTaskId = status.from && status.from !== "auto" && status.to ? translatorTaskId(status.from, status.to) : "";
      const activeTranslatorTask = tasks.find((task) => task.type === "translator" && task.status === "downloading" && (task.id === pairTaskId || status.from === "auto" && task.to === status.to));
      let progressTask;
      let statusText = "";
      let actionLabel = "";
      let showAction = false;
      let showProgress = false;
      let progressPercent = 0;
      let progressTitle = "";
      if (status.loading && status.availability === "unknown" && status.detectorAvailability === void 0 && fromAuto) {
        statusText = t("downloads_status_checking");
      } else if (detectorNeeds) {
        progressTask = activeDetectorTask;
        if (activeDetectorTask || status.detectorAvailability === "downloading") {
          statusText = t("downloads_detector_downloading");
          showProgress = true;
          progressPercent = progressTask?.percent ?? 0;
          progressTitle = progressTask ? downloadTaskTitle(progressTask, locale) : t("downloads_detector_downloading");
        } else if (status.detectorAvailability === "downloadable") {
          statusText = t("downloads_detector_missing");
          showAction = true;
          actionLabel = t("action_download_detector");
        } else if (status.detectorAvailability === "unavailable" || status.detectorAvailability === "unsupported") {
          statusText = t("downloads_detector_unavailable");
        } else {
          statusText = t("downloads_detector_missing");
          showAction = true;
          actionLabel = t("action_download_detector");
        }
      } else if (status.provider === "openai") {
        statusText = t("downloads_openai_info");
      } else if (activeTranslatorTask) {
        statusText = t("downloads_status_downloading");
        progressTask = activeTranslatorTask;
        showProgress = true;
        progressPercent = activeTranslatorTask.percent;
        progressTitle = downloadTaskTitle(activeTranslatorTask, locale);
      } else {
        switch (status.availability) {
          case "available":
            statusText = t("downloads_status_available");
            break;
          case "downloadable":
            statusText = t("downloads_status_downloadable");
            showAction = true;
            actionLabel = t("action_download");
            break;
          case "downloading": {
            statusText = t("downloads_status_downloading");
            progressTask = tasks.find((task) => task.id === pairTaskId && task.status === "downloading");
            showProgress = true;
            progressPercent = progressTask?.percent ?? 0;
            progressTitle = progressTask ? downloadTaskTitle(progressTask, locale) : t("downloads_status_downloading");
            break;
          }
          case "unavailable":
          case "unsupported":
            statusText = t("downloads_status_unavailable");
            break;
          default:
            statusText = status.loading ? t("downloads_status_checking") : t("downloads_status_downloadable");
            if (!status.loading && status.from && status.from !== "auto") {
              showAction = true;
              actionLabel = t("action_download");
            }
            break;
        }
      }
      setText(refs.statusText, statusText);
      setHidden(refs.actionBtn, !showAction);
      if (showAction) {
        setText(refs.actionBtn, actionLabel);
        refs.actionBtn.disabled = status.loading;
      }
      setHidden(refs.progressRow, !showProgress);
      if (showProgress) {
        const label = refs.progressRow.querySelector(".ct-download-item-title");
        setText(label, progressTitle);
        refs.progressFill.style.width = `${progressPercent}%`;
        setText(refs.percentText, `${progressPercent}%`);
      }
      setInputValue(refs.searchInput, state.packSearch);
      for (const button of refs.filterGroup.querySelectorAll("[data-filter]")) {
        button.setAttribute("aria-checked", String(button.dataset.filter === state.packFilter));
      }
      const packState = state.packAvailability;
      const sourceLanguage = status.from && status.from !== "auto" ? status.from : "";
      const targetLanguage = status.to && status.to !== "auto" ? status.to : "";
      const signature = [
        tasks.map((task) => `${task.id}:${task.status}:${task.percent}`).join("|"),
        Object.entries(packState.byLang).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}:${value}`).join("|"),
        packState.detectorAvailability ?? "",
        packState.loading ? "1" : "0",
        packState.checked ? "1" : "0",
        state.packSearch,
        state.packFilter,
        locale,
        sourceLanguage,
        targetLanguage,
        status.provider
      ].join("||");
      if (signature === this.lastDownloadsSignature) {
        return;
      }
      this.lastDownloadsSignature = signature;
      clear(refs.listBox);
      clear(refs.detectorBox);
      const query = state.packSearch.trim().toLowerCase();
      const requiredOrder = packs.filter((code) => LANGUAGE_PACK_CODES.includes(code));
      const remaining = LANGUAGE_PACK_CODES.filter((code) => !requiredOrder.includes(code)).slice().sort((a, b) => (languageName(a, locale) || a).localeCompare(languageName(b, locale) || b, locale));
      const ordered = [...requiredOrder, ...remaining];
      let renderedCount = 0;
      for (const code of ordered) {
        const name = languageName(code, locale) || code;
        const packTitle = t("pack_name", { lang: name });
        if (query && !name.toLowerCase().includes(query) && !code.toLowerCase().includes(query) && !packTitle.toLowerCase().includes(query)) {
          continue;
        }
        const activeTask = tasks.find((task) => task.type === "translator" && task.status === "downloading" && requiredPackLanguages(task.from, task.to).includes(code));
        const latestTask = tasks.find((task) => task.type === "translator" && requiredPackLanguages(task.from, task.to).includes(code));
        const availability = packState.byLang[code];
        let rowStatus = "";
        let statusClass = "";
        let percent;
        let rowAction;
        let actionType;
        let onAction;
        let ready = false;
        if (activeTask) {
          rowStatus = t("pack_status_downloading", { percent: activeTask.percent });
          statusClass = "is-downloading";
          percent = activeTask.percent;
        } else if (availability === "unavailable" || availability === "unsupported") {
          rowStatus = t("pack_status_unsupported");
          statusClass = "is-unsupported";
        } else if (availability === "available" || latestTask?.status === "done") {
          rowStatus = t("pack_status_ready");
          statusClass = "is-ready";
          ready = true;
        } else if (latestTask?.status === "error") {
          rowStatus = `${t("downloads_task_error")}${latestTask.error ? `: ${latestTask.error}` : ""}`;
          statusClass = "is-error";
          rowAction = t("action_retry");
          actionType = "retry";
          onAction = () => void this.controller.retryDownload(latestTask);
        } else if (!packState.checked && packState.loading) {
          rowStatus = t("pack_status_checking");
        } else if (availability === "downloading") {
          rowStatus = t("pack_status_downloading", { percent: 0 });
          statusClass = "is-downloading";
          percent = 0;
        } else {
          rowStatus = t("pack_status_not_ready");
          rowAction = t("action_download_pack");
          actionType = "download";
          onAction = () => void this.controller.downloadLanguagePack(code);
        }
        const badge = code === targetLanguage ? t("pack_badge_target") : code === sourceLanguage ? t("pack_badge_source") : void 0;
        if (state.packFilter === "downloaded" && !ready) {
          continue;
        }
        if (state.packFilter === "not_downloaded" && ready) {
          continue;
        }
        renderedCount++;
        refs.listBox.appendChild(buildPackRow({
          key: code,
          kind: "language",
          title: packTitle,
          badge,
          status: rowStatus,
          statusClass,
          percent,
          actionLabel: rowAction,
          actionType,
          onAction
        }));
      }
      if (renderedCount === 0) {
        appendChildren(refs.listBox, [
          h("div", { class: "ct-empty" }, h("div", { class: "ct-empty-icon" }, icon("search")), h("div", { class: "ct-empty-title" }, t("downloads_pack_empty")))
        ]);
      }
      const detectorTitle = t("downloads_task_detector");
      const latestDetectorTask = tasks.find((task) => task.type === "detector");
      const detectorAvailability = packState.detectorAvailability;
      let detectorStatus = "";
      let detectorClass = "";
      let detectorPercent;
      let detectorAction;
      let detectorActionType;
      let onDetectorAction;
      if (activeDetectorTask) {
        detectorStatus = t("pack_status_downloading", { percent: activeDetectorTask.percent });
        detectorClass = "is-downloading";
        detectorPercent = activeDetectorTask.percent;
      } else if (detectorAvailability === "unavailable" || detectorAvailability === "unsupported") {
        detectorStatus = t("downloads_detector_unavailable");
        detectorClass = "is-unsupported";
      } else if (detectorAvailability === "available" || latestDetectorTask?.status === "done") {
        detectorStatus = t("pack_status_ready");
        detectorClass = "is-ready";
      } else if (latestDetectorTask?.status === "error") {
        detectorStatus = `${t("downloads_task_error")}${latestDetectorTask.error ? `: ${latestDetectorTask.error}` : ""}`;
        detectorClass = "is-error";
        detectorAction = t("action_retry");
        detectorActionType = "retry";
        onDetectorAction = () => void this.controller.retryDownload(latestDetectorTask);
      } else if (!packState.checked && packState.loading) {
        detectorStatus = t("pack_status_checking");
      } else if (detectorAvailability === "downloading") {
        detectorStatus = t("pack_status_downloading", { percent: 0 });
        detectorClass = "is-downloading";
        detectorPercent = 0;
      } else {
        detectorStatus = t("pack_status_not_ready");
        detectorAction = t("action_download_detector");
        detectorActionType = "download";
        onDetectorAction = () => void this.controller.downloadDetector();
      }
      refs.detectorBox.appendChild(buildPackRow({
        key: "detector",
        kind: "detector",
        title: detectorTitle,
        status: detectorStatus,
        statusClass: detectorClass,
        percent: detectorPercent,
        actionLabel: detectorAction,
        actionType: detectorActionType,
        onAction: onDetectorAction
      }));
    }
    updateCachePanel() {
      const state = this.controller.state;
      const refs = this.settings.cache;
      const cache2 = state.cache;
      const info = cache2?.info();
      const allItems = info?.items ?? [];
      const total = allItems.length;
      setText(refs.countPill, total === 1 ? t("cache_entry_one", { n: total }) : t("cache_entry_many", { n: total }));
      setInputValue(refs.searchInput, state.cacheSearch);
      if (refs.sortSelect.value !== state.cacheSort) {
        refs.sortSelect.value = state.cacheSort;
      }
      const query = state.cacheSearch.trim().toLowerCase();
      const filtered = allItems.filter((item) => {
        const parsed = parseCacheKey(item.key);
        const src = parsed?.text ?? item.key;
        return src.toLowerCase().includes(query) || item.value.toLowerCase().includes(query);
      });
      filtered.sort((a, b) => state.cacheSort === "freq" ? b.freq - a.freq : b.timestamp - a.timestamp);
      const signature = `${state.cacheVersion}|${state.cacheSearch}|${state.cacheSort}|${this.controller.resolvedLocale}|${filtered.map((i) => `${i.key}:${i.value}:${i.freq}:${i.timestamp}`).join("\n")}`;
      if (signature === this.lastCacheSignature) {
        return;
      }
      this.lastCacheSignature = signature;
      clear(refs.listBox);
      if (filtered.length === 0) {
        const hasQuery = query.length > 0;
        const clearBtn = hasQuery ? h("button", { type: "button", class: "ct-btn ct-btn-secondary ct-btn-sm ct-clear-search" }, t("clear_search")) : null;
        appendChildren(refs.listBox, [
          h("div", { class: "ct-empty" }, h("div", { class: "ct-empty-icon" }, icon("database")), h("div", { class: "ct-empty-title" }, t(hasQuery ? "cache_search_empty_title" : "cache_empty_title")), h("div", { class: "ct-empty-sub" }, t(hasQuery ? "cache_search_empty_sub" : "cache_empty_sub")), clearBtn)
        ]);
        return;
      }
      for (const item of filtered) {
        const parsed = parseCacheKey(item.key);
        const dir = parsed ? `${parsed.from.toUpperCase()} → ${parsed.to.toUpperCase()}` : "";
        const row = h("div", { "class": "ct-cache-item", "data-key": item.key }, h("div", { class: "ct-cache-main" }, h("div", { class: "ct-cache-top" }, h("span", { class: "ct-cache-src" }, parsed?.text ?? item.key), h("span", { class: "ct-lang-badge" }, dir), h("span", { class: "ct-freq-badge" }, `${item.freq}×`)), h("div", { class: "ct-cache-dst" }, item.value)), h("div", { class: "ct-cache-actions" }, h("button", { "type": "button", "class": "ct-btn ct-btn-ghost ct-btn-icon ct-edit-cache", "title": t("cache_edit"), "aria-label": t("cache_edit") }, icon("edit")), h("button", { "type": "button", "class": "ct-btn ct-btn-danger ct-btn-icon ct-del-cache", "title": t("cache_delete"), "aria-label": t("cache_delete") }, icon("trash"))));
        refs.listBox.appendChild(row);
      }
    }
    updateLogsPanel() {
      const state = this.controller.state;
      const refs = this.settings.logs;
      for (const [level, button] of refs.filterButtons) {
        button.setAttribute("aria-checked", String(level === state.logFilter));
      }
      const allLogs = this.controller.getLogs();
      const items = state.logFilter === "ALL" ? allLogs : allLogs.filter((l) => l.level.toUpperCase() === state.logFilter);
      const count = items.length;
      setText(refs.countPill, count === 1 ? t("log_one", { n: count }) : t("log_many", { n: count }));
      const signature = `${state.logVersion}|${state.logFilter}|${this.controller.resolvedLocale}|${allLogs.map((l) => `${l.id}:${l.level}:${l.message}`).join("\n")}`;
      if (signature === this.lastLogSignature) {
        return;
      }
      this.lastLogSignature = signature;
      clear(refs.listBox);
      if (items.length === 0) {
        const filtered = state.logFilter !== "ALL";
        appendChildren(refs.listBox, [
          h("div", { class: "ct-empty" }, h("div", { class: "ct-empty-icon" }, icon("logs")), h("div", { class: "ct-empty-title" }, t(filtered ? "log_filter_empty_title" : "log_empty_title")), h("div", { class: "ct-empty-sub" }, t(filtered ? "log_filter_empty_sub" : "log_empty_sub")))
        ]);
        return;
      }
      for (const entry of items) {
        const level = entry.level.toUpperCase();
        const cls = level === "ERROR" ? "ct-lvl-error" : level === "WARN" ? "ct-lvl-warn" : "ct-lvl-info";
        refs.listBox.appendChild(
          h("div", { class: "ct-log-item" }, h("span", { class: "ct-log-time" }, entry.formattedTime), h("span", { class: `ct-log-level ${cls}` }, level), h("span", { class: "ct-log-msg" }, entry.message))
        );
      }
    }
    updateEdit() {
      const state = this.controller.state;
      const edit = state.edit;
      const refs = this.edit;
      setHidden(refs.backdrop, !edit.open);
      if (edit.open) {
        if (!this.lastEditOpen || this.lastEditKey !== edit.key) {
          refs.lang.textContent = `${edit.from.toUpperCase()} → ${edit.to.toUpperCase()}`;
          refs.freq.textContent = t("edit_used_times", { n: edit.freq });
          refs.src.value = edit.text;
          refs.dst.value = edit.value;
          refs.dst.focus();
        } else {
          refs.freq.textContent = t("edit_used_times", { n: edit.freq });
        }
      }
      this.lastEditOpen = edit.open;
      this.lastEditKey = edit.key;
    }
    updateConfirm() {
      const state = this.controller.state;
      const confirm = state.confirm;
      const refs = this.confirm;
      setHidden(refs.backdrop, !confirm.open);
      if (confirm.open) {
        refs.title.textContent = confirm.title;
        refs.message.textContent = confirm.message;
        refs.cancelBtn.textContent = confirm.cancelText;
        refs.okBtn.textContent = confirm.confirmText;
        refs.okBtn.style.background = confirm.danger ? "var(--ct-error-text)" : "";
        refs.okBtn.style.color = confirm.danger ? "#ffffff" : "";
      }
    }
    updateToast() {
      const toast = this.controller.state.toast;
      this.toastLayer.dataset.visible = String(toast.visible);
      setText(this.toastText, toast.message);
    }
  }
  function mountUI(options = {}) {
    let host = options.host;
    if (!host) {
      host = document.createElement("chrome-translate-ui");
      document.documentElement.appendChild(host);
    }
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    clear(shadow);
    const style = document.createElement("style");
    style.textContent = styles;
    shadow.appendChild(style);
    const root = h("div", { class: "ct-app ct-root" });
    shadow.appendChild(root);
    const controller = new AppController({ config: options.config, host });
    const view = new AppView(host, root, controller);
    const unsubscribe = controller.subscribe(() => view.update());
    view.update();
    return {
      host,
      controller,
      view,
      destroy: () => {
        unsubscribe();
        view.destroy();
        controller.destroy();
        host.remove();
      }
    };
  }
  mountUI();

})();