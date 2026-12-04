import { BaseAdapter } from './baseAdapter';
import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';
import { getSettings } from '../storage/chromeStorage';

export class GrokAdapter extends BaseAdapter {
  readonly id = 'grok';
  readonly name = 'Grok (xAI)';
  readonly description = 'Grok 2 / Aurora Image & Video Generation via Web Session or xAI API';
  readonly models = [
    { id: 'grok-2-image', name: 'Grok 2 Image (Aurora)', type: 'image' as const, defaultRatio: '16:9' },
    { id: 'grok-2-vision', name: 'Grok 2 Vision / Video Preview', type: 'both' as const, defaultRatio: '16:9' },
  ];

  getCapabilities(): ProviderCapabilities {
    return {
      supportsTextToImage: true,
      supportsImageToImage: true,
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      supportsRefVideo: false,
      supportsFrames: false,
      supportsIngredients: true,
      supportedRatios: ['16:9', '9:16', '1:1'],
      supportedResolutions: ['720p', '1080p'],
      supportedDurations: ['5s'],
      maxRefImages: 4,
      maxRefVideos: 0,
      maxQuantity: 2,
      supportsCancel: true,
      supportsPolling: true,
      supportsDownload: true,
    };
  }

  async getStatus(): Promise<{ ready: boolean; authenticated: boolean; details?: string }> {
    const settings = await getSettings();
    if (settings.apiKeys?.grok) {
      return { ready: true, authenticated: true, details: 'Using xAI API Key' };
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tabs = await chrome.tabs.query({ url: '*://grok.com/*' });
        if (tabs.length > 0) {
          return { ready: true, authenticated: true, details: 'Active Grok tab detected' };
        }
      }
    } catch {}

    return { ready: false, authenticated: false, details: 'Provide xAI API Key or keep grok.com open and signed in.' };
  }

  async submit(request: ProviderJobRequest): Promise<ProviderJobResult> {
    const status = await this.getStatus();
    if (!status.ready) {
      return {
        success: false,
        state: 'needs_user_action',
        errorCode: 'GROK_NOT_READY',
        userActionPrompt: 'Open https://grok.com and sign in or provide an xAI API Key in Settings.',
      };
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tabs = await chrome.tabs.query({ url: '*://grok.com/*' });
        if (tabs[0]?.id) {
          const res = await chrome.tabs.sendMessage(tabs[0].id, {
            action: 'SUBMIT_GROK_PROMPT',
            payload: request,
          });
          if (res?.success) {
            return { success: true, state: 'running', outputs: res.outputs };
          }
        }
      }
    } catch (err: any) {
      return {
        success: false,
        state: 'needs_user_action',
        error: `Could not send to Grok tab: ${err?.message}`,
        userActionPrompt: 'Verify grok.com tab is active.',
      };
    }

    return {
      success: false,
      state: 'needs_user_action',
      errorCode: 'GROK_TAB_NOT_FOUND',
      userActionPrompt: 'Please keep grok.com open in your browser.',
    };
  }
}
