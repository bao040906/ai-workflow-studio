/**
 * Chrome Storage Manager with memory/localStorage fallback for test and non-extension environments.
 */

export interface ExtensionSettings {
  language: 'vi' | 'en';
  theme: 'dark' | 'light';
  defaultProvider: string;
  defaultImageModel: string;
  defaultVideoModel: string;
  defaultRatio: string;
  concurrency: number;
  delayBetweenMs: number;
  maxRetries: number;
  autoDownload: boolean;
  downloadPattern: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  /** Local MCP bridge key only; Shopify credentials stay in the server-side .env. */
  aninailBridge?: { token: string };
  agent1?: {
    provider: 'flow' | 'muse';
    ratio: string;
    promptVersion: string;
    promptTemplate: string;
  };
  apiKeys: {
    openai?: string;
    gemini?: string;
    grok?: string;
    flow?: string;
    muse?: string;
  };
  mcpPort: number;
  mcpEnabled: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  language: 'vi',
  theme: 'dark',
  defaultProvider: 'demo',
  defaultImageModel: 'demo-flux-1',
  defaultVideoModel: 'demo-motion-v1',
  defaultRatio: '16:9',
  concurrency: 2,
  delayBetweenMs: 3000,
  maxRetries: 3,
  autoDownload: false,
  downloadPattern: '{workflow}_{node}_{index}_{date}',
  apiKeys: {},
  agent1: {
    provider: 'flow',
    ratio: '9:16',
    promptVersion: 'a1-product-video-v1',
    promptTemplate: 'Create a premium vertical product video for SKU {{sku}} — {{product_name}}.\nUse the uploaded product image as the exact design reference. Preserve the nail design, colors, materials, number of nails and all visible details. Show a clean, elegant macro beauty presentation with gentle camera motion, realistic lighting and a refined neutral background. Do not add text, logos, extra products or designs that are absent from the reference.',
  },
  mcpPort: 8765,
  mcpEnabled: true,
};

const STORAGE_KEY = 'ai_workflow_studio_settings';

export async function getSettings(): Promise<ExtensionSettings> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const res = await chrome.storage.local.get([STORAGE_KEY]);
      const stored = { ...(res[STORAGE_KEY] || {}) };
      // Remove credentials written by the previous client-side Shopify flow.
      if ('aninailShopify' in stored) {
        delete stored.aninailShopify;
        await chrome.storage.local.set({ [STORAGE_KEY]: stored });
      }
      return { ...DEFAULT_SETTINGS, ...stored };
    }
  } catch (err) {
    console.warn('[Storage] Fallback to localStorage:', err);
  }

  // Fallback to localStorage / in-memory
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = JSON.parse(raw);
      if ('aninailShopify' in stored) {
        delete stored.aninailShopify;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
      }
      return { ...DEFAULT_SETTINGS, ...stored };
    }
  } catch {}

  return DEFAULT_SETTINGS;
}

export async function saveSettings(settings: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const current = await getSettings();
  const updated = { ...current, ...settings };

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [STORAGE_KEY]: updated });
      return updated;
    }
  } catch (err) {
    console.warn('[Storage] Fallback to localStorage:', err);
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {}

  return updated;
}
