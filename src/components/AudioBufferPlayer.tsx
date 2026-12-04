import { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play, Square, Volume2 } from 'lucide-react';
import { createWavBlobFromMono } from '../dsp/webAudio';

interface AudioBufferPlayerProps {
  label: string;
  samples: Float32Array | null;
  sampleRate: number;
  accentClass?: string;
  downloadName?: string;
  intervalStartSec?: number;
  intervalDurationSec?: number;
}

export function AudioBufferPlayer({
  label,
  samples,
  sampleRate,
  accentClass = 'bg-slate-900 hover:bg-slate-800',
  downloadName,
  intervalStartSec,
  intervalDurationSec,
}: AudioBufferPlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [progressSec, setProgressSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [volume, setVolume] = useState(0.8);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const startWallRef = useRef(0);
  const offsetRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const fullDurationSec = samples && sampleRate > 0 ? samples.length / sampleRate : 0;
  const playStartSec =
    intervalStartSec !== undefined
      ? Math.max(0, Math.min(fullDurationSec, intervalStartSec))
      : 0;
  const playDurationSec =
    intervalDurationSec !== undefined
      ? Math.max(0.01, Math.min(fullDurationSec - playStartSec, intervalDurationSec))
      : fullDurationSec;

  const stopPlayback = (resetOffset = true) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
        sourceRef.current.disconnect();
      } catch {
        // ignore if already stopped
      }
      sourceRef.current = null;
    }
    setIsPlaying(false);
    if (resetOffset) {
      offsetRef.current = 0;
      setProgressSec(0);
    }
  };

  useEffect(() => {
    stopPlayback(true);
    return () => {
      stopPlayback(true);
      if (ctxRef.current) {
        void ctxRef.current.close().catch(() => undefined);
        ctxRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [samples, sampleRate, intervalStartSec, intervalDurationSec]);

  useEffect(() => {
    if (gainRef.current) {
      gainRef.current.gain.value = volume;
    }
  }, [volume]);

  useEffect(() => {
    if (sourceRef.current) {
      sourceRef.current.playbackRate.value = playbackRate;
    }
  }, [playbackRate]);

  const handleTogglePlay = async () => {
    if (!samples || samples.length === 0 || playDurationSec <= 0) return;

    if (isPlaying) {
      const elapsed =
        ((ctxRef.current?.currentTime ?? startWallRef.current) - startWallRef.current) *
        playbackRate;
      offsetRef.current = Math.min(playDurationSec, offsetRef.current + elapsed);
      setProgressSec(offsetRef.current);
      stopPlayback(false);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!ctxRef.current || ctxRef.current.state === 'closed') {
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = playbackRate;

    const gainNode = ctx.createGain();
    gainNode.gain.value = volume;

    src.connect(gainNode);
    gainNode.connect(ctx.destination);

    if (offsetRef.current >= playDurationSec - 0.01) {
      offsetRef.current = 0;
    }

    startWallRef.current = ctx.currentTime;
    const localOffset = offsetRef.current;
    const absStart = Math.min(Math.max(0, fullDurationSec - 0.01), playStartSec + localOffset);
    const remaining = Math.max(0.01, playDurationSec - localOffset);

    src.onended = () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      sourceRef.current = null;
      offsetRef.current = 0;
      setProgressSec(0);
      setIsPlaying(false);
    };

    if (intervalStartSec !== undefined || intervalDurationSec !== undefined) {
      src.start(0, absStart, remaining);
    } else {
      src.start(0, absStart);
    }

    sourceRef.current = src;
    gainRef.current = gainNode;
    setIsPlaying(true);

    const tick = () => {
      if (!ctxRef.current || !sourceRef.current) return;
      const cur = Math.min(
        playDurationSec,
        localOffset + (ctxRef.current.currentTime - startWallRef.current) * playbackRate
      );
      setProgressSec(cur);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handleDownloadWav = () => {
    if (!samples || !downloadName) return;
    const blob = createWavBlobFromMono(samples, sampleRate);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-900">{label}</div>
        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
          {progressSec.toFixed(2)} s / {playDurationSec.toFixed(2)} s · {sampleRate} Hz
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!samples}
          onClick={() => void handleTogglePlay()}
          className={`flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 ${accentClass}`}
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {isPlaying ? 'Pause' : 'Play'}
        </button>

        <button
          type="button"
          disabled={!samples}
          onClick={() => stopPlayback(true)}
          aria-label={`Stop ${label}`}
          className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <Square className="h-3.5 w-3.5" />
        </button>

        <div className="flex-1 min-w-[90px] h-1.5 rounded bg-slate-200 overflow-hidden">
          <div
            className="h-full bg-blue-600 transition-all duration-75"
            style={{ width: `${playDurationSec > 0 ? (progressSec / playDurationSec) * 100 : 0}%` }}
          />
        </div>

        <label className="flex items-center gap-1 text-[11px] text-slate-600">
          <span>Speed</span>
          <select
            value={playbackRate}
            onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px]"
          >
            <option value={0.75}>0.75×</option>
            <option value={1}>1.0×</option>
            <option value={1.25}>1.25×</option>
          </select>
        </label>

        <label className="flex items-center gap-1 text-[11px] text-slate-600">
          <Volume2 className="h-3.5 w-3.5" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            aria-label={`${label} volume`}
            className="w-12 accent-blue-600"
          />
        </label>

        {downloadName && samples && (
          <button
            type="button"
            onClick={handleDownloadWav}
            title="Download WAV"
            className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
