import React, { useState, useEffect } from 'react';
import { queueClient } from '../../queue/queueClient';
import { QueueJob } from '../../queue/types';
import { Play, Pause, Square, RotateCcw, AlertCircle, CheckCircle, Clock } from 'lucide-react';

export function TasksTab() {
  const [jobs, setJobs] = useState<QueueJob[]>(queueClient.getCachedJobs());

  useEffect(() => {
    const unsub = queueClient.subscribe((updatedJobs) => {
      setJobs(updatedJobs);
    });
    queueClient.refreshSnapshot();
    return unsub;
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ fontSize: 13, fontWeight: 600 }}>Active Tasks & Queue ({jobs.length})</h2>
      </div>

      {jobs.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '30px 10px', color: '#64748b' }}>
          No tasks in queue. Start generation from Gen tab or run a workflow.
        </div>
      ) : (
        jobs.map((job) => (
          <div
            key={job.id}
            style={{
              background: '#1e293b',
              border: '1px solid #334155',
              borderRadius: 8,
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            {/* Job Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600, fontSize: 12 }}>{job.label}</span>
              <span
                className={`badge ${
                  job.state === 'completed'
                    ? 'badge-success'
                    : job.state === 'failed'
                    ? 'badge-danger'
                    : job.state === 'needs_user_action'
                    ? 'badge-warning'
                    : 'badge-info'
                }`}
              >
                {job.state.toUpperCase()}
              </span>
            </div>

            {/* Progress Bar */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#94a3b8', marginBottom: 2 }}>
                <span>Progress</span>
                <span>{job.progress}% ({job.completedCount}/{job.totalExpected})</span>
              </div>
              <div style={{ width: '100%', height: 6, background: '#334155', borderRadius: 3, overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${job.progress}%`,
                    height: '100%',
                    background: job.state === 'failed' ? '#ef4444' : '#6366f1',
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>
            </div>

            {/* Needs Reconciliation Banner */}
            {job.state === 'needs_reconciliation' && (
              <div
                style={{
                  background: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  borderRadius: 6,
                  padding: 8,
                  fontSize: 11,
                  color: '#ef4444',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertCircle size={14} />
                  <span>Cần đối soát: Tiến trình bị ngắt khi đang gửi/chạy. Không gửi lại tự động để tránh trùng lặp.</span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="btn btn-secondary"
                    style={{ fontSize: 10, padding: '2px 8px' }}
                    onClick={() => {
                      if (job.items[0]) queueClient.reconcileItem(job.id, job.items[0].id, false);
                    }}
                  >
                    Kiểm tra kết quả trên Provider
                  </button>
                  <button
                    className="btn btn-danger"
                    style={{ fontSize: 10, padding: '2px 8px' }}
                    onClick={() => {
                      if (confirm('Xác nhận gửi lại tác vụ này?')) {
                        if (job.items[0]) queueClient.reconcileItem(job.id, job.items[0].id, true);
                      }
                    }}
                  >
                    Gửi lại (Chắc chắn chưa nhận)
                  </button>
                </div>
              </div>
            )}

            {/* Control Buttons */}
            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 4 }}>
              {job.state === 'running' && (
                <button className="btn btn-secondary" onClick={() => queueClient.pauseJob(job.id)}>
                  <Pause size={12} /> Pause
                </button>
              )}
              {job.state === 'paused' && (
                <button className="btn btn-primary" onClick={() => queueClient.resumeJob(job.id)}>
                  <Play size={12} /> Resume
                </button>
              )}
              {job.failedCount > 0 && (
                <button className="btn btn-secondary" onClick={() => queueClient.retryFailed(job.id)}>
                  <RotateCcw size={12} /> Retry Failed
                </button>
              )}
              {job.state !== 'completed' && job.state !== 'cancelled' && (
                <button className="btn btn-danger" onClick={() => queueClient.cancelJob(job.id)}>
                  <Square size={12} /> Stop
                </button>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
