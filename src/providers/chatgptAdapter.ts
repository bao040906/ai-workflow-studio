import { BaseAdapter } from './baseAdapter';
import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';
import { getSettings } from '../storage/chromeStorage';

export class ChatGPTAdapter extends BaseAdapter {
  readonly id = 'chatgpt';
  readonly name = 'ChatGPT (OpenAI)';
  readonly description = 'DALL-E 3 & GPT-4o Image Generation via Web Session or OpenAI API';
  readonly models = [
    { id: 'dall-e-3', name: 'DALL-E 3 (High Quality)', type: 'image' as const, defaultRatio: '16:9' },
    { id: 'gpt-4o', name: 'GPT-4o Multimodal Prompting', type: 'image' as const, defaultRatio: '1:1' },
  ];

  getCapabilities(): ProviderCapabilities {
    return {
      supportsTextToImage: true,
      supportsImageToImage: true,
      supportsTextToVideo: false,
      supportsImageToVideo: false,
      supportsRefVideo: false,
      supportsFrames: false,
      supportsIngredients: false,
      supportedRatios: ['16:9', '9:16', '1:1'],
      supportedResolutions: ['1024x1024', '1792x1024', '1024x1792'],
      supportedDurations: [],
      maxRefImages: 4,
      maxRefVideos: 0,
      maxQuantity: 1,
      supportsCancel: true,
      supportsPolling: true,
      supportsDownload: true,
    };
  }

  async getStatus(): Promise<{ ready: boolean; authenticated: boolean; details?: string }> {
    const settings = await getSettings();
    if (settings.apiKeys?.openai) {
      return { ready: true, authenticated: true, details: 'Using OpenAI API Key' };
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tabs = await chrome.tabs.query({ url: '*://chatgpt.com/*' });
        if (tabs.length > 0) {
          return { ready: true, authenticated: true, details: 'Active ChatGPT tab detected' };
        }
      }
    } catch {}

    return { ready: false, authenticated: false, details: 'Provide OpenAI API Key or keep chatgpt.com open and signed in.' };
  }

  async submit(request: ProviderJobRequest): Promise<ProviderJobResult> {
    const settings = await getSettings();
    const apiKey = settings.apiKeys?.openai;

    if (apiKey) {
      // Use direct official API
      try {
        const response = await fetch('https://api.openai.com/v1/images/generations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: 'dall-e-3',
            prompt: request.prompt,
            n: 1,
            size: request.ratio === '9:16' ? '1024x1792' : request.ratio === '16:9' ? '1792x1024' : '1024x1024',
          }),
        });

        if (!response.ok) {
          const err = await response.json().catch(() => ({}));
          return {
            success: false,
            state: 'failed',
            error: err?.error?.message || `OpenAI API returned status ${response.status}`,
          };
        }

        const data = await response.json();
        const url = data.data?.[0]?.url;

        return {
          success: true,
          state: 'completed',
          outputs: url ? [{ id: `chatgpt-${Date.now()}`, url, mimeType: 'image/png' }] : [],
        };
      } catch (err: any) {
        return {
          success: false,
          state: 'failed',
          error: `API Call failed: ${err.message}`,
        };
      }
    }

    // Web Tab Mode
    const status = await this.getStatus();
    if (!status.ready) {
      return {
        success: false,
        state: 'needs_user_action',
        errorCode: 'CHATGPT_NOT_READY',
        userActionPrompt: 'Open https://chatgpt.com and sign in or add an OpenAI API Key in Settings.',
      };
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tabs = await chrome.tabs.query({ url: '*://chatgpt.com/*' });
        if (tabs[0]?.id) {
          const res = await chrome.tabs.sendMessage(tabs[0].id, {
            action: 'SUBMIT_CHATGPT_PROMPT',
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
        error: `Could not send to ChatGPT tab: ${err?.message}`,
        userActionPrompt: 'Make sure ChatGPT tab is active.',
      };
    }

    return {
      success: false,
      state: 'needs_user_action',
      errorCode: 'CHATGPT_TAB_NOT_FOUND',
      userActionPrompt: 'Please keep chatgpt.com open in your browser.',
    };
  }
}
