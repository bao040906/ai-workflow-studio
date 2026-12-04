import React, { useState, useEffect } from 'react';
import { db, StoredHistoryItem } from '../../storage/db';
import { RotateCcw, Download, Trash2, CheckCircle2, XCircle, Search } from 'lucide-react';
import { queueEngine } from '../../queue/queueEngine';

export function HistoryTab() {
  const [history, setHistory] = useState<StoredHistoryItem[]>([]);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    loadHistory();
  }, []);

  const loadHistory = async () => {
    const list = await db.history.reverse().sortBy('createdAt');
    setHistory(list);
  };

  const handleRerun = async (item: StoredHistoryItem) => {
    await queueEngine.submitJob({
      owner: 'history_rerun',
      label: `Rerun: ${item.title}`,
      prompts: [item.prompt || ''],
      provider: item.provider,
      model: item.model,
    });
    alert('Rerun task submitted to queue!');
  };

  const handleClearHistory = async () => {
    if (confirm('Clear local history logs? (This does not delete your generated media files)')) {
      await db.history.clear();
      loadHistory();
    }
  };

  const handleExportDiagnostics = () => {
    // Sanitized diagnostic report
    const sanitized = history.map((h) => ({
      id: h.id,
      type: h.type,
      title: h.title,
      provider: h.provider,
      status: h.status,
      durationMs: h.durationMs,
      error: h.error,
      timestamp: new Date(h.createdAt).toISOString(),
    }));

    const blob = new Blob([JSON.stringify(sanitized, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `diagnostics_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filtered = history.filter(
    (h) =>
      h.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      h.provider.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (h.prompt && h.prompt.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Top Bar */}
      <div style={{ display: 'flex', gap: 6 }}>
        <input
          type="text"
          placeholder="Filter history..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <button className="btn btn-secondary" title="Export Diagnostics" onClick={handleExportDiagnostics}>
          <Download size={13} />
        </button>
        <button className="btn btn-danger" title="Clear History" onClick={handleClearHistory}>
          <Trash2 size={13} />
        </button>
      </div>

      {/* History Items */}
      {filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 10px', color: '#64748b' }}>
          No execution history yet.
        </div>
      ) : (
        filtered.map((item) => (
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {item.status === 'completed' ? (
                  <CheckCircle2 size={14} color="#10b981" />
                ) : (
                  <XCircle size={14} color="#ef4444" />
                )}
                <span style={{ fontWeight: 600, fontSize: 12 }}>{item.title}</span>
              </div>
              <span className="badge badge-neutral" style={{ fontSize: 10 }}>
                {item.provider} | {item.durationMs ? `${(item.durationMs / 1000).toFixed(1)}s` : '0s'}
              </span>
            </div>

            {item.prompt && (
              <p style={{ fontSize: 11, color: '#94a3b8', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.prompt}
              </p>
            )}

            {item.error && (
              <div style={{ fontSize: 11, color: '#ef4444', background: 'rgba(239,68,68,0.1)', padding: 4, borderRadius: 4 }}>
                {item.error}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
              <span style={{ fontSize: 10, color: '#64748b' }}>
                {new Date(item.createdAt).toLocaleTimeString()}
              </span>
              <button
                className="btn btn-secondary"
                style={{ padding: '2px 8px', fontSize: 10 }}
                onClick={() => handleRerun(item)}
              >
                <RotateCcw size={10} /> Rerun
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
