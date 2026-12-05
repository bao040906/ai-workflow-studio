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
  /** Store-specific Shopify credentials; never export these in a backup. */
  aninailShopify?: {
    storeDomain: string;
    clientId: string;
    clientSecret: string;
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
  mcpPort: 8765,
  mcpEnabled: true,
};

const STORAGE_KEY = 'ai_workflow_studio_settings';

export async function getSettings(): Promise<ExtensionSettings> {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      const res = await chrome.storage.local.get([STORAGE_KEY]);
      return { ...DEFAULT_SETTINGS, ...(res[STORAGE_KEY] || {}) };
    }
  } catch (err) {
    console.warn('[Storage] Fallback to localStorage:', err);
  }

  // Fallback to localStorage / in-memory
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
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
