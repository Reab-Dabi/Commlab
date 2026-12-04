import { applyAWGNChannel } from './channel';
import { zeroPhaseLowPass4th } from './audioTx';

export type VideoModulationMode = 'AM-Scanline' | 'FM-Scanline';
export type VideoColorMode = 'grayscale' | 'rgb';

export interface VideoTxParams {
  modulation: VideoModulationMode;
  colorMode: VideoColorMode;
  resolutionWidth: number; // e.g., 96 or 128
  extractFps: number; // e.g., 4 or 8 fps
  bandwidthFraction: number; // 0.15 to 1.0 (fraction of pixel Nyquist)
  fmDeviationIndex: number; // 0.5 to 4.0 for FM scanline
  channelGain: number; // 0.1 to 1.5
  channelSnrDb: number; // -2 to 40 dB
  agcEnabled: boolean;
}

export interface ExtractedFrame {
  index: number;
  timestampSec: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

export interface VideoMetadataInfo {
  fileName: string;
  durationSec: number;
  nativeWidth: number;
  nativeHeight: number;
  estimatedFps: number | null;
  extractWidth: number;
  extractHeight: number;
}

export interface ReconstructedFrameResult {
  index: number;
  timestampSec: number;
  width: number;
  height: number;
  originalRgba: Uint8ClampedArray;
  reconstructedRgba: Uint8ClampedArray;
  errorRgba: Uint8ClampedArray;
  mse: number;
  psnrDb: number;
  correlation: number;
  channelSnrDb: number;
  sampleLineOrig: number[];
  sampleLineRecon: number[];
}

export interface VideoTxSummary {
  frames: ReconstructedFrameResult[];
  avgMse: number;
  avgPsnrDb: number;
  avgCorrelation: number;
  avgChannelSnrDb: number;
}

/**
 * Extracts real frames from a browser-loaded video URL at the target extraction FPS
 * and resolution using HTML5 <video> seeking and <canvas> ImageData capture.
 * Enforces the 30-second maximum duration limit.
 */
export async function extractVideoFrames(
  videoUrl: string,
  fileName: string,
  targetWidth: number,
  extractFps: number,
  onProgress?: (pct: number) => void
): Promise<{ metadata: VideoMetadataInfo; frames: ExtractedFrame[] }> {
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(
        new Error(
          `Unable to load video "${fileName}". Ensure it is a browser-supported MP4 or WebM codec.`
        )
      );
    };
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('error', onErr);
  });

  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid or streaming video duration in "${fileName}".`);
  }
  if (durationSec > 30.05) {
    throw new Error(
      `Video duration is ${durationSec.toFixed(1)} s, exceeding the 30.0 s maximum limit for frame-level transmission.`
    );
  }

  const nativeWidth = video.videoWidth || 320;
  const nativeHeight = video.videoHeight || 240;
  const aspect = nativeHeight / Math.max(1, nativeWidth);
  const extractWidth = Math.max(32, targetWidth);
  const extractHeight = Math.max(24, Math.round((extractWidth * aspect) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = extractWidth;
  canvas.height = extractHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('2D Canvas context is unavailable.');
  }

  // Cap total extracted frames at 60 to keep browser processing responsive
  const desiredCount = Math.max(2, Math.round(durationSec * extractFps));
  const frameCount = Math.min(60, desiredCount);
  const effectiveFps = frameCount / durationSec;
  const frames: ExtractedFrame[] = [];

  for (let i = 0; i < frameCount; i++) {
    const ts = Math.min(durationSec - 0.01, (i / frameCount) * durationSec);
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        video.removeEventListener('seeked', onSeeked);
        resolve();
      };
      video.addEventListener('seeked', onSeeked);
      video.currentTime = ts;
    });

    ctx.drawImage(video, 0, 0, extractWidth, extractHeight);
    const imgData = ctx.getImageData(0, 0, extractWidth, extractHeight);
    frames.push({
      index: i,
      timestampSec: ts,
      width: extractWidth,
      height: extractHeight,
      rgba: new Uint8ClampedArray(imgData.data),
    });

    if (onProgress) {
      onProgress(Math.round(((i + 1) / frameCount) * 100));
    }
  }

  return {
    metadata: {
      fileName,
      durationSec,
      nativeWidth,
      nativeHeight,
      estimatedFps: Number(effectiveFps.toFixed(2)),
      extractWidth,
      extractHeight,
    },
    frames,
  };
}

/**
 * Transmits a single 1D normalized pixel scanline vector [0..1] through
 * an oversampled AM or FM carrier, AWGN channel + attenuation, and receiver demodulator.
 */
function transmitScanlineChannel(
  pixelsNorm: Float64Array,
  params: VideoTxParams,
  seed: number
): { recovered: Float64Array; channelSnrDb: number } {
  const L = pixelsNorm.length;
  const os = 4; // 4x oversampling along scanline axis
  const N = L * os;

  // Optional horizontal baseband bandwidth limit (simulates video IF/baseband LPF)
  const limited =
    params.bandwidthFraction < 0.99
      ? zeroPhaseLowPass4th(pixelsNorm, 1.0, Math.max(0.05, params.bandwidthFraction * 0.45))
      : pixelsNorm;

  // Upsample scanline signal by linear interpolation
  const mRf = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const pos = i / os;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const p0 = limited[Math.min(L - 1, i0)];
    const p1 = limited[Math.min(L - 1, i0 + 1)];
    mRf[i] = p0 * (1 - frac) + p1 * frac;
  }

  // Normalized carrier frequency fc_norm = 0.25 cycles/sample (fs_norm = 1.0, Nyquist = 0.5)
  const fcNorm = 0.25;
  const transmitted = new Float64Array(N);

  if (params.modulation === 'AM-Scanline') {
    const mu = 0.85;
    // Map [0, 1] -> [-1, 1] AC centered around 0.5 blanking/pedestal
    for (let n = 0; n < N; n++) {
      const mAc = (mRf[n] - 0.5) * 2;
      transmitted[n] = (1 + mu * mAc) * Math.cos(2 * Math.PI * fcNorm * n);
    }
  } else {
    // FM-Scanline: frequency deviation proportional to normalized luminance [0..1]
    const kfNorm = 0.035 * params.fmDeviationIndex;
    let phase = 0;
    for (let n = 0; n < N; n++) {
      const mAc = (mRf[n] - 0.5) * 2;
      phase += 2 * Math.PI * kfNorm * mAc;
      transmitted[n] = Math.cos(2 * Math.PI * fcNorm * n + phase);
    }
  }

  const ch = applyAWGNChannel(transmitted, params.channelGain, params.channelSnrDb, seed);
  const r = ch.received;

  let demodRf: Float64Array;
  if (params.modulation === 'AM-Scanline') {
    // Coherent quadrature I-channel extraction + baseband LPF
    const mixer = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      mixer[n] = r[n] * 2 * Math.cos(2 * Math.PI * fcNorm * n);
    }
    const lpf = zeroPhaseLowPass4th(mixer, 1.0, Math.min(0.22, 0.14 * params.bandwidthFraction + 0.04));
    const scale = params.agcEnabled ? params.channelGain : 1.0;
    const mu = 0.85;
    demodRf = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const mAcRec = (lpf[n] / Math.max(0.05, scale) - 1) / mu;
      demodRf[n] = mAcRec * 0.5 + 0.5;
    }
  } else {
    // FM Quadrature I/Q Discriminator
    const iMix = new Float64Array(N);
    const qMix = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const w = 2 * Math.PI * fcNorm * n;
      iMix[n] = r[n] * Math.cos(w);
      qMix[n] = -r[n] * Math.sin(w);
    }
    const iBase = zeroPhaseLowPass4th(iMix, 1.0, 0.22);
    const qBase = zeroPhaseLowPass4th(qMix, 1.0, 0.22);

    const kfNorm = 0.035 * params.fmDeviationIndex;
    const freqInst = new Float64Array(N);
    for (let n = 1; n < N; n++) {
      const re = iBase[n] * iBase[n - 1] + qBase[n] * qBase[n - 1];
      const im = qBase[n] * iBase[n - 1] - iBase[n] * qBase[n - 1];
      const dPhi = Math.atan2(im, re);
      const mAcRec = dPhi / (2 * Math.PI * Math.max(1e-4, kfNorm));
      freqInst[n] = mAcRec * 0.5 + 0.5;
    }
    freqInst[0] = freqInst[1] ?? 0.5;
    demodRf = zeroPhaseLowPass4th(
      freqInst,
      1.0,
      Math.min(0.22, 0.14 * params.bandwidthFraction + 0.04)
    );
  }

  // Decimate back to pixel samples
  const recovered = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    recovered[i] = Math.max(0, Math.min(1, demodRf[i * os]));
  }

  return { recovered, channelSnrDb: ch.measuredSnrDb };
}

export function transmitAndReconstructVideoFrames(
  frames: ExtractedFrame[],
  params: VideoTxParams,
  baseSeed = 500
): VideoTxSummary {
  const results: ReconstructedFrameResult[] = [];
  let sumMse = 0;
  let sumPsnr = 0;
  let sumCorr = 0;
  let sumSnr = 0;

  for (let fIdx = 0; fIdx < frames.length; fIdx++) {
    const frame = frames[fIdx];
    const pixelCount = frame.width * frame.height;
    const origRgba = frame.rgba;
    const reconRgba = new Uint8ClampedArray(origRgba.length);
    const errorRgba = new Uint8ClampedArray(origRgba.length);

    let channelSnrDb = 0;

    if (params.colorMode === 'grayscale') {
      const yIn = new Float64Array(pixelCount);
      for (let p = 0; p < pixelCount; p++) {
        const idx = p * 4;
        const luma =
          0.299 * origRgba[idx] + 0.587 * origRgba[idx + 1] + 0.114 * origRgba[idx + 2];
        yIn[p] = luma / 255;
      }

      const tx = transmitScanlineChannel(yIn, params, baseSeed + fIdx * 7);
      channelSnrDb = tx.channelSnrDb;

      for (let p = 0; p < pixelCount; p++) {
        const idx = p * 4;
        const v = Math.round(tx.recovered[p] * 255);
        reconRgba[idx] = v;
        reconRgba[idx + 1] = v;
        reconRgba[idx + 2] = v;
        reconRgba[idx + 3] = 255;
      }
    } else {
      const rIn = new Float64Array(pixelCount);
      const gIn = new Float64Array(pixelCount);
      const bIn = new Float64Array(pixelCount);
      for (let p = 0; p < pixelCount; p++) {
        const idx = p * 4;
        rIn[p] = origRgba[idx] / 255;
        gIn[p] = origRgba[idx + 1] / 255;
        bIn[p] = origRgba[idx + 2] / 255;
      }

      const txR = transmitScanlineChannel(rIn, params, baseSeed + fIdx * 13);
      const txG = transmitScanlineChannel(gIn, params, baseSeed + fIdx * 13 + 1);
      const txB = transmitScanlineChannel(bIn, params, baseSeed + fIdx * 13 + 2);
      channelSnrDb = (txR.channelSnrDb + txG.channelSnrDb + txB.channelSnrDb) / 3;

      for (let p = 0; p < pixelCount; p++) {
        const idx = p * 4;
        reconRgba[idx] = Math.round(txR.recovered[p] * 255);
        reconRgba[idx + 1] = Math.round(txG.recovered[p] * 255);
        reconRgba[idx + 2] = Math.round(txB.recovered[p] * 255);
        reconRgba[idx + 3] = 255;
      }
    }

    // Compute per-frame MSE, PSNR, Correlation, and Error Map (grayscale reference if grayscale mode)
    let sqErrSum = 0;
    let sumA = 0;
    let sumB = 0;
    const origLum = new Float64Array(pixelCount);
    const recLum = new Float64Array(pixelCount);

    for (let p = 0; p < pixelCount; p++) {
      const idx = p * 4;
      const oL =
        params.colorMode === 'grayscale'
          ? 0.299 * origRgba[idx] + 0.587 * origRgba[idx + 1] + 0.114 * origRgba[idx + 2]
          : (origRgba[idx] + origRgba[idx + 1] + origRgba[idx + 2]) / 3;
      const rL =
        params.colorMode === 'grayscale'
          ? reconRgba[idx]
          : (reconRgba[idx] + reconRgba[idx + 1] + reconRgba[idx + 2]) / 3;

      origLum[p] = oL;
      recLum[p] = rL;
      sumA += oL;
      sumB += rL;

      if (params.colorMode === 'grayscale') {
        const d = rL - oL;
        sqErrSum += d * d;
        const visErr = Math.min(255, Math.abs(d) * 3);
        errorRgba[idx] = visErr;
        errorRgba[idx + 1] = Math.round(visErr * 0.35);
        errorRgba[idx + 2] = 0;
        errorRgba[idx + 3] = 255;
      } else {
        const dr = reconRgba[idx] - origRgba[idx];
        const dg = reconRgba[idx + 1] - origRgba[idx + 1];
        const db = reconRgba[idx + 2] - origRgba[idx + 2];
        sqErrSum += (dr * dr + dg * dg + db * db) / 3;
        errorRgba[idx] = Math.min(255, Math.abs(dr) * 3);
        errorRgba[idx + 1] = Math.min(255, Math.abs(dg) * 3);
        errorRgba[idx + 2] = Math.min(255, Math.abs(db) * 3);
        errorRgba[idx + 3] = 255;
      }
    }

    const mse = sqErrSum / Math.max(1, pixelCount);
    const psnrDb = mse > 1e-6 ? 10 * Math.log10((255 * 255) / mse) : 60;

    const meanA = sumA / Math.max(1, pixelCount);
    const meanB = sumB / Math.max(1, pixelCount);
    let cov = 0;
    let varA = 0;
    let varB = 0;
    for (let p = 0; p < pixelCount; p++) {
      const da = origLum[p] - meanA;
      const db = recLum[p] - meanB;
      cov += da * db;
      varA += da * da;
      varB += db * db;
    }
    const denom = Math.sqrt(varA * varB);
    const correlation = denom > 1e-9 ? cov / denom : 0;

    // Capture middle horizontal scanline for 1D waveform comparison plot
    const midRow = Math.floor(frame.height / 2);
    const rowStart = midRow * frame.width;
    const sampleLineOrig: number[] = [];
    const sampleLineRecon: number[] = [];
    for (let x = 0; x < frame.width; x++) {
      sampleLineOrig.push(origLum[rowStart + x] / 255);
      sampleLineRecon.push(recLum[rowStart + x] / 255);
    }

    results.push({
      index: frame.index,
      timestampSec: frame.timestampSec,
      width: frame.width,
      height: frame.height,
      originalRgba: origRgba,
      reconstructedRgba: reconRgba,
      errorRgba,
      mse,
      psnrDb,
      correlation,
      channelSnrDb,
      sampleLineOrig,
      sampleLineRecon,
    });

    sumMse += mse;
    sumPsnr += psnrDb;
    sumCorr += correlation;
    sumSnr += channelSnrDb;
  }

  const count = Math.max(1, results.length);
  return {
    frames: results,
    avgMse: sumMse / count,
    avgPsnrDb: sumPsnr / count,
    avgCorrelation: sumCorr / count,
    avgChannelSnrDb: sumSnr / count,
  };
}

/**
 * Generates a real 2.5-second WebM test video (with moving test pattern + 2-tone Web Audio track)
 * directly in the browser via Canvas.captureStream + MediaRecorder so users can test
 * video decoding, frame extraction, and A/V recombination even without a local video file.
 */
export async function generateSampleWebmFile(durationSec = 2.5): Promise<File> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not supported in this browser; please upload an MP4 or WebM file.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 240;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable.');

  const canvasStream = canvas.captureStream(15);

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  let audioCtx: AudioContext | null = null;
  let osc: OscillatorNode | null = null;

  const combinedStream = new MediaStream();
  canvasStream.getVideoTracks().forEach((t) => combinedStream.addTrack(t));

  if (AudioCtx) {
    audioCtx = new AudioCtx();
    const dest = audioCtx.createMediaStreamDestination();
    osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, audioCtx.currentTime);
    osc.frequency.setValueAtTime(660, audioCtx.currentTime + durationSec * 0.5);
    gain.gain.value = 0.2;
    osc.connect(gain);
    gain.connect(dest);
    osc.start();
    dest.stream.getAudioTracks().forEach((t) => combinedStream.addTrack(t));
  }

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
    ? 'video/webm;codecs=vp8,opus'
    : MediaRecorder.isTypeSupported('video/webm')
      ? 'video/webm'
      : '';

  const recorder = mimeType
    ? new MediaRecorder(combinedStream, { mimeType })
    : new MediaRecorder(combinedStream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
    };
  });

  recorder.start(100);
  const startMs = performance.now();

  await new Promise<void>((resolve) => {
    const drawFrame = () => {
      const elapsed = (performance.now() - startMs) / 1000;
      const p = Math.min(1, elapsed / durationSec);

      // SMPTE-style color bars top half
      const colors = ['#f8fafc', '#facc15', '#22d3ee', '#4ade80', '#e879f9', '#f87171', '#2563eb'];
      const barW = canvas.width / colors.length;
      colors.forEach((c, idx) => {
        ctx.fillStyle = c;
        ctx.fillRect(idx * barW, 0, barW + 1, 130);
      });

      // Lower motion panel
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 130, canvas.width, 110);

      // Moving white target circle & diagonal sweep
      const cx = 40 + p * (canvas.width - 80);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(cx, 185, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(`TEST PATTERN t=${elapsed.toFixed(2)}s`, 18, 160);

      if (elapsed < durationSec) {
        requestAnimationFrame(drawFrame);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(drawFrame);
  });

  recorder.stop();
  if (osc) {
    try {
      osc.stop();
    } catch {
      // ignore
    }
  }
  const blob = await stopped;
  canvasStream.getTracks().forEach((t) => t.stop());
  if (audioCtx) {
    await audioCtx.close().catch(() => undefined);
  }

  return new File([blob], 'commlab_test_pattern.webm', { type: 'video/webm' });
}
