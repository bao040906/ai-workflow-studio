/**
 * Studio Engine: Video processing, frame extraction, segment management, and audio handling
 */

export interface VideoSegment {
  id: string;
  index: number;
  startTime: number;
  endTime: number;
  prompt: string;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  outputVideoUrl?: string;
  status: 'idle' | 'generating' | 'completed' | 'failed';
  error?: string;
}

export class StudioEngine {
  /**
   * Extract video frame at specific timestamp using HTML5 Canvas
   */
  public static async captureFrame(videoEl: HTMLVideoElement, timestampSec: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const onSeeked = () => {
        videoEl.removeEventListener('seeked', onSeeked);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = videoEl.videoWidth || 1280;
          canvas.height = videoEl.videoHeight || 720;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Could not get 2D canvas context');
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.9));
        } catch (err) {
          reject(err);
        }
      };

      videoEl.addEventListener('seeked', onSeeked);
      videoEl.currentTime = Math.max(0, Math.min(timestampSec, videoEl.duration || 10));
    });
  }

  /**
   * Split total duration into even segments
   */
  public static splitSegments(totalDurationSec: number, segmentDurationSec: number = 5): VideoSegment[] {
    const count = Math.ceil(totalDurationSec / segmentDurationSec);
    const segments: VideoSegment[] = [];

    for (let i = 0; i < count; i++) {
      const start = i * segmentDurationSec;
      const end = Math.min((i + 1) * segmentDurationSec, totalDurationSec);
      segments.push({
        id: `seg_${i + 1}`,
        index: i + 1,
        startTime: start,
        endTime: end,
        prompt: `Scene ${i + 1}: Continuation of motion sequence`,
        status: 'idle',
      });
    }

    return segments;
  }
}
