import { fftInPlace, nextPowerOfTwo } from './fft';

/**
 * Computes the discrete Hilbert transform H{x} using the frequency-domain
 * analytic signal method:
 *   Z[k] = X[k] * H_analytic[k]
 * where H_analytic[k] = 1 for k=0 and k=N/2, 2 for 0 < k < N/2, and 0 for N/2 < k < N.
 * The imaginary part of IFFT(Z) is the exact mathematical Hilbert transform x_hat[n].
 */
export function computeHilbertTransform(samples: Float64Array): Float64Array {
  const L = samples.length;
  if (L === 0) return new Float64Array(0);

  const N = nextPowerOfTwo(L);
  const re = new Float64Array(N);
  const im = new Float64Array(N);

  for (let i = 0; i < L; i++) {
    re[i] = samples[i];
  }

  fftInPlace(re, im, false);

  const halfN = N >> 1;
  // DC (k=0) and Nyquist (k=N/2) multiplied by 1 -> unchanged
  // Positive frequencies (1 <= k < N/2) multiplied by 2
  for (let k = 1; k < halfN; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  // Negative frequencies (N/2 < k < N) zeroed
  for (let k = halfN + 1; k < N; k++) {
    re[k] = 0;
    im[k] = 0;
  }

  fftInPlace(re, im, true);
  return im.slice(0, L);
}
