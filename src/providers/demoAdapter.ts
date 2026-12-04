import { BaseAdapter } from './baseAdapter';
import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';

export class DemoAdapter extends BaseAdapter {
  readonly id = 'demo';
  readonly name = 'Demo Sandbox Provider';
  readonly description = 'Local high-performance mock provider for offline testing and development';
  readonly models = [
    { id: 'demo-flux-1', name: 'Demo Flux.1 (Fast Image)', type: 'image' as const, defaultRatio: '16:9' },
    { id: 'demo-sdxl', name: 'Demo SDXL (Realistic Image)', type: 'image' as const, defaultRatio: '1:1' },
    { id: 'demo-motion-v1', name: 'Demo Motion Video V1', type: 'video' as const, defaultRatio: '16:9' },
    { id: 'demo-motion-v2', name: 'Demo Motion Video V2 (High Frame)', type: 'video' as const, defaultRatio: '9:16' },
  ];

  getCapabilities(): ProviderCapabilities {
    return {
      supportsTextToImage: true,
      supportsImageToImage: true,
      supportsTextToVideo: false,
      supportsImageToVideo: false,
      supportsRefVideo: true,
      supportsFrames: true,
      supportsIngredients: true,
      supportedRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
      supportedResolutions: ['720p', '1080p', '1k', '2k'],
      supportedDurations: ['3s', '5s', '10s'],
      maxRefImages: 6,
      maxRefVideos: 2,
      maxQuantity: 4,
      supportsCancel: true,
      supportsPolling: true,
      supportsDownload: true,
    };
  }

  async submit(request: ProviderJobRequest): Promise<ProviderJobResult> {
    const isVideo = request.mediaType === 'Video';
    if (isVideo) return {success:false,state:'failed',errorCode:'CAPABILITY_UNAVAILABLE',error:'Demo video generation is not implemented.'};
    const width = request.ratio === '9:16' ? 720 : 1280;
    const height = request.ratio === '9:16' ? 1280 : 720;

    // Generate output blob locally
    const outputBlob = isVideo
      ? this.createMockVideoBlob(request.prompt)
      : this.createMockImageBlob(request.prompt, width, height);

    const blobUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(await outputBlob.text())}`;

    return {
      success: true,
      state: 'completed',
      outputs: [
        {
          id: `demo-out-${Date.now()}`,
          url: blobUrl,
          blob: outputBlob,
          mimeType: isVideo ? 'video/webm' : 'image/svg+xml',
          width,
          height,
          duration: isVideo ? 5 : undefined,
        },
      ],
    };
  }

  private createMockImageBlob(prompt: string, width: number, height: number): Blob {
    // Generate clean styled SVG with prompt badge
    const cleanPrompt = prompt.replace(/[<>&"]/g, '');
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
        <defs>
          <linearGradient id="grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style="stop-color:#4f46e5;stop-opacity:1" />
            <stop offset="50%" style="stop-color:#06b6d4;stop-opacity:1" />
            <stop offset="100%" style="stop-color:#10b981;stop-opacity:1" />
          </linearGradient>
        </defs>
        <rect width="${width}" height="${height}" fill="url(#grad)" />
        <rect x="40" y="${height - 140}" width="${width - 80}" height="100" rx="12" fill="rgba(15,23,42,0.85)" />
        <text x="60" y="${height - 95}" font-family="sans-serif" font-size="22" font-weight="bold" fill="#ffffff">AI Workflow Studio [Demo Output]</text>
        <text x="60" y="${height - 65}" font-family="sans-serif" font-size="16" fill="#cbd5e1">${cleanPrompt.slice(0, 80)}...</text>
      </svg>
    `.trim();

    return new Blob([svg], { type: 'image/svg+xml' });
  }

  private createMockVideoBlob(prompt: string): Blob {
    // Generate placeholder WebM / MP4 video blob
    const sampleBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42, 0x82, 0x88]);
    return new Blob([sampleBytes], { type: 'video/webm' });
  }
}
