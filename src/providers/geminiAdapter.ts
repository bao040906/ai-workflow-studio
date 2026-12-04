import { BaseAdapter } from './baseAdapter';
import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';
import { getSettings } from '../storage/chromeStorage';

export class GeminiAdapter extends BaseAdapter {
  readonly id = 'gemini';
  readonly name = 'Google Gemini';
  readonly description = 'Gemini Multimodal & Imagen Integration via Google AI Studio API or Web Session';
  readonly models = [
    { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash (Fast Multimodal)', type: 'both' as const, defaultRatio: '16:9' },
    { id: 'imagen-3.0-generate-002', name: 'Imagen 3.0 via Gemini', type: 'image' as const, defaultRatio: '16:9' },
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
      supportedRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
      supportedResolutions: ['1024x1024'],
      supportedDurations: [],
      maxRefImages: 4,
      maxRefVideos: 0,
      maxQuantity: 4,
      supportsCancel: true,
      supportsPolling: true,
      supportsDownload: true,
    };
  }

  async getStatus(): Promise<{ ready: boolean; authenticated: boolean; details?: string }> {
    const settings = await getSettings();
    if (settings.apiKeys?.gemini) {
      return { ready: true, authenticated: true, details: 'Using Google Gemini API Key' };
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tabs = await chrome.tabs.query({ url: '*://gemini.google.com/*' });
        if (tabs.length > 0) {
          return { ready: true, authenticated: true, details: 'Active Gemini tab detected' };
        }
      }
    } catch {}

    return { ready: false, authenticated: false, details: 'Provide Gemini API Key or keep gemini.google.com open and signed in.' };
  }

  async submit(request: ProviderJobRequest): Promise<ProviderJobResult> {
    const settings = await getSettings();
    const apiKey = settings.apiKeys?.gemini;

    if (apiKey) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=${apiKey}`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instances: [{ prompt: request.prompt }],
            parameters: {
              sampleCount: request.quantity || 1,
              aspectRatio: request.ratio || '16:9',
            },
          }),
        });

        if (!response.ok) {
          const err = await response.json().catch(() => ({}));
          return {
            success: false,
            state: 'failed',
            error: err?.error?.message || `Gemini API error: ${response.status}`,
          };
        }

        const data = await response.json();
        const predictions = data.predictions || [];
        const outputs = predictions.map((p: any, idx: number) => ({
          id: `gemini-${Date.now()}-${idx}`,
          url: `data:image/jpeg;base64,${p.bytesBase64Encoded}`,
          mimeType: 'image/jpeg',
        }));

        return {
          success: true,
          state: 'completed',
          outputs,
        };
      } catch (err: any) {
        return {
          success: false,
          state: 'failed',
          error: `Gemini API Call failed: ${err.message}`,
        };
      }
    }

    // Web Tab Mode
    const status = await this.getStatus();
    if (!status.ready) {
      return {
        success: false,
        state: 'needs_user_action',
        errorCode: 'GEMINI_NOT_READY',
        userActionPrompt: 'Open https://gemini.google.com and sign in or add a Gemini API Key in Settings.',
      };
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tabs = await chrome.tabs.query({ url: '*://gemini.google.com/*' });
        if (tabs[0]?.id) {
          const res = await chrome.tabs.sendMessage(tabs[0].id, {
            action: 'SUBMIT_GEMINI_PROMPT',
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
        error: `Could not send to Gemini tab: ${err?.message}`,
        userActionPrompt: 'Ensure gemini.google.com tab is active.',
      };
    }

    return {
      success: false,
      state: 'needs_user_action',
      errorCode: 'GEMINI_TAB_NOT_FOUND',
      userActionPrompt: 'Please keep gemini.google.com open in your browser.',
    };
  }
}
