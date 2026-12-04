import React, { useState } from 'react';
import { Camera, Sparkles, Scissors, Eraser, Play, Upload } from 'lucide-react';
import { queueEngine } from '../../queue/queueEngine';

export function ToolsTab() {
  const [activeTool, setActiveTool] = useState<'angles' | 'effects' | 'split' | 'watermark'>('angles');

  // Angles state
  const [anglePreset, setAnglePreset] = useState('front');
  const [anglePrompt, setAnglePrompt] = useState('A warrior in battle armor');

  // Effects state
  const [effectPreset, setEffectPreset] = useState('cyberpunk');
  const [effectIntensity, setEffectIntensity] = useState(80);

  // Split state
  const [splitDuration, setSplitDuration] = useState(5);

  const ANGLE_PRESETS = [
    { id: 'front', label: 'Front Eye-level Shot', promptSuffix: ', front view, eye-level angle, symmetrical framing' },
    { id: 'top', label: 'Top-down Aerial Bird’s Eye', promptSuffix: ', high angle shot from above, bird’s eye perspective, aerial composition' },
    { id: 'side', label: 'Side Profile 90°', promptSuffix: ', side profile view, sharp silhouette, dramatic side lighting' },
    { id: 'low', label: 'Low Angle Heroic View', promptSuffix: ', heroic low angle shot, looking up, imposing and cinematic' },
    { id: 'close', label: 'Extreme Macro Close-up', promptSuffix: ', macro close-up view, intense focal depth, detailed texture' },
  ];

  const EFFECT_PRESETS = [
    { id: 'cyberpunk', label: 'Cyberpunk Neon', promptSuffix: ', vibrant neon glow, holographic reflections, futuristic high-contrast' },
    { id: 'cinematic', label: '35mm Film Cinematic', promptSuffix: ', shot on 35mm film, anamorphic lens flare, Kodak Portra color grade' },
    { id: 'anime', label: 'Makoto Shinkai Anime', promptSuffix: ', anime style, vibrant sky, detailed clouds, hand-painted aesthetic' },
    { id: 'watercolor', label: 'Impressionist Watercolor', promptSuffix: ', expressive watercolor painting, textured paper bleeding, soft pastel brushstrokes' },
  ];

  const handleRunAngles = async () => {
    const preset = ANGLE_PRESETS.find((p) => p.id === anglePreset);
    const finalPrompt = `${anglePrompt}${preset?.promptSuffix || ''}`;
    await queueEngine.submitJob({
      owner: 'tools_angles',
      label: `Angle: ${preset?.label}`,
      prompts: [finalPrompt],
      provider: 'demo',
      mediaType: 'Image',
    });
    alert('Angle generation submitted to queue!');
  };

  const handleRunEffects = async () => {
    const preset = EFFECT_PRESETS.find((p) => p.id === effectPreset);
    const finalPrompt = `${anglePrompt}${preset?.promptSuffix || ''} (Intensity: ${effectIntensity}%)`;
    await queueEngine.submitJob({
      owner: 'tools_effects',
      label: `Effect: ${preset?.label}`,
      prompts: [finalPrompt],
      provider: 'demo',
      mediaType: 'Image',
    });
    alert('Effect applied and submitted to queue!');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Tool Selector Bar */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
        <button
          className={`btn ${activeTool === 'angles' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '6px 2px', fontSize: 11 }}
          onClick={() => setActiveTool('angles')}
        >
          <Camera size={12} /> Angles
        </button>
        <button
          className={`btn ${activeTool === 'effects' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '6px 2px', fontSize: 11 }}
          onClick={() => setActiveTool('effects')}
        >
          <Sparkles size={12} /> Effects
        </button>
        <button
          className={`btn ${activeTool === 'split' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '6px 2px', fontSize: 11 }}
          onClick={() => setActiveTool('split')}
        >
          <Scissors size={12} /> Split
        </button>
        <button
          className={`btn ${activeTool === 'watermark' ? 'btn-primary' : 'btn-secondary'}`}
          style={{ padding: '6px 2px', fontSize: 11 }}
          onClick={() => setActiveTool('watermark')}
        >
          <Eraser size={12} /> Clean
        </button>
      </div>

      {/* Tool 1: Camera Angles */}
      {activeTool === 'angles' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#1e293b', padding: 12, borderRadius: 8 }}>
          <h3 style={{ fontSize: 13, fontWeight: 600 }}>Multi-Camera Angle Studio</h3>
          <p style={{ fontSize: 11, color: '#94a3b8' }}>Generate views from different cinematic camera perspectives using prompt conditioning.</p>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Subject / Scene Description</label>
            <input type="text" value={anglePrompt} onChange={(e) => setAnglePrompt(e.target.value)} />
          </div>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Select Angle Perspective</label>
            <select value={anglePreset} onChange={(e) => setAnglePreset(e.target.value)}>
              {ANGLE_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>
          <button className="btn btn-primary" onClick={handleRunAngles}>
            <Play size={13} /> Generate Angle View
          </button>
        </div>
      )}

      {/* Tool 2: Style Effects */}
      {activeTool === 'effects' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#1e293b', padding: 12, borderRadius: 8 }}>
          <h3 style={{ fontSize: 13, fontWeight: 600 }}>Style & Visual Effects Presets</h3>
          <p style={{ fontSize: 11, color: '#94a3b8' }}>Apply stylistic aesthetics and lighting treatments to prompts or reference photos.</p>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Select Preset Style</label>
            <select value={effectPreset} onChange={(e) => setEffectPreset(e.target.value)}>
              {EFFECT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#94a3b8' }}>
              <span>Style Intensity</span>
              <span>{effectIntensity}%</span>
            </div>
            <input
              type="range"
              min="10"
              max="100"
              value={effectIntensity}
              onChange={(e) => setEffectIntensity(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#6366f1' }}
            />
          </div>
          <button className="btn btn-primary" onClick={handleRunEffects}>
            <Sparkles size={13} /> Apply Effect & Generate
          </button>
        </div>
      )}

      {/* Tool 3: Video Split */}
      {activeTool === 'split' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#1e293b', padding: 12, borderRadius: 8 }}>
          <h3 style={{ fontSize: 13, fontWeight: 600 }}>Video Splitter Tool</h3>
          <p style={{ fontSize: 11, color: '#94a3b8' }}>Split video into even segments or extract specific timestamp intervals.</p>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Segment Length (Seconds)</label>
            <input type="number" min="2" max="60" value={splitDuration} onChange={(e) => setSplitDuration(Number(e.target.value))} />
          </div>
          <button className="btn btn-primary" onClick={() => alert('Open Motion Studio for visual multi-segment timeline splitting!')}>
            <Scissors size={13} /> Open Studio Video Splitter
          </button>
        </div>
      )}

      {/* Tool 4: Watermark Clean */}
      {activeTool === 'watermark' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, background: '#1e293b', padding: 12, borderRadius: 8 }}>
          <h3 style={{ fontSize: 13, fontWeight: 600 }}>Watermark Inpaint & Crop Helper</h3>
          <p style={{ fontSize: 11, color: '#94a3b8' }}>
            Safe, client-side HTML5 Canvas crop and border inpainting. Only edit media you own or have permission to modify. Original media is strictly preserved.
          </p>
          <div style={{ background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.3)', borderRadius: 6, padding: 8, fontSize: 11, color: '#f59e0b' }}>
            Notice: Antigravity adheres to fair-use and copyright boundaries. Original files remain untouched in your media library.
          </div>
        </div>
      )}
    </div>
  );
}
