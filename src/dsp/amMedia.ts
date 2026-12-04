import { zeroPhaseLowPass4th, resampleSignal } from './audioTx';
import { applyAWGNChannel } from './channel';
import { computeSpectrum } from './fft';
import type { ExtractedFrame } from './videoTx';
import type { SpectrumResult, WindowType } from './types';

export interface AudioAMParams {
  messageAmplitude: number; // Am (V), scales message or sets mu = Am/Ac when linked
  messageBandwidthHz: number; // W (Hz)
  carrierAmplitude: number; // Ac (V)
  carrierFrequencyHz: number; // fc (Hz)
  modulationIndex: number; // mu
  linkModulationIndex: boolean;
  channelGain: number; // g
  channelSnrDb: number; // dB
  envelopeTauMs: number; // RC time constant (ms)
  loPhaseErrorDeg: number; // deg
  loFreqOffsetHz: number; // Hz
  agcEnabled: boolean;
  windowType: WindowType;
  inspectStartSec: number;
  inspectSpanSec: number;
}

export interface AudioAMResult {
  basebandRate: number;
  rfRate: number;
  oversampleFactor: number;
  processedDurationSec: number;
  // 1-2. Baseband window arrays (time in ms)
  basebandTimeMs: number[];
  originalAudioWindow: number[];
  conditionedMessageWindow: number[];
  targetMessageWindow: number[];
  demodEnvelopeWindow: number[];
  demodCoherentWindow: number[];
  // 3-5. RF window arrays (time in ms)
  rfTimeMs: number[];
  carrierWindow: number[];
  modulatedWindow: number[];
  idealEnvelopeUpperWindow: number[];
  idealEnvelopeLowerWindow: number[];
  receivedWindow: number[];
  // 7. Full playable buffers at basebandRate (16 kHz)
  originalPlayable: Float32Array;
  recoveredEnvelopePlayable: Float32Array;
  recoveredCoherentPlayable: Float32Array;
  // Spectra
  spectrumMessage: SpectrumResult;
  spectrumModulated: SpectrumResult;
  spectrumEnvelope: SpectrumResult;
  spectrumCoherent: SpectrumResult;
  // Metrics
  metrics: {
    effectiveMu: number;
    modulationRegime: 'Under-modulated' | 'Critical (100%)' | 'Over-modulated';
    recommendedTauMs: number;
    theoreticalBandwidthHz: number;
    carrierPowerW: number;
    transmittedPowerW: number;
    measuredChannelSnrDb: number;
    envelopeRmse: number;
    envelopeCorrelation: number;
    envelopeSnrDb: number;
    coherentRmse: number;
    coherentCorrelation: number;
    coherentSnrDb: number;
  };
}

function computeStats(
  ref: Float64Array,
  rec: Float64Array,
  skipRatio = 0.02
): { rmse: number; correlation: number; snrDb: number } {
  const N = Math.min(ref.length, rec.length);
  const start = Math.min(Math.floor(N * skipRatio), Math.floor(N * 0.1));
  const count = N - start;
  if (count <= 4) return { rmse: 0, correlation: 1, snrDb: 60 };

  let sumRef = 0;
  let sumRec = 0;
  for (let i = start; i < N; i++) {
    sumRef += ref[i];
    sumRec += rec[i];
  }
  const meanRef = sumRef / count;
  const meanRec = sumRec / count;

  let cov = 0;
  let varRef = 0;
  let varRec = 0;
  let sumSqErr = 0;
  let sumSqRef = 0;

  for (let i = start; i < N; i++) {
    const dr = ref[i] - meanRef;
    const dy = rec[i] - meanRec;
    cov += dr * dy;
    varRef += dr * dr;
    varRec += dy * dy;
    const e = rec[i] - ref[i];
    sumSqErr += e * e;
    sumSqRef += ref[i] * ref[i];
  }

  const denom = Math.sqrt(varRef * varRec);
  const correlation = denom > 1e-12 ? cov / denom : 0;
  const rmse = Math.sqrt(sumSqErr / count);
  const snrDb =
    sumSqErr > 1e-18 && sumSqRef > 0 ? 10 * Math.log10(sumSqRef / sumSqErr) : 80;

  return { rmse, correlation, snrDb };
}

function sliceWindow(
  signal: Float64Array,
  fs: number,
  startSec: number,
  spanSec: number,
  maxPoints = 1800
): { timeMs: number[]; values: number[] } {
  const totalSec = signal.length / fs;
  const clampedStart = Math.max(0, Math.min(Math.max(0, totalSec - 0.001), startSec));
  const startIdx = Math.floor(clampedStart * fs);
  const count = Math.max(
    2,
    Math.min(signal.length - startIdx, Math.round(spanSec * fs))
  );
  const stride = Math.max(1, Math.floor(count / maxPoints));
  const timeMs: number[] = [];
  const values: number[] = [];

  for (let i = 0; i < count; i += stride) {
    const idx = startIdx + i;
    timeMs.push((idx / fs) * 1000);
    values.push(signal[idx]);
  }
  return { timeMs, values };
}

export function simulateAudioAM(
  rawSamples: Float32Array | Float64Array,
  sourceSampleRate: number,
  params: AudioAMParams,
  maxDurationSec = 6,
  channelSeed = 101
): AudioAMResult {
  const maxSourceCount = Math.min(
    rawSamples.length,
    Math.max(16, Math.round(sourceSampleRate * maxDurationSec))
  );
  const rawSlice = new Float64Array(maxSourceCount);
  for (let i = 0; i < maxSourceCount; i++) {
    rawSlice[i] = rawSamples[i];
  }

  const basebandRate = 16000;
  const W = Math.min(7000, Math.max(500, params.messageBandwidthHz));

  // 1. Original audio resampled to 16 kHz (wideband) for alignment & playback
  const origAt16k = resampleSignal(rawSlice, sourceSampleRate, basebandRate);

  // 2. Conditioned message: bandlimit to W, remove DC, normalize m_n(t) to [-1, 1], scale by Am
  const bandlimited = zeroPhaseLowPass4th(origAt16k, basebandRate, W);
  let dc = 0;
  for (let i = 0; i < bandlimited.length; i++) dc += bandlimited[i];
  dc /= Math.max(1, bandlimited.length);

  let peakAbs = 0;
  for (let i = 0; i < bandlimited.length; i++) {
    bandlimited[i] -= dc;
    const a = Math.abs(bandlimited[i]);
    if (a > peakAbs) peakAbs = a;
  }
  const normScale = peakAbs > 1e-6 ? 1 / peakAbs : 1;
  const mNorm = new Float64Array(bandlimited.length);
  const Am = Math.max(0.05, params.messageAmplitude);
  const mConditioned = new Float64Array(bandlimited.length);
  for (let i = 0; i < bandlimited.length; i++) {
    mNorm[i] = bandlimited[i] * normScale;
    mConditioned[i] = mNorm[i] * Am;
  }

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const fc = Math.max(W + 2000, params.carrierFrequencyHz);
  const effectiveMu = params.linkModulationIndex
    ? Am / Ac
    : Math.max(0.05, params.modulationIndex);

  // Choose alias-free RF sampling rate > 4.2 * (fc + W)
  const requiredRf = Math.max(4.2 * (fc + W), basebandRate * 4);
  const oversampleFactor = Math.max(4, Math.ceil(requiredRf / basebandRate));
  const rfRate = oversampleFactor * basebandRate;

  const mNormRf = resampleSignal(mNorm, basebandRate, rfRate, W);
  const N_rf = mNormRf.length;

  const carrier = new Float64Array(N_rf);
  const modulated = new Float64Array(N_rf);
  const envUpper = new Float64Array(N_rf);
  const envLower = new Float64Array(N_rf);

  for (let n = 0; n < N_rf; n++) {
    const t = n / rfRate;
    const cVal = Ac * Math.cos(2 * Math.PI * fc * t);
    const envSigned = Ac * (1 + effectiveMu * mNormRf[n]);
    carrier[n] = cVal;
    modulated[n] = envSigned * Math.cos(2 * Math.PI * fc * t);
    envUpper[n] = Math.abs(envSigned);
    envLower[n] = -Math.abs(envSigned);
  }

  // Channel: r(t) = g * s(t) + n(t)
  const ch = applyAWGNChannel(
    modulated,
    params.channelGain,
    params.channelSnrDb,
    channelSeed
  );
  const r = ch.received;

  // Pre-detection IF Bandpass Filter around fc +/- W via quadrature down/up conversion
  const iMix = new Float64Array(N_rf);
  const qMix = new Float64Array(N_rf);
  for (let n = 0; n < N_rf; n++) {
    const wct = 2 * Math.PI * fc * (n / rfRate);
    iMix[n] = r[n] * Math.cos(wct);
    qMix[n] = -r[n] * Math.sin(wct);
  }
  const iBpf = zeroPhaseLowPass4th(iMix, rfRate, W);
  const qBpf = zeroPhaseLowPass4th(qMix, rfRate, W);
  const rBpf = new Float64Array(N_rf);
  for (let n = 0; n < N_rf; n++) {
    const wct = 2 * Math.PI * fc * (n / rfRate);
    rBpf[n] = 2 * (iBpf[n] * Math.cos(wct) - qBpf[n] * Math.sin(wct));
  }

  // Detector 1: Diode + RC Envelope Detector
  const tauSec = Math.max(1e-5, params.envelopeTauMs / 1000);
  const decay = Math.exp(-1 / (rfRate * tauSec));
  const vCap = new Float64Array(N_rf);
  vCap[0] = Math.max(0, rBpf[0]);
  for (let n = 1; n < N_rf; n++) {
    const vRect = Math.max(0, rBpf[n]);
    vCap[n] = vRect >= vCap[n - 1] ? vRect : vCap[n - 1] * decay;
  }
  let envMean = 0;
  for (let n = 0; n < N_rf; n++) envMean += vCap[n];
  envMean /= Math.max(1, N_rf);
  for (let n = 0; n < N_rf; n++) vCap[n] -= envMean;
  const envLpfRf = zeroPhaseLowPass4th(vCap, rfRate, W);

  // Detector 2: Coherent Synchronous Detector with LO Phase & Frequency Error
  const loPhaseRad = (params.loPhaseErrorDeg * Math.PI) / 180;
  const loFreq = fc + params.loFreqOffsetHz;
  const cohMix = new Float64Array(N_rf);
  for (let n = 0; n < N_rf; n++) {
    const t = n / rfRate;
    cohMix[n] = r[n] * 2 * Math.cos(2 * Math.PI * loFreq * t + loPhaseRad);
  }
  const cohLpfRf = zeroPhaseLowPass4th(cohMix, rfRate, W);
  let cohMean = 0;
  for (let n = 0; n < N_rf; n++) cohMean += cohLpfRf[n];
  cohMean /= Math.max(1, N_rf);
  for (let n = 0; n < N_rf; n++) cohLpfRf[n] -= cohMean;

  // Decimate both demodulated outputs back to 16 kHz basebandRate
  const envDecim = resampleSignal(envLpfRf, rfRate, basebandRate, W);
  const cohDecim = resampleSignal(cohLpfRf, rfRate, basebandRate, W);

  const outLen = Math.min(mNorm.length, envDecim.length, cohDecim.length);
  const targetMessage = new Float64Array(outLen);
  const demodEnv = new Float64Array(outLen);
  const demodCoh = new Float64Array(outLen);
  const origPlayable = new Float32Array(outLen);
  const recEnvPlayable = new Float32Array(outLen);
  const recCohPlayable = new Float32Array(outLen);

  // Expected target amplitude Ac * mu (or mConditioned when AGC normalizes to Am)
  const agcScale =
    params.agcEnabled && params.channelGain > 0
      ? 1 / params.channelGain
      : 1;
  const playbackNorm = 1 / Math.max(1e-4, params.channelGain * Ac * effectiveMu);

  for (let i = 0; i < outLen; i++) {
    targetMessage[i] = Ac * effectiveMu * mNorm[i];
    demodEnv[i] = envDecim[i] * agcScale;
    demodCoh[i] = cohDecim[i] * agcScale;

    origPlayable[i] = Math.max(-1, Math.min(1, mNorm[i]));
    recEnvPlayable[i] = Math.max(
      -1,
      Math.min(1, envDecim[i] * (params.agcEnabled ? playbackNorm : 1 / (Ac * effectiveMu)))
    );
    recCohPlayable[i] = Math.max(
      -1,
      Math.min(1, cohDecim[i] * (params.agcEnabled ? playbackNorm : 1 / (Ac * effectiveMu)))
    );
  }

  const envStats = computeStats(targetMessage, demodEnv);
  const cohStats = computeStats(targetMessage, demodCoh);

  const processedDurationSec = outLen / basebandRate;
  const inspectStart = Math.max(
    0,
    Math.min(Math.max(0, processedDurationSec - 0.02), params.inspectStartSec)
  );
  const basebandSpan = Math.min(processedDurationSec, Math.max(0.02, params.inspectSpanSec));
  const rfSpan = Math.min(processedDurationSec, 0.0025);

  const origWin = sliceWindow(origAt16k, basebandRate, inspectStart, basebandSpan, 1600);
  const condWin = sliceWindow(mConditioned, basebandRate, inspectStart, basebandSpan, 1600);
  const targetWin = sliceWindow(targetMessage, basebandRate, inspectStart, basebandSpan, 1600);
  const envWin = sliceWindow(demodEnv, basebandRate, inspectStart, basebandSpan, 1600);
  const cohWin = sliceWindow(demodCoh, basebandRate, inspectStart, basebandSpan, 1600);

  const carWin = sliceWindow(carrier, rfRate, inspectStart, rfSpan, 1600);
  const modWin = sliceWindow(modulated, rfRate, inspectStart, rfSpan, 1600);
  const envUpWin = sliceWindow(envUpper, rfRate, inspectStart, rfSpan, 1600);
  const envLoWin = sliceWindow(envLower, rfRate, inspectStart, rfSpan, 1600);
  const rxWin = sliceWindow(r, rfRate, inspectStart, rfSpan, 1600);

  const specLen = Math.min(outLen, 16384);
  const spectrumMessage = computeSpectrum(
    targetMessage.subarray(0, specLen),
    basebandRate,
    params.windowType,
    16384
  );
  const spectrumEnvelope = computeSpectrum(
    demodEnv.subarray(0, specLen),
    basebandRate,
    params.windowType,
    16384
  );
  const spectrumCoherent = computeSpectrum(
    demodCoh.subarray(0, specLen),
    basebandRate,
    params.windowType,
    16384
  );
  const specRfLen = Math.min(N_rf, 32768);
  const spectrumModulated = computeSpectrum(
    modulated.subarray(0, specRfLen),
    rfRate,
    params.windowType,
    32768
  );

  let modulationRegime: AudioAMResult['metrics']['modulationRegime'] = 'Under-modulated';
  if (Math.abs(effectiveMu - 1) < 0.03) modulationRegime = 'Critical (100%)';
  else if (effectiveMu > 1.03) modulationRegime = 'Over-modulated';

  // Recommended RC tau for envelope detection at carrier fc and audio band W_eff ~ min(W, 2000)
  const recommendedTauMs = 1000 / Math.sqrt(fc * Math.min(W, 2000));

  return {
    basebandRate,
    rfRate,
    oversampleFactor,
    processedDurationSec,
    basebandTimeMs: origWin.timeMs,
    originalAudioWindow: origWin.values,
    conditionedMessageWindow: condWin.values,
    targetMessageWindow: targetWin.values,
    demodEnvelopeWindow: envWin.values,
    demodCoherentWindow: cohWin.values,
    rfTimeMs: modWin.timeMs,
    carrierWindow: carWin.values,
    modulatedWindow: modWin.values,
    idealEnvelopeUpperWindow: envUpWin.values,
    idealEnvelopeLowerWindow: envLoWin.values,
    receivedWindow: rxWin.values,
    originalPlayable: origPlayable,
    recoveredEnvelopePlayable: recEnvPlayable,
    recoveredCoherentPlayable: recCohPlayable,
    spectrumMessage,
    spectrumModulated,
    spectrumEnvelope,
    spectrumCoherent,
    metrics: {
      effectiveMu,
      modulationRegime,
      recommendedTauMs,
      theoreticalBandwidthHz: 2 * W,
      carrierPowerW: (Ac * Ac) / 2,
      transmittedPowerW: ch.transmittedPowerW,
      measuredChannelSnrDb: ch.measuredSnrDb,
      envelopeRmse: envStats.rmse,
      envelopeCorrelation: envStats.correlation,
      envelopeSnrDb: envStats.snrDb,
      coherentRmse: cohStats.rmse,
      coherentCorrelation: cohStats.correlation,
      coherentSnrDb: cohStats.snrDb,
    },
  };
}

export interface VideoAMParams {
  messageAmplitude: number; // Am (V)
  bandwidthFraction: number; // 0.15 .. 1.0 of scanline pixel Nyquist
  carrierAmplitude: number; // Ac (V)
  carrierFrequencyHz: number; // fc (Hz) on the 64 ms educational scanline time axis
  modulationIndex: number; // mu
  linkModulationIndex: boolean;
  channelGain: number; // g
  channelSnrDb: number; // dB
  envelopeTauMs: number; // RC constant (ms)
  loPhaseErrorDeg: number; // deg
  loFreqOffsetHz: number; // Hz
  agcEnabled: boolean;
  activeDetector: 'envelope' | 'coherent';
  windowType: WindowType;
}

export interface VideoScanlineAMResult {
  tMs: number[];
  pixelPos: number[];
  originalScanline: number[]; // [0..1]
  conditionedMessage: number[]; // [-Am .. +Am]
  carrier: number[];
  modulated: number[];
  idealEnvelopeUpper: number[];
  idealEnvelopeLower: number[];
  received: number[];
  demodEnvelope: number[]; // [-Am .. +Am] scaled
  demodCoherent: number[]; // [-Am .. +Am] scaled
  reconstructedScanlineEnv: number[]; // [0..1]
  reconstructedScanlineCoh: number[]; // [0..1]
  spectrumMessage: SpectrumResult;
  spectrumModulated: SpectrumResult;
  metrics: {
    effectiveMu: number;
    modulationRegime: 'Under-modulated' | 'Critical (100%)' | 'Over-modulated';
    recommendedTauMs: number;
    rfSampleRateHz: number;
    measuredChannelSnrDb: number;
    envelopeRmse: number;
    envelopeCorrelation: number;
    coherentRmse: number;
    coherentCorrelation: number;
  };
}

export interface VideoFrameAMResult {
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
}

const SCANLINE_DURATION_SEC = 0.064; // 64 ms educational scanline time window

function runScanlineAMCore(
  scanlineNorm: Float64Array,
  params: VideoAMParams,
  seed: number,
  computeSpectra = false
) {
  const L = scanlineNorm.length;
  const Am = Math.max(0.05, params.messageAmplitude);
  const Ac = Math.max(0.1, params.carrierAmplitude);
  const fc = Math.max(200, params.carrierFrequencyHz);
  const effectiveMu = params.linkModulationIndex
    ? Am / Ac
    : Math.max(0.05, params.modulationIndex);

  // Oversample to guarantee fs_RF > 4.5 * fc
  const os = Math.max(8, Math.ceil((4.5 * fc * SCANLINE_DURATION_SEC) / Math.max(8, L)));
  const N = L * os;
  const fs = N / SCANLINE_DURATION_SEC;

  // Bandwidth limit along scanline (relative to pixel Nyquist)
  const limited =
    params.bandwidthFraction < 0.99
      ? zeroPhaseLowPass4th(
          scanlineNorm,
          1.0,
          Math.max(0.04, params.bandwidthFraction * 0.45)
        )
      : scanlineNorm;

  // Conditioned normalized message m_n in [-1, 1] centered around 0.5 pedestal
  const mNormPix = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    mNormPix[i] = (limited[i] - 0.5) * 2;
  }

  // Upsample conditioned message to RF grid via linear interpolation
  const mNormRf = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const pos = n / os;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const v0 = mNormPix[Math.min(L - 1, i0)];
    const v1 = mNormPix[Math.min(L - 1, i0 + 1)];
    mNormRf[n] = v0 * (1 - frac) + v1 * frac;
  }

  const carrier = new Float64Array(N);
  const modulated = new Float64Array(N);
  const envUpper = new Float64Array(N);
  const envLower = new Float64Array(N);

  for (let n = 0; n < N; n++) {
    const t = n / fs;
    const cVal = Ac * Math.cos(2 * Math.PI * fc * t);
    const envSigned = Ac * (1 + effectiveMu * mNormRf[n]);
    carrier[n] = cVal;
    modulated[n] = envSigned * Math.cos(2 * Math.PI * fc * t);
    envUpper[n] = Math.abs(envSigned);
    envLower[n] = -Math.abs(envSigned);
  }

  const ch = applyAWGNChannel(modulated, params.channelGain, params.channelSnrDb, seed);
  const r = ch.received;

  const pixelRateHz = L / SCANLINE_DURATION_SEC;
  const basebandCutHz = Math.min(
    fc * 0.65,
    Math.max(pixelRateHz * 0.15, 0.5 * pixelRateHz * params.bandwidthFraction)
  );

  // 1. Diode + RC Envelope Detector
  const tauSec = Math.max(1e-5, params.envelopeTauMs / 1000);
  const decay = Math.exp(-1 / (fs * tauSec));
  const vCap = new Float64Array(N);
  vCap[0] = Math.max(0, r[0]);
  for (let n = 1; n < N; n++) {
    const vRect = Math.max(0, r[n]);
    vCap[n] = vRect >= vCap[n - 1] ? vRect : vCap[n - 1] * decay;
  }
  const envLpf = zeroPhaseLowPass4th(vCap, fs, basebandCutHz);

  // 2. Coherent Synchronous Detector
  const loPhaseRad = (params.loPhaseErrorDeg * Math.PI) / 180;
  const loFreq = fc + params.loFreqOffsetHz;
  const mixer = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const t = n / fs;
    mixer[n] = r[n] * 2 * Math.cos(2 * Math.PI * loFreq * t + loPhaseRad);
  }
  const cohLpf = zeroPhaseLowPass4th(mixer, fs, basebandCutHz);

  const carrierScale = params.agcEnabled ? Math.max(0.05, params.channelGain) * Ac : Ac;
  const recEnvNorm = new Float64Array(L);
  const recCohNorm = new Float64Array(L);
  const demodEnvMsg = new Float64Array(L);
  const demodCohMsg = new Float64Array(L);

  for (let i = 0; i < L; i++) {
    const idx = Math.min(N - 1, i * os + Math.floor(os / 2));
    const mnEnv = (envLpf[idx] / carrierScale - 1) / Math.max(0.05, effectiveMu);
    const mnCoh = (cohLpf[idx] / carrierScale - 1) / Math.max(0.05, effectiveMu);

    demodEnvMsg[i] = mnEnv * Am;
    demodCohMsg[i] = mnCoh * Am;
    recEnvNorm[i] = Math.max(0, Math.min(1, 0.5 + 0.5 * mnEnv));
    recCohNorm[i] = Math.max(0, Math.min(1, 0.5 + 0.5 * mnCoh));
  }

  let spectrumMessage: SpectrumResult | undefined;
  let spectrumModulated: SpectrumResult | undefined;
  if (computeSpectra) {
    const condRf = new Float64Array(N);
    for (let n = 0; n < N; n++) condRf[n] = mNormRf[n] * Am;
    spectrumMessage = computeSpectrum(condRf, fs, params.windowType, 4096);
    spectrumModulated = computeSpectrum(modulated, fs, params.windowType, 4096);
  }

  const recommendedTauMs = 1000 / Math.sqrt(fc * Math.max(40, pixelRateHz * 0.25));

  return {
    os,
    fs,
    mNormPix,
    carrier,
    modulated,
    envUpper,
    envLower,
    received: r,
    demodEnvMsg,
    demodCohMsg,
    recEnvNorm,
    recCohNorm,
    channelSnrDb: ch.measuredSnrDb,
    recommendedTauMs,
    effectiveMu,
    spectrumMessage,
    spectrumModulated,
  };
}

export function simulateVideoScanlineAM(
  scanlineNorm: Float64Array,
  params: VideoAMParams,
  seed = 501
): VideoScanlineAMResult {
  const core = runScanlineAMCore(scanlineNorm, params, seed, true);
  const L = scanlineNorm.length;
  const Am = Math.max(0.05, params.messageAmplitude);

  const conditionedMessage: number[] = new Array(L);
  const pixelPos: number[] = new Array(L);
  for (let i = 0; i < L; i++) {
    conditionedMessage[i] = core.mNormPix[i] * Am;
    pixelPos[i] = i;
  }

  const N = core.modulated.length;
  const tMs: number[] = new Array(N);
  for (let n = 0; n < N; n++) {
    tMs[n] = (n / core.fs) * 1000;
  }

  const envStats = computeStats(scanlineNorm, core.recEnvNorm, 0);
  const cohStats = computeStats(scanlineNorm, core.recCohNorm, 0);

  let modulationRegime: VideoScanlineAMResult['metrics']['modulationRegime'] = 'Under-modulated';
  if (Math.abs(core.effectiveMu - 1) < 0.03) modulationRegime = 'Critical (100%)';
  else if (core.effectiveMu > 1.03) modulationRegime = 'Over-modulated';

  return {
    tMs,
    pixelPos,
    originalScanline: Array.from(scanlineNorm),
    conditionedMessage,
    carrier: Array.from(core.carrier),
    modulated: Array.from(core.modulated),
    idealEnvelopeUpper: Array.from(core.envUpper),
    idealEnvelopeLower: Array.from(core.envLower),
    received: Array.from(core.received),
    demodEnvelope: Array.from(core.demodEnvMsg),
    demodCoherent: Array.from(core.demodCohMsg),
    reconstructedScanlineEnv: Array.from(core.recEnvNorm),
    reconstructedScanlineCoh: Array.from(core.recCohNorm),
    spectrumMessage: core.spectrumMessage!,
    spectrumModulated: core.spectrumModulated!,
    metrics: {
      effectiveMu: core.effectiveMu,
      modulationRegime,
      recommendedTauMs: core.recommendedTauMs,
      rfSampleRateHz: core.fs,
      measuredChannelSnrDb: core.channelSnrDb,
      envelopeRmse: envStats.rmse,
      envelopeCorrelation: envStats.correlation,
      coherentRmse: cohStats.rmse,
      coherentCorrelation: cohStats.correlation,
    },
  };
}

export function reconstructVideoFrameAM(
  frame: ExtractedFrame,
  params: VideoAMParams,
  colorMode: 'grayscale' | 'rgb',
  seedBase = 700
): VideoFrameAMResult {
  const { width, height, rgba } = frame;
  const pixelCount = width * height;
  const reconRgba = new Uint8ClampedArray(rgba.length);
  const errorRgba = new Uint8ClampedArray(rgba.length);

  let snrSum = 0;
  let snrCount = 0;

  if (colorMode === 'grayscale') {
    for (let y = 0; y < height; y++) {
      const row = new Float64Array(width);
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        row[x] = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
      }
      const res = runScanlineAMCore(row, params, seedBase + y * 17, false);
      const rec = params.activeDetector === 'envelope' ? res.recEnvNorm : res.recCohNorm;
      snrSum += res.channelSnrDb;
      snrCount++;

      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const v = Math.round(rec[x] * 255);
        reconRgba[idx] = v;
        reconRgba[idx + 1] = v;
        reconRgba[idx + 2] = v;
        reconRgba[idx + 3] = 255;
      }
    }
  } else {
    for (let y = 0; y < height; y++) {
      const rRow = new Float64Array(width);
      const gRow = new Float64Array(width);
      const bRow = new Float64Array(width);
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        rRow[x] = rgba[idx] / 255;
        gRow[x] = rgba[idx + 1] / 255;
        bRow[x] = rgba[idx + 2] / 255;
      }
      const resR = runScanlineAMCore(rRow, params, seedBase + y * 31, false);
      const resG = runScanlineAMCore(gRow, params, seedBase + y * 31 + 1, false);
      const resB = runScanlineAMCore(bRow, params, seedBase + y * 31 + 2, false);
      const recR = params.activeDetector === 'envelope' ? resR.recEnvNorm : resR.recCohNorm;
      const recG = params.activeDetector === 'envelope' ? resG.recEnvNorm : resG.recCohNorm;
      const recB = params.activeDetector === 'envelope' ? resB.recEnvNorm : resB.recCohNorm;

      snrSum += (resR.channelSnrDb + resG.channelSnrDb + resB.channelSnrDb) / 3;
      snrCount++;

      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        reconRgba[idx] = Math.round(recR[x] * 255);
        reconRgba[idx + 1] = Math.round(recG[x] * 255);
        reconRgba[idx + 2] = Math.round(recB[x] * 255);
        reconRgba[idx + 3] = 255;
      }
    }
  }

  let sqErrSum = 0;
  let sumA = 0;
  let sumB = 0;
  const origLum = new Float64Array(pixelCount);
  const recLum = new Float64Array(pixelCount);

  for (let p = 0; p < pixelCount; p++) {
    const idx = p * 4;
    const oL =
      colorMode === 'grayscale'
        ? 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]
        : (rgba[idx] + rgba[idx + 1] + rgba[idx + 2]) / 3;
    const rL =
      colorMode === 'grayscale'
        ? reconRgba[idx]
        : (reconRgba[idx] + reconRgba[idx + 1] + reconRgba[idx + 2]) / 3;
    origLum[p] = oL;
    recLum[p] = rL;
    sumA += oL;
    sumB += rL;

    if (colorMode === 'grayscale') {
      const d = rL - oL;
      sqErrSum += d * d;
      const vis = Math.min(255, Math.abs(d) * 3);
      errorRgba[idx] = vis;
      errorRgba[idx + 1] = Math.round(vis * 0.35);
      errorRgba[idx + 2] = 0;
      errorRgba[idx + 3] = 255;
    } else {
      const dr = reconRgba[idx] - rgba[idx];
      const dg = reconRgba[idx + 1] - rgba[idx + 1];
      const db = reconRgba[idx + 2] - rgba[idx + 2];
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

  return {
    index: frame.index,
    timestampSec: frame.timestampSec,
    width,
    height,
    originalRgba: rgba,
    reconstructedRgba: reconRgba,
    errorRgba,
    mse,
    psnrDb,
    correlation,
    channelSnrDb: snrCount > 0 ? snrSum / snrCount : 0,
  };
}
