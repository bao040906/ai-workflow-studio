import React, { useState, useRef } from 'react';
import { StudioEngine, VideoSegment } from '../../studio/studioEngine';
import { queueEngine } from '../../queue/queueEngine';
import { Play, Scissors, Image as ImageIcon, Film, Download, RefreshCw, Upload, Volume2, VolumeX } from 'lucide-react';

export function StudioPage() {
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [segments, setSegments] = useState<VideoSegment[]>([]);
  const [selectedSegment, setSelectedSegment] = useState<VideoSegment | null>(null);
  const [muteOriginalAudio, setMuteOriginalAudio] = useState(false);
  const [isGeneratingAll, setIsGeneratingAll] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setVideoSrc(url);
    }
  };

  const onLoadedMetadata = () => {
    if (videoRef.current) {
      const dur = videoRef.current.duration;
      setVideoDuration(dur);
      const segs = StudioEngine.splitSegments(dur, 5);
      setSegments(segs);
      setSelectedSegment(segs[0] || null);
    }
  };

  const captureFramesForSegment = async (seg: VideoSegment) => {
    if (!videoRef.current) return;
    try {
      const first = await StudioEngine.captureFrame(videoRef.current, seg.startTime);
      const last = await StudioEngine.captureFrame(videoRef.current, Math.max(seg.startTime, seg.endTime - 0.1));
      setSegments((prev) =>
        prev.map((s) => (s.id === seg.id ? { ...s, firstFrameUrl: first, lastFrameUrl: last } : s))
      );
      if (selectedSegment?.id === seg.id) {
        setSelectedSegment((prev) => (prev ? { ...prev, firstFrameUrl: first, lastFrameUrl: last } : null));
      }
    } catch (e: any) {
      alert(`Frame capture error: ${e.message}`);
    }
  };

  const runSegmentGen = async (seg: VideoSegment) => {
    setSegments((prev) =>
      prev.map((s) => (s.id === seg.id ? { ...s, status: 'generating' } : s))
    );

    try {
      const job = await queueEngine.submitJob({
        owner: 'studio',
        label: `Studio Scene #${seg.index}`,
        prompts: [seg.prompt],
        provider: 'demo',
        mediaType: 'Video',
        duration: '5s',
      });

      // Simulating completion for demonstration
      setSegments((prev) =>
        prev.map((s) =>
          s.id === seg.id
            ? { ...s, status: 'completed', outputVideoUrl: videoSrc || 'https://localhost/demo.webm' }
            : s
        )
      );
    } catch (err: any) {
      setSegments((prev) =>
        prev.map((s) => (s.id === seg.id ? { ...s, status: 'failed', error: err.message } : s))
      );
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', width: '100vw', background: '#0b1120' }}>
      {/* Top Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 20px',
          background: '#0f172a',
          borderBottom: '1px solid #1e293b',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Film size={20} color="#6366f1" />
          <h1 style={{ fontSize: 16, fontWeight: 700 }}>Motion Studio: Source Video → Segments → AI Video</h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
            <Upload size={13} /> Upload Source Video
            <input type="file" accept="video/*" onChange={handleFileUpload} style={{ display: 'none' }} />
          </label>
          <button
            className="btn btn-primary"
            disabled={segments.length === 0}
            onClick={() => {
              segments.forEach((s) => runSegmentGen(s));
            }}
          >
            <Play size={13} /> Generate All Segments
          </button>
        </div>
      </div>

      {/* Main Dual-View Workspace */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* Left Side: Video Players & Comparison */}
        <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
            {/* Source Player */}
            <div style={{ background: '#1e293b', borderRadius: 8, padding: 12, border: '1px solid #334155' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 12, color: '#94a3b8' }}>Source Video</span>
                <span style={{ fontSize: 11 }}>{videoDuration ? `${videoDuration.toFixed(1)}s` : '0s'}</span>
              </div>
              {videoSrc ? (
                <video
                  ref={videoRef}
                  src={videoSrc}
                  controls
                  muted={muteOriginalAudio}
                  onLoadedMetadata={onLoadedMetadata}
                  style={{ width: '100%', maxHeight: 300, borderRadius: 6, background: '#000' }}
                />
              ) : (
                <div style={{ height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                  Upload a video to begin
                </div>
              )}
            </div>

            {/* Generated / Compare Player */}
            <div style={{ background: '#1e293b', borderRadius: 8, padding: 12, border: '1px solid #334155' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 12, color: '#94a3b8' }}>Generated Segment Output</span>
                {selectedSegment?.status === 'completed' && <span className="badge badge-success">Completed</span>}
              </div>
              {selectedSegment?.outputVideoUrl ? (
                <video
                  src={selectedSegment.outputVideoUrl}
                  controls
                  style={{ width: '100%', maxHeight: 300, borderRadius: 6, background: '#000' }}
                />
              ) : (
                <div style={{ height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                  {selectedSegment ? 'Waiting for generation' : 'Select a segment to preview'}
                </div>
              )}
            </div>
          </div>

          {/* Audio & Settings bar */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '8px 12px', background: '#1e293b', borderRadius: 8 }}>
            <button
              className="btn btn-secondary"
              onClick={() => setMuteOriginalAudio(!muteOriginalAudio)}
            >
              {muteOriginalAudio ? <VolumeX size={14} /> : <Volume2 size={14} />}
              {muteOriginalAudio ? 'Original Audio: Muted' : 'Original Audio: Keep'}
            </button>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>
              Segments: {segments.length} | Completed: {segments.filter((s) => s.status === 'completed').length}
            </span>
          </div>

          {/* Timeline / Segments Strip */}
          <div style={{ marginTop: 'auto', background: '#131d31', borderRadius: 8, padding: 12 }}>
            <h3 style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: '#cbd5e1' }}>Timeline Segments (5s each)</h3>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 }}>
              {segments.map((seg) => (
                <div
                  key={seg.id}
                  onClick={() => setSelectedSegment(seg)}
                  style={{
                    minWidth: 140,
                    padding: 8,
                    borderRadius: 6,
                    background: selectedSegment?.id === seg.id ? '#312e81' : '#1e293b',
                    border: selectedSegment?.id === seg.id ? '1px solid #6366f1' : '1px solid #334155',
                    cursor: 'pointer',
                    fontSize: 11,
                  }}
                >
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>Scene #{seg.index}</div>
                  <div style={{ color: '#94a3b8' }}>{seg.startTime.toFixed(1)}s - {seg.endTime.toFixed(1)}s</div>
                  <div style={{ marginTop: 4 }}>
                    <span className={`badge ${seg.status === 'completed' ? 'badge-success' : seg.status === 'generating' ? 'badge-info' : 'badge-neutral'}`}>
                      {seg.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Side: Selected Segment Inspector */}
        {selectedSegment && (
          <div style={{ width: 340, background: '#0f172a', borderLeft: '1px solid #1e293b', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h2 style={{ fontSize: 14, fontWeight: 700 }}>Segment #{selectedSegment.index} Inspector</h2>

            <div>
              <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 4 }}>Prompt for Scene</label>
              <textarea
                rows={4}
                value={selectedSegment.prompt}
                onChange={(e) => {
                  const val = e.target.value;
                  setSegments((prev) =>
                    prev.map((s) => (s.id === selectedSegment.id ? { ...s, prompt: val } : s))
                  );
                  setSelectedSegment((prev) => (prev ? { ...prev, prompt: val } : null));
                }}
              />
            </div>

            <button className="btn btn-secondary" onClick={() => captureFramesForSegment(selectedSegment)}>
              <ImageIcon size={13} /> Extract First/Last Frame
            </button>

            {selectedSegment.firstFrameUrl && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div>
                  <span style={{ fontSize: 10, color: '#94a3b8' }}>First Frame</span>
                  <img src={selectedSegment.firstFrameUrl} style={{ width: '100%', borderRadius: 4, marginTop: 2 }} />
                </div>
                {selectedSegment.lastFrameUrl && (
                  <div>
                    <span style={{ fontSize: 10, color: '#94a3b8' }}>Last Frame</span>
                    <img src={selectedSegment.lastFrameUrl} style={{ width: '100%', borderRadius: 4, marginTop: 2 }} />
                  </div>
                )}
              </div>
            )}

            <button
              className="btn btn-primary"
              style={{ marginTop: 'auto' }}
              onClick={() => runSegmentGen(selectedSegment)}
            >
              <Play size={14} /> Generate Segment
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default StudioPage;
