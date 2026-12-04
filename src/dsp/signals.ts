import { computeSpectrum, findDominantPeak } from './fft';
import type { SampledSignal, SignalParams, SpectrumResult, WaveformType } from './types';

export function evaluateWaveform(
  waveform: WaveformType,
  amplitude: number,
  frequency: number,
  phaseRad: number,
  dcOffset: number,
  dutyCycle: number,
  t: number
): number {
  const theta = 2 * Math.PI * frequency * t + phaseRad;
  switch (waveform) {
    case 'sinusoid':
      return amplitude * Math.cos(theta) + dcOffset;
    case 'square':
      return amplitude * (Math.cos(theta) >= 0 ? 1 : -1) + dcOffset;
    case 'triangle':
      return amplitude * (2 / Math.PI) * Math.asin(Math.cos(theta)) + dcOffset;
    case 'pulse': {
      const cycles = frequency * t + phaseRad / (2 * Math.PI);
      const frac = ((cycles % 1) + 1) % 1;
      return (frac < dutyCycle ? amplitude : 0) + dcOffset;
    }
  }
}

export function computeAliasFrequency(signalFreqHz: number, fs: number): number {
  if (fs <= 0) return 0;
  const k = Math.round(signalFreqHz / fs);
  return Math.abs(signalFreqHz - k * fs);
}

export function computeTheoreticalStats(params: SignalParams): {
  meanV: number;
  rmsV: number;
  powerW: number;
} {
  const { waveform, amplitude: A, dcOffset: C, dutyCycle: D } = params;
  switch (waveform) {
    case 'sinusoid': {
      const powerW = (A * A) / 2 + C * C;
      return { meanV: C, rmsV: Math.sqrt(powerW), powerW };
    }
    case 'square': {
      const powerW = A * A + C * C;
      return { meanV: C, rmsV: Math.sqrt(powerW), powerW };
    }
    case 'triangle': {
      const powerW = (A * A) / 3 + C * C;
      return { meanV: C, rmsV: Math.sqrt(powerW), powerW };
    }
    case 'pulse': {
      const meanV = A * D + C;
      const powerW = A * A * D + 2 * A * C * D + C * C;
      return { meanV, rmsV: Math.sqrt(Math.max(0, powerW)), powerW };
    }
  }
}

export function generateSignal(params: SignalParams): {
  signal: SampledSignal;
  spectrum: SpectrumResult;
} {
  const fs = Math.max(10, params.samplingRate);
  const duration = Math.max(0.001, params.duration);
  const sampleCount = Math.max(8, Math.round(fs * duration));
  const phaseRad = (params.phaseDeg * Math.PI) / 180;

  const t = new Float64Array(sampleCount);
  const x = new Float64Array(sampleCount);

  let sum = 0;
  let sumSq = 0;
  let peakMaxV = -Infinity;
  let peakMinV = Infinity;

  for (let n = 0; n < sampleCount; n++) {
    const tn = n / fs;
    const val = evaluateWaveform(
      params.waveform,
      params.amplitude,
      params.frequency,
      phaseRad,
      params.dcOffset,
      params.dutyCycle,
      tn
    );
    t[n] = tn;
    x[n] = val;
    sum += val;
    sumSq += val * val;
    if (val > peakMaxV) peakMaxV = val;
    if (val < peakMinV) peakMinV = val;
  }

  // Continuous-time reference curve (oversampled well above both f and fs)
  const contRate = Math.max(fs * 12, params.frequency * 40, 2000);
  const contCount = Math.min(4000, Math.max(300, Math.round(contRate * duration)));
  const tContinuous = new Float64Array(contCount);
  const xContinuous = new Float64Array(contCount);
  const endTime = (sampleCount - 1) / fs;

  for (let i = 0; i < contCount; i++) {
    const tc = contCount > 1 ? (i / (contCount - 1)) * endTime : 0;
    tContinuous[i] = tc;
    xContinuous[i] = evaluateWaveform(
      params.waveform,
      params.amplitude,
      params.frequency,
      phaseRad,
      params.dcOffset,
      params.dutyCycle,
      tc
    );
  }

  // Use 4x zero-padding (capped at 16384) for crisp DTFT spectral peak inspection
  const targetFft = Math.min(16384, Math.max(2048, sampleCount * 4));
  const spectrum = computeSpectrum(x, fs, params.windowType, targetFft);
  const peak = findDominantPeak(spectrum, 0, Infinity, true);

  const nyquistRateHz = 2 * params.frequency;
  const nyquistLimitHz = fs / 2;
  const isNyquistSatisfied = fs > nyquistRateHz;
  const aliasFrequencyHz = computeAliasFrequency(params.frequency, fs);

  const measuredMeanV = sum / sampleCount;
  const measuredPowerW = sumSq / sampleCount;
  const measuredRmsV = Math.sqrt(measuredPowerW);
  const theo = computeTheoreticalStats(params);

  return {
    signal: {
      t,
      x,
      tContinuous,
      xContinuous,
      metrics: {
        sampleCount,
        fftSize: spectrum.fftSize,
        frequencyResolutionHz: spectrum.df,
        nyquistRateHz,
        nyquistLimitHz,
        isNyquistSatisfied,
        aliasFrequencyHz,
        measuredPeakFreqHz: peak.frequencyHz,
        measuredPeakAmpV: peak.amplitudeV,
        theoreticalMeanV: theo.meanV,
        measuredMeanV,
        theoreticalRmsV: theo.rmsV,
        measuredRmsV,
        theoreticalPowerW: theo.powerW,
        measuredPowerW,
        peakMaxV,
        peakMinV,
      },
    },
    spectrum,
  };
}
