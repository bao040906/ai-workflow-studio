import { ProviderAdapter } from './types';
import { FlowAdapter } from './flowAdapter';
import { ChatGPTAdapter } from './chatgptAdapter';
import { GrokAdapter } from './grokAdapter';
import { GeminiAdapter } from './geminiAdapter';
import { MuseAdapter } from './museAdapter';
import { DemoAdapter } from './demoAdapter';

export class ProviderRegistry {
  private static instance: ProviderRegistry;
  private adapters: Map<string, ProviderAdapter> = new Map();

  private constructor() {
    this.register(new DemoAdapter());
    this.register(new FlowAdapter());
    this.register(new ChatGPTAdapter());
    this.register(new GrokAdapter());
    this.register(new GeminiAdapter());
    this.register(new MuseAdapter());
  }

  public static getInstance(): ProviderRegistry {
    if (!ProviderRegistry.instance) {
      ProviderRegistry.instance = new ProviderRegistry();
    }
    return ProviderRegistry.instance;
  }

  public register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  public get(id: string): ProviderAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) {
      console.warn(`[ProviderRegistry] Provider '${id}' not found, falling back to 'demo'.`);
      return this.adapters.get('demo')!;
    }
    return adapter;
  }

  public getAll(): ProviderAdapter[] {
    return Array.from(this.adapters.values());
  }
}

export const providerRegistry = ProviderRegistry.getInstance();
