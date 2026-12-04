import React, { useState } from 'react';
import { db } from '../../storage/db';
import { ShoppingBag, Download, Check, Sparkles, Workflow } from 'lucide-react';

interface StoreItem {
  id: string;
  name: string;
  category: 'Workflow' | 'Studio' | 'Prompts';
  description: string;
  author: string;
  version: string;
  installed?: boolean;
}

const LOCAL_STORE_CATALOG: StoreItem[] = [
  {
    id: 'store_wf_cyber',
    name: 'Cyberpunk Neon World Pipeline',
    category: 'Workflow',
    description: 'Complete text-to-video workflow with prompt enhancement, video generation, and audio extraction.',
    author: 'AI Studio Team',
    version: '1.2.0',
  },
  {
    id: 'store_wf_product',
    name: 'E-Commerce Product Studio',
    category: 'Workflow',
    description: 'Automated 4-angle commercial photography generator with aspect ratio transformation and auto-download.',
    author: 'Studio Labs',
    version: '1.0.0',
  },
  {
    id: 'store_studio_trailer',
    name: 'Cinematic Movie Trailer Pack',
    category: 'Studio',
    description: 'Timeline segment preset structure for cutting and generating 5 sequential trailer scenes.',
    author: 'Motion Creators',
    version: '2.0.1',
  },
  {
    id: 'store_prompt_pack',
    name: 'Photorealistic Cinematic Prompts',
    category: 'Prompts',
    description: '50+ curated high-detail prompt formulas with {{character}}, {{mood}}, and {{lighting}} variables.',
    author: 'Prompt Engineers',
    version: '1.5.0',
  },
];

export function StoreTab() {
  const [installedIds, setInstalledIds] = useState<Set<string>>(new Set());

  const handleInstall = async (item: StoreItem) => {
    await db.templates.add({
      id: `tmpl_${item.id}`,
      type: item.category.toLowerCase() as any,
      name: item.name,
      description: item.description,
      version: 1,
      data: { source: 'local_store', catalogId: item.id },
      tags: [item.category.toLowerCase(), 'store'],
      isBuiltin: false,
      createdAt: Date.now(),
    });

    setInstalledIds(new Set([...installedIds, item.id]));
    alert(`Installed "${item.name}" into your local templates library!`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <h2 style={{ fontSize: 13, fontWeight: 600 }}>Local Template Store & Catalog</h2>
        <p style={{ fontSize: 11, color: '#94a3b8' }}>
          Free, open-source workflow and prompt template packs. 100% offline & local activation.
        </p>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {LOCAL_STORE_CATALOG.map((item) => {
          const isInstalled = installedIds.has(item.id);
          return (
            <div
              key={item.id}
              style={{
                background: '#1e293b',
                border: '1px solid #334155',
                borderRadius: 8,
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 600, fontSize: 12 }}>{item.name}</span>
                <span className="badge badge-info" style={{ fontSize: 10 }}>{item.category}</span>
              </div>

              <p style={{ fontSize: 11, color: '#94a3b8', margin: 0 }}>
                {item.description}
              </p>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                <span style={{ fontSize: 10, color: '#64748b' }}>
                  By {item.author} • v{item.version}
                </span>

                <button
                  className={`btn ${isInstalled ? 'btn-success' : 'btn-primary'}`}
                  style={{ padding: '3px 10px', fontSize: 11 }}
                  onClick={() => handleInstall(item)}
                  disabled={isInstalled}
                >
                  {isInstalled ? <Check size={12} /> : <Download size={12} />}
                  {isInstalled ? 'Installed' : 'Get Free'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
