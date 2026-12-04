import { computeFFT, computeIFFT, computeSpectrum, findDominantPeak } from './fft';
import { evaluateWaveform } from './signals';
import type { AMMetrics, AMParams, AMSimulationResult } from './types';

function correlationAndRmse(
  reference: Float64Array,
  recovered: Float64Array,
  skipSamples = 0
): { rmse: number; correlation: number } {
  const start = Math.min(skipSamples, Math.floor(reference.length * 0.25));
  const count = reference.length - start;
  if (count <= 2) return { rmse: 0, correlation: 1 };

  let sumRef = 0;
  let sumRec = 0;
  let sumSqErr = 0;

  for (let i = start; i < reference.length; i++) {
    const r = reference[i];
    const y = recovered[i];
    sumRef += r;
    sumRec += y;
    const diff = y - r;
    sumSqErr += diff * diff;
  }

  const meanRef = sumRef / count;
  const meanRec = sumRec / count;

  let cov = 0;
  let varRef = 0;
  let varRec = 0;

  for (let i = start; i < reference.length; i++) {
    const dr = reference[i] - meanRef;
    const dy = recovered[i] - meanRec;
    cov += dr * dy;
    varRef += dr * dr;
    varRec += dy * dy;
  }

  const denom = Math.sqrt(varRef * varRec);
  const correlation = denom > 1e-12 ? cov / denom : 0;
  const rmse = Math.sqrt(sumSqErr / count);

  return { rmse, correlation };
}

/**
 * Zero-phase Blackman-windowed Sinc FIR low-pass filter with symmetric reflection
 * boundary padding. Eliminates 2*fc carrier harmonic products (>70 dB attenuation)
 * without introducing zero-padding edge transients.
 */
function lowPassFilterFIR(
  signal: Float64Array,
  fs: number,
  cutoffHz: number
): Float64Array {
  const N = signal.length;
  const normFc = Math.min(0.45, Math.max(0.001, cutoffHz / fs));
  // Choose odd tap count inversely proportional to transition bandwidth
  const halfOrder = Math.min(Math.max(32, Math.round(2.5 / normFc)), Math.max(32, Math.floor(N / 2)));
  const taps = 2 * halfOrder + 1;
  const kernel = new Float64Array(taps);

  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const m = i - halfOrder;
    const sinc = m === 0 ? 2 * normFc : Math.sin(2 * Math.PI * normFc * m) / (Math.PI * m);
    // Blackman window for > 70 dB stopband attenuation
    const w =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) +
      0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
    kernel[i] = sinc * w;
    sum += kernel[i];
  }
  for (let i = 0; i < taps; i++) {
    kernel[i] /= sum;
  }

  const out = new Float64Array(N);
  const reflectIdx = (idx: number): number => {
    if (N <= 1) return 0;
    let i = idx;
    while (i < 0 || i >= N) {
      if (i < 0) i = -i;
      if (i >= N) i = 2 * (N - 1) - i;
    }
    return i;
  };

  for (let n = 0; n < N; n++) {
    let acc = 0;
    for (let k = -halfOrder; k <= halfOrder; k++) {
      acc += signal[reflectIdx(n - k)] * kernel[k + halfOrder];
    }
    out[n] = acc;
  }
  return out;
}

export function simulateAM(params: AMParams): AMSimulationResult {
  const fs = Math.max(200, params.samplingRate);
  const duration = Math.max(0.005, params.duration);
  const N = Math.max(32, Math.round(fs * duration));

  const Am = Math.max(0.01, params.messageAmplitude);
  const fm = Math.max(1, params.messageFrequency);
  const Ac = Math.max(0.1, params.carrierAmplitude);
  const fc = Math.max(2, params.carrierFrequency);
  const mu = params.linkModulationIndex ? Am / Ac : Math.max(0, params.modulationIndex);

  const t = new Float64Array(N);
  const message = new Float64Array(N);
  const normalizedMessage = new Float64Array(N);
  const carrier = new Float64Array(N);
  const modulated = new Float64Array(N);
  const idealEnvelopeUpper = new Float64Array(N);
  const idealEnvelopeLower = new Float64Array(N);

  let sumModSq = 0;

  for (let n = 0; n < N; n++) {
    const tn = n / fs;
    t[n] = tn;

    const mVal = evaluateWaveform(params.messageWaveform, Am, fm, 0, 0, 0.5, tn);
    const mnVal = mVal / Am;
    const cVal = Ac * Math.cos(2 * Math.PI * fc * tn);
    const envSigned = Ac * (1 + mu * mnVal);
    const sVal = envSigned * Math.cos(2 * Math.PI * fc * tn);

    message[n] = mVal;
    normalizedMessage[n] = mnVal;
    carrier[n] = cVal;
    modulated[n] = sVal;
    idealEnvelopeUpper[n] = Math.abs(envSigned);
    idealEnvelopeLower[n] = -Math.abs(envSigned);
    sumModSq += sVal * sVal;
  }

  // 1. Numerical Diode + RC Envelope Detector
  const tauSec = Math.max(1e-5, params.envelopeTauMs / 1000);
  const dt = 1 / fs;
  const decayFactor = Math.exp(-dt / tauSec);
  const diodeEnvelopeRaw = new Float64Array(N);

  diodeEnvelopeRaw[0] = Math.max(0, modulated[0]);
  for (let n = 1; n < N; n++) {
    const vRect = Math.max(0, modulated[n]);
    if (vRect >= diodeEnvelopeRaw[n - 1]) {
      diodeEnvelopeRaw[n] = vRect;
    } else {
      diodeEnvelopeRaw[n] = diodeEnvelopeRaw[n - 1] * decayFactor;
    }
  }

  // Remove DC carrier component (AC coupling capacitor)
  let envMean = 0;
  for (let n = 0; n < N; n++) envMean += diodeEnvelopeRaw[n];
  envMean /= N;

  const demodEnvelope = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    demodEnvelope[n] = diodeEnvelopeRaw[n] - envMean;
  }

  // 2. Numerical Coherent (Synchronous) Detector
  // Compute mixer + Blackman-Sinc FIR LPF with steady-state pre/post RF samples
  // so the oscilloscope capture window [0, duration] has zero boundary edge transient.
  const loPhaseRad = (params.loPhaseErrorDeg * Math.PI) / 180;
  const loFreq = fc + params.loFreqOffsetHz;
  const cutoffHz = Math.min(fc * 0.75, Math.max(fm * 5, fm + 0.35 * fc));
  const normFc = Math.min(0.45, Math.max(0.001, cutoffHz / fs));
  const pad = Math.min(Math.max(48, Math.round(2.5 / normFc)), 512);

  const mixerExtended = new Float64Array(N + 2 * pad);
  for (let i = 0; i < mixerExtended.length; i++) {
    const tn = (i - pad) / fs;
    const mVal = evaluateWaveform(params.messageWaveform, Am, fm, 0, 0, 0.5, tn);
    const mnVal = mVal / Am;
    const sVal = Ac * (1 + mu * mnVal) * Math.cos(2 * Math.PI * fc * tn);
    const lo = 2 * Math.cos(2 * Math.PI * loFreq * tn + loPhaseRad);
    mixerExtended[i] = sVal * lo;
  }

  const lpfExtended = lowPassFilterFIR(mixerExtended, fs, cutoffHz);
  const lpfOut = lpfExtended.slice(pad, pad + N);

  let cohMean = 0;
  for (let n = 0; n < N; n++) cohMean += lpfOut[n];
  cohMean /= N;

  const demodCoherent = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    demodCoherent[n] = lpfOut[n] - cohMean;
  }

  // Spectra (4x zero-padded up to 16384 for accurate peak amplitudes and bandwidth)
  const targetFft = Math.min(16384, Math.max(2048, N * 4));
  const spectrumMessage = computeSpectrum(message, fs, params.windowType, targetFft);
  const spectrumModulated = computeSpectrum(modulated, fs, params.windowType, targetFft);
  const spectrumEnvelope = computeSpectrum(demodEnvelope, fs, params.windowType, targetFft);
  const spectrumCoherent = computeSpectrum(demodCoherent, fs, params.windowType, targetFft);

  // Measure sidebands and carrier in FFT spectrum
  const searchHalfBand = Math.max(spectrumModulated.df * 3, fm * 0.35);
  const carrierPeak = findDominantPeak(
    spectrumModulated,
    Math.max(0, fc - searchHalfBand),
    fc + searchHalfBand,
    false
  );
  const usbPeak = findDominantPeak(
    spectrumModulated,
    Math.max(0, fc + fm - searchHalfBand),
    fc + fm + searchHalfBand,
    false
  );
  const lsbPeak = findDominantPeak(
    spectrumModulated,
    Math.max(0, fc - fm - searchHalfBand),
    fc - fm + searchHalfBand,
    false
  );

  // Measure occupied bandwidth where sidebands exceed 2% of carrier amplitude (or 1% of peak)
  const ampThresh = Math.max(carrierPeak.amplitudeV, usbPeak.amplitudeV, 1e-4) * 0.02;
  let minSigFreq = fc;
  let maxSigFreq = fc;
  for (let k = 1; k < spectrumModulated.freqsSingle.length; k++) {
    if (spectrumModulated.ampSingle[k] >= ampThresh) {
      const f = spectrumModulated.freqsSingle[k];
      if (f < minSigFreq) minSigFreq = f;
      if (f > maxSigFreq) maxSigFreq = f;
    }
  }
  const measuredBandwidthHz = Math.max(0, maxSigFreq - minSigFreq);

  // Reference message scaled to Ac * mu (equals Am when linked) for distortion comparison
  const expectedMessage = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    expectedMessage[n] = Ac * mu * normalizedMessage[n];
  }

  const skipTransient = Math.round(fs / fm); // skip 1st message cycle edge if any
  const envStats = correlationAndRmse(expectedMessage, demodEnvelope, Math.min(skipTransient, Math.floor(N * 0.1)));
  const cohStats = correlationAndRmse(expectedMessage, demodCoherent, Math.min(skipTransient, Math.floor(N * 0.1)));

  // Power metrics (exact formulas for sinusoid, or message power factor for non-sinusoid)
  let meanMnSq = 0;
  for (let n = 0; n < N; n++) {
    meanMnSq += normalizedMessage[n] * normalizedMessage[n];
  }
  meanMnSq /= N;

  const carrierPowerW = (Ac * Ac) / 2;
  const sidebandPowerFactor = params.messageWaveform === 'sinusoid' ? 0.5 : meanMnSq;
  const sidebandPowerW = carrierPowerW * mu * mu * sidebandPowerFactor;
  const theoreticalTotalPowerW = carrierPowerW + sidebandPowerW;
  const measuredTotalPowerW = sumModSq / N;
  const powerEfficiencyPct =
    theoreticalTotalPowerW > 0 ? (sidebandPowerW / theoreticalTotalPowerW) * 100 : 0;

  let modulationRegime: AMMetrics['modulationRegime'] = 'Under-modulated';
  if (Math.abs(mu - 1) < 0.03) {
    modulationRegime = 'Critical (100%)';
  } else if (mu > 1.03) {
    modulationRegime = 'Over-modulated';
  }

  const recommendedTauMs = 1000 / Math.sqrt(fc * fm);
  const nyquistCarrierValid = fs > 2 * (fc + fm);

  const metrics: AMMetrics = {
    modulationRegime,
    theoreticalBandwidthHz: 2 * fm,
    measuredBandwidthHz,
    carrierPowerW,
    sidebandPowerW,
    theoreticalTotalPowerW,
    measuredTotalPowerW,
    powerEfficiencyPct,
    measuredUpperSidebandV: usbPeak.amplitudeV,
    measuredLowerSidebandV: lsbPeak.amplitudeV,
    measuredCarrierPeakV: carrierPeak.amplitudeV,
    theoreticalSidebandV: (Ac * mu) / 2,
    envelopeRmseV: envStats.rmse,
    envelopeCorrelation: envStats.correlation,
    coherentRmseV: cohStats.rmse,
    coherentCorrelation: cohStats.correlation,
    recommendedTauMs,
    nyquistCarrierValid,
  };

  return {
    t,
    message,
    normalizedMessage,
    carrier,
    modulated,
    idealEnvelopeUpper,
    idealEnvelopeLower,
    diodeEnvelopeRaw,
    demodEnvelope,
    demodCoherent,
    spectrumMessage,
    spectrumModulated,
    spectrumEnvelope,
    spectrumCoherent,
    metrics,
  };
}
