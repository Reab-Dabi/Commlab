import { fftInPlace, nextPowerOfTwo } from './fft';

export type CTSignalType =
  | 'sine'
  | 'cosine'
  | 'exponential'
  | 'step'
  | 'impulse'
  | 'rect'
  | 'ramp'
  | 'square'
  | 'triangle'
  | 'sawtooth'
  | 'composite';

export type CTComponentType =
  | 'sine'
  | 'cosine'
  | 'square'
  | 'triangle'
  | 'sawtooth'
  | 'exponential'
  | 'step';

export interface CTCompositeComponent {
  enabled: boolean;
  type: CTComponentType;
  amplitude: number;
  frequencyHz: number;
  phaseDeg: number;
  timeShiftSec: number;
  expRate: number;
}

export interface CTSignalParams {
  signalType: CTSignalType;
  amplitude: number; // A (V)
  frequencyHz: number; // f (Hz)
  phaseDeg: number; // phi (degrees)
  timeShiftSec: number; // t0 (seconds)
  dcOffset: number; // C (V)
  expRate: number; // a (s^-1): negative = decaying, positive = growing
  causalExponential: boolean; // multiply exponential by u(t - t0) vs symmetric exp(-|a||t-t0|)
  durationSec: number; // Total observation window T (s), plotted over [-T/2, +T/2]
  impulseWidthSec: number; // Finite numerical approximation width epsilon for delta(t - t0)
  pulseWidthSec: number; // Duration tau (s) for rectangular pulse rect((t - t0)/tau)
  // Composite components (x1 + x2 + x3)
  comp1: CTCompositeComponent;
  comp2: CTCompositeComponent;
  comp3: CTCompositeComponent;
  // Transform view controls
  maxFreqHz: number; // Frequency display span [-fmax, +fmax]
}

export interface CTSignalData {
  t: number[];
  x: number[];
  equationText: string;
  energyEstimate: number;
  meanValue: number;
  peakMax: number;
  peakMin: number;
}

export interface CTFourierResult {
  f: number[];
  magnitude: number[];
  phaseDeg: number[];
  real: number[];
  imag: number[];
  dominantFrequencies: { frequencyHz: number; magnitude: number }[];
  theoreticalSummary: string;
}

export interface CTHilbertResult {
  t: number[];
  x: number[];
  hilbert: number[];
  analyticReal: number[];
  analyticImag: number[];
  instantaneousAmplitude: number[];
  instantaneousPhaseDeg: number[];
  instantaneousFreqHz: number[];
  measuredPhaseShiftDeg: number | null;
  theoreticalRelationship: string;
}

function unitStep(u: number): number {
  if (u > 1e-12) return 1;
  if (u < -1e-12) return 0;
  return 0.5;
}

export function evaluateCompositeComponent(
  comp: CTCompositeComponent,
  t: number
): number {
  if (!comp.enabled) return 0;
  const tau = t - comp.timeShiftSec;
  const phiRad = (comp.phaseDeg * Math.PI) / 180;
  const theta = 2 * Math.PI * comp.frequencyHz * tau + phiRad;

  switch (comp.type) {
    case 'sine':
      return comp.amplitude * Math.sin(theta);
    case 'cosine':
      return comp.amplitude * Math.cos(theta);
    case 'square':
      return comp.amplitude * (Math.sin(theta) >= 0 ? 1 : -1);
    case 'triangle':
      return comp.amplitude * (2 / Math.PI) * Math.asin(Math.sin(theta));
    case 'sawtooth': {
      const cycles = comp.frequencyHz * tau + comp.phaseDeg / 360;
      const frac = ((cycles % 1) + 1) % 1;
      return comp.amplitude * (2 * frac - 1);
    }
    case 'exponential':
      return tau >= 0 ? comp.amplitude * Math.exp(comp.expRate * tau) : 0;
    case 'step':
      return comp.amplitude * unitStep(tau);
  }
}

export function evaluateCTSignal(params: CTSignalParams, t: number): number {
  const tau = t - params.timeShiftSec;
  const phiRad = (params.phaseDeg * Math.PI) / 180;
  const theta = 2 * Math.PI * params.frequencyHz * tau + phiRad;
  const A = params.amplitude;
  const C = params.dcOffset;

  switch (params.signalType) {
    case 'sine':
      return A * Math.sin(theta) + C;
    case 'cosine':
      return A * Math.cos(theta) + C;
    case 'exponential': {
      if (params.causalExponential) {
        return (tau >= 0 ? A * Math.exp(params.expRate * tau) : 0) + C;
      }
      // Symmetric two-sided exponential decay/growth around t0
      return A * Math.exp(-Math.abs(params.expRate) * Math.abs(tau)) + C;
    }
    case 'step':
      return A * unitStep(tau) + C;
    case 'impulse': {
      // Smooth unit-area Gaussian approximation of Dirac delta(t - t0)
      const eps = Math.max(0.004, params.impulseWidthSec);
      const norm = 1 / (eps * Math.sqrt(Math.PI));
      return A * norm * Math.exp(-(tau * tau) / (eps * eps)) + C;
    }
    case 'rect': {
      const halfW = Math.max(0.01, params.pulseWidthSec) / 2;
      const d = Math.abs(tau);
      if (d < halfW - 1e-12) return A + C;
      if (Math.abs(d - halfW) <= 1e-12) return 0.5 * A + C;
      return C;
    }
    case 'ramp':
      return (tau > 0 ? A * tau : 0) + C;
    case 'square':
      return A * (Math.sin(theta) >= 0 ? 1 : -1) + C;
    case 'triangle':
      return A * (2 / Math.PI) * Math.asin(Math.sin(theta)) + C;
    case 'sawtooth': {
      const cycles = params.frequencyHz * tau + params.phaseDeg / 360;
      const frac = ((cycles % 1) + 1) % 1;
      return A * (2 * frac - 1) + C;
    }
    case 'composite':
      return (
        evaluateCompositeComponent(params.comp1, t) +
        evaluateCompositeComponent(params.comp2, t) +
        evaluateCompositeComponent(params.comp3, t) +
        C
      );
  }
}

export function formatCTEquation(params: CTSignalParams): string {
  const A = params.amplitude.toFixed(2);
  const f = params.frequencyHz.toFixed(2);
  const phi = params.phaseDeg.toFixed(0);
  const t0 = params.timeShiftSec;
  const tTerm =
    Math.abs(t0) < 1e-4
      ? 't'
      : t0 > 0
        ? `(t − ${t0.toFixed(2)})`
        : `(t + ${Math.abs(t0).toFixed(2)})`;
  const dcTerm =
    Math.abs(params.dcOffset) < 1e-4
      ? ''
      : params.dcOffset > 0
        ? ` + ${params.dcOffset.toFixed(2)}`
        : ` − ${Math.abs(params.dcOffset).toFixed(2)}`;
  const phaseTerm =
    Math.abs(params.phaseDeg) < 1e-4
      ? ''
      : params.phaseDeg > 0
        ? ` + ${phi}°`
        : ` − ${Math.abs(params.phaseDeg).toFixed(0)}°`;

  switch (params.signalType) {
    case 'sine':
      return `x(t) = ${A} sin(2π·${f}·${tTerm}${phaseTerm})${dcTerm}`;
    case 'cosine':
      return `x(t) = ${A} cos(2π·${f}·${tTerm}${phaseTerm})${dcTerm}`;
    case 'exponential':
      if (params.causalExponential) {
        return `x(t) = ${A} e^(${params.expRate.toFixed(2)}·${tTerm}) u${tTerm === 't' ? '(t)' : tTerm}${dcTerm}`;
      }
      return `x(t) = ${A} e^(−${Math.abs(params.expRate).toFixed(2)}|${tTerm.replace(/[()]/g, '')}|)${dcTerm}`;
    case 'step':
      return `x(t) = ${A} u${tTerm === 't' ? '(t)' : tTerm}${dcTerm}`;
    case 'impulse':
      return `x(t) = ${A} δ${tTerm === 't' ? '(t)' : tTerm}${dcTerm}   [numerical ε = ${params.impulseWidthSec.toFixed(3)} s]`;
    case 'rect':
      return `x(t) = ${A} rect(${tTerm} / ${params.pulseWidthSec.toFixed(2)})${dcTerm}`;
    case 'ramp':
      return `x(t) = ${A}·${tTerm}·u${tTerm === 't' ? '(t)' : tTerm}${dcTerm}`;
    case 'square':
      return `x(t) = ${A} sgn(sin(2π·${f}·${tTerm}${phaseTerm}))${dcTerm}`;
    case 'triangle':
      return `x(t) = (2·${A}/π) arcsin(sin(2π·${f}·${tTerm}${phaseTerm}))${dcTerm}`;
    case 'sawtooth':
      return `x(t) = ${A} sawtooth(2π·${f}·${tTerm}${phaseTerm})${dcTerm}`;
    case 'composite': {
      const parts: string[] = [];
      const formatComp = (c: CTCompositeComponent) => {
        if (!c.enabled) return;
        const cT =
          Math.abs(c.timeShiftSec) < 1e-4
            ? 't'
            : `(t − ${c.timeShiftSec.toFixed(2)})`;
        const cPhi =
          Math.abs(c.phaseDeg) < 1e-4
            ? ''
            : c.phaseDeg > 0
              ? ` + ${c.phaseDeg.toFixed(0)}°`
              : ` − ${Math.abs(c.phaseDeg).toFixed(0)}°`;
        if (c.type === 'sine' || c.type === 'cosine') {
          const fn = c.type === 'sine' ? 'sin' : 'cos';
          parts.push(`${c.amplitude.toFixed(2)} ${fn}(2π·${c.frequencyHz.toFixed(1)}·${cT}${cPhi})`);
        } else if (c.type === 'exponential') {
          parts.push(`${c.amplitude.toFixed(2)} e^(${c.expRate.toFixed(1)}·${cT})u(${cT})`);
        } else if (c.type === 'step') {
          parts.push(`${c.amplitude.toFixed(2)} u(${cT})`);
        } else {
          parts.push(`${c.amplitude.toFixed(2)} ${c.type}(2π·${c.frequencyHz.toFixed(1)}·${cT})`);
        }
      };
      formatComp(params.comp1);
      formatComp(params.comp2);
      formatComp(params.comp3);
      return `x(t) = ${parts.length > 0 ? parts.join(' + ') : '0.00'}${dcTerm}`;
    }
  }
}

export function generateCTSignal(params: CTSignalParams, numPoints = 1001): CTSignalData {
  const T = Math.max(0.2, params.durationSec);
  const tStart = -T / 2;
  const dt = T / (numPoints - 1);

  const t: number[] = new Array(numPoints);
  const x: number[] = new Array(numPoints);

  let energySum = 0;
  let meanSum = 0;
  let peakMax = -Infinity;
  let peakMin = Infinity;

  for (let i = 0; i < numPoints; i++) {
    const ti = tStart + i * dt;
    const xi = evaluateCTSignal(params, ti);
    t[i] = ti;
    x[i] = xi;
    const weight = i === 0 || i === numPoints - 1 ? 0.5 : 1;
    energySum += weight * xi * xi * dt;
    meanSum += xi;
    if (xi > peakMax) peakMax = xi;
    if (xi < peakMin) peakMin = xi;
  }

  return {
    t,
    x,
    equationText: formatCTEquation(params),
    energyEstimate: energySum,
    meanValue: meanSum / numPoints,
    peakMax,
    peakMin,
  };
}

/**
 * Computes the Continuous-Time Fourier Transform over [-T/2, T/2] via direct
 * composite trapezoidal numerical integration:
 *   X(f) = integral_{-T/2}^{+T/2} x(t) * exp(-j * 2 * pi * f * t) dt
 */
export function computeContinuousFourierTransform(
  params: CTSignalParams,
  numTimePoints = 1001,
  numFreqPoints = 401
): CTFourierResult {
  const T = Math.max(0.2, params.durationSec);
  const tStart = -T / 2;
  const dt = T / (numTimePoints - 1);

  const tVals = new Float64Array(numTimePoints);
  const xWeighted = new Float64Array(numTimePoints);
  for (let i = 0; i < numTimePoints; i++) {
    const ti = tStart + i * dt;
    tVals[i] = ti;
    const w = i === 0 || i === numTimePoints - 1 ? 0.5 * dt : dt;
    xWeighted[i] = evaluateCTSignal(params, ti) * w;
  }

  const fMax = Math.max(2, params.maxFreqHz);
  const f: number[] = new Array(numFreqPoints);
  const real: number[] = new Array(numFreqPoints);
  const imag: number[] = new Array(numFreqPoints);
  const magnitude: number[] = new Array(numFreqPoints);
  const phaseDeg: number[] = new Array(numFreqPoints);

  let maxMag = 0;
  for (let k = 0; k < numFreqPoints; k++) {
    const fk = -fMax + (2 * fMax * k) / (numFreqPoints - 1);
    f[k] = fk;
    const twoPiF = 2 * Math.PI * fk;

    let reAcc = 0;
    let imAcc = 0;
    for (let i = 0; i < numTimePoints; i++) {
      const xw = xWeighted[i];
      if (xw === 0) continue;
      const angle = twoPiF * tVals[i];
      reAcc += xw * Math.cos(angle);
      imAcc -= xw * Math.sin(angle);
    }

    real[k] = reAcc;
    imag[k] = imAcc;
    const mag = Math.hypot(reAcc, imAcc);
    magnitude[k] = mag;
    if (mag > maxMag) maxMag = mag;
  }

  // Compute clean phase in degrees, suppressing atan2 numerical jitter where |X(f)| ≈ 0
  const phaseThreshold = Math.max(1e-7, maxMag * 0.015);
  for (let k = 0; k < numFreqPoints; k++) {
    if (magnitude[k] >= phaseThreshold) {
      const reClean = Math.abs(real[k]) < 1e-10 ? 0 : real[k];
      const imClean = Math.abs(imag[k]) < 1e-10 ? 0 : imag[k];
      phaseDeg[k] = (Math.atan2(imClean, reClean) * 180) / Math.PI;
    } else {
      phaseDeg[k] = 0;
    }
  }

  // Find dominant local peaks in [-fMax, +fMax]
  const peaks: { frequencyHz: number; magnitude: number }[] = [];
  for (let k = 1; k < numFreqPoints - 1; k++) {
    if (
      magnitude[k] >= magnitude[k - 1] &&
      magnitude[k] >= magnitude[k + 1] &&
      magnitude[k] > maxMag * 0.08
    ) {
      peaks.push({ frequencyHz: f[k], magnitude: magnitude[k] });
    }
  }
  // Check DC boundary or edges if needed
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  const dominantFrequencies = peaks.slice(0, 6);

  let theoreticalSummary = '';
  switch (params.signalType) {
    case 'cosine':
      theoreticalSummary = `Infinite-duration cos(2πf₀t) transforms to impulses (A/2)[δ(f−f₀) + δ(f+f₀)]. Over finite window T, each impulse broadens into a sinc lobe of peak A·T/2 = ${(
        (params.amplitude * T) /
        2
      ).toFixed(2)} V·s at f = ±${params.frequencyHz.toFixed(1)} Hz.`;
      break;
    case 'sine':
      theoreticalSummary = `Infinite-duration sin(2πf₀t) transforms to purely imaginary odd-symmetric impulses (A/2j)[δ(f−f₀) − δ(f+f₀)] with ±90° phase at ±f₀ (for t₀ = 0, φ = 0).`;
      break;
    case 'exponential':
      if (params.causalExponential && params.expRate < 0) {
        const a = Math.abs(params.expRate);
        theoreticalSummary = `Causal decaying exponential A·e^(−at)u(t) has exact CTFT X(f) = A / (a + j2πf), giving DC peak A/a = ${(
          params.amplitude / a
        ).toFixed(2)} V·s and phase −arctan(2πf/a).`;
      } else if (!params.causalExponential) {
        const a = Math.abs(params.expRate);
        theoreticalSummary = `Two-sided exponential A·e^(−a|t|) has purely real CTFT X(f) = 2Aa / (a² + (2πf)²) with DC peak 2A/a = ${(
          (2 * params.amplitude) /
          Math.max(0.01, a)
        ).toFixed(2)} V·s.`;
      } else {
        theoreticalSummary = `An unbounded growing exponential (a > 0) does not converge over (−∞, ∞); the plot shows the finite-window transform over [−T/2, T/2].`;
      }
      break;
    case 'impulse':
      theoreticalSummary = `Ideal impulse A·δ(t − t₀) has CTFT X(f) = A·e^(−j2πft₀): constant flat magnitude |X(f)| = ${Math.abs(
        params.amplitude
      ).toFixed(2)} and linear phase −2πft₀. Notice the finite Gaussian width ε causes gentle high-frequency roll-off.`;
      break;
    case 'rect': {
      const tau = Math.max(0.01, params.pulseWidthSec);
      theoreticalSummary = `Rectangular pulse A·rect((t − t₀)/τ) of width τ = ${tau.toFixed(
        2
      )} s transforms to X(f) = A·τ·sinc(fτ)·e^(−j2πft₀), with DC peak ${(
        params.amplitude * tau
      ).toFixed(3)} V·s and spectral nulls at ±${(1 / tau).toFixed(1)}, ±${(2 / tau).toFixed(
        1
      )} Hz, …`;
      break;
    }
    case 'square':
      theoreticalSummary = `Square wave has odd-harmonic spectral components at ±f₀, ±3f₀, ±5f₀, … with amplitudes decaying inversely with harmonic order (1/n).`;
      break;
    case 'triangle':
      theoreticalSummary = `Triangular wave has odd-harmonic spectral components at ±f₀, ±3f₀, ±5f₀, … decaying rapidly as 1/n² because the waveform is continuous.`;
      break;
    case 'sawtooth':
      theoreticalSummary = `Sawtooth wave contains both even and odd harmonics at ±f₀, ±2f₀, ±3f₀, … with amplitudes decaying as 1/n.`;
      break;
    case 'composite':
      theoreticalSummary = `By linearity of the Fourier Transform, X(f) = X₁(f) + X₂(f) + … — the spectrum is the complex sum of the individual signal spectra.`;
      break;
    default:
      theoreticalSummary = `Computed via direct numerical quadrature X(f) = ∫ x(t)e^(−j2πft) dt over the observation interval [−T/2, T/2].`;
  }

  return {
    f,
    magnitude,
    phaseDeg,
    real,
    imag,
    dominantFrequencies,
    theoreticalSummary,
  };
}

function isPeriodicType(params: CTSignalParams): boolean {
  if (
    params.signalType === 'sine' ||
    params.signalType === 'cosine' ||
    params.signalType === 'square' ||
    params.signalType === 'triangle' ||
    params.signalType === 'sawtooth'
  ) {
    return true;
  }
  if (params.signalType === 'composite') {
    const check = (c: CTCompositeComponent) =>
      !c.enabled || (c.type !== 'exponential' && c.type !== 'step');
    return check(params.comp1) && check(params.comp2) && check(params.comp3);
  }
  return false;
}

/**
 * Computes the Continuous-Time Hilbert Transform H{x(t)} = (1/pi) P.V. integral x(tau)/(t-tau) dtau
 * and the Analytic Signal z(t) = x(t) + j H{x(t)}.
 * Uses wide-domain analytic continuation (3x/5x domain) with DC removal (since H{C} = 0)
 * so non-integer-cycle signals do not exhibit boundary wraparound ringing inside [-T/2, +T/2].
 */
export function computeContinuousHilbert(
  params: CTSignalParams,
  numPoints = 801
): CTHilbertResult {
  const T = Math.max(0.2, params.durationSec);
  const dt = T / (numPoints - 1);
  const tStart = -T / 2;

  // Extend evaluation over a 5x wider symmetric domain [-2.5T, +2.5T]
  // to eliminate boundary effects inside the displayed [-T/2, +T/2] interval.
  const padEachSide = Math.round(numPoints * 2);
  const totalDomainLen = numPoints + 2 * padEachSide;
  const fftLen = nextPowerOfTwo(totalDomainLen);

  const periodic = isPeriodicType(params);
  const re = new Float64Array(fftLen);
  const im = new Float64Array(fftLen);

  // Subtract DC offset C during Hilbert evaluation since H{C} = 0 theoretically
  const paramsNoDc: CTSignalParams = { ...params, dcOffset: 0 };

  for (let i = 0; i < totalDomainLen; i++) {
    const ti = tStart + (i - padEachSide) * dt;
    let val = evaluateCTSignal(paramsNoDc, ti);
    if (!periodic) {
      // Smooth cosine taper near outer ends of the 5x domain for transients
      const edgeDist = Math.min(i, totalDomainLen - 1 - i);
      const taperWidth = Math.floor(padEachSide * 0.25);
      if (edgeDist < taperWidth) {
        val *= 0.5 * (1 - Math.cos((Math.PI * edgeDist) / taperWidth));
      }
    }
    re[i] = val;
  }

  // Pad remaining fftLen tail smoothly if needed (already 0 for non-periodic; periodic uses power-of-2 continuation)
  if (periodic) {
    for (let i = totalDomainLen; i < fftLen; i++) {
      const ti = tStart + (i - padEachSide) * dt;
      re[i] = evaluateCTSignal(paramsNoDc, ti);
    }
  }

  // Analytic signal multiplier in frequency domain -> imaginary part is H{x(t)}
  fftInPlace(re, im, false);
  const halfN = fftLen >> 1;
  for (let k = 1; k < halfN; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = halfN + 1; k < fftLen; k++) {
    re[k] = 0;
    im[k] = 0;
  }
  fftInPlace(re, im, true);

  const t: number[] = new Array(numPoints);
  const x: number[] = new Array(numPoints);
  const hilbert: number[] = new Array(numPoints);
  const analyticReal: number[] = new Array(numPoints);
  const analyticImag: number[] = new Array(numPoints);
  const instAmp: number[] = new Array(numPoints);
  const instPhaseRad: number[] = new Array(numPoints);
  const instPhaseDeg: number[] = new Array(numPoints);
  const instFreqHz: number[] = new Array(numPoints);

  for (let i = 0; i < numPoints; i++) {
    const ti = tStart + i * dt;
    const xi = evaluateCTSignal(params, ti);
    const hi = im[padEachSide + i];

    t[i] = ti;
    x[i] = xi;
    hilbert[i] = hi;
    // Analytic signal z(t) = x(t) + j H{x(t)}
    analyticReal[i] = xi;
    analyticImag[i] = hi;

    // For instantaneous amplitude/phase/frequency, use AC analytic pair (xi - C, hi) if DC offset exists,
    // or full (xi, hi). Using full z(t) matches z(t) = x(t) + j H{x(t)} directly.
    instAmp[i] = Math.hypot(xi, hi);
    instPhaseRad[i] = Math.atan2(hi, xi);
  }

  // Unwrap instantaneous phase for smooth continuous-time phase & derivative
  const unwrapped = new Float64Array(numPoints);
  unwrapped[0] = instPhaseRad[0];
  for (let i = 1; i < numPoints; i++) {
    let diff = instPhaseRad[i] - instPhaseRad[i - 1];
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    unwrapped[i] = unwrapped[i - 1] + diff;
  }

  for (let i = 0; i < numPoints; i++) {
    instPhaseDeg[i] = (unwrapped[i] * 180) / Math.PI;
  }

  // Central difference for instantaneous frequency f_i(t) = (1 / 2pi) * d(theta)/dt
  for (let i = 0; i < numPoints; i++) {
    if (instAmp[i] < 1e-4) {
      instFreqHz[i] = 0;
    } else if (i === 0) {
      instFreqHz[i] = (unwrapped[1] - unwrapped[0]) / (2 * Math.PI * dt);
    } else if (i === numPoints - 1) {
      instFreqHz[i] = (unwrapped[i] - unwrapped[i - 1]) / (2 * Math.PI * dt);
    } else {
      instFreqHz[i] = (unwrapped[i + 1] - unwrapped[i - 1]) / (4 * Math.PI * dt);
    }
  }

  // Estimate phase relationship between x(t) and x_hat(t) for pure sinusoids (DC removed)
  let measuredPhaseShiftDeg: number | null = null;
  if (
    (params.signalType === 'sine' || params.signalType === 'cosine') &&
    Math.abs(params.dcOffset) < 1e-3
  ) {
    // Expected quadrature orthogonality: x_hat(t) lags x(t) by 90 deg
    let dot = 0;
    let normX = 0;
    let normH = 0;
    for (let i = 0; i < numPoints; i++) {
      dot += x[i] * hilbert[i];
      normX += x[i] * x[i];
      normH += hilbert[i] * hilbert[i];
    }
    const corr = normX > 1e-9 && normH > 1e-9 ? dot / Math.sqrt(normX * normH) : 0;
    const angleDeg = (Math.acos(Math.max(-1, Math.min(1, corr))) * 180) / Math.PI;
    measuredPhaseShiftDeg = -angleDeg; // −90° lag
  }

  let theoreticalRelationship =
    'The Hilbert Transform shifts every positive frequency component by −90° (−π/2) and every negative frequency component by +90° (+π/2), acting as an ideal quadrature phase shifter.';
  if (params.signalType === 'cosine') {
    theoreticalRelationship =
      'For x(t) = A cos(2πft + φ), H{x(t)} = A sin(2πft + φ) = A cos(2πft + φ − 90°). The analytic signal is z(t) = A e^(j(2πft + φ)), yielding constant envelope |z(t)| = |A| and constant instantaneous frequency f.';
  } else if (params.signalType === 'sine') {
    theoreticalRelationship =
      'For x(t) = A sin(2πft + φ), H{x(t)} = −A cos(2πft + φ) = A sin(2πft + φ − 90°). Thus z(t) = −j A e^(j(2πft + φ)).';
  } else if (params.signalType === 'exponential' || params.signalType === 'step') {
    theoreticalRelationship =
      'For causal/non-periodic signals, H{x(t)} spreads energy before t = t₀ via the Cauchy integral (1/π) P.V. ∫ x(τ)/(t−τ) dτ, illustrating that an ideal Hilbert transformer is non-causal.';
  } else if (params.signalType === 'impulse') {
    theoreticalRelationship =
      'The ideal Dirac impulse δ(t) has Hilbert transform 1/(πt). Our narrow finite-width Gaussian pulse approximates this odd-symmetric 1/(πt) tail around t = t₀.';
  }

  return {
    t,
    x,
    hilbert,
    analyticReal,
    analyticImag,
    instantaneousAmplitude: instAmp,
    instantaneousPhaseDeg: instPhaseDeg,
    instantaneousFreqHz: instFreqHz,
    measuredPhaseShiftDeg,
    theoreticalRelationship,
  };
}

export type VideoScanlineOrientation = 'horizontal' | 'vertical';
export type VideoScanlineComponent = 'luminance' | 'r' | 'g' | 'b';

export interface ExtractedScanlineResult {
  values: Float64Array;
  positions: number[];
  componentLabel: string;
  orientation: VideoScanlineOrientation;
  positionIndex: number;
  meanValue: number;
  peakMax: number;
  peakMin: number;
}

/**
 * Extracts a 1D horizontal row or vertical column scanline signal (normalized to [0, 1])
 * from an RGBA frame buffer captured via HTML5 Canvas.
 */
export function extractVideoScanlineSignal(
  frame: { width: number; height: number; rgba: Uint8ClampedArray },
  orientation: VideoScanlineOrientation,
  positionIndex: number,
  component: VideoScanlineComponent,
  removeDcMean = false
): ExtractedScanlineResult {
  const { width, height, rgba } = frame;
  const clampedPos =
    orientation === 'horizontal'
      ? Math.max(0, Math.min(height - 1, Math.round(positionIndex)))
      : Math.max(0, Math.min(width - 1, Math.round(positionIndex)));

  const length = orientation === 'horizontal' ? width : height;
  const values = new Float64Array(length);
  const positions: number[] = new Array(length);

  let sum = 0;
  let peakMax = -Infinity;
  let peakMin = Infinity;

  for (let i = 0; i < length; i++) {
    const px = orientation === 'horizontal' ? i : clampedPos;
    const py = orientation === 'horizontal' ? clampedPos : i;
    const idx = (py * width + px) * 4;

    const r = (rgba[idx] ?? 0) / 255;
    const g = (rgba[idx + 1] ?? 0) / 255;
    const b = (rgba[idx + 2] ?? 0) / 255;

    let v = 0;
    if (component === 'r') v = r;
    else if (component === 'g') v = g;
    else if (component === 'b') v = b;
    else v = 0.299 * r + 0.587 * g + 0.114 * b; // ITU-R BT.601 Luminance Y

    values[i] = v;
    positions[i] = i;
    sum += v;
    if (v > peakMax) peakMax = v;
    if (v < peakMin) peakMin = v;
  }

  const meanValue = length > 0 ? sum / length : 0;
  if (removeDcMean) {
    peakMax = -Infinity;
    peakMin = Infinity;
    for (let i = 0; i < length; i++) {
      values[i] -= meanValue;
      if (values[i] > peakMax) peakMax = values[i];
      if (values[i] < peakMin) peakMin = values[i];
    }
  }

  const componentLabel =
    component === 'luminance'
      ? 'Luminance (Y)'
      : component === 'r'
        ? 'Red (R)'
        : component === 'g'
          ? 'Green (G)'
          : 'Blue (B)';

  return {
    values,
    positions,
    componentLabel,
    orientation,
    positionIndex: clampedPos,
    meanValue,
    peakMax,
    peakMin,
  };
}

/**
 * Computes the Fourier Transform X(f) = integral x(t) exp(-j 2 pi f t) dt
 * for an arbitrary sampled signal x[n] at sampling rate fs over [tStartSec, tStartSec + T].
 * Uses exact trapezoidal quadrature for N <= 1024 and zero-padded FFT for larger intervals.
 */
export function computeSampledSignalFourierTransform(
  samples: Float64Array | Float32Array,
  fs: number,
  tStartSec = 0,
  maxFreqHz?: number,
  numFreqPoints = 401,
  domainUnit: 'Hz' | 'cycles/px' = 'Hz'
): CTFourierResult {
  const N = samples.length;
  if (N === 0 || fs <= 0) {
    return {
      f: [],
      magnitude: [],
      phaseDeg: [],
      real: [],
      imag: [],
      dominantFrequencies: [],
      theoreticalSummary: 'No samples available for Fourier analysis.',
    };
  }

  const dt = 1 / fs;
  const fMax = Math.min(fs / 2, Math.max(0.05, maxFreqHz ?? fs / 2));

  let f: number[] = [];
  let real: number[] = [];
  let imag: number[] = [];
  let magnitude: number[] = [];
  let phaseDeg: number[] = [];
  let maxMag = 0;

  if (N <= 1024) {
    f = new Array(numFreqPoints);
    real = new Array(numFreqPoints);
    imag = new Array(numFreqPoints);
    magnitude = new Array(numFreqPoints);
    phaseDeg = new Array(numFreqPoints);

    const tVals = new Float64Array(N);
    const xWeighted = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      tVals[i] = tStartSec + i * dt;
      const w = i === 0 || i === N - 1 ? 0.5 * dt : dt;
      xWeighted[i] = samples[i] * w;
    }

    for (let k = 0; k < numFreqPoints; k++) {
      const fk = -fMax + (2 * fMax * k) / (numFreqPoints - 1);
      f[k] = fk;
      const twoPiF = 2 * Math.PI * fk;
      let reAcc = 0;
      let imAcc = 0;
      for (let i = 0; i < N; i++) {
        const xw = xWeighted[i];
        if (xw === 0) continue;
        const angle = twoPiF * tVals[i];
        reAcc += xw * Math.cos(angle);
        imAcc -= xw * Math.sin(angle);
      }
      real[k] = reAcc;
      imag[k] = imAcc;
      const mag = Math.hypot(reAcc, imAcc);
      magnitude[k] = mag;
      if (mag > maxMag) maxMag = mag;
    }
  } else {
    const fftLen = nextPowerOfTwo(Math.max(N * 2, 16384));
    const re = new Float64Array(fftLen);
    const im = new Float64Array(fftLen);
    for (let i = 0; i < N; i++) {
      const w = i === 0 || i === N - 1 ? 0.5 * dt : dt;
      re[i] = samples[i] * w;
    }
    fftInPlace(re, im, false);

    const df = fs / fftLen;
    const halfN = fftLen >> 1;
    const maxBin = Math.min(halfN - 1, Math.ceil(fMax / df));

    for (let signedIdx = -maxBin; signedIdx <= maxBin; signedIdx++) {
      const fk = signedIdx * df;
      const k = (signedIdx + fftLen) % fftLen;
      const shiftAngle = -2 * Math.PI * fk * tStartSec;
      const cosS = Math.cos(shiftAngle);
      const sinS = Math.sin(shiftAngle);
      const rVal = re[k] * cosS - im[k] * sinS;
      const iVal = re[k] * sinS + im[k] * cosS;
      const mag = Math.hypot(rVal, iVal);

      f.push(fk);
      real.push(rVal);
      imag.push(iVal);
      magnitude.push(mag);
      if (mag > maxMag) maxMag = mag;
    }
    phaseDeg = new Array(f.length);
  }

  const phaseThreshold = Math.max(1e-9, maxMag * 0.02);
  for (let k = 0; k < f.length; k++) {
    if (magnitude[k] >= phaseThreshold) {
      const reClean = Math.abs(real[k]) < 1e-12 ? 0 : real[k];
      const imClean = Math.abs(imag[k]) < 1e-12 ? 0 : imag[k];
      phaseDeg[k] = (Math.atan2(imClean, reClean) * 180) / Math.PI;
    } else {
      phaseDeg[k] = 0;
    }
  }

  const peaks: { frequencyHz: number; magnitude: number }[] = [];
  for (let k = 1; k < f.length - 1; k++) {
    if (
      magnitude[k] >= magnitude[k - 1] &&
      magnitude[k] >= magnitude[k + 1] &&
      magnitude[k] > maxMag * 0.08
    ) {
      peaks.push({ frequencyHz: f[k], magnitude: magnitude[k] });
    }
  }
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  const dominantFrequencies = peaks.slice(0, 6);

  const unitLabel = domainUnit === 'cycles/px' ? 'cycles/px' : 'Hz';
  const topPeak = dominantFrequencies[0];
  const theoreticalSummary = topPeak
    ? `Numerical Fourier Transform evaluated over ${N} samples (${(N * dt).toFixed(3)} ${
        domainUnit === 'cycles/px' ? 'px' : 's'
      } span). Dominant spectral peak at ${topPeak.frequencyHz.toFixed(
        domainUnit === 'cycles/px' ? 3 : 2
      )} ${unitLabel} with |X(f)| = ${topPeak.magnitude.toExponential(2)}.`
    : `Numerical Fourier Transform evaluated over ${N} samples across ±${fMax.toFixed(2)} ${unitLabel}.`;

  return {
    f,
    magnitude,
    phaseDeg,
    real,
    imag,
    dominantFrequencies,
    theoreticalSummary,
  };
}

/**
 * Computes the Hilbert Transform H{x(t)}, analytic signal z(t) = x(t) + j H{x(t)},
 * instantaneous envelope |z(t)|, unwrapped instantaneous phase, and instantaneous frequency
 * for an arbitrary sampled audio or video scanline vector.
 * Uses symmetric reflection boundary padding with outer cosine taper to prevent edge spikes.
 */
export function computeSampledSignalHilbert(
  samples: Float64Array | Float32Array,
  fs: number,
  tStartSec = 0,
  removeDcFromAnalytic = false
): CTHilbertResult {
  const N = samples.length;
  if (N === 0 || fs <= 0) {
    return {
      t: [],
      x: [],
      hilbert: [],
      analyticReal: [],
      analyticImag: [],
      instantaneousAmplitude: [],
      instantaneousPhaseDeg: [],
      instantaneousFreqHz: [],
      measuredPhaseShiftDeg: null,
      theoreticalRelationship: 'No samples available for Hilbert analysis.',
    };
  }

  const dt = 1 / fs;
  let mean = 0;
  for (let i = 0; i < N; i++) mean += samples[i];
  mean /= N;

  // Symmetric reflection padding on both sides + outer wing cosine taper
  const pad = Math.min(Math.max(N, 64), 2048);
  const totalLen = N + 2 * pad;
  const fftLen = nextPowerOfTwo(totalLen);
  const re = new Float64Array(fftLen);
  const im = new Float64Array(fftLen);

  const reflectIdx = (idx: number): number => {
    if (N <= 1) return 0;
    let j = idx;
    while (j < 0 || j >= N) {
      if (j < 0) j = -j;
      if (j >= N) j = 2 * (N - 1) - j;
    }
    return j;
  };

  const taperWidth = Math.max(8, Math.floor(pad * 0.3));
  for (let i = 0; i < totalLen; i++) {
    const srcIdx = reflectIdx(i - pad);
    let val = samples[srcIdx] - mean; // H{C} = 0
    const edgeDist = Math.min(i, totalLen - 1 - i);
    if (edgeDist < taperWidth) {
      val *= 0.5 * (1 - Math.cos((Math.PI * edgeDist) / taperWidth));
    }
    re[i] = val;
  }

  fftInPlace(re, im, false);
  const halfN = fftLen >> 1;
  for (let k = 1; k < halfN; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = halfN + 1; k < fftLen; k++) {
    re[k] = 0;
    im[k] = 0;
  }
  fftInPlace(re, im, true);

  const t: number[] = new Array(N);
  const x: number[] = new Array(N);
  const hilbert: number[] = new Array(N);
  const analyticReal: number[] = new Array(N);
  const analyticImag: number[] = new Array(N);
  const instAmp: number[] = new Array(N);
  const instPhaseRad: number[] = new Array(N);
  const instPhaseDeg: number[] = new Array(N);
  const instFreqHz: number[] = new Array(N);

  let dot = 0;
  let normX = 0;
  let normH = 0;

  for (let i = 0; i < N; i++) {
    t[i] = tStartSec + i * dt;
    const xi = samples[i];
    const xAc = xi - mean;
    const hi = im[pad + i];
    const zRe = removeDcFromAnalytic ? xAc : xi;

    x[i] = xi;
    hilbert[i] = hi;
    analyticReal[i] = zRe;
    analyticImag[i] = hi;
    instAmp[i] = Math.hypot(zRe, hi);
    instPhaseRad[i] = Math.atan2(hi, zRe);

    dot += xAc * hi;
    normX += xAc * xAc;
    normH += hi * hi;
  }

  const unwrapped = new Float64Array(N);
  unwrapped[0] = instPhaseRad[0];
  for (let i = 1; i < N; i++) {
    let diff = instPhaseRad[i] - instPhaseRad[i - 1];
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    unwrapped[i] = unwrapped[i - 1] + diff;
  }

  for (let i = 0; i < N; i++) {
    instPhaseDeg[i] = (unwrapped[i] * 180) / Math.PI;
  }

  for (let i = 0; i < N; i++) {
    if (instAmp[i] < 1e-5 || N < 2) {
      instFreqHz[i] = 0;
    } else if (i === 0) {
      instFreqHz[i] = (unwrapped[1] - unwrapped[0]) / (2 * Math.PI * dt);
    } else if (i === N - 1) {
      instFreqHz[i] = (unwrapped[i] - unwrapped[i - 1]) / (2 * Math.PI * dt);
    } else {
      instFreqHz[i] = (unwrapped[i + 1] - unwrapped[i - 1]) / (4 * Math.PI * dt);
    }
  }

  let measuredPhaseShiftDeg: number | null = null;
  if (normX > 1e-10 && normH > 1e-10) {
    const corr = dot / Math.sqrt(normX * normH);
    measuredPhaseShiftDeg = -((Math.acos(Math.max(-1, Math.min(1, corr))) * 180) / Math.PI);
  }

  return {
    t,
    x,
    hilbert,
    analyticReal,
    analyticImag,
    instantaneousAmplitude: instAmp,
    instantaneousPhaseDeg: instPhaseDeg,
    instantaneousFreqHz: instFreqHz,
    measuredPhaseShiftDeg,
    theoreticalRelationship:
      'Discrete-time analytic signal z[n] = x_AC[n] + j H{x[n]} computed with symmetric boundary padding (DC removed since H{C} = 0), yielding instantaneous envelope |z(t)| and unwrapped phase θ(t).',
  };
}

