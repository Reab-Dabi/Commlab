import { applyAWGNChannel } from './channel';
import { computeSpectrum } from './fft';
import { computeHilbertTransform } from './hilbert';
import type { SpectrumResult } from './types';

export type AudioModulationType = 'AM' | 'DSB-SC' | 'SSB-USB' | 'SSB-LSB' | 'FM';
export type AudioAMDemodType = 'envelope' | 'coherent';

export interface AudioTxParams {
  modulation: AudioModulationType;
  amDemodulator: AudioAMDemodType;
  basebandBandwidthHz: number; // W (e.g., 4000 Hz)
  carrierFrequencyHz: number; // fc (e.g., 24000 Hz)
  carrierAmplitude: number; // Ac (V)
  modulationIndex: number; // mu = ka * max|m| for AM (0.1..1.5)
  fmDeviationHz: number; // delta_f = kf * max|m| for FM (Hz)
  channelGain: number; // g (0.05..1.5)
  channelSnrDb: number; // SNR in dB (-5..50)
  agcEnabled: boolean; // Compensate channel gain g and carrier scale at receiver
  loPhaseErrorDeg: number; // Coherent receiver LO phase error
}

export interface AudioTxMetrics {
  sourceSampleRate: number;
  basebandSampleRate: number;
  rfSampleRate: number;
  oversampleFactor: number;
  nyquistCarrierLimitHz: number;
  isCarrierNyquistSafe: boolean;
  processedDurationSec: number;
  basebandSampleCount: number;
  rfSampleCount: number;
  transmittedPowerW: number;
  receivedSignalPowerW: number;
  noisePowerW: number;
  measuredChannelSnrDb: number;
  recoveredOutputSnrDb: number;
  mse: number;
  correlation: number;
  theoreticalBandwidthHz: number;
}

export interface AudioTxResult {
  basebandRate: number;
  rfRate: number;
  originalBaseband: Float32Array; // Normalized baseband message at basebandRate
  recoveredBaseband: Float32Array; // Demodulated audio at basebandRate (for Web Audio playback)
  // Time-domain window slices (~2000-3000 pts) for crisp Plotly inspection
  audioWindowTimeMs: number[];
  originalWindow: number[];
  recoveredWindow: number[];
  rfWindowTimeMs: number[];
  modulatedRfWindow: number[];
  receivedRfWindow: number[];
  spectrumOriginal: SpectrumResult;
  spectrumRecovered: SpectrumResult;
  spectrumRf: SpectrumResult;
  metrics: AudioTxMetrics;
}

/**
 * Designs a 2nd-order Butterworth low-pass biquad filter.
 */
function createBiquadLPF(fs: number, cutoffHz: number) {
  const fc = Math.min(0.45 * fs, Math.max(10, cutoffHz));
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const q = Math.SQRT1_2; // Butterworth Q = 1/sqrt(2)
  const alpha = sinW0 / (2 * q);

  const b0 = (1 - cosW0) / 2;
  const b1 = 1 - cosW0;
  const b2 = (1 - cosW0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

function runBiquadForward(
  input: Float64Array,
  coeff: ReturnType<typeof createBiquadLPF>
): Float64Array {
  const N = input.length;
  const out = new Float64Array(N);
  let x1 = input[0] ?? 0;
  let x2 = x1;
  let y1 = x1;
  let y2 = x1;
  const { b0, b1, b2, a1, a2 } = coeff;

  for (let i = 0; i < N; i++) {
    const x0 = input[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * 4th-order zero-phase Butterworth low-pass filter (forward + backward pass).
 * Eliminates phase distortion while providing -24 dB/octave roll-off in O(N) time.
 */
export function zeroPhaseLowPass4th(
  signal: Float64Array,
  fs: number,
  cutoffHz: number
): Float64Array {
  if (signal.length < 4) return new Float64Array(signal);
  const coeff = createBiquadLPF(fs, cutoffHz);
  const fwd = runBiquadForward(signal, coeff);
  const revIn = new Float64Array(fwd.length);
  for (let i = 0; i < fwd.length; i++) {
    revIn[i] = fwd[fwd.length - 1 - i];
  }
  const revOut = runBiquadForward(revIn, coeff);
  const out = new Float64Array(fwd.length);
  for (let i = 0; i < fwd.length; i++) {
    out[i] = revOut[fwd.length - 1 - i];
  }
  return out;
}

/**
 * Resamples a signal from srcFs to dstFs using anti-aliasing LPF + linear/cubic interpolation.
 */
export function resampleSignal(
  samples: Float64Array,
  srcFs: number,
  dstFs: number,
  antiAliasCutoffHz?: number
): Float64Array {
  if (samples.length === 0) return new Float64Array(0);
  const cutoff = antiAliasCutoffHz ?? Math.min(srcFs, dstFs) * 0.42;
  const filtered =
    dstFs < srcFs || antiAliasCutoffHz !== undefined
      ? zeroPhaseLowPass4th(samples, srcFs, cutoff)
      : samples;

  if (Math.abs(srcFs - dstFs) < 1e-6) {
    return new Float64Array(filtered);
  }

  const outLen = Math.max(8, Math.round((filtered.length * dstFs) / srcFs));
  const out = new Float64Array(outLen);
  const ratio = srcFs / dstFs;

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const idx0 = Math.max(0, Math.min(filtered.length - 1, i0));
    const idx1 = Math.max(0, Math.min(filtered.length - 1, i0 + 1));
    out[i] = filtered[idx0] * (1 - frac) + filtered[idx1] * frac;
  }

  return out;
}

/**
 * Selects an integer oversampling factor M and internal RF sampling rate
 * f_RF = M * basebandFs guaranteeing f_RF > 4 * (fc + maxExcursion)
 * so neither the carrier nor 2*fc mixer harmonics alias.
 */
export function selectRfSamplingRate(
  basebandFs: number,
  modulation: AudioModulationType,
  fc: number,
  W: number,
  fmDeviationHz: number
): { rfSampleRate: number; oversampleFactor: number; rfBandwidthHz: number } {
  const rfBandwidthHz =
    modulation === 'FM'
      ? 2 * (fmDeviationHz + W)
      : modulation === 'SSB-USB' || modulation === 'SSB-LSB'
        ? W
        : 2 * W;

  const maxRfFreq =
    modulation === 'FM' ? fc + fmDeviationHz + W : fc + W;
  // Need f_RF > 4 * maxRfFreq so even 2*fc + W stays below Nyquist (f_RF/2)
  const requiredFs = Math.max(4.2 * maxRfFreq, basebandFs * 4);
  const oversampleFactor = Math.max(4, Math.ceil(requiredFs / basebandFs));
  return {
    rfSampleRate: oversampleFactor * basebandFs,
    oversampleFactor,
    rfBandwidthHz,
  };
}

function computeComparisonMetrics(
  ref: Float64Array,
  rec: Float64Array,
  skipRatio = 0.02
): { mse: number; correlation: number; outputSnrDb: number } {
  const N = Math.min(ref.length, rec.length);
  const start = Math.min(Math.floor(N * skipRatio), Math.floor(N * 0.1));
  const count = N - start;
  if (count <= 4) return { mse: 0, correlation: 1, outputSnrDb: 60 };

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
    const r = ref[i];
    const y = rec[i];
    const dr = r - meanRef;
    const dy = y - meanRec;
    cov += dr * dy;
    varRef += dr * dr;
    varRec += dy * dy;
    const err = y - r;
    sumSqErr += err * err;
    sumSqRef += r * r;
  }

  const denom = Math.sqrt(varRef * varRec);
  const correlation = denom > 1e-12 ? cov / denom : 0;
  const mse = sumSqErr / count;
  const outputSnrDb =
    sumSqErr > 1e-18 && sumSqRef > 0
      ? 10 * Math.log10(sumSqRef / sumSqErr)
      : 80;

  return { mse, correlation, outputSnrDb };
}

/**
 * Downsamples a long Float64Array slice into a concise window for Plotly rendering
 * without freezing the browser DOM.
 */
function extractPlotSlice(
  signal: Float64Array,
  fs: number,
  startSec: number,
  windowSec: number,
  maxPoints = 2000
): { timeMs: number[]; values: number[] } {
  const startIdx = Math.max(0, Math.min(signal.length - 1, Math.floor(startSec * fs)));
  const count = Math.max(
    1,
    Math.min(signal.length - startIdx, Math.floor(windowSec * fs))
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

export function processAudioTransmission(
  monoSource: Float32Array | Float64Array,
  sourceSampleRate: number,
  params: AudioTxParams,
  maxDurationSec = 8,
  channelSeed?: number
): AudioTxResult {
  const maxSourceSamples = Math.min(
    monoSource.length,
    Math.round(sourceSampleRate * maxDurationSec)
  );
  const rawSlice = new Float64Array(maxSourceSamples);
  for (let i = 0; i < maxSourceSamples; i++) {
    rawSlice[i] = monoSource[i];
  }

  // Standardize baseband sample rate to 16 kHz (handles 44.1 / 48 / 22.05 / 8 kHz inputs cleanly)
  const basebandRate = 16000;
  const W = Math.min(7000, Math.max(1000, params.basebandBandwidthHz));
  const basebandRaw = resampleSignal(rawSlice, sourceSampleRate, basebandRate, W);

  // Remove any tiny DC offset and normalize peak amplitude to 1.0 (or preserve silence if zero)
  let dc = 0;
  for (let i = 0; i < basebandRaw.length; i++) dc += basebandRaw[i];
  dc /= Math.max(1, basebandRaw.length);

  let peakAbs = 0;
  for (let i = 0; i < basebandRaw.length; i++) {
    basebandRaw[i] -= dc;
    const a = Math.abs(basebandRaw[i]);
    if (a > peakAbs) peakAbs = a;
  }
  const normScale = peakAbs > 1e-6 ? 1 / peakAbs : 1;
  const mBaseband = new Float64Array(basebandRaw.length);
  for (let i = 0; i < basebandRaw.length; i++) {
    mBaseband[i] = basebandRaw[i] * normScale;
  }

  // Select alias-free internal RF sampling rate
  const fc = Math.max(W + 2000, params.carrierFrequencyHz);
  const { rfSampleRate, oversampleFactor, rfBandwidthHz } = selectRfSamplingRate(
    basebandRate,
    params.modulation,
    fc,
    W,
    params.fmDeviationHz
  );

  // Upsample baseband message to RF rate
  const mRf = resampleSignal(mBaseband, basebandRate, rfSampleRate, W);
  const N_rf = mRf.length;
  const Ac = Math.max(0.1, params.carrierAmplitude);
  const transmitted = new Float64Array(N_rf);

  // Modulation
  if (params.modulation === 'AM') {
    const ka = params.modulationIndex; // since max|mRf| ≈ 1
    for (let n = 0; n < N_rf; n++) {
      const t = n / rfSampleRate;
      transmitted[n] = Ac * (1 + ka * mRf[n]) * Math.cos(2 * Math.PI * fc * t);
    }
  } else if (params.modulation === 'DSB-SC') {
    for (let n = 0; n < N_rf; n++) {
      const t = n / rfSampleRate;
      transmitted[n] = Ac * mRf[n] * Math.cos(2 * Math.PI * fc * t);
    }
  } else if (params.modulation === 'SSB-USB' || params.modulation === 'SSB-LSB') {
    // Compute Hilbert transform at baseband rate (fast!), then upsample to RF rate
    const mHatBase = computeHilbertTransform(mBaseband);
    const mHatRf = resampleSignal(mHatBase, basebandRate, rfSampleRate, W);
    const sign = params.modulation === 'SSB-USB' ? -1 : 1;
    const len = Math.min(N_rf, mHatRf.length);
    for (let n = 0; n < len; n++) {
      const t = n / rfSampleRate;
      const wct = 2 * Math.PI * fc * t;
      transmitted[n] = Ac * (mRf[n] * Math.cos(wct) + sign * mHatRf[n] * Math.sin(wct));
    }
  } else {
    // FM: s(t) = Ac * cos(2*pi*fc*t + 2*pi*kf * integral(m(tau) dtau))
    let phaseAcc = 0;
    const dt = 1 / rfSampleRate;
    const twoPiKfDt = 2 * Math.PI * params.fmDeviationHz * dt;
    for (let n = 0; n < N_rf; n++) {
      const t = n / rfSampleRate;
      phaseAcc += twoPiKfDt * mRf[n];
      transmitted[n] = Ac * Math.cos(2 * Math.PI * fc * t + phaseAcc);
    }
  }

  // Communication Channel (Attenuation + AWGN)
  const channel = applyAWGNChannel(
    transmitted,
    params.channelGain,
    params.channelSnrDb,
    channelSeed
  );
  const r = channel.received;

  // Receiver Demodulation on ACTUAL noisy received signal r(t)
  const loPhaseRad = (params.loPhaseErrorDeg * Math.PI) / 180;
  let demodRf: Float64Array;

  if (params.modulation === 'AM' && params.amDemodulator === 'envelope') {
    // Pre-detection IF Bandpass Filter (center fc, half-bandwidth W) via complex I/Q envelope
    const iMix = new Float64Array(N_rf);
    const qMix = new Float64Array(N_rf);
    for (let n = 0; n < N_rf; n++) {
      const wct = 2 * Math.PI * fc * (n / rfSampleRate);
      iMix[n] = r[n] * Math.cos(wct);
      qMix[n] = -r[n] * Math.sin(wct);
    }
    const iBpf = zeroPhaseLowPass4th(iMix, rfSampleRate, W);
    const qBpf = zeroPhaseLowPass4th(qMix, rfSampleRate, W);

    const rBpf = new Float64Array(N_rf);
    for (let n = 0; n < N_rf; n++) {
      const wct = 2 * Math.PI * fc * (n / rfSampleRate);
      rBpf[n] = 2 * (iBpf[n] * Math.cos(wct) - qBpf[n] * Math.sin(wct));
    }

    // Diode + RC Envelope Detector on filtered noisy RF signal
    const tauSec = 1 / Math.sqrt(fc * Math.min(W, 2000));
    const decay = Math.exp(-1 / (rfSampleRate * tauSec));
    const vCap = new Float64Array(N_rf);
    vCap[0] = Math.max(0, rBpf[0]);
    for (let n = 1; n < N_rf; n++) {
      const vRect = Math.max(0, rBpf[n]);
      vCap[n] = vRect >= vCap[n - 1] ? vRect : vCap[n - 1] * decay;
    }

    // Remove DC carrier offset and smooth residual carrier ripple
    let vMean = 0;
    for (let n = 0; n < N_rf; n++) vMean += vCap[n];
    vMean /= Math.max(1, N_rf);
    for (let n = 0; n < N_rf; n++) vCap[n] -= vMean;

    demodRf = zeroPhaseLowPass4th(vCap, rfSampleRate, W);
    const expectedGain = params.channelGain * Ac * Math.max(0.05, params.modulationIndex);
    if (params.agcEnabled && expectedGain > 0) {
      for (let n = 0; n < N_rf; n++) demodRf[n] /= expectedGain;
    }
  } else if (
    params.modulation === 'AM' ||
    params.modulation === 'DSB-SC' ||
    params.modulation === 'SSB-USB' ||
    params.modulation === 'SSB-LSB'
  ) {
    let rxForMixer = r;
    // For SSB, apply exact single-sideband IF bandpass filter of width W
    // centered at fc + W/2 (USB) or fc - W/2 (LSB) to reject half of out-of-band noise
    if (params.modulation === 'SSB-USB' || params.modulation === 'SSB-LSB') {
      const centerShift = params.modulation === 'SSB-USB' ? fc + W / 2 : fc - W / 2;
      const iMix = new Float64Array(N_rf);
      const qMix = new Float64Array(N_rf);
      for (let n = 0; n < N_rf; n++) {
        const w = 2 * Math.PI * centerShift * (n / rfSampleRate);
        iMix[n] = r[n] * Math.cos(w);
        qMix[n] = -r[n] * Math.sin(w);
      }
      const iLpf = zeroPhaseLowPass4th(iMix, rfSampleRate, W / 2);
      const qLpf = zeroPhaseLowPass4th(qMix, rfSampleRate, W / 2);
      const ssbBpf = new Float64Array(N_rf);
      for (let n = 0; n < N_rf; n++) {
        const w = 2 * Math.PI * centerShift * (n / rfSampleRate);
        ssbBpf[n] = 2 * (iLpf[n] * Math.cos(w) - qLpf[n] * Math.sin(w));
      }
      rxForMixer = ssbBpf;
    }

    // Coherent synchronous product demodulator
    const mixer = new Float64Array(N_rf);
    for (let n = 0; n < N_rf; n++) {
      const t = n / rfSampleRate;
      mixer[n] = rxForMixer[n] * 2 * Math.cos(2 * Math.PI * fc * t + loPhaseRad);
    }
    demodRf = zeroPhaseLowPass4th(mixer, rfSampleRate, W);

    // Remove AM carrier DC term if AM
    if (params.modulation === 'AM') {
      let mean = 0;
      for (let n = 0; n < N_rf; n++) mean += demodRf[n];
      mean /= Math.max(1, N_rf);
      for (let n = 0; n < N_rf; n++) demodRf[n] -= mean;
    }

    const modGain =
      params.modulation === 'AM' ? Math.max(0.05, params.modulationIndex) : 1.0;
    const expectedGain = params.channelGain * Ac * modGain;
    if (params.agcEnabled && expectedGain > 0) {
      for (let n = 0; n < N_rf; n++) demodRf[n] /= expectedGain;
    }
  } else {
    // FM Quadrature I/Q Downconverter + Complex Conjugate Phase-Difference Discriminator
    const iMix = new Float64Array(N_rf);
    const qMix = new Float64Array(N_rf);
    for (let n = 0; n < N_rf; n++) {
      const wct = 2 * Math.PI * fc * (n / rfSampleRate);
      iMix[n] = r[n] * Math.cos(wct);
      qMix[n] = -r[n] * Math.sin(wct);
    }
    const ifCutoff = Math.min(0.42 * rfSampleRate, params.fmDeviationHz + W);
    const iBase = zeroPhaseLowPass4th(iMix, rfSampleRate, ifCutoff);
    const qBase = zeroPhaseLowPass4th(qMix, rfSampleRate, ifCutoff);

    // Compute instantaneous frequency deviation at RF rate before baseband filtering
    const freqInst = new Float64Array(N_rf);
    const invTwoPiKfDt = 1 / (2 * Math.PI * Math.max(1, params.fmDeviationHz) * (1 / rfSampleRate));
    for (let n = 1; n < N_rf; n++) {
      const reProd = iBase[n] * iBase[n - 1] + qBase[n] * qBase[n - 1];
      const imProd = qBase[n] * iBase[n - 1] - iBase[n] * qBase[n - 1];
      const dPhi = Math.atan2(imProd, reProd);
      freqInst[n] = dPhi * invTwoPiKfDt;
    }
    freqInst[0] = freqInst[1] ?? 0;

    demodRf = zeroPhaseLowPass4th(freqInst, rfSampleRate, W);
    // Remove tiny residual DC
    let mean = 0;
    for (let n = 0; n < N_rf; n++) mean += demodRf[n];
    mean /= Math.max(1, N_rf);
    for (let n = 0; n < N_rf; n++) demodRf[n] -= mean;
  }

  // Decimate recovered RF demodulator output back to basebandRate
  const recoveredFloat64 = resampleSignal(demodRf, rfSampleRate, basebandRate, W);
  const outLen = Math.min(mBaseband.length, recoveredFloat64.length);

  // Soft clamp output to [-1.2, 1.2] only for Web Audio playback safety; keep raw for metrics
  const recoveredBaseband = new Float32Array(outLen);
  const originalBaseband = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    originalBaseband[i] = mBaseband[i];
    recoveredBaseband[i] = Math.max(-1.0, Math.min(1.0, recoveredFloat64[i]));
  }

  const comp = computeComparisonMetrics(
    mBaseband.subarray(0, outLen),
    recoveredFloat64.subarray(0, outLen)
  );

  // Prepare representative display slices
  const totalDur = outLen / basebandRate;
  const audioSliceLenSec = Math.min(totalDur, 0.25); // 250 ms waveform detail
  const sliceStartSec = totalDur > 0.4 ? totalDur * 0.2 : 0;

  const origSlice = extractPlotSlice(mBaseband, basebandRate, sliceStartSec, audioSliceLenSec, 2000);
  const recSlice = extractPlotSlice(
    recoveredFloat64,
    basebandRate,
    sliceStartSec,
    audioSliceLenSec,
    2000
  );

  // RF slice: short 2.5 ms window so carrier cycles are visibly resolved
  const rfSliceDurSec = Math.min(totalDur, 0.0025);
  const modRfSlice = extractPlotSlice(transmitted, rfSampleRate, sliceStartSec, rfSliceDurSec, 2000);
  const rxRfSlice = extractPlotSlice(r, rfSampleRate, sliceStartSec, rfSliceDurSec, 2000);

  // Compute spectra on a representative 16384-sample window (up to ~1 s)
  const specAudioLen = Math.min(outLen, 16384);
  const spectrumOriginal = computeSpectrum(
    mBaseband.subarray(0, specAudioLen),
    basebandRate,
    'hann',
    16384
  );
  const spectrumRecovered = computeSpectrum(
    recoveredFloat64.subarray(0, specAudioLen),
    basebandRate,
    'hann',
    16384
  );
  const specRfLen = Math.min(N_rf, 32768);
  const spectrumRf = computeSpectrum(
    r.subarray(0, specRfLen),
    rfSampleRate,
    'hann',
    32768
  );

  const nyquistCarrierLimitHz =
    params.modulation === 'FM'
      ? 2 * (fc + params.fmDeviationHz + W)
      : 2 * (fc + W);

  return {
    basebandRate,
    rfRate: rfSampleRate,
    originalBaseband,
    recoveredBaseband,
    audioWindowTimeMs: origSlice.timeMs,
    originalWindow: origSlice.values,
    recoveredWindow: recSlice.values,
    rfWindowTimeMs: modRfSlice.timeMs,
    modulatedRfWindow: modRfSlice.values,
    receivedRfWindow: rxRfSlice.values,
    spectrumOriginal,
    spectrumRecovered,
    spectrumRf,
    metrics: {
      sourceSampleRate,
      basebandSampleRate: basebandRate,
      rfSampleRate,
      oversampleFactor,
      nyquistCarrierLimitHz,
      isCarrierNyquistSafe: rfSampleRate > nyquistCarrierLimitHz,
      processedDurationSec: totalDur,
      basebandSampleCount: outLen,
      rfSampleCount: N_rf,
      transmittedPowerW: channel.transmittedPowerW,
      receivedSignalPowerW: channel.attenuatedSignalPowerW,
      noisePowerW: channel.noisePowerW,
      measuredChannelSnrDb: channel.measuredSnrDb,
      recoveredOutputSnrDb: comp.outputSnrDb,
      mse: comp.mse,
      correlation: comp.correlation,
      theoreticalBandwidthHz: rfBandwidthHz,
    },
  };
}
