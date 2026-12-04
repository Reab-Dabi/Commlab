import {
  computeContinuousFourierTransform,
  computeContinuousHilbert,
  computeSampledSignalFourierTransform,
  computeSampledSignalHilbert,
  extractVideoScanlineSignal,
  generateCTSignal,
  type CTSignalParams,
} from './continuousTime';
import type { VerificationResult } from './types';
import {
  decodePcm16Wav,
  encodePcm16Wav,
  selectAudioChannelSamples,
} from './webAudio';

export interface CTTestReportRow extends VerificationResult {
  inputParams: string;
  acceptanceCriteria: string;
  status: 'PASS' | 'FAIL' | 'NOT TESTED';
}

const BASE_CT_PARAMS: CTSignalParams = {
  signalType: 'cosine',
  amplitude: 1.0,
  frequencyHz: 5.0,
  phaseDeg: 0,
  timeShiftSec: 0,
  dcOffset: 0,
  expRate: -2.0,
  causalExponential: true,
  durationSec: 2.0,
  impulseWidthSec: 0.02,
  pulseWidthSec: 0.2,
  comp1: {
    enabled: true,
    type: 'cosine',
    amplitude: 1.0,
    frequencyHz: 5.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp2: {
    enabled: true,
    type: 'cosine',
    amplitude: 0.5,
    frequencyHz: 10.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp3: {
    enabled: false,
    type: 'cosine',
    amplitude: 0,
    frequencyHz: 1.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  maxFreqHz: 10.0,
};

function sinc(x: number): number {
  if (Math.abs(x) < 1e-12) return 1.0;
  return Math.sin(Math.PI * x) / (Math.PI * x);
}

export function createNotTestedCTReport(): CTTestReportRow[] {
  const specs: Array<{
    id: string;
    name: string;
    category: string;
    inputParams: string;
    theoretical: string;
    acceptanceCriteria: string;
  }> = [
    {
      id: 'CT-01',
      name: 'Sinusoidal Signal Generation',
      category: 'Signal Generation',
      inputParams: 'A = 2 V, f = 5 Hz, φ = 0°, DC = 0 V, T = 2.0 s',
      theoretical: 'x(t) = 2cos(2π·5t); A = 2.000 V, f = 5.00 Hz, φ = 0.0°',
      acceptanceCriteria: 'ΔA < 1e-6 V, Δf < 0.05 Hz, Δφ < 0.5°, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-02',
      name: 'Exponential Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3e^(−2t)u(t), T = 4.0 s',
      theoretical: 'x(t<0) = 0, x(0) = 3.000 V, x(0.5) = 1.1036 V, x(1.0) = 0.4060 V',
      acceptanceCriteria: 'x(t<0) = 0, |x(0)−3| < 1e-9 V, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-03',
      name: 'Unit Step Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 2u(t−1), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t<1) = 0 V, x(t>1) = 2.000 V, transition at t₀ = 1.000 s',
      acceptanceCriteria: '|x(t<1)| = 0, |x(t>1)−2| < 1e-12 V, |t_trans−1| < 0.005 s',
    },
    {
      id: 'CT-04',
      name: 'Ramp Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3t·u(t), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t≤0) = 0 V, linear for t ≥ 0 with slope 3.000 V/s',
      acceptanceCriteria: 'max|x(t≤0)| = 0, |slope−3.0| < 1e-9 V/s, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-05',
      name: 'Composite Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s',
      theoretical: 'Exact linear sum; x(0) = 1.500 V',
      acceptanceCriteria: '|x(0)−1.5| < 1e-12 V, max|Δx| < 1e-12 V',
    },
    {
      id: 'CT-06',
      name: 'Fourier Transform of a Sinusoidal Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'Peaks at ±5.00 Hz; finite-window |X(±5)| = A·T/2 = 1.000 V·s, Im ≈ 0',
      acceptanceCriteria: '|f_peak± ± 5| < 0.05 Hz, ||X(±5)|−1.0| < 0.01 V·s, |Im| < 1e-4 V·s',
    },
    {
      id: 'CT-07',
      name: 'Fourier Transform of an Exponential Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = e^(−2t)u(t), a = 2, T = 8.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'X(f) = 1/(2 + j2πf); |X(0)| = 0.5000 V·s',
      acceptanceCriteria: 'max |X_num(f) − 1/(2+j2πf)| < 0.01 V·s (truncation + quadrature)',
    },
    {
      id: 'CT-08',
      name: 'Fourier Transform of a Rectangular Pulse',
      category: 'Fourier Transform',
      inputParams: 'A = 1 V, pulse width τ = 0.2 s centered at 0, T_win = 2.0 s',
      theoretical: 'X(f) = 0.2 sinc(0.2f); |X(0)| = 0.2000 V·s, zeros at ±5 Hz, ±10 Hz',
      acceptanceCriteria: 'max|Δ|X|| < 0.003 V·s, |X(±5)| < 0.002 V·s, |X(±10)| < 0.002 V·s',
    },
    {
      id: 'CT-09',
      name: 'Hilbert Transform of a Cosine Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t); A = 1.000 V, f = 5.00 Hz, phase shift = −90.0°',
      acceptanceCriteria: 'max|H_num − sin(2π·5t)| < 0.01 V, |Δφ + 90°| < 0.5°',
    },
    {
      id: 'CT-10',
      name: 'Analytic Signal Generation',
      category: 'Analytic Signal',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'z(t) = cos(2π·5t) + j sin(2π·5t); |z(t)| = 1.000 V',
      acceptanceCriteria: 'max|Re{z}−cos| < 1e-12 V, max|Im{z}−sin| < 0.01 V, max||z|−1| < 0.01 V',
    },
    {
      id: 'CT-11',
      name: 'Instantaneous Amplitude and Phase',
      category: 'Analytic Signal',
      inputParams: 'x(t) = 2cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'Envelope |z(t)| = 2.000 V; unwrapped phase 2π·5t (1800°/s, fi = 5.00 Hz)',
      acceptanceCriteria: 'max||z|−2.0| < 0.01 V, max|Δθ_rel| < 0.5°, max|fi−5.0| < 0.05 Hz',
    },
    {
      id: 'CT-12',
      name: 'Hilbert Transform of a Composite Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t) + 0.5sin(2π·10t)',
      acceptanceCriteria: 'max|H_num − (sin(2π·5t) + 0.5sin(2π·10t))| < 0.015 V',
    },
    {
      id: 'CT-13',
      name: 'Audio Decoding, Channel Selection & Interval Extraction',
      category: 'Audio Input',
      inputParams: 'Stereo 16-bit PCM WAV (fs = 16 kHz, 0.5 s): L = 0.8sin(2π·400t), R = 0.6cos(2π·800t)',
      theoretical: 'Mono = 0.5(L + R); exact L/R/Mono channel recovery within 16-bit quantization',
      acceptanceCriteria: 'max|L_err| < 2e-4, max|R_err| < 2e-4, max|Mono_err| < 2e-4',
    },
    {
      id: 'CT-14',
      name: 'Video Frame & Scanline Extraction (Y, R, G, B)',
      category: 'Video Input',
      inputParams: '64×48 RGBA frame; horizontal row y=20 & vertical col x=16',
      theoretical: 'Y = 0.299R + 0.587G + 0.114B; exact pixel-accurate R/G/B/Y extraction',
      acceptanceCriteria: 'max|Y_err| < 1e-6, max|R/G/B_err| < 1e-6 across horizontal & vertical scanlines',
    },
    {
      id: 'CT-15',
      name: 'Fourier Transform of Audio & Video-Derived Signals',
      category: 'Media Fourier Transform',
      inputParams: 'Audio 500 Hz + 1200 Hz (0.1 s @ 16 kHz); Video spatial cosine (0.125 cyc/px, 128 px)',
      theoretical: 'Audio peaks at ±500 Hz, ±1200 Hz; Video peak at ±0.125 cyc/px',
      acceptanceCriteria: 'Audio |Δf| < 5 Hz, Video |Δf_spatial| < 0.004 cyc/px',
    },
    {
      id: 'CT-16',
      name: 'Hilbert Transform of Audio & Video-Derived Signals',
      category: 'Media Hilbert Transform',
      inputParams: 'Audio 0.8cos(2π·500t) @ 16 kHz; Video spatial 0.5 + 0.4cos(2π·0.125x) (128 px)',
      theoretical: 'Audio Δφ ≈ −90.0°, |z| ≈ 0.800; Video H{x} = 0.4sin(2π·0.125x), |z_AC| ≈ 0.400',
      acceptanceCriteria: 'Audio |Δφ+90°| < 1.5° & |env_err| < 0.03; Video max|H_err| < 0.03',
    },
  ];

  return specs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    category: spec.category,
    inputParams: spec.inputParams,
    theoretical: spec.theoretical,
    measured: 'Not yet executed',
    errorDesc: '—',
    acceptanceCriteria: spec.acceptanceCriteria,
    status: 'NOT TESTED',
    passed: false,
  }));
}

export function runContinuousTimeTestSuite(): CTTestReportRow[] {
  const results: CTTestReportRow[] = [];

  // CT-01: Sinusoidal Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 2.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
      maxFreqHz: 10.0,
    };
    const sig = generateCTSignal(params, 1001);
    const ft = computeContinuousFourierTransform(params, 1001, 401);

    let maxWaveErr = 0;
    for (let i = 0; i < sig.t.length; i++) {
      const expected = 2.0 * Math.cos(2 * Math.PI * 5.0 * sig.t[i]);
      const e = Math.abs(sig.x[i] - expected);
      if (e > maxWaveErr) maxWaveErr = e;
    }

    const posPeak = ft.dominantFrequencies.find((p) => p.frequencyHz > 0);
    const measFreq = posPeak ? posPeak.frequencyHz : NaN;
    const peakIdx = ft.f.findIndex((f) => Math.abs(f - 5.0) < 0.03);
    const measPhaseDeg = peakIdx >= 0 ? ft.phaseDeg[peakIdx] : NaN;
    const centerIdx = Math.floor(sig.t.length / 2);
    const xAtZero = sig.x[centerIdx];

    const ampErr = Math.abs(sig.peakMax - 2.0);
    const freqErr = Math.abs(measFreq - 5.0);
    const phaseErr = Math.abs(measPhaseDeg - 0);

    const passed =
      ampErr < 1e-6 &&
      freqErr < 0.05 &&
      phaseErr < 0.5 &&
      maxWaveErr < 1e-12 &&
      Math.abs(xAtZero - 2.0) < 1e-12;

    results.push({
      id: 'CT-01',
      name: 'Sinusoidal Signal Generation',
      category: 'Signal Generation',
      inputParams: 'A = 2 V, f = 5 Hz, φ = 0°, DC = 0 V, T = 2.0 s',
      theoretical: 'x(t) = 2cos(2π·5t); A = 2.000 V, f = 5.00 Hz, φ = 0.0°',
      measured: `A = ${sig.peakMax.toFixed(3)} V, f = ${measFreq.toFixed(2)} Hz, φ = ${measPhaseDeg.toFixed(1)}°, x(0) = ${xAtZero.toFixed(3)} V`,
      errorDesc: `max|Δx| = ${maxWaveErr.toExponential(2)} V, ΔA = ${ampErr.toExponential(1)} V, Δf = ${freqErr.toFixed(3)} Hz`,
      acceptanceCriteria: 'ΔA < 1e-6 V, Δf < 0.05 Hz, Δφ < 0.5°, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-02: Exponential Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'exponential',
      amplitude: 3.0,
      expRate: -2.0,
      causalExponential: true,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 4.0,
    };
    const sig = generateCTSignal(params, 1001); // dt = 0.004 s -> hits t=0, t=0.5, t=1.0 exactly
    let maxNeg = 0;
    let maxErr = 0;
    let x0 = NaN;
    let xHalf = NaN;
    let xOne = NaN;

    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const xi = sig.x[i];
      if (ti < -1e-9) {
        if (Math.abs(xi) > maxNeg) maxNeg = Math.abs(xi);
      }
      if (Math.abs(ti) < 1e-9) x0 = xi;
      if (Math.abs(ti - 0.5) < 1e-9) xHalf = xi;
      if (Math.abs(ti - 1.0) < 1e-9) xOne = xi;
      const expected = ti >= 0 ? 3.0 * Math.exp(-2.0 * ti) : 0;
      const e = Math.abs(xi - expected);
      if (e > maxErr) maxErr = e;
    }

    const initErr = Math.abs(x0 - 3.0);
    const passed = maxNeg === 0 && initErr < 1e-9 && maxErr < 1e-12;

    results.push({
      id: 'CT-02',
      name: 'Exponential Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3e^(−2t)u(t), T = 4.0 s',
      theoretical: 'x(t<0) = 0, x(0) = 3.000 V, x(0.5) = 1.1036 V, x(1.0) = 0.4060 V',
      measured: `max|x(t<0)| = ${maxNeg.toFixed(1)}, x(0) = ${x0.toFixed(3)} V, x(0.5) = ${xHalf.toFixed(4)} V, x(1.0) = ${xOne.toFixed(4)} V`,
      errorDesc: `max|Δx| = ${maxErr.toExponential(2)} V, Δx(0) = ${initErr.toExponential(1)} V`,
      acceptanceCriteria: 'x(t<0) = 0, |x(0)−3| < 1e-9 V, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-03: Unit Step Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'step',
      amplitude: 2.0,
      timeShiftSec: 1.0,
      dcOffset: 0,
      durationSec: 4.0,
    };
    const sig = generateCTSignal(params, 1001); // dt = 0.004 s -> hits t = 1.000 s exactly at i = 750
    let maxBefore = 0;
    let maxAfterErr = 0;
    let tTrans = NaN;
    let xAtOne = NaN;

    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const xi = sig.x[i];
      if (ti < 1.0 - 1e-9) {
        if (Math.abs(xi) > maxBefore) maxBefore = Math.abs(xi);
      } else if (ti > 1.0 + 1e-9) {
        const e = Math.abs(xi - 2.0);
        if (e > maxAfterErr) maxAfterErr = e;
      } else {
        xAtOne = xi;
      }
      if (Number.isNaN(tTrans) && xi >= 1.0) {
        tTrans = ti;
      }
    }

    const transErr = Math.abs(tTrans - 1.0);
    const passed = maxBefore === 0 && maxAfterErr < 1e-12 && transErr < 0.005;

    results.push({
      id: 'CT-03',
      name: 'Unit Step Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 2u(t−1), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t<1) = 0 V, x(t>1) = 2.000 V, transition at t₀ = 1.000 s',
      measured: `x(t<1) = ${maxBefore.toFixed(3)} V, x(1.0) = ${xAtOne.toFixed(3)} V, x(t>1) = ${(2.0 - maxAfterErr).toFixed(3)} V, t_trans = ${tTrans.toFixed(3)} s`,
      errorDesc: `Δt_trans = ${transErr.toFixed(4)} s, Δafter = ${maxAfterErr.toExponential(1)} V`,
      acceptanceCriteria: '|x(t<1)| = 0, |x(t>1)−2| < 1e-12 V, |t_trans−1| < 0.005 s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-04: Ramp Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'ramp',
      amplitude: 3.0,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 4.0,
    };
    const sig = generateCTSignal(params, 1001);
    let maxPre = 0;
    let maxErr = 0;
    let x0 = NaN;
    let xEnd = NaN;

    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const xi = sig.x[i];
      if (ti <= 1e-9) {
        if (Math.abs(xi) > maxPre) maxPre = Math.abs(xi);
      }
      if (Math.abs(ti) < 1e-9) x0 = xi;
      if (i === sig.t.length - 1) xEnd = xi;
      const expected = ti > 0 ? 3.0 * ti : 0;
      const e = Math.abs(xi - expected);
      if (e > maxErr) maxErr = e;
    }

    const slopeMeasured = (xEnd - x0) / 2.0; // over [0, 2] s
    const slopeErr = Math.abs(slopeMeasured - 3.0);
    const passed = maxPre === 0 && slopeErr < 1e-9 && maxErr < 1e-12;

    results.push({
      id: 'CT-04',
      name: 'Ramp Signal',
      category: 'Signal Generation',
      inputParams: 'x(t) = 3t·u(t), T = 4.0 s (t ∈ [−2, 2] s)',
      theoretical: 'x(t≤0) = 0 V, linear for t ≥ 0 with slope 3.000 V/s',
      measured: `max|x(t≤0)| = ${maxPre.toFixed(1)} V, x(0) = ${x0.toFixed(3)} V, slope = ${slopeMeasured.toFixed(4)} V/s`,
      errorDesc: `Δslope = ${slopeErr.toExponential(2)} V/s, max|Δx| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|x(t≤0)| = 0, |slope−3.0| < 1e-9 V/s, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-05: Composite Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'composite',
      dcOffset: 0,
      durationSec: 2.0,
      comp1: {
        enabled: true,
        type: 'cosine',
        amplitude: 1.0,
        frequencyHz: 5.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp2: {
        enabled: true,
        type: 'cosine',
        amplitude: 0.5,
        frequencyHz: 10.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp3: {
        enabled: false,
        type: 'cosine',
        amplitude: 0,
        frequencyHz: 1.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
    };
    const sig = generateCTSignal(params, 1001);
    let maxErr = 0;
    for (let i = 0; i < sig.t.length; i++) {
      const ti = sig.t[i];
      const expected = Math.cos(2 * Math.PI * 5 * ti) + 0.5 * Math.cos(2 * Math.PI * 10 * ti);
      const e = Math.abs(sig.x[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const x0 = sig.x[Math.floor(sig.t.length / 2)];
    const passed = Math.abs(x0 - 1.5) < 1e-12 && maxErr < 1e-12;

    results.push({
      id: 'CT-05',
      name: 'Composite Signal Generation',
      category: 'Signal Generation',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s',
      theoretical: 'Exact linear sum; x(0) = 1.500 V',
      measured: `x(0) = ${x0.toFixed(4)} V, peak range [${sig.peakMin.toFixed(3)}, ${sig.peakMax.toFixed(3)}] V`,
      errorDesc: `max|Δx| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: '|x(0)−1.5| < 1e-12 V, max|Δx| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-06: Fourier Transform of a Sinusoidal Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
      maxFreqHz: 10.0,
    };
    const ft = computeContinuousFourierTransform(params, 1001, 401); // df = 0.05 Hz -> hits -5.00 and +5.00 exactly
    const idxPos = ft.f.findIndex((f) => Math.abs(f - 5.0) < 1e-6);
    const idxNeg = ft.f.findIndex((f) => Math.abs(f + 5.0) < 1e-6);
    const posPeak = ft.dominantFrequencies.find((p) => p.frequencyHz > 0);
    const negPeak = ft.dominantFrequencies.find((p) => p.frequencyHz < 0);

    const expectedMag = (1.0 * 2.0) / 2; // A * T / 2 = 1.0 V*s under CTFT X(f)=∫x(t)e^-j2πft dt
    const magPos = idxPos >= 0 ? ft.magnitude[idxPos] : NaN;
    const magNeg = idxNeg >= 0 ? ft.magnitude[idxNeg] : NaN;
    const imMax = Math.max(
      idxPos >= 0 ? Math.abs(ft.imag[idxPos]) : Infinity,
      idxNeg >= 0 ? Math.abs(ft.imag[idxNeg]) : Infinity
    );
    const magErr = Math.max(Math.abs(magPos - expectedMag), Math.abs(magNeg - expectedMag));
    const freqErr =
      posPeak && negPeak
        ? Math.max(Math.abs(posPeak.frequencyHz - 5.0), Math.abs(negPeak.frequencyHz + 5.0))
        : Infinity;

    const passed = freqErr < 0.05 && magErr < 0.01 && imMax < 1e-4;

    results.push({
      id: 'CT-06',
      name: 'Fourier Transform of a Sinusoidal Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'Peaks at ±5.00 Hz; finite-window |X(±5)| = A·T/2 = 1.000 V·s, Im ≈ 0',
      measured: `Peaks at ${negPeak?.frequencyHz.toFixed(2) ?? '?'} Hz (|X|=${magNeg.toFixed(4)}) & +${posPeak?.frequencyHz.toFixed(2) ?? '?'} Hz (|X|=${magPos.toFixed(4)})`,
      errorDesc: `Δ|X| = ${magErr.toFixed(4)} V·s, Δf = ${freqErr.toFixed(3)} Hz, max|Im| = ${imMax.toExponential(1)}`,
      acceptanceCriteria: '|f_peak± ± 5| < 0.05 Hz, ||X(±5)|−1.0| < 0.01 V·s, |Im| < 1e-4 V·s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-07: Fourier Transform of an Exponential Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'exponential',
      amplitude: 1.0,
      expRate: -2.0,
      causalExponential: true,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 8.0, // [-4, 4] s -> e^(-2*4) = 3.35e-4 tail truncation
      maxFreqHz: 10.0,
    };
    const ft = computeContinuousFourierTransform(params, 1601, 401);
    let maxComplexErr = 0;
    let maxMagErr = 0;
    const a = 2.0;

    for (let k = 0; k < ft.f.length; k++) {
      const w = 2 * Math.PI * ft.f[k];
      const denom = a * a + w * w;
      const theoRe = a / denom;
      const theoIm = -w / denom;
      const theoMag = 1.0 / Math.sqrt(denom);

      const errComplex = Math.hypot(ft.real[k] - theoRe, ft.imag[k] - theoIm);
      const errMag = Math.abs(ft.magnitude[k] - theoMag);
      if (errComplex > maxComplexErr) maxComplexErr = errComplex;
      if (errMag > maxMagErr) maxMagErr = errMag;
    }

    const dcIdx = Math.floor(ft.f.length / 2);
    const passed = maxComplexErr < 0.01;

    results.push({
      id: 'CT-07',
      name: 'Fourier Transform of an Exponential Signal',
      category: 'Fourier Transform',
      inputParams: 'x(t) = e^(−2t)u(t), a = 2, T = 8.0 s, f ∈ [−10, 10] Hz',
      theoretical: 'X(f) = 1/(2 + j2πf); |X(0)| = 0.5000 V·s',
      measured: `|X(0)| = ${ft.magnitude[dcIdx].toFixed(4)} V·s, |X(1)| = ${ft.magnitude[dcIdx + 20].toFixed(4)} V·s (theory ${(1 / Math.hypot(2, 2 * Math.PI)).toFixed(4)})`,
      errorDesc: `max|X_num − X_theo| = ${maxComplexErr.toFixed(5)} V·s, maxΔ|X| = ${maxMagErr.toFixed(5)} V·s`,
      acceptanceCriteria: 'max |X_num(f) − 1/(2+j2πf)| < 0.01 V·s (truncation + quadrature)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-08: Fourier Transform of a Rectangular Pulse
  {
    const tau = 0.2;
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'rect',
      amplitude: 1.0,
      pulseWidthSec: tau,
      timeShiftSec: 0,
      dcOffset: 0,
      durationSec: 2.0,
      maxFreqHz: 15.0,
    };
    const ft = computeContinuousFourierTransform(params, 1001, 601); // df = 0.05 Hz
    let maxMagErr = 0;
    for (let k = 0; k < ft.f.length; k++) {
      const theoMag = Math.abs(tau * sinc(ft.f[k] * tau));
      const err = Math.abs(ft.magnitude[k] - theoMag);
      if (err > maxMagErr) maxMagErr = err;
    }

    const dcIdx = Math.floor(ft.f.length / 2);
    const z5Pos = ft.f.findIndex((f) => Math.abs(f - 5.0) < 1e-6);
    const z5Neg = ft.f.findIndex((f) => Math.abs(f + 5.0) < 1e-6);
    const z10Pos = ft.f.findIndex((f) => Math.abs(f - 10.0) < 1e-6);
    const z10Neg = ft.f.findIndex((f) => Math.abs(f + 10.0) < 1e-6);

    const dcErr = Math.abs(ft.magnitude[dcIdx] - 0.2);
    const zero5 = Math.max(ft.magnitude[z5Pos], ft.magnitude[z5Neg]);
    const zero10 = Math.max(ft.magnitude[z10Pos], ft.magnitude[z10Neg]);
    const passed = dcErr < 0.002 && maxMagErr < 0.003 && zero5 < 0.002 && zero10 < 0.002;

    results.push({
      id: 'CT-08',
      name: 'Fourier Transform of a Rectangular Pulse',
      category: 'Fourier Transform',
      inputParams: 'A = 1 V, pulse width τ = 0.2 s centered at 0, T_win = 2.0 s',
      theoretical: 'X(f) = 0.2 sinc(0.2f); |X(0)| = 0.2000 V·s, zeros at ±5 Hz, ±10 Hz',
      measured: `|X(0)| = ${ft.magnitude[dcIdx].toFixed(4)} V·s, |X(±5)| = ${zero5.toFixed(5)} V·s, |X(±10)| = ${zero10.toFixed(5)} V·s`,
      errorDesc: `max|Δ|X|| = ${maxMagErr.toFixed(5)} V·s, ΔDC = ${dcErr.toExponential(1)} V·s`,
      acceptanceCriteria: 'max|Δ|X|| < 0.003 V·s, |X(±5)| < 0.002 V·s, |X(±10)| < 0.002 V·s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-09: Hilbert Transform of a Cosine Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
    };
    const h = computeContinuousHilbert(params, 801);
    let maxErr = 0;
    let peakH = 0;
    for (let i = 0; i < h.t.length; i++) {
      const expected = Math.sin(2 * Math.PI * 5.0 * h.t[i]);
      const e = Math.abs(h.hilbert[i] - expected);
      if (e > maxErr) maxErr = e;
      if (Math.abs(h.hilbert[i]) > peakH) peakH = Math.abs(h.hilbert[i]);
    }
    const phaseShift = h.measuredPhaseShiftDeg ?? NaN;
    const phaseErr = Math.abs(phaseShift + 90.0);
    const passed = maxErr < 0.01 && phaseErr < 0.5;

    results.push({
      id: 'CT-09',
      name: 'Hilbert Transform of a Cosine Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t); A = 1.000 V, f = 5.00 Hz, phase shift = −90.0°',
      measured: `Peak |H{x}| = ${peakH.toFixed(4)} V, quadrature phase shift = ${phaseShift.toFixed(2)}°`,
      errorDesc: `max|H_num − sin| = ${maxErr.toExponential(2)} V, Δφ = ${phaseErr.toFixed(3)}°`,
      acceptanceCriteria: 'max|H_num − sin(2π·5t)| < 0.01 V, |Δφ + 90°| < 0.5°',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-10: Analytic Signal Generation
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 1.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
    };
    const h = computeContinuousHilbert(params, 801);
    let maxReErr = 0;
    let maxImErr = 0;
    let maxMagErr = 0;
    for (let i = 0; i < h.t.length; i++) {
      const cosExpected = Math.cos(2 * Math.PI * 5.0 * h.t[i]);
      const sinExpected = Math.sin(2 * Math.PI * 5.0 * h.t[i]);
      const mag = Math.hypot(h.analyticReal[i], h.analyticImag[i]);

      const er = Math.abs(h.analyticReal[i] - cosExpected);
      const ei = Math.abs(h.analyticImag[i] - sinExpected);
      const em = Math.abs(mag - 1.0);
      if (er > maxReErr) maxReErr = er;
      if (ei > maxImErr) maxImErr = ei;
      if (em > maxMagErr) maxMagErr = em;
    }

    const passed = maxReErr < 1e-12 && maxImErr < 0.01 && maxMagErr < 0.01;

    results.push({
      id: 'CT-10',
      name: 'Analytic Signal Generation',
      category: 'Analytic Signal',
      inputParams: 'x(t) = cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'z(t) = cos(2π·5t) + j sin(2π·5t); |z(t)| = 1.000 V',
      measured: `max|ΔRe{z}| = ${maxReErr.toExponential(1)} V, max|ΔIm{z}| = ${maxImErr.toExponential(2)} V, |z| = 1.000 ± ${maxMagErr.toExponential(1)} V`,
      errorDesc: `max|Δ|z|| = ${maxMagErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|Re{z}−cos| < 1e-12 V, max|Im{z}−sin| < 0.01 V, max||z|−1| < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-11: Instantaneous Amplitude and Phase
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'cosine',
      amplitude: 2.0,
      frequencyHz: 5.0,
      phaseDeg: 0,
      dcOffset: 0,
      durationSec: 2.0,
    };
    const h = computeContinuousHilbert(params, 801);
    const t0 = h.t[0];
    const phase0Deg = h.instantaneousPhaseDeg[0];

    let maxEnvErr = 0;
    let maxPhaseRelErrDeg = 0;
    let maxFreqErr = 0;
    let meanInstFreq = 0;

    for (let i = 0; i < h.t.length; i++) {
      const envErr = Math.abs(h.instantaneousAmplitude[i] - 2.0);
      if (envErr > maxEnvErr) maxEnvErr = envErr;

      // Relative unwrapped phase from tStart: Δθ(t) = 2π·5·(t - t0) in degrees = 1800 * (t - t0)
      const measRelPhase = h.instantaneousPhaseDeg[i] - phase0Deg;
      const theoRelPhase = 360 * 5.0 * (h.t[i] - t0);
      const pErr = Math.abs(measRelPhase - theoRelPhase);
      if (pErr > maxPhaseRelErrDeg) maxPhaseRelErrDeg = pErr;

      const fErr = Math.abs(h.instantaneousFreqHz[i] - 5.0);
      if (fErr > maxFreqErr) maxFreqErr = fErr;
      meanInstFreq += h.instantaneousFreqHz[i];
    }
    meanInstFreq /= h.t.length;

    const passed = maxEnvErr < 0.01 && maxPhaseRelErrDeg < 0.5 && maxFreqErr < 0.05;

    results.push({
      id: 'CT-11',
      name: 'Instantaneous Amplitude and Phase',
      category: 'Analytic Signal',
      inputParams: 'x(t) = 2cos(2π·5t), T = 2.0 s, N = 801',
      theoretical: 'Envelope |z(t)| = 2.000 V; unwrapped phase 2π·5t (1800°/s, fi = 5.00 Hz)',
      measured: `|z| = 2.000 ± ${maxEnvErr.toExponential(1)} V, mean fi = ${meanInstFreq.toFixed(4)} Hz, Δθ_end = ${(h.instantaneousPhaseDeg[h.t.length - 1] - phase0Deg).toFixed(2)}°`,
      errorDesc: `max|Δ|z|| = ${maxEnvErr.toExponential(2)} V, max|Δθ_rel| = ${maxPhaseRelErrDeg.toFixed(3)}°, max|Δfi| = ${maxFreqErr.toFixed(4)} Hz`,
      acceptanceCriteria: 'max||z|−2.0| < 0.01 V, max|Δθ_rel| < 0.5°, max|fi−5.0| < 0.05 Hz',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-12: Hilbert Transform of a Composite Signal
  {
    const params: CTSignalParams = {
      ...BASE_CT_PARAMS,
      signalType: 'composite',
      dcOffset: 0,
      durationSec: 2.0,
      comp1: {
        enabled: true,
        type: 'cosine',
        amplitude: 1.0,
        frequencyHz: 5.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp2: {
        enabled: true,
        type: 'cosine',
        amplitude: 0.5,
        frequencyHz: 10.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
      comp3: {
        enabled: false,
        type: 'cosine',
        amplitude: 0,
        frequencyHz: 1.0,
        phaseDeg: 0,
        timeShiftSec: 0,
        expRate: -2,
      },
    };
    const h = computeContinuousHilbert(params, 801);
    let maxErr = 0;
    let rmsErrSum = 0;
    for (let i = 0; i < h.t.length; i++) {
      const ti = h.t[i];
      const expected = Math.sin(2 * Math.PI * 5 * ti) + 0.5 * Math.sin(2 * Math.PI * 10 * ti);
      const e = Math.abs(h.hilbert[i] - expected);
      if (e > maxErr) maxErr = e;
      rmsErrSum += e * e;
    }
    const rmsErr = Math.sqrt(rmsErrSum / h.t.length);
    const passed = maxErr < 0.015;

    results.push({
      id: 'CT-12',
      name: 'Hilbert Transform of a Composite Signal',
      category: 'Hilbert Transform',
      inputParams: 'x(t) = cos(2π·5t) + 0.5cos(2π·10t), T = 2.0 s, N = 801',
      theoretical: 'H{x(t)} = sin(2π·5t) + 0.5sin(2π·10t)',
      measured: `RMSE = ${rmsErr.toExponential(2)} V, max |H_num − H_theo| = ${maxErr.toExponential(2)} V`,
      errorDesc: `max|ΔH| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|H_num − (sin(2π·5t) + 0.5sin(2π·10t))| < 0.015 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-13: Audio Decoding, Channel Selection & Interval Extraction
  {
    const fs = 16000;
    const dur = 0.5;
    const N = Math.round(fs * dur);
    const L = new Float32Array(N);
    const R = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const t = i / fs;
      L[i] = 0.8 * Math.sin(2 * Math.PI * 400 * t);
      R[i] = 0.6 * Math.cos(2 * Math.PI * 800 * t);
    }

    const wavBuf = encodePcm16Wav([L, R], fs);
    const decoded = decodePcm16Wav(wavBuf, 'stereo_test.wav');
    const decL = selectAudioChannelSamples(decoded, 'left');
    const decR = selectAudioChannelSamples(decoded, 'right');
    const decM = selectAudioChannelSamples(decoded, 'mono');

    let maxLErr = 0;
    let maxRErr = 0;
    let maxMErr = 0;
    for (let i = 0; i < N; i++) {
      const eL = Math.abs(decL[i] - L[i]);
      const eR = Math.abs(decR[i] - R[i]);
      const eM = Math.abs(decM[i] - 0.5 * (L[i] + R[i]));
      if (eL > maxLErr) maxLErr = eL;
      if (eR > maxRErr) maxRErr = eR;
      if (eM > maxMErr) maxMErr = eM;
    }

    const passed =
      decoded.channels === 2 &&
      decoded.sampleRate === fs &&
      maxLErr < 2e-4 &&
      maxRErr < 2e-4 &&
      maxMErr < 2e-4;

    results.push({
      id: 'CT-13',
      name: 'Audio Decoding, Channel Selection & Interval Extraction',
      category: 'Audio Input',
      inputParams: 'Stereo 16-bit PCM WAV (fs = 16 kHz, 0.5 s): L = 0.8sin(2π·400t), R = 0.6cos(2π·800t)',
      theoretical: 'Mono = 0.5(L + R); exact L/R/Mono channel recovery within 16-bit quantization',
      measured: `Decoded ${decoded.channels}ch @ ${decoded.sampleRate} Hz, ${decoded.durationSec.toFixed(2)} s`,
      errorDesc: `max|ΔL|=${maxLErr.toExponential(1)}, max|ΔR|=${maxRErr.toExponential(1)}, max|ΔM|=${maxMErr.toExponential(1)}`,
      acceptanceCriteria: 'max|L_err| < 2e-4, max|R_err| < 2e-4, max|Mono_err| < 2e-4',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-14: Video Frame & Scanline Extraction (Y, R, G, B)
  {
    const width = 64;
    const height = 48;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        rgba[idx] = Math.round((x / (width - 1)) * 255); // R ramp along x
        rgba[idx + 1] = Math.round((y / (height - 1)) * 255); // G ramp along y
        rgba[idx + 2] = 128; // constant B
        rgba[idx + 3] = 255;
      }
    }
    const frame = { width, height, rgba };
    const rowY = extractVideoScanlineSignal(frame, 'horizontal', 20, 'luminance', false);
    const rowR = extractVideoScanlineSignal(frame, 'horizontal', 20, 'r', false);
    const colG = extractVideoScanlineSignal(frame, 'vertical', 16, 'g', false);
    const colB = extractVideoScanlineSignal(frame, 'vertical', 16, 'b', false);

    let maxYErr = 0;
    let maxRgbErr = 0;
    for (let x = 0; x < width; x++) {
      const rExp = Math.round((x / (width - 1)) * 255) / 255;
      const gExp = Math.round((20 / (height - 1)) * 255) / 255;
      const bExp = 128 / 255;
      const yExp = 0.299 * rExp + 0.587 * gExp + 0.114 * bExp;
      maxYErr = Math.max(maxYErr, Math.abs(rowY.values[x] - yExp));
      maxRgbErr = Math.max(maxRgbErr, Math.abs(rowR.values[x] - rExp));
    }
    for (let y = 0; y < height; y++) {
      const gExp = Math.round((y / (height - 1)) * 255) / 255;
      const bExp = 128 / 255;
      maxRgbErr = Math.max(
        maxRgbErr,
        Math.abs(colG.values[y] - gExp),
        Math.abs(colB.values[y] - bExp)
      );
    }

    const passed = maxYErr < 1e-6 && maxRgbErr < 1e-6;

    results.push({
      id: 'CT-14',
      name: 'Video Frame & Scanline Extraction (Y, R, G, B)',
      category: 'Video Input',
      inputParams: '64×48 RGBA frame; horizontal row y=20 & vertical col x=16',
      theoretical: 'Y = 0.299R + 0.587G + 0.114B; exact pixel-accurate R/G/B/Y extraction',
      measured: `Row len=${rowY.values.length} px, Col len=${colG.values.length} px, Y_mean=${rowY.meanValue.toFixed(4)}`,
      errorDesc: `max|ΔY|=${maxYErr.toExponential(1)}, max|ΔRGB|=${maxRgbErr.toExponential(1)}`,
      acceptanceCriteria: 'max|Y_err| < 1e-6, max|R/G/B_err| < 1e-6 across horizontal & vertical scanlines',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-15: Fourier Transform of Audio & Video-Derived Signals
  {
    const fs = 16000;
    const N = 1600; // 0.1 s
    const audioSeg = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const t = i / fs;
      audioSeg[i] = 1.0 * Math.cos(2 * Math.PI * 500 * t) + 0.6 * Math.sin(2 * Math.PI * 1200 * t);
    }
    const audioFt = computeSampledSignalFourierTransform(audioSeg, fs, 0, 2000, 401, 'Hz');
    const audioPeak500 = audioFt.dominantFrequencies.find((p) => p.frequencyHz > 0 && Math.abs(p.frequencyHz - 500) < 30);
    const audioPeak1200 = audioFt.dominantFrequencies.find((p) => p.frequencyHz > 0 && Math.abs(p.frequencyHz - 1200) < 30);

    // Video spatial scanline signal (128 px, 0.125 cycles/px)
    const L = 128;
    const rgba = new Uint8ClampedArray(L * 4);
    for (let x = 0; x < L; x++) {
      const val = Math.round((0.5 + 0.4 * Math.cos(2 * Math.PI * 0.125 * x)) * 255);
      rgba[x * 4] = val;
      rgba[x * 4 + 1] = val;
      rgba[x * 4 + 2] = val;
      rgba[x * 4 + 3] = 255;
    }
    const scanline = extractVideoScanlineSignal({ width: L, height: 1, rgba }, 'horizontal', 0, 'luminance', true);
    const videoFt = computeSampledSignalFourierTransform(scanline.values, 1.0, 0, 0.5, 401, 'cycles/px');
    const videoPosPeak = videoFt.dominantFrequencies.find((p) => p.frequencyHz > 0);

    const audioErrHz = audioPeak500 && audioPeak1200
      ? Math.max(Math.abs(audioPeak500.frequencyHz - 500), Math.abs(audioPeak1200.frequencyHz - 1200))
      : Infinity;
    const videoErrCyc = videoPosPeak ? Math.abs(videoPosPeak.frequencyHz - 0.125) : Infinity;
    const passed = audioErrHz < 5 && videoErrCyc < 0.004;

    results.push({
      id: 'CT-15',
      name: 'Fourier Transform of Audio & Video-Derived Signals',
      category: 'Media Fourier Transform',
      inputParams: 'Audio 500 Hz + 1200 Hz (0.1 s @ 16 kHz); Video spatial cosine (0.125 cyc/px, 128 px)',
      theoretical: 'Audio peaks at ±500 Hz, ±1200 Hz; Video peak at ±0.125 cyc/px',
      measured: `Audio peaks: ${audioPeak500?.frequencyHz.toFixed(1) ?? '?'} & ${audioPeak1200?.frequencyHz.toFixed(1) ?? '?'} Hz; Video peak: ${videoPosPeak?.frequencyHz.toFixed(4) ?? '?'} cyc/px`,
      errorDesc: `Δf_audio = ${audioErrHz.toFixed(2)} Hz, Δf_video = ${videoErrCyc.toFixed(5)} cyc/px`,
      acceptanceCriteria: 'Audio |Δf| < 5 Hz, Video |Δf_spatial| < 0.004 cyc/px',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // CT-16: Hilbert Transform of Audio & Video-Derived Signals
  {
    const fs = 16000;
    const N = 800; // 0.05 s -> 25 exact cycles at 500 Hz
    const audioTone = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      audioTone[i] = 0.8 * Math.cos(2 * Math.PI * 500 * (i / fs));
    }
    const audioH = computeSampledSignalHilbert(audioTone, fs, 0, true);

    // Check interior [100..700] for envelope and phase shift accuracy
    let maxAudioEnvErr = 0;
    for (let i = 100; i < N - 100; i++) {
      maxAudioEnvErr = Math.max(maxAudioEnvErr, Math.abs(audioH.instantaneousAmplitude[i] - 0.8));
    }
    const audioPhaseErr = Math.abs((audioH.measuredPhaseShiftDeg ?? 0) + 90.0);

    // Video scanline: 0.5 + 0.4 cos(2π * 0.125 * x) across 128 px
    const L = 128;
    const videoLine = new Float64Array(L);
    for (let x = 0; x < L; x++) {
      videoLine[x] = 0.5 + 0.4 * Math.cos(2 * Math.PI * 0.125 * x);
    }
    const videoH = computeSampledSignalHilbert(videoLine, 1.0, 0, true);
    let maxVideoHErr = 0;
    for (let x = 16; x < L - 16; x++) {
      const expected = 0.4 * Math.sin(2 * Math.PI * 0.125 * x);
      maxVideoHErr = Math.max(maxVideoHErr, Math.abs(videoH.hilbert[x] - expected));
    }

    const passed = audioPhaseErr < 1.5 && maxAudioEnvErr < 0.03 && maxVideoHErr < 0.03;

    results.push({
      id: 'CT-16',
      name: 'Hilbert Transform of Audio & Video-Derived Signals',
      category: 'Media Hilbert Transform',
      inputParams: 'Audio 0.8cos(2π·500t) @ 16 kHz; Video spatial 0.5 + 0.4cos(2π·0.125x) (128 px)',
      theoretical: 'Audio Δφ ≈ −90.0°, |z| ≈ 0.800; Video H{x} = 0.4sin(2π·0.125x), |z_AC| ≈ 0.400',
      measured: `Audio Δφ=${(audioH.measuredPhaseShiftDeg ?? 0).toFixed(2)}°, env_err=${maxAudioEnvErr.toFixed(4)}; Video max|ΔH|=${maxVideoHErr.toFixed(4)}`,
      errorDesc: `Audio |Δφ+90°|=${audioPhaseErr.toFixed(2)}°, Video max|ΔH|=${maxVideoHErr.toFixed(4)}`,
      acceptanceCriteria: 'Audio |Δφ+90°| < 1.5° & |env_err| < 0.03; Video max|H_err| < 0.03',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}
