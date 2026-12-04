import React, { useState, useEffect } from 'react';
import { db, StoredPrompt } from '../../storage/db';
import { Search, Star, Copy, Plus, Trash2, Tag, Edit3 } from 'lucide-react';

const INITIAL_PROMPTS: StoredPrompt[] = [
  {
    id: 'p_1',
    title: 'Cinematic Portrait',
    content: 'A close-up cinematic portrait of a {{character}}, dramatic studio lighting, 85mm lens, photorealistic, {{mood}} atmosphere.',
    category: 'Portrait',
    tags: ['cinematic', 'portrait'],
    variables: ['character', 'mood'],
    isFavorite: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  },
  {
    id: 'p_2',
    title: 'Sci-Fi Cyberpunk City',
    content: 'Ultra-wide aerial shot of a futuristic {{city}} in {{year}}, glowing holographic neon billboards, flying vehicles, rainy night reflections.',
    category: 'Environment',
    tags: ['cyberpunk', 'city'],
    variables: ['city', 'year'],
    isFavorite: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  },
];

export function PromptsTab() {
  const [prompts, setPrompts] = useState<StoredPrompt[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedPrompt, setSelectedPrompt] = useState<StoredPrompt | null>(null);
  const [variableValues, setVariableValues] = useState<Record<string, string>>({});
  const [isAdding, setIsAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState('General');

  useEffect(() => {
    loadPrompts();
  }, []);

  const loadPrompts = async () => {
    const list = await db.prompts.toArray();
    if (list.length === 0) {
      await db.prompts.bulkAdd(INITIAL_PROMPTS);
      setPrompts(INITIAL_PROMPTS);
    } else {
      setPrompts(list);
    }
  };

  const handleSelect = (p: StoredPrompt) => {
    setSelectedPrompt(p);
    const initialVars: Record<string, string> = {};
    for (const v of p.variables || []) {
      initialVars[v] = '';
    }
    setVariableValues(initialVars);
  };

  const computeFilledContent = (p: StoredPrompt): string => {
    let text = p.content;
    for (const [v, val] of Object.entries(variableValues)) {
      text = text.replace(new RegExp(`\\{\\{${v}\\}\\}`, 'g'), val || `[${v}]`);
    }
    return text;
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    alert('Prompt copied to clipboard!');
  };

  const handleCreatePrompt = async () => {
    if (!newTitle.trim() || !newContent.trim()) return;
    // Extract {{variables}}
    const matches = newContent.match(/\{\{([a-zA-Z0-9_-]+)\}\}/g) || [];
    const variables = Array.from(new Set(matches.map((m) => m.replace(/[\{\}]/g, ''))));

    const item: StoredPrompt = {
      id: `p_${Date.now()}`,
      title: newTitle,
      content: newContent,
      category: newCategory,
      tags: [newCategory.toLowerCase()],
      variables,
      isFavorite: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await db.prompts.add(item);
    setNewTitle('');
    setNewContent('');
    setIsAdding(false);
    loadPrompts();
  };

  const filtered = prompts.filter(
    (p) =>
      p.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.content.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.category.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Top search & Add */}
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          type="text"
          placeholder="Search prompts or categories..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <button className="btn btn-primary" onClick={() => setIsAdding(!isAdding)}>
          <Plus size={14} />
        </button>
      </div>

      {/* New Prompt Modal/Box */}
      {isAdding && (
        <div style={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h3 style={{ fontSize: 12, fontWeight: 600 }}>Create New Prompt Template</h3>
          <input
            type="text"
            placeholder="Title (e.g. Vintage Anime Character)"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
          <input
            type="text"
            placeholder="Category (e.g. Anime, Architecture)"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
          />
          <textarea
            rows={3}
            placeholder="Content with {{variable}} tags..."
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => setIsAdding(false)}>Cancel</button>
            <button className="btn btn-primary" onClick={handleCreatePrompt}>Save Prompt</button>
          </div>
        </div>
      )}

      {/* Variable Form & Preview for Selected Prompt */}
      {selectedPrompt && (
        <div style={{ background: '#131d31', border: '1px solid #6366f1', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600, fontSize: 12, color: '#818cf8' }}>{selectedPrompt.title}</span>
            <button className="btn btn-secondary" style={{ padding: '2px 6px' }} onClick={() => setSelectedPrompt(null)}>✕</button>
          </div>

          {selectedPrompt.variables.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 11, color: '#94a3b8' }}>Fill Template Variables:</span>
              {selectedPrompt.variables.map((v) => (
                <div key={v} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 11, minWidth: 70, color: '#cbd5e1' }}>{v}:</span>
                  <input
                    type="text"
                    placeholder={`Value for ${v}`}
                    value={variableValues[v] || ''}
                    onChange={(e) => setVariableValues({ ...variableValues, [v]: e.target.value })}
                  />
                </div>
              ))}
            </div>
          )}

          <div style={{ background: '#0f172a', borderRadius: 6, padding: 8, fontSize: 11, color: '#cbd5e1' }}>
            {computeFilledContent(selectedPrompt)}
          </div>

          <button
            className="btn btn-primary"
            onClick={() => handleCopy(computeFilledContent(selectedPrompt))}
          >
            <Copy size={13} /> Copy Filled Prompt
          </button>
        </div>
      )}

      {/* Prompts List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.map((p) => (
          <div
            key={p.id}
            onClick={() => handleSelect(p)}
            style={{
              background: '#1e293b',
              border: '1px solid #334155',
              borderRadius: 8,
              padding: 10,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600, fontSize: 12 }}>{p.title}</span>
              <span className="badge badge-neutral">{p.category}</span>
            </div>
            <p style={{ fontSize: 11, color: '#94a3b8', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {p.content}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
