export interface DecodedAudioInfo {
  fileName: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  monoSamples: Float32Array;
  leftSamples: Float32Array;
  rightSamples: Float32Array | null;
}

export type AudioChannelChoice = 'mono' | 'left' | 'right';

export function selectAudioChannelSamples(
  info: DecodedAudioInfo,
  choice: AudioChannelChoice
): Float32Array {
  if (choice === 'left') return info.leftSamples;
  if (choice === 'right') return info.rightSamples ?? info.leftSamples;
  return info.monoSamples;
}

export function downmixAudioBufferToMono(buffer: AudioBuffer): Float32Array {
  const len = buffer.length;
  const numChannels = buffer.numberOfChannels;
  const mono = new Float32Array(len);
  if (numChannels <= 0) return mono;

  const inv = 1 / numChannels;
  for (let ch = 0; ch < numChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      mono[i] += data[i] * inv;
    }
  }
  return mono;
}

export async function decodeMediaAudioFile(file: File): Promise<DecodedAudioInfo> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }

  const arrayBuffer = await file.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const monoSamples = downmixAudioBufferToMono(audioBuffer);
    const leftSamples =
      audioBuffer.numberOfChannels >= 1
        ? new Float32Array(audioBuffer.getChannelData(0))
        : new Float32Array(monoSamples);
    const rightSamples =
      audioBuffer.numberOfChannels >= 2
        ? new Float32Array(audioBuffer.getChannelData(1))
        : null;

    return {
      fileName: file.name,
      durationSec: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      monoSamples,
      leftSamples,
      rightSamples,
    };
  } catch {
    throw new Error(
      `Unable to decode audio from "${file.name}". Please upload a valid WAV, MP3, OGG, FLAC, M4A, or WebM/MP4 file supported by your browser.`
    );
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Synthesizes a 3-second stereo multi-harmonic melody + chirp test clip at 44.1 kHz
 * so students can test channel selection (Left / Right / Mono), transforms, and AM
 * modulation immediately without needing a local file.
 */
export function generateSampleTestAudio(sampleRate = 44100, durationSec = 3.0): DecodedAudioInfo {
  const N = Math.round(sampleRate * durationSec);
  const left = new Float32Array(N);
  const right = new Float32Array(N);
  const mono = new Float32Array(N);

  const notes = [261.63, 329.63, 392.0, 523.25, 440.0, 349.23];
  const noteDur = durationSec / notes.length;

  for (let i = 0; i < N; i++) {
    const t = i / sampleRate;
    const noteIdx = Math.min(notes.length - 1, Math.floor(t / noteDur));
    const localT = t - noteIdx * noteDur;
    const env =
      Math.sin(Math.PI * Math.min(1, localT / 0.04)) *
      Math.exp(-localT * 2.2) *
      (localT < noteDur - 0.02 ? 1 : Math.max(0, (noteDur - localT) / 0.02));

    const f0 = notes[noteIdx];
    const baseTone =
      0.55 * Math.sin(2 * Math.PI * f0 * t) +
      0.25 * Math.sin(2 * Math.PI * (2 * f0) * t);
    const leftHarmonic =
      0.16 * Math.sin(2 * Math.PI * (3 * f0) * t) +
      0.1 * Math.sin(2 * Math.PI * (900 + 500 * Math.sin(2 * Math.PI * 1.5 * t)) * t);
    const rightHarmonic =
      0.16 * Math.cos(2 * Math.PI * (1.5 * f0) * t) +
      0.1 * Math.sin(2 * Math.PI * (1350 + 650 * Math.cos(2 * Math.PI * 1.5 * t)) * t);

    const lVal = Math.max(-0.95, Math.min(0.95, (baseTone + leftHarmonic) * env));
    const rVal = Math.max(-0.95, Math.min(0.95, (baseTone + rightHarmonic) * env));
    left[i] = lVal;
    right[i] = rVal;
    mono[i] = 0.5 * (lVal + rVal);
  }

  return {
    fileName: 'Built-in Stereo Harmonic & Chirp Test Clip',
    durationSec,
    sampleRate,
    channels: 2,
    monoSamples: mono,
    leftSamples: left,
    rightSamples: right,
  };
}

export function createWavBlobFromMono(samples: Float32Array, sampleRate: number): Blob {
  const buffer = encodePcm16Wav([samples], sampleRate);
  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Encodes 1 or 2 Float32Array channels into a standard 16-bit PCM RIFF/WAVE ArrayBuffer.
 */
export function encodePcm16Wav(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const frameCount = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataBytes = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return buffer;
}

/**
 * Pure-TypeScript 16-bit PCM WAV decoder (used for deterministic verification and fallback).
 */
export function decodePcm16Wav(
  buffer: ArrayBuffer,
  fileName = 'decoded.wav'
): DecodedAudioInfo {
  const view = new DataView(buffer);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  if (bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
  }
  const dataBytes = view.getUint32(40, true);
  const frameCount = Math.floor(dataBytes / (channels * 2));
  const leftSamples = new Float32Array(frameCount);
  const rightSamples = channels >= 2 ? new Float32Array(frameCount) : null;
  const monoSamples = new Float32Array(frameCount);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    const l = view.getInt16(offset, true) / 0x8000;
    offset += 2;
    leftSamples[i] = l;
    if (rightSamples) {
      const r = view.getInt16(offset, true) / 0x8000;
      offset += 2;
      rightSamples[i] = r;
      monoSamples[i] = 0.5 * (l + r);
    } else {
      monoSamples[i] = l;
    }
  }

  return {
    fileName,
    durationSec: sampleRate > 0 ? frameCount / sampleRate : 0,
    sampleRate,
    channels,
    monoSamples,
    leftSamples,
    rightSamples,
  };
}
