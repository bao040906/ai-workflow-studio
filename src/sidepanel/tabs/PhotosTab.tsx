import React, { useState, useEffect } from 'react';
import { db, StoredMedia } from '../../storage/db';
import { Download, Trash2, Eye, Filter, Film, Image as ImageIcon } from 'lucide-react';

export function PhotosTab() {
  const [mediaList, setMediaList] = useState<StoredMedia[]>([]);
  const [filterType, setFilterType] = useState<'all' | 'image' | 'video'>('all');
  const [selectedMedia, setSelectedMedia] = useState<StoredMedia | null>(null);

  useEffect(() => {
    loadMedia();
  }, []);

  const loadMedia = async () => {
    const list = await db.media.reverse().sortBy('createdAt');
    setMediaList(list);
  };

  const handleDelete = async (id: string) => {
    if (confirm('Are you sure you want to delete this media?')) {
      await db.media.delete(id);
      if (selectedMedia?.id === id) setSelectedMedia(null);
      loadMedia();
    }
  };

  const handleDownload = (media: StoredMedia) => {
    const url = URL.createObjectURL(media.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = media.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filtered = mediaList.filter((m) => {
    if (filterType === 'image') return m.mimeType.startsWith('image/');
    if (filterType === 'video') return m.mimeType.startsWith('video/');
    return true;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Filter Bar */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>Library ({filtered.length})</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className={`btn ${filterType === 'all' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => setFilterType('all')}
          >
            All
          </button>
          <button
            className={`btn ${filterType === 'image' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => setFilterType('image')}
          >
            Images
          </button>
          <button
            className={`btn ${filterType === 'video' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ padding: '2px 8px', fontSize: 11 }}
            onClick={() => setFilterType('video')}
          >
            Videos
          </button>
        </div>
      </div>

      {/* Media Grid */}
      {filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 10px', color: '#64748b' }}>
          No media in library yet. Media generated from workflows or Gen tab will appear here.
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
          {filtered.map((item) => (
            <div
              key={item.id}
              onClick={() => setSelectedMedia(item)}
              style={{
                background: '#1e293b',
                border: '1px solid #334155',
                borderRadius: 8,
                overflow: 'hidden',
                cursor: 'pointer',
                position: 'relative',
              }}
            >
              {item.mimeType.startsWith('image/') ? (
                <img
                  src={URL.createObjectURL(item.data)}
                  style={{ width: '100%', height: 110, objectFit: 'cover' }}
                  alt={item.name}
                />
              ) : (
                <div style={{ width: '100%', height: 110, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Film size={28} color="#818cf8" />
                </div>
              )}
              <div style={{ padding: 6 }}>
                <div style={{ fontSize: 11, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.name}
                </div>
                <div style={{ fontSize: 10, color: '#94a3b8' }}>
                  {item.provenance?.provider || 'local'}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Media Detail Modal */}
      {selectedMedia && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.85)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              background: '#0f172a',
              border: '1px solid #334155',
              borderRadius: 12,
              maxWidth: 400,
              width: '100%',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{selectedMedia.name}</span>
              <button className="btn btn-secondary" style={{ padding: '2px 6px' }} onClick={() => setSelectedMedia(null)}>✕</button>
            </div>

            <div style={{ textAlign: 'center', maxHeight: 220, overflow: 'hidden', borderRadius: 8, background: '#000' }}>
              {selectedMedia.mimeType.startsWith('image/') ? (
                <img src={URL.createObjectURL(selectedMedia.data)} style={{ maxHeight: 220, maxWidth: '100%' }} />
              ) : (
                <video src={URL.createObjectURL(selectedMedia.data)} controls style={{ maxHeight: 220, maxWidth: '100%' }} />
              )}
            </div>

            {/* Provenance Metadata */}
            <div style={{ background: '#1e293b', padding: 8, borderRadius: 6, fontSize: 11, color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div><strong>Provider:</strong> {selectedMedia.provenance?.provider || 'Unknown'}</div>
              <div><strong>Prompt:</strong> {selectedMedia.provenance?.prompt || 'N/A'}</div>
              <div><strong>Created:</strong> {new Date(selectedMedia.createdAt).toLocaleString()}</div>
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="btn btn-danger" onClick={() => handleDelete(selectedMedia.id)}>
                <Trash2 size={13} /> Delete
              </button>
              <button className="btn btn-primary" onClick={() => handleDownload(selectedMedia)}>
                <Download size={13} /> Download
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
