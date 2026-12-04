import { describe, it, expect } from 'vitest';
import { QueueEngine } from '../src/queue/queueEngine';

describe('Queue Engine & FSM', () => {
  it('should create and submit a batch job', async () => {
    const engine = QueueEngine.getInstance();
    const job = await engine.submitJob({
      owner: 'test_runner',
      label: 'Batch Test Job',
      prompts: ['Prompt 1', 'Prompt 2'],
      provider: 'demo',
      mediaType: 'Image',
    });

    expect(job).toBeDefined();
    expect(job.items).toHaveLength(2);
    expect(job.totalExpected).toBe(2);
    expect(job.items[0].prompt).toBe('Prompt 1');
    expect(job.items[1].prompt).toBe('Prompt 2');
  });

  it('should pause and resume a running job', async () => {
    const engine = QueueEngine.getInstance();
    const job = await engine.submitJob({
      owner: 'pause_test',
      label: 'Pause Test Job',
      prompts: ['Prompt A'],
      provider: 'demo',
    });

    const paused = await engine.pauseJob(job.id);
    expect(paused).toBe(true);
    expect(job.state).toBe('paused');

    const resumed = await engine.resumeJob(job.id);
    expect(resumed).toBe(true);
  });
});
