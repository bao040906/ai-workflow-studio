/**
 * Centralized System and Provider Configuration
 */

export interface SystemConfig {
  defaultLanguage: 'vi' | 'en';
  defaultTheme: 'dark' | 'light';
  queue: {
    defaultConcurrency: number;
    maxConcurrency: number;
    delayBetweenRequestsMs: number;
    maxRetries: number;
    backoffBaseMs: number;
    jobTimeoutMs: number;
  };
  storage: {
    maxBlobSizeMB: number;
    journalRetentionDays: number;
    autoPurgeCompletedDays: number;
  };
  features: {
    enableMCP: boolean;
    enableTelegram: boolean;
    enableDemoProvider: boolean;
    enableStudio: boolean;
    enableWatermarkTool: boolean;
    enableLocalStore: boolean;
    enableAnglesTool: boolean;
    enableEffectsTool: boolean;
  };
  commercial: {
    allowCustomApiKeys: boolean;
    requireSubscription: boolean;
    licenseMode: 'free_local' | 'community';
  };
}

export const SYSTEM_CONFIG: SystemConfig = {
  defaultLanguage: 'vi',
  defaultTheme: 'dark',
  queue: {
    defaultConcurrency: 2,
    maxConcurrency: 5,
    delayBetweenRequestsMs: 3000,
    maxRetries: 3,
    backoffBaseMs: 2000,
    jobTimeoutMs: 180000, // 3 minutes
  },
  storage: {
    maxBlobSizeMB: 100,
    journalRetentionDays: 30,
    autoPurgeCompletedDays: 7,
  },
  features: {
    enableMCP: true,
    enableTelegram: true,
    enableDemoProvider: true,
    enableStudio: true,
    enableWatermarkTool: true,
    enableLocalStore: true,
    enableAnglesTool: true,
    enableEffectsTool: true,
  },
  commercial: {
    allowCustomApiKeys: true,
    requireSubscription: false,
    licenseMode: 'free_local',
  },
};
