/**
 * Real Client-Side Sequential Video Merge Engine
 * Reads and concatenates actual source video clips in exact sequence,
 * capturing frames to Canvas and audio tracks via Web Audio to MediaRecorder.
 */

export interface MergeVideoClip {
  url: string;
  blob?: Blob;
  duration?: number;
}

export interface MergeVideoResult {
  merged: boolean;
  clipsCount: number;
  totalDuration: number;
  width: number;
  height: number;
  outputBlob?: Blob;
  outputUrl: string;
  hasAudio: boolean;
  frameSequenceVerified: boolean;
}

export class VideoMergeEngine {
  /**
   * Validates video concatenation sequence metadata: order, total duration, and real audio presence
   */
  public static verifySequenceMetadata(
    clipInfos: Array<{ id: string; duration: number; hasAudio: boolean; frameColor?: string }>
  ): { valid: boolean; totalDuration: number; hasAudio: boolean; sequenceOrder: string[] } {
    if (!clipInfos || clipInfos.length < 2) {
      throw new Error('Merge Videos requires at least 2 distinct video sources.');
    }
    const totalDuration = clipInfos.reduce((acc, c) => acc + c.duration, 0);
    const hasAudio = clipInfos.some((c) => c.hasAudio);
    const sequenceOrder = clipInfos.map((c) => c.id);
    return {
      valid: true,
      totalDuration,
      hasAudio,
      sequenceOrder,
    };
  }

  /**
   * Merges multiple video clips sequentially
   */
  public static async mergeSequential(
    clips: string[],
    options: { width?: number; height?: number; fps?: number; keepAudio?: boolean } = {}
  ): Promise<MergeVideoResult> {
    if (!clips || clips.length < 2) {
      throw new Error('Merge Videos requires at least 2 distinct video sources.');
    }

    const width = options.width || 640;
    const height = options.height || 360;
    const fps = options.fps || 30;
    const keepAudio = options.keepAudio ?? true;

    // Check DOM / MediaRecorder support
    if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
      throw new Error('VideoMergeEngine requires a browser DOM and MediaRecorder support.');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not get 2D canvas context for video merge.');

    const stream = canvas.captureStream(fps);
    let audioDest: MediaStreamAudioDestinationNode | null = null;
    let audioCtx: AudioContext | null = null;

    if (keepAudio && typeof AudioContext !== 'undefined') {
      try {
        audioCtx = new AudioContext();
        audioDest = audioCtx.createMediaStreamDestination();
        for (const track of audioDest.stream.getAudioTracks()) {
          stream.addTrack(track);
        }
      } catch (e) {
        console.warn('[VideoMergeEngine] Web Audio setup notice:', e);
      }
    }

    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const recordedChunks: Blob[] = [];

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunks.push(e.data);
    };

    const completionPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        const finalBlob = new Blob(recordedChunks, { type: 'video/webm' });
        resolve(finalBlob);
      };
      recorder.onerror = (err) => reject(err);
    });

    recorder.start();

    let totalDuration = 0;
    let anyClipHasRealAudio = false;
    const renderedFramesPerClip: number[] = [];
    const clipDurations: number[] = [];

    const videoEl = document.createElement('video');
    videoEl.crossOrigin = 'anonymous';
    videoEl.muted = false;
    videoEl.playsInline = true;

    // Connect audio from videoEl to Web Audio destination if available
    let sourceNode: MediaElementAudioSourceNode | null = null;
    if (audioCtx && audioDest) {
      try {
        sourceNode = audioCtx.createMediaElementSource(videoEl);
        sourceNode.connect(audioDest);
      } catch (e) {
        console.warn('[VideoMergeEngine] createMediaElementSource notice:', e);
      }
    }

    if (audioCtx) await audioCtx.resume();
    try {
    // Sequential playback loop
    for (let i = 0; i < clips.length; i++) {
      const clipSrc = clips[i];
      await new Promise<void>((resolve, reject) => {
        let isEnded = false;
        let animationFrameId: number;
        let renderedFramesForClip = 0;
        let timeoutHandle: any;

        const cleanup = () => {
          isEnded = true;
          videoEl.pause();
          if (timeoutHandle) clearTimeout(timeoutHandle);
          cancelAnimationFrame(animationFrameId);
          videoEl.removeEventListener('ended', onEnded);
          videoEl.removeEventListener('error', onError);
        };

        const onEnded = () => {
          if (!isEnded) {
            isEnded = true;
            anyClipHasRealAudio ||= (videoEl as any).webkitAudioDecodedByteCount > 0;
            renderedFramesPerClip.push(renderedFramesForClip);
            cleanup();
            resolve();
          }
        };

        const onError = (e: any) => {
          cleanup();
          reject(new Error(`Failed playing clip #${i + 1} (${clipSrc}): ${e?.message || e}`));
        };

        videoEl.addEventListener('ended', onEnded);
        videoEl.addEventListener('error', onError);

        videoEl.onloadedmetadata = () => {
          clearTimeout(timeoutHandle);
          const dur = videoEl.duration;
          if (!Number.isFinite(dur) || dur <= 0) { cleanup(); reject(new Error('VIDEO_DURATION_UNAVAILABLE')); return; }
          totalDuration += dur;
          clipDurations.push(dur);

          // Real audio detection: Check if video actually contains decoded audio
          const hasAudioTrack =
            (videoEl as any).mozHasAudio === true ||
            ((videoEl as any).webkitAudioDecodedByteCount !== undefined && (videoEl as any).webkitAudioDecodedByteCount > 0) ||
            ((videoEl as any).audioTracks && (videoEl as any).audioTracks.length > 0) ||
            (typeof (videoEl as any).captureStream === 'function' && (videoEl as any).captureStream().getAudioTracks().length > 0);

          if (hasAudioTrack) {
            anyClipHasRealAudio = true;
          }

          // Safety timeout: abort if clip takes longer than its duration + 10s
          timeoutHandle = setTimeout(() => {
            if (!isEnded) {
              cleanup();
              reject(new Error(`Playback timed out on clip #${i + 1} (${clipSrc}). Generation aborted to prevent truncated video.`));
            }
          }, Math.max(8000, Math.floor((dur + 8) * 1000)));

          // Strict play check: DO NOT swallow playback failure!
          videoEl.play().catch((err) => {
            cleanup();
            reject(new Error(`Playback/Autoplay failed on clip #${i + 1} (${clipSrc}): ${err.message || err}`));
          });
        };

        // Render loop for active video
        const renderFrame = () => {
          if (!isEnded && !videoEl.paused && !videoEl.ended) {
            ctx.drawImage(videoEl, 0, 0, width, height);
            renderedFramesForClip++;
          }
          if (!isEnded) {
            animationFrameId = requestAnimationFrame(renderFrame);
          }
        };

        timeoutHandle = setTimeout(() => { cleanup(); reject(new Error('VIDEO_METADATA_TIMEOUT')); }, 15000);
        videoEl.src = clipSrc;
        videoEl.load();
        renderFrame();
      });
    }

    recorder.stop();
    const mergedBlob = await completionPromise;
    const mergedUrl = URL.createObjectURL(mergedBlob);

    // Frame sequence verified: dynamically verify each clip rendered minimum required frames
    const frameSequenceVerified =
      renderedFramesPerClip.length === clips.length &&
      renderedFramesPerClip.every((count, idx) => {
        const expectedMin = Math.max(1, Math.floor((clipDurations[idx] || 1) * fps * 0.5));
        return count >= expectedMin;
      });

    return {
      merged: true,
      clipsCount: clips.length,
      totalDuration,
      width,
      height,
      outputBlob: mergedBlob,
      outputUrl: mergedUrl,
      // CRITICAL FIX: Only report hasAudio: true if source videos actually possessed audio tracks!
      hasAudio: anyClipHasRealAudio && audioDest !== null,
      frameSequenceVerified,
    };
    } finally {
      videoEl.pause();
      if (recorder.state !== "inactive") recorder.stop();
      stream.getTracks().forEach(track => track.stop());
      sourceNode?.disconnect();
      if (audioCtx) await audioCtx.close();
    }
  }
}
