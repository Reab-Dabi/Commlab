export interface ChannelResult {
  received: Float64Array;
  noise: Float64Array;
  transmittedPowerW: number;
  attenuatedSignalPowerW: number;
  noisePowerW: number;
  measuredSnrDb: number;
}

/**
 * Deterministic PRNG (Mulberry32) so tests and sliders stay reproducible
 * when seed is specified, or random when seed is omitted.
 */
function createRng(seed?: number): () => number {
  if (seed === undefined) {
    return () => Math.random();
  }
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates zero-mean AWGN and applies channel attenuation g:
 *   r(t) = g * s(t) + n(t)
 * Noise variance is calibrated to achieve target SNR(dB) = 10*log10(P_rx_sig / P_noise).
 */
export function applyAWGNChannel(
  transmitted: Float64Array,
  gain: number,
  targetSnrDb: number,
  seed?: number
): ChannelResult {
  const N = transmitted.length;
  const g = Math.max(0.01, gain);
  const rand = createRng(seed);

  let sumTxSq = 0;
  for (let i = 0; i < N; i++) {
    sumTxSq += transmitted[i] * transmitted[i];
  }
  const transmittedPowerW = N > 0 ? sumTxSq / N : 0;
  const attenuatedSignalPowerW = g * g * transmittedPowerW;

  const targetLinearSnr = Math.pow(10, targetSnrDb / 10);
  const targetNoiseVar =
    targetLinearSnr > 0 ? attenuatedSignalPowerW / targetLinearSnr : 0;
  const sigma = Math.sqrt(Math.max(0, targetNoiseVar));

  const received = new Float64Array(N);
  const noise = new Float64Array(N);

  let sumNoiseSq = 0;
  for (let i = 0; i < N; i += 2) {
    // Box-Muller transform for independent standard normal variables
    const u1 = Math.max(1e-12, rand());
    const u2 = rand();
    const mag = sigma * Math.sqrt(-2 * Math.log(u1));
    const z0 = mag * Math.cos(2 * Math.PI * u2);
    const z1 = mag * Math.sin(2 * Math.PI * u2);

    noise[i] = z0;
    received[i] = g * transmitted[i] + z0;
    sumNoiseSq += z0 * z0;

    if (i + 1 < N) {
      noise[i + 1] = z1;
      received[i + 1] = g * transmitted[i + 1] + z1;
      sumNoiseSq += z1 * z1;
    }
  }

  const noisePowerW = N > 0 ? sumNoiseSq / N : 0;
  const measuredSnrDb =
    noisePowerW > 1e-18 && attenuatedSignalPowerW > 0
      ? 10 * Math.log10(attenuatedSignalPowerW / noisePowerW)
      : Infinity;

  return {
    received,
    noise,
    transmittedPowerW,
    attenuatedSignalPowerW,
    noisePowerW,
    measuredSnrDb,
  };
}
