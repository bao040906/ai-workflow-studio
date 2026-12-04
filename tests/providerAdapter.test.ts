import { describe, it, expect } from 'vitest';
import { providerRegistry } from '../src/providers/registry';
import { DemoAdapter } from '../src/providers/demoAdapter';

describe('Provider Adapters & Capabilities', () => {
  it('should register all core providers including demo', () => {
    const all = providerRegistry.getAll();
    const ids = all.map((p) => p.id);
    expect(ids).toContain('demo');
    expect(ids).toContain('flow');
    expect(ids).toContain('chatgpt');
    expect(ids).toContain('grok');
    expect(ids).toContain('gemini');
    expect(ids).toContain('muse');
  });

  it('DemoAdapter should generate image blob locally with prompt label', async () => {
    const demo = new DemoAdapter();
    const caps = demo.getCapabilities();
    expect(caps.supportsTextToImage).toBe(true);
    expect(caps.supportsTextToVideo).toBe(false);
    expect(caps.maxRefImages).toBeGreaterThanOrEqual(4);

    const res = await demo.submit({
      jobId: 'test_job',
      itemId: 'test_item',
      prompt: 'Test futuristic car',
      mediaType: 'Image',
      ratio: '16:9',
    });

    expect(res.success).toBe(true);
    expect(res.state).toBe('completed');
    expect(res.outputs).toHaveLength(1);
    expect(res.outputs![0].mimeType).toBe('image/svg+xml');
  });

  it('should validate empty prompts correctly', () => {
    const demo = new DemoAdapter();
    const validation = demo.validateInput({
      jobId: '1',
      itemId: '1',
      prompt: '   ',
      mediaType: 'Image',
    });
    expect(validation.valid).toBe(false);
    expect(validation.errors).toContain('Prompt is required.');
  });
});
