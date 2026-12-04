import type { SpectrumResult, WindowType } from './types';

export function nextPowerOfTwo(n: number): number {
  if (n <= 1) return 1;
  let p = 1;
  while (p < n) {
    p <<= 1;
  }
  return p;
}

/**
 * In-place iterative Radix-2 Cooley-Tukey FFT.
 * Computes X[k] = sum_{n=0}^{N-1} x[n] * exp(-j * 2 * pi * k * n / N)
 * When inverse=true, computes (1/N) * sum_{k=0}^{N-1} X[k] * exp(+j * 2 * pi * k * n / N).
 */
export function fftInPlace(
  re: Float64Array,
  im: Float64Array,
  inverse = false
): void {
  const n = re.length;
  if (n !== im.length) {
    throw new Error('Real and imaginary arrays must have identical length.');
  }
  if (n <= 1) return;
  if ((n & (n - 1)) !== 0) {
    throw new Error(`FFT length must be a power of 2, received ${n}.`);
  }

  // Bit-reversal permutation
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tmpRe = re[i];
      re[i] = re[j];
      re[j] = tmpRe;

      const tmpIm = im[i];
      im[i] = im[j];
      im[j] = tmpIm;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < halfLen; k++) {
        const evenIdx = i + k;
        const oddIdx = evenIdx + halfLen;

        const oddRe = re[oddIdx] * wRe - im[oddIdx] * wIm;
        const oddIm = re[oddIdx] * wIm + im[oddIdx] * wRe;

        re[oddIdx] = re[evenIdx] - oddRe;
        im[oddIdx] = im[evenIdx] - oddIm;
        re[evenIdx] += oddRe;
        im[evenIdx] += oddIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

export function computeFFT(
  samples: Float64Array,
  windowType: WindowType = 'rectangular',
  minFftSize = 0
): {
  re: Float64Array;
  im: Float64Array;
  fftSize: number;
  windowSum: number;
} {
  const L = samples.length;
  const fftSize = Math.max(nextPowerOfTwo(L), nextPowerOfTwo(minFftSize));
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  let windowSum = 0;
  for (let n = 0; n < L; n++) {
    let w = 1;
    if (windowType === 'hann' && L > 1) {
      w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (L - 1)));
    }
    re[n] = samples[n] * w;
    windowSum += w;
  }

  if (windowSum === 0) windowSum = 1;
  fftInPlace(re, im, false);
  return { re, im, fftSize, windowSum };
}

export function computeIFFT(
  reInput: Float64Array,
  imInput: Float64Array,
  originalLength?: number
): Float64Array {
  const n = reInput.length;
  const re = new Float64Array(reInput);
  const im = new Float64Array(imInput);
  fftInPlace(re, im, true);
  const outLen = originalLength ? Math.min(originalLength, n) : n;
  return re.slice(0, outLen);
}

/**
 * Computes single-sided and double-sided normalized amplitude spectra.
 * Normalization uses windowSum (coherent gain of the active L samples) so
 * sinusoidal peak amplitude A appears directly as A Volts in the single-sided
 * spectrum and A/2 Volts at +f0 and -f0 in the double-sided spectrum.
 */
export function computeSpectrum(
  samples: Float64Array,
  fs: number,
  windowType: WindowType = 'rectangular',
  minFftSize = 0
): SpectrumResult {
  const L = samples.length;
  const { re, im, fftSize, windowSum } = computeFFT(samples, windowType, minFftSize);
  const df = fs / fftSize;
  const halfN = fftSize >> 1;
  const singleLen = halfN + 1;

  const freqsSingle = new Float64Array(singleLen);
  const ampSingle = new Float64Array(singleLen);
  const dbSingle = new Float64Array(singleLen);
  const phaseSingleDeg = new Float64Array(singleLen);

  for (let k = 0; k < singleLen; k++) {
    freqsSingle[k] = k * df;
    const mag = Math.hypot(re[k], im[k]);
    const scale = k === 0 || k === halfN ? 1 / windowSum : 2 / windowSum;
    const amp = mag * scale;
    ampSingle[k] = amp;
    dbSingle[k] = 20 * Math.log10(Math.max(amp, 1e-12));
    phaseSingleDeg[k] = amp > 1e-6 ? (Math.atan2(im[k], re[k]) * 180) / Math.PI : 0;
  }

  // Double-sided fftshift: bins [halfN .. fftSize-1, 0 .. halfN-1]
  const freqsDouble = new Float64Array(fftSize);
  const ampDouble = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    const k = (i + halfN) % fftSize;
    const signedIdx = i - halfN;
    freqsDouble[i] = signedIdx * df;
    ampDouble[i] = Math.hypot(re[k], im[k]) / windowSum;
  }

  return {
    fftSize,
    sampleCount: L,
    fs,
    df,
    freqsSingle,
    ampSingle,
    dbSingle,
    phaseSingleDeg,
    freqsDouble,
    ampDouble,
    re,
    im,
  };
}

/**
 * Finds the dominant non-DC peak frequency and amplitude in a single-sided spectrum,
 * using parabolic interpolation around the peak bin for sub-bin accuracy when possible.
 */
export function findDominantPeak(
  spectrum: SpectrumResult,
  minFreqHz = 0,
  maxFreqHz = Infinity,
  excludeDc = true
): { frequencyHz: number; amplitudeV: number; binIndex: number } {
  const { freqsSingle, ampSingle, df } = spectrum;
  const startBin = excludeDc ? 1 : 0;
  let bestBin = startBin;
  let bestAmp = -1;

  for (let k = startBin; k < freqsSingle.length; k++) {
    const f = freqsSingle[k];
    if (f < minFreqHz || f > maxFreqHz) continue;
    if (ampSingle[k] > bestAmp) {
      bestAmp = ampSingle[k];
      bestBin = k;
    }
  }

  if (bestAmp < 0) {
    return { frequencyHz: 0, amplitudeV: 0, binIndex: 0 };
  }

  // Parabolic interpolation on magnitude bins for sub-bin frequency & amplitude estimate
  let interpFreq = freqsSingle[bestBin];
  let interpAmp = bestAmp;
  if (bestBin > 1 && bestBin < ampSingle.length - 1) {
    const alpha = ampSingle[bestBin - 1];
    const beta = ampSingle[bestBin];
    const gamma = ampSingle[bestBin + 1];
    const denom = alpha - 2 * beta + gamma;
    if (Math.abs(denom) > 1e-12) {
      const p = (0.5 * (alpha - gamma)) / denom;
      if (Math.abs(p) <= 0.5) {
        interpFreq = (bestBin + p) * df;
        interpAmp = Math.max(beta, beta - 0.25 * (alpha - gamma) * p);
      }
    }
  }

  return {
    frequencyHz: interpFreq,
    amplitudeV: interpAmp,
    binIndex: bestBin,
  };
}
