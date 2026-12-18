import { zeroPhaseLowPass4th } from './audioTx';
import { applyAWGNChannel } from './channel';
import { computeSpectrum } from './fft';
import { evaluateWaveform } from './signals';
import type { SpectrumResult, WindowType } from './types';

export type AngleModMode = 'FM' | 'PM';
export type AngleWaveformType = 'sinusoid' | 'two-tone' | 'triangle' | 'square';

export interface AngleModParams {
  mode: AngleModMode;
  waveform: AngleWaveformType;
  messageAmplitude: number; // Am (V)
  messageFrequency: number; // fm (Hz) — primary tone (two-tone adds 4*fm)
  carrierAmplitude: number; // Ac (V)
  carrierFrequency: number; // fc (Hz)
  fmSensitivityHzPerV: number; // kf (Hz/V) for FM
  pmSensitivityRadPerV: number; // kp (rad/V) for PM
  samplingRate: number; // fs (Hz)
  duration: number; // T (s)
  receiverBandwidthHz: number; // Baseband LPF cutoff W_bb (Hz)
  // Pre-Emphasis (post-modulation, pre-channel)
  preEmphasisEnabled: boolean;
  preEmphasisCutoffHz: number; // f_pe (Hz), tau = 1 / (2*pi*f_pe)
  preEmphasisShelfRatio: number; // alpha = f_shelf / f_pe (e.g. 20)
  // De-Emphasis (post-demodulation, pre-output)
  deEmphasisEnabled: boolean;
  matchDeEmphasisToPre: boolean;
  deEmphasisCutoffHz: number; // f_de (Hz)
  // Channel
  channelGain: number; // g
  channelSnrDb: number; // SNR (dB)
  channelSeed: number;
  // Link Budget Parameters
  txPowerDbm: number; // P_tx (dBm)
  txAntennaGainDbi: number; // G_tx (dBi)
  rxAntennaGainDbi: number; // G_rx (dBi)
  operatingFreqMhz: number; // f_op (MHz)
  distanceKm: number; // d (km)
  additionalLossesDb: number; // L_sys (dB)
  rxSensitivityDbm: number; // P_sens (dBm)
  // Noise Figure Parameters
  receiverNoiseFigureDb: number; // NF (dB)
  referenceTempK: number; // T0 (K)
  coupleNoiseFigureToChannel: boolean;
  windowType: WindowType;
}

export interface LinkBudgetRow {
  label: string;
  symbol: string;
  value: string;
  unit: string;
  kind: 'Configured Input' | 'Calculated Result';
  equation: string;
}

export interface LinkBudgetResult {
  txPowerDbm: number;
  txPowerW: number;
  txAntennaGainDbi: number;
  rxAntennaGainDbi: number;
  eirpDbm: number;
  operatingFreqMhz: number;
  wavelengthM: number;
  distanceKm: number;
  fsplDb: number;
  additionalLossesDb: number;
  totalLossesDb: number;
  overallLinkGainDb: number;
  receivedPowerDbm: number;
  receivedPowerW: number;
  rxSensitivityDbm: number;
  linkMarginDb: number;
  linkCloses: boolean;
  tableRows: LinkBudgetRow[];
  stageLabels: string[];
  stagePowersDbm: number[];
  distanceCurveKm: number[];
  distanceCurvePrxDbm: number[];
}

export interface NoiseFigureResult {
  noiseFigureDb: number;
  noiseFactorLinear: number;
  referenceTempK: number;
  equivalentNoiseTempK: number;
  rfBandwidthHz: number;
  thermalNoiseFloorDbm: number;
  addedReceiverNoiseDbm: number;
  totalOutputNoiseDbm: number;
  inputSnrDb: number;
  inputSnrLinear: number;
  outputSnrDb: number;
  outputSnrLinear: number;
  snrDegradationDb: number;
  effectiveChannelSnrDb: number;
  sweepNfDb: number[];
  sweepSnrOutDb: number[];
}

export interface FilterResponseCurve {
  freqsHz: number[];
  preEmphasisDb: number[];
  deEmphasisDb: number[];
  combinedDb: number[];
}

export interface AngleModMetrics {
  peakDeviationHz: number; // Delta f (Hz)
  preEmphasizedPeakDevHz: number;
  modulationIndexBeta: number; // beta = Delta f / fm (FM) or kp * Am (PM)
  carsonBandwidthHz: number; // B_T = 2 * (Delta f + W_msg)
  preEmphasizedCarsonBwHz: number;
  nyquistLimitHz: number;
  isNyquistValid: boolean;
  preEmphasisTauMs: number;
  deEmphasisTauMs: number;
  preEmphasisShelfHz: number;
  transmittedPowerW: number;
  receivedSignalPowerW: number;
  channelNoisePowerW: number;
  measuredChannelSnrDb: number;
  // Recovered before De-Emphasis
  beforeDeRmseV: number;
  beforeDeCorrelation: number;
  beforeDeOutputSnrDb: number;
  // Recovered after De-Emphasis (final)
  afterDeRmseV: number;
  afterDeCorrelation: number;
  afterDeOutputSnrDb: number;
  deEmphasisSnrGainDb: number;
  // High-frequency noise power ratio (> f_pe)
  highFreqNoiseReductionDb: number;
}

export interface AngleModSimulationResult {
  t: Float64Array;
  message: Float64Array;
  carrier: Float64Array;
  modulated: Float64Array; // Before Pre-Emphasis
  preEmphasized: Float64Array; // After Pre-Emphasis (before channel)
  received: Float64Array; // After AWGN Channel
  demodBeforeDe: Float64Array; // Demodulated before De-Emphasis
  demodAfterDe: Float64Array; // Final recovered message after De-Emphasis
  spectrumMessage: SpectrumResult;
  spectrumModulated: SpectrumResult;
  spectrumPreEmphasized: SpectrumResult;
  spectrumDemodBeforeDe: SpectrumResult;
  spectrumDemodAfterDe: SpectrumResult;
  filterResponse: FilterResponseCurve;
  linkBudget: LinkBudgetResult;
  noiseFigure: NoiseFigureResult;
  metrics: AngleModMetrics;
}

const SPEED_OF_LIGHT = 299_792_458; // m/s
const BOLTZMANN_K = 1.380649e-23; // J/K

/**
 * Evaluates the baseband message waveform for FM / PM labs.
 */
export function evaluateAngleMessage(
  waveform: AngleWaveformType,
  amplitude: number,
  frequency: number,
  t: number
): number {
  if (waveform === 'two-tone') {
    return (
      0.5 * amplitude * Math.cos(2 * Math.PI * frequency * t) +
      0.5 * amplitude * Math.cos(2 * Math.PI * (4 * frequency) * t)
    );
  }
  return evaluateWaveform(waveform, amplitude, frequency, 0, 0, 0.5, t);
}

/**
 * Computes exact bilinear first-order pre-emphasis / de-emphasis filter coefficients.
 *
 * Continuous-time prototypes:
 *   H_pe(s) = (1 + s / w_pe) / (1 + s / w_shelf)
 *   H_de(s) = (1 + s / w_shelf) / (1 + s / w_pe) = 1 / H_pe(s)
 *
 * Because H_de(z) = 1 / H_pe(z) identically at all discrete frequencies,
 * their cascade is exactly flat (0 dB magnitude, 0 rad phase) under ideal conditions.
 */
export function computeEmphasisBilinearCoeffs(
  fs: number,
  cornerHz: number,
  shelfRatio: number,
  kind: 'pre' | 'de'
): { b0: number; b1: number; a1: number; cornerHz: number; shelfHz: number } {
  const safeFs = Math.max(100, fs);
  const f1 = Math.min(0.42 * safeFs, Math.max(2, cornerHz));
  const f2 = Math.min(0.47 * safeFs, Math.max(f1 * 1.5, f1 * Math.max(2, shelfRatio)));

  const k1 = Math.tan((Math.PI * f1) / safeFs);
  const k2 = Math.tan((Math.PI * f2) / safeFs);

  if (kind === 'pre') {
    // H_pe(z) = (k2/k1) * [(k1 + 1) + (k1 - 1)z^-1] / [(k2 + 1) + (k2 - 1)z^-1]
    const denom = k2 + 1;
    const scale = k2 / k1;
    return {
      b0: (scale * (k1 + 1)) / denom,
      b1: (scale * (k1 - 1)) / denom,
      a1: (k2 - 1) / denom,
      cornerHz: f1,
      shelfHz: f2,
    };
  }

  // H_de(z) = (k1/k2) * [(k2 + 1) + (k2 - 1)z^-1] / [(k1 + 1) + (k1 - 1)z^-1]
  const denom = k1 + 1;
  const scale = k1 / k2;
  return {
    b0: (scale * (k2 + 1)) / denom,
    b1: (scale * (k2 - 1)) / denom,
    a1: (k1 - 1) / denom,
    cornerHz: f1,
    shelfHz: f2,
  };
}

/**
 * Applies a 1st-order IIR filter y[n] = b0*x[n] + b1*x[n-1] - a1*y[n-1]
 * with steady-state DC initialization x[-1] = y[-1] = x[0].
 */
export function runFirstOrderIIR(
  input: Float64Array,
  coeff: { b0: number; b1: number; a1: number }
): Float64Array {
  const N = input.length;
  const out = new Float64Array(N);
  if (N === 0) return out;

  let xPrev = input[0];
  let yPrev = input[0];
  const { b0, b1, a1 } = coeff;

  for (let n = 0; n < N; n++) {
    const xCurr = input[n];
    const yCurr = b0 * xCurr + b1 * xPrev - a1 * yPrev;
    out[n] = yCurr;
    xPrev = xCurr;
    yPrev = yCurr;
  }
  return out;
}

export function applyPreEmphasisFilter(
  signal: Float64Array,
  fs: number,
  cornerHz: number,
  shelfRatio = 20
): Float64Array {
  const coeff = computeEmphasisBilinearCoeffs(fs, cornerHz, shelfRatio, 'pre');
  return runFirstOrderIIR(signal, coeff);
}

export function applyDeEmphasisFilter(
  signal: Float64Array,
  fs: number,
  cornerHz: number,
  shelfRatio = 20
): Float64Array {
  const coeff = computeEmphasisBilinearCoeffs(fs, cornerHz, shelfRatio, 'de');
  return runFirstOrderIIR(signal, coeff);
}

export function computeFilterResponseCurve(
  fs: number,
  preCornerHz: number,
  deCornerHz: number,
  shelfRatio: number,
  maxFreqHz: number
): FilterResponseCurve {
  const preCoeff = computeEmphasisBilinearCoeffs(fs, preCornerHz, shelfRatio, 'pre');
  const deCoeff = computeEmphasisBilinearCoeffs(fs, deCornerHz, shelfRatio, 'de');

  const points = 180;
  const freqsHz: number[] = [];
  const preEmphasisDb: number[] = [];
  const deEmphasisDb: number[] = [];
  const combinedDb: number[] = [];

  const evalMag = (
    c: { b0: number; b1: number; a1: number },
    omega: number
  ): number => {
    const cosW = Math.cos(omega);
    const sinW = Math.sin(omega);
    const numRe = c.b0 + c.b1 * cosW;
    const numIm = -c.b1 * sinW;
    const denRe = 1 + c.a1 * cosW;
    const denIm = -c.a1 * sinW;
    return Math.hypot(numRe, numIm) / Math.max(1e-12, Math.hypot(denRe, denIm));
  };

  const upper = Math.min(fs * 0.45, Math.max(50, maxFreqHz));
  for (let i = 0; i <= points; i++) {
    const f = 1 + (i / points) * (upper - 1);
    const omega = (2 * Math.PI * f) / fs;
    const mPre = evalMag(preCoeff, omega);
    const mDe = evalMag(deCoeff, omega);
    freqsHz.push(f);
    preEmphasisDb.push(20 * Math.log10(Math.max(1e-9, mPre)));
    deEmphasisDb.push(20 * Math.log10(Math.max(1e-9, mDe)));
    combinedDb.push(20 * Math.log10(Math.max(1e-9, mPre * mDe)));
  }

  return { freqsHz, preEmphasisDb, deEmphasisDb, combinedDb };
}

/**
 * Computes RF Link Budget using exact Free-Space Path Loss:
 *   FSPL(dB) = 20*log10(4 * pi * d_m * f_Hz / c)
 *   P_rx(dBm) = P_tx(dBm) + G_tx(dBi) + G_rx(dBi) - FSPL(dB) - L_sys(dB)
 *   Link Margin(dB) = P_rx(dBm) - P_sens(dBm)
 */
export function computeLinkBudget(params: {
  txPowerDbm: number;
  txAntennaGainDbi: number;
  rxAntennaGainDbi: number;
  operatingFreqMhz: number;
  distanceKm: number;
  additionalLossesDb: number;
  rxSensitivityDbm: number;
}): LinkBudgetResult {
  const txPowerDbm = params.txPowerDbm;
  const txPowerW = Math.pow(10, (txPowerDbm - 30) / 10);
  const txAntennaGainDbi = params.txAntennaGainDbi;
  const rxAntennaGainDbi = params.rxAntennaGainDbi;
  const operatingFreqMhz = Math.max(0.1, params.operatingFreqMhz);
  const distanceKm = Math.max(0.01, params.distanceKm);
  const additionalLossesDb = Math.max(0, params.additionalLossesDb);
  const rxSensitivityDbm = params.rxSensitivityDbm;

  const freqHz = operatingFreqMhz * 1e6;
  const distM = distanceKm * 1000;
  const wavelengthM = SPEED_OF_LIGHT / freqHz;
  const fsplDb = 20 * Math.log10((4 * Math.PI * distM * freqHz) / SPEED_OF_LIGHT);

  const eirpDbm = txPowerDbm + txAntennaGainDbi;
  const totalLossesDb = fsplDb + additionalLossesDb;
  const overallLinkGainDb = txAntennaGainDbi + rxAntennaGainDbi - totalLossesDb;
  const receivedPowerDbm = txPowerDbm + overallLinkGainDb;
  const receivedPowerW = Math.pow(10, (receivedPowerDbm - 30) / 10);
  const linkMarginDb = receivedPowerDbm - rxSensitivityDbm;
  const linkCloses = linkMarginDb >= 0;

  const stageLabels = [
    'Tx Output (P_tx)',
    'After Tx Ant (EIRP)',
    'After FSPL',
    'After Sys Losses',
    'Rx Output (P_rx)',
  ];
  const stagePowersDbm = [
    txPowerDbm,
    eirpDbm,
    eirpDbm - fsplDb,
    eirpDbm - fsplDb - additionalLossesDb,
    receivedPowerDbm,
  ];

  // Distance sweep curve around current distance
  const distanceCurveKm: number[] = [];
  const distanceCurvePrxDbm: number[] = [];
  const maxSweepKm = Math.max(20, distanceKm * 2);
  for (let i = 1; i <= 60; i++) {
    const dKm = (i / 60) * maxSweepKm;
    const dM = dKm * 1000;
    const fspl = 20 * Math.log10((4 * Math.PI * dM * freqHz) / SPEED_OF_LIGHT);
    distanceCurveKm.push(dKm);
    distanceCurvePrxDbm.push(
      txPowerDbm + txAntennaGainDbi + rxAntennaGainDbi - fspl - additionalLossesDb
    );
  }

  const formatPower = (w: number): string => {
    if (w >= 1) return `${w.toFixed(3)} W`;
    if (w >= 1e-3) return `${(w * 1e3).toFixed(3)} mW`;
    if (w >= 1e-6) return `${(w * 1e6).toFixed(3)} µW`;
    if (w >= 1e-9) return `${(w * 1e9).toFixed(3)} nW`;
    return `${w.toExponential(2)} W`;
  };

  const tableRows: LinkBudgetRow[] = [
    {
      label: 'Transmitter Output Power',
      symbol: 'P_tx',
      value: `${txPowerDbm.toFixed(2)} dBm (${formatPower(txPowerW)})`,
      unit: 'dBm / W',
      kind: 'Configured Input',
      equation: 'P_W = 10^((P_dBm − 30) / 10)',
    },
    {
      label: 'Transmitter Antenna Gain',
      symbol: 'G_tx',
      value: `+${txAntennaGainDbi.toFixed(2)}`,
      unit: 'dBi',
      kind: 'Configured Input',
      equation: 'EIRP = P_tx + G_tx',
    },
    {
      label: 'Effective Isotropic Radiated Power',
      symbol: 'EIRP',
      value: `${eirpDbm.toFixed(2)}`,
      unit: 'dBm',
      kind: 'Calculated Result',
      equation: 'EIRP = P_tx + G_tx',
    },
    {
      label: 'Operating Frequency & Wavelength',
      symbol: 'f_op / λ',
      value: `${operatingFreqMhz.toFixed(1)} MHz (λ = ${wavelengthM.toFixed(3)} m)`,
      unit: 'MHz / m',
      kind: 'Configured Input',
      equation: 'λ = c / f_op',
    },
    {
      label: 'Transmission Distance',
      symbol: 'd',
      value: `${distanceKm.toFixed(2)}`,
      unit: 'km',
      kind: 'Configured Input',
      equation: 'Line-of-sight range',
    },
    {
      label: 'Free-Space Path Loss',
      symbol: 'FSPL',
      value: `${fsplDb.toFixed(2)}`,
      unit: 'dB',
      kind: 'Calculated Result',
      equation: '20·log10(4π·d·f / c) = 20·log10(d_km) + 20·log10(f_MHz) + 32.45',
    },
    {
      label: 'Additional System / Channel Losses',
      symbol: 'L_sys',
      value: `${additionalLossesDb.toFixed(2)}`,
      unit: 'dB',
      kind: 'Configured Input',
      equation: 'Feeder, fade & implementation losses',
    },
    {
      label: 'Receiver Antenna Gain',
      symbol: 'G_rx',
      value: `+${rxAntennaGainDbi.toFixed(2)}`,
      unit: 'dBi',
      kind: 'Configured Input',
      equation: 'Included in received power sum',
    },
    {
      label: 'Overall Link Gain (Net Path)',
      symbol: 'G_link',
      value: `${overallLinkGainDb.toFixed(2)}`,
      unit: 'dB',
      kind: 'Calculated Result',
      equation: 'G_tx + G_rx − FSPL − L_sys',
    },
    {
      label: 'Received Signal Power',
      symbol: 'P_rx',
      value: `${receivedPowerDbm.toFixed(2)} dBm (${formatPower(receivedPowerW)})`,
      unit: 'dBm / W',
      kind: 'Calculated Result',
      equation: 'P_tx + G_tx + G_rx − FSPL − L_sys',
    },
    {
      label: 'Receiver Sensitivity Threshold',
      symbol: 'P_sens',
      value: `${rxSensitivityDbm.toFixed(2)}`,
      unit: 'dBm',
      kind: 'Configured Input',
      equation: 'Minimum required received signal level',
    },
    {
      label: 'Link Margin',
      symbol: 'M_link',
      value: `${linkMarginDb >= 0 ? '+' : ''}${linkMarginDb.toFixed(2)} (${linkCloses ? 'CLOSES' : 'OUTAGE'})`,
      unit: 'dB',
      kind: 'Calculated Result',
      equation: 'M_link = P_rx − P_sens',
    },
  ];

  return {
    txPowerDbm,
    txPowerW,
    txAntennaGainDbi,
    rxAntennaGainDbi,
    eirpDbm,
    operatingFreqMhz,
    wavelengthM,
    distanceKm,
    fsplDb,
    additionalLossesDb,
    totalLossesDb,
    overallLinkGainDb,
    receivedPowerDbm,
    receivedPowerW,
    rxSensitivityDbm,
    linkMarginDb,
    linkCloses,
    tableRows,
    stageLabels,
    stagePowersDbm,
    distanceCurveKm,
    distanceCurvePrxDbm,
  };
}

/**
 * Computes Receiver Noise Figure, Noise Factor, Equivalent Noise Temperature,
 * and Input-to-Output SNR degradation:
 *   F = SNR_in / SNR_out = 10^(NF / 10)
 *   NF = 10 * log10(F)
 *   T_e = T_0 * (F - 1)
 */
export function computeNoiseFigureAnalysis(params: {
  receiverNoiseFigureDb: number;
  referenceTempK: number;
  inputSnrDb: number;
  rfBandwidthHz: number;
}): NoiseFigureResult {
  const noiseFigureDb = Math.max(0, params.receiverNoiseFigureDb);
  const noiseFactorLinear = Math.pow(10, noiseFigureDb / 10);
  const referenceTempK = Math.max(10, params.referenceTempK);
  const equivalentNoiseTempK = referenceTempK * (noiseFactorLinear - 1);
  const rfBandwidthHz = Math.max(10, params.rfBandwidthHz);

  const thermalNoiseW = BOLTZMANN_K * referenceTempK * rfBandwidthHz;
  const thermalNoiseFloorDbm = 10 * Math.log10(thermalNoiseW * 1000);
  const addedNoiseW = Math.max(1e-30, BOLTZMANN_K * equivalentNoiseTempK * rfBandwidthHz);
  const addedReceiverNoiseDbm =
    noiseFactorLinear > 1.00001
      ? 10 * Math.log10(addedNoiseW * 1000)
      : -Infinity;
  const totalOutputNoiseDbm = thermalNoiseFloorDbm + noiseFigureDb;

  const inputSnrDb = params.inputSnrDb;
  const inputSnrLinear = Math.pow(10, inputSnrDb / 10);
  const outputSnrLinear = inputSnrLinear / noiseFactorLinear;
  const outputSnrDb = inputSnrDb - noiseFigureDb;
  const snrDegradationDb = inputSnrDb - outputSnrDb;

  const sweepNfDb: number[] = [];
  const sweepSnrOutDb: number[] = [];
  for (let nf = 0; nf <= 15; nf += 0.5) {
    sweepNfDb.push(nf);
    sweepSnrOutDb.push(inputSnrDb - nf);
  }

  return {
    noiseFigureDb,
    noiseFactorLinear,
    referenceTempK,
    equivalentNoiseTempK,
    rfBandwidthHz,
    thermalNoiseFloorDbm,
    addedReceiverNoiseDbm,
    totalOutputNoiseDbm,
    inputSnrDb,
    inputSnrLinear,
    outputSnrDb,
    outputSnrLinear,
    snrDegradationDb,
    effectiveChannelSnrDb: outputSnrDb,
    sweepNfDb,
    sweepSnrOutDb,
  };
}

function computeRecoveryStats(
  reference: Float64Array,
  recovered: Float64Array,
  skipRatio = 0.08
): { rmse: number; correlation: number; outputSnrDb: number } {
  const N = Math.min(reference.length, recovered.length);
  const start = Math.min(Math.floor(N * skipRatio), Math.floor(N * 0.2));
  const count = N - start;
  if (count <= 4) return { rmse: 0, correlation: 1, outputSnrDb: 60 };

  let sumRef = 0;
  let sumRec = 0;
  for (let i = start; i < N; i++) {
    sumRef += reference[i];
    sumRec += recovered[i];
  }
  const meanRef = sumRef / count;
  const meanRec = sumRec / count;

  let cov = 0;
  let varRef = 0;
  let varRec = 0;
  let sumSqErr = 0;
  let sumSqRef = 0;

  for (let i = start; i < N; i++) {
    const r = reference[i];
    const y = recovered[i];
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
  const rmse = Math.sqrt(sumSqErr / count);
  const outputSnrDb =
    sumSqErr > 1e-18 && sumSqRef > 0 ? 10 * Math.log10(sumSqRef / sumSqErr) : 80;

  return { rmse, correlation, outputSnrDb };
}

function lowPassPadded(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  cycleSamples = 16,
  pad = 128
): Float64Array {
  const N = signal.length;
  if (N < 8) return zeroPhaseLowPass4th(signal, fs, cutoffHz);
  const M = Math.max(4, Math.min(N, cycleSamples));
  let sumStart = 0;
  let sumEnd = 0;
  for (let i = 0; i < M; i++) {
    sumStart += signal[i];
    sumEnd += signal[N - 1 - i];
  }
  const meanStart = sumStart / M;
  const meanEnd = sumEnd / M;
  const p = Math.min(pad, N);
  const ext = new Float64Array(N + 2 * p);
  ext.fill(meanStart, 0, p);
  ext.set(signal, p);
  ext.fill(meanEnd, p + N);
  const filtered = zeroPhaseLowPass4th(ext, fs, cutoffHz);
  return filtered.slice(p, p + N);
}

/**
 * Extracts unwrapped instantaneous phase from a modulated passband signal s(t)
 * centered at carrier fc using Quadrature I/Q downconversion with carrier-phase-continuous
 * boundary padding so 2*fc mixer terms produce zero step-response transients.
 */
function extractPassbandPhase(
  passband: Float64Array,
  fs: number,
  fc: number,
  ifCutoffHz: number
): { iBase: Float64Array; qBase: Float64Array; phaseUnwrapped: Float64Array } {
  const N = passband.length;
  const M = Math.max(6, Math.min(N, Math.round(fs / Math.max(100, fc))));
  let i0 = 0;
  let q0 = 0;
  let i1 = 0;
  let q1 = 0;
  for (let n = 0; n < M; n++) {
    const w0 = (2 * Math.PI * fc * n) / fs;
    i0 += passband[n] * Math.cos(w0);
    q0 += -passband[n] * Math.sin(w0);
    const k = N - 1 - n;
    const w1 = (2 * Math.PI * fc * k) / fs;
    i1 += passband[k] * Math.cos(w1);
    q1 += -passband[k] * Math.sin(w1);
  }
  const amp0 = (2 * Math.hypot(i0, q0)) / M;
  const amp1 = (2 * Math.hypot(i1, q1)) / M;
  const phi0 = Math.atan2(q0, i0);
  const phi1 = Math.atan2(q1, i1);

  const p = Math.min(128, N);
  const extI = new Float64Array(N + 2 * p);
  const extQ = new Float64Array(N + 2 * p);
  for (let n = -p; n < N + p; n++) {
    const wct = (2 * Math.PI * fc * n) / fs;
    const s =
      n < 0
        ? amp0 * Math.cos(wct + phi0)
        : n >= N
          ? amp1 * Math.cos(wct + phi1)
          : passband[n];
    extI[n + p] = s * Math.cos(wct);
    extQ[n + p] = -s * Math.sin(wct);
  }

  const safeIf = Math.min(0.45 * fs, Math.max(100, ifCutoffHz));
  const iBase = zeroPhaseLowPass4th(extI, fs, safeIf).slice(p, p + N);
  const qBase = zeroPhaseLowPass4th(extQ, fs, safeIf).slice(p, p + N);

  const phaseUnwrapped = new Float64Array(N);
  let prevWrapped = Math.atan2(qBase[0] ?? 0, iBase[0] ?? 1);
  let acc = prevWrapped;
  phaseUnwrapped[0] = acc;

  for (let n = 1; n < N; n++) {
    const wrapped = Math.atan2(qBase[n], iBase[n]);
    let delta = wrapped - prevWrapped;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    acc += delta;
    phaseUnwrapped[n] = acc;
    prevWrapped = wrapped;
  }

  return { iBase, qBase, phaseUnwrapped };
}

/**
 * Computes instantaneous frequency deviation (Hz) directly from quadrature I/Q samples
 * using complex conjugate phase differences.
 */
function computeInstFreqFromIQ(
  iBase: Float64Array,
  qBase: Float64Array,
  fs: number
): Float64Array {
  const N = iBase.length;
  const instFreq = new Float64Array(N);
  const scale = fs / (2 * Math.PI);

  for (let n = 1; n < N; n++) {
    const reProd = iBase[n] * iBase[n - 1] + qBase[n] * qBase[n - 1];
    const imProd = qBase[n] * iBase[n - 1] - iBase[n] * qBase[n - 1];
    instFreq[n] = Math.atan2(imProd, reProd) * scale;
  }
  instFreq[0] = instFreq[1] ?? 0;
  return instFreq;
}

/**
 * Runs the full end-to-end FM or PM simulation following the required chain:
 *   FM/PM Transmitter -> Pre-Emphasis -> Communication Channel -> FM/PM Receiver -> De-Emphasis -> Final Recovered Message
 */
export function simulateAngleModulation(params: AngleModParams): AngleModSimulationResult {
  const fs = Math.max(8000, params.samplingRate);
  const duration = Math.max(0.02, params.duration);
  const N = Math.max(256, Math.round(fs * duration));

  const Am = Math.max(0.05, params.messageAmplitude);
  const fm = Math.max(5, params.messageFrequency);
  const Ac = Math.max(0.1, params.carrierAmplitude);
  const fc = Math.max(800, Math.min(0.42 * fs, params.carrierFrequency));
  const kf = Math.max(10, params.fmSensitivityHzPerV);
  const kp = Math.max(0.05, params.pmSensitivityRadPerV);
  const Wbb = Math.min(0.42 * fs, Math.max(200, params.receiverBandwidthHz));

  const t = new Float64Array(N);
  const message = new Float64Array(N);
  const carrier = new Float64Array(N);
  const modulated = new Float64Array(N);

  // 1. Message + FM / PM Transmitter Modulation
  let fmPhaseAcc = 0;
  const dt = 1 / fs;
  let peakMsgAbs = 0;

  for (let n = 0; n < N; n++) {
    const tn = n * dt;
    t[n] = tn;
    const mVal = evaluateAngleMessage(params.waveform, Am, fm, tn);
    message[n] = mVal;
    const absM = Math.abs(mVal);
    if (absM > peakMsgAbs) peakMsgAbs = absM;

    const wct = 2 * Math.PI * fc * tn;
    carrier[n] = Ac * Math.cos(wct);

    if (params.mode === 'FM') {
      if (n > 0) {
        fmPhaseAcc += 2 * Math.PI * kf * 0.5 * (message[n] + message[n - 1]) * dt;
      }
      modulated[n] = Ac * Math.cos(wct + fmPhaseAcc);
    } else {
      const pmPhase = kp * mVal;
      modulated[n] = Ac * Math.cos(wct + pmPhase);
    }
  }

  // Theoretical deviation & Carson bandwidth before pre-emphasis
  const effectiveMsgFreq =
    params.waveform === 'two-tone' ? 4 * fm : fm;
  const peakDeviationHz =
    params.mode === 'FM'
      ? kf * peakMsgAbs
      : kp * peakMsgAbs * effectiveMsgFreq;
  const modulationIndexBeta =
    params.mode === 'FM'
      ? peakDeviationHz / Math.max(1, fm)
      : kp * peakMsgAbs;
  const msgBandHz =
    params.waveform === 'two-tone'
      ? 4 * fm
      : params.waveform === 'sinusoid'
        ? fm
        : 3 * fm;
  const carsonBandwidthHz = 2 * (peakDeviationHz + msgBandHz);

  // 2. Post-Modulation Pre-Emphasis Stage (operates directly on modulated RF signal)
  const shelfRatio = Math.max(2, params.preEmphasisShelfRatio);
  const preEmphasisCutoffHz = Math.max(5, params.preEmphasisCutoffHz);
  const deEmphasisCutoffHz = params.matchDeEmphasisToPre
    ? preEmphasisCutoffHz
    : Math.max(5, params.deEmphasisCutoffHz);

  let preEmphasized: Float64Array;
  let preEmphasizedPeakDevHz = peakDeviationHz;

  if (params.preEmphasisEnabled) {
    // Extract modulated angle/frequency from s_mod(t) using passband I/Q extraction
    const extractIfCutoff = Math.min(0.48 * fc, Math.max(peakDeviationHz + 1.5 * msgBandHz, 0.38 * fc));
    const { iBase, qBase, phaseUnwrapped } = extractPassbandPhase(
      modulated,
      fs,
      fc,
      extractIfCutoff
    );

    preEmphasized = new Float64Array(N);
    if (params.mode === 'FM') {
      const instFreq = computeInstFreqFromIQ(iBase, qBase, fs);
      const instFreqPe = applyPreEmphasisFilter(
        instFreq,
        fs,
        preEmphasisCutoffHz,
        shelfRatio
      );
      let phiPe = phaseUnwrapped[0];
      let maxAbsFreq = 0;
      for (let n = 0; n < N; n++) {
        if (n > 0) {
          phiPe += 2 * Math.PI * 0.5 * (instFreqPe[n] + instFreqPe[n - 1]) * dt;
        }
        const af = Math.abs(instFreqPe[n]);
        if (af > maxAbsFreq) maxAbsFreq = af;
        preEmphasized[n] = Ac * Math.cos(2 * Math.PI * fc * t[n] + phiPe);
      }
      preEmphasizedPeakDevHz = maxAbsFreq;
    } else {
      const phasePe = applyPreEmphasisFilter(
        phaseUnwrapped,
        fs,
        preEmphasisCutoffHz,
        shelfRatio
      );
      let maxAbsFreq = 0;
      for (let n = 0; n < N; n++) {
        if (n > 0) {
          const instF = Math.abs(((phasePe[n] - phasePe[n - 1]) * fs) / (2 * Math.PI));
          if (instF > maxAbsFreq) maxAbsFreq = instF;
        }
        preEmphasized[n] = Ac * Math.cos(2 * Math.PI * fc * t[n] + phasePe[n]);
      }
      preEmphasizedPeakDevHz = maxAbsFreq;
    }
  } else {
    preEmphasized = new Float64Array(modulated);
  }

  const preEmphasizedCarsonBwHz = 2 * (preEmphasizedPeakDevHz + msgBandHz);

  // 3. Link Budget & Noise Figure Supporting Calculations
  const linkBudget = computeLinkBudget({
    txPowerDbm: params.txPowerDbm,
    txAntennaGainDbi: params.txAntennaGainDbi,
    rxAntennaGainDbi: params.rxAntennaGainDbi,
    operatingFreqMhz: params.operatingFreqMhz,
    distanceKm: params.distanceKm,
    additionalLossesDb: params.additionalLossesDb,
    rxSensitivityDbm: params.rxSensitivityDbm,
  });

  const noiseFigure = computeNoiseFigureAnalysis({
    receiverNoiseFigureDb: params.receiverNoiseFigureDb,
    referenceTempK: params.referenceTempK,
    inputSnrDb: params.channelSnrDb,
    rfBandwidthHz: preEmphasizedCarsonBwHz,
  });

  // 4. Communication Channel (Attenuation + AWGN)
  const effectiveChannelSnrDb = params.coupleNoiseFigureToChannel
    ? noiseFigure.effectiveChannelSnrDb
    : params.channelSnrDb;

  const channel = applyAWGNChannel(
    preEmphasized,
    params.channelGain,
    effectiveChannelSnrDb,
    params.channelSeed
  );
  const received = channel.received;

  // 5. FM / PM Receiver Demodulation on noisy received signal r(t)
  const rxIfCutoff = Math.min(
    0.52 * fc,
    Math.max(preEmphasizedPeakDevHz + 1.2 * Wbb, 1.25 * Wbb)
  );
  const { iBase: rxI, qBase: rxQ, phaseUnwrapped: rxPhase } = extractPassbandPhase(
    received,
    fs,
    fc,
    rxIfCutoff
  );

  let rawDemod: Float64Array;
  if (params.mode === 'FM') {
    const rxInstFreq = computeInstFreqFromIQ(rxI, rxQ, fs);
    rawDemod = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      rawDemod[n] = rxInstFreq[n] / kf;
    }
  } else {
    rawDemod = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      rawDemod[n] = rxPhase[n] / kp;
    }
  }

  // Baseband post-detection LPF up to Wbb
  const demodBeforeDe = lowPassPadded(rawDemod, fs, Wbb, 4, 128);

  // 6. De-Emphasis Stage (after FM/PM demodulation, before final recovered output)
  const demodAfterDe = params.deEmphasisEnabled
    ? applyDeEmphasisFilter(demodBeforeDe, fs, deEmphasisCutoffHz, shelfRatio)
    : new Float64Array(demodBeforeDe);

  // 7. Spectra (zero-padded for sharp frequency resolution)
  const targetFft = Math.min(16384, Math.max(4096, N * 2));
  const spectrumMessage = computeSpectrum(message, fs, params.windowType, targetFft);
  const spectrumModulated = computeSpectrum(modulated, fs, params.windowType, targetFft);
  const spectrumPreEmphasized = computeSpectrum(
    preEmphasized,
    fs,
    params.windowType,
    targetFft
  );
  const spectrumDemodBeforeDe = computeSpectrum(
    demodBeforeDe,
    fs,
    params.windowType,
    targetFft
  );
  const spectrumDemodAfterDe = computeSpectrum(
    demodAfterDe,
    fs,
    params.windowType,
    targetFft
  );

  const filterResponse = computeFilterResponseCurve(
    fs,
    preEmphasisCutoffHz,
    deEmphasisCutoffHz,
    shelfRatio,
    Math.max(Wbb * 1.4, 2500)
  );

  // 8. Recovery & High-Frequency Noise Metrics
  const beforeStats = computeRecoveryStats(message, demodBeforeDe, 0.08);
  const afterStats = computeRecoveryStats(message, demodAfterDe, 0.08);

  // Measure high-frequency noise reduction above f_pe (excluding primary message tone bins)
  const errBefore = new Float64Array(N);
  const errAfter = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    errBefore[n] = demodBeforeDe[n] - message[n];
    errAfter[n] = demodAfterDe[n] - message[n];
  }
  const specErrBefore = computeSpectrum(errBefore, fs, 'hann', targetFft);
  const specErrAfter = computeSpectrum(errAfter, fs, 'hann', targetFft);
  let hfNoiseBefore = 0;
  let hfNoiseAfter = 0;
  for (let k = 0; k < specErrBefore.freqsSingle.length; k++) {
    const f = specErrBefore.freqsSingle[k];
    if (f >= preEmphasisCutoffHz && f <= Wbb) {
      const a1 = specErrBefore.ampSingle[k];
      const a2 = specErrAfter.ampSingle[k];
      hfNoiseBefore += a1 * a1;
      hfNoiseAfter += a2 * a2;
    }
  }
  const highFreqNoiseReductionDb =
    hfNoiseAfter > 1e-18 && hfNoiseBefore > 1e-18
      ? 10 * Math.log10(hfNoiseBefore / hfNoiseAfter)
      : 0;

  const preCoeffs = computeEmphasisBilinearCoeffs(
    fs,
    preEmphasisCutoffHz,
    shelfRatio,
    'pre'
  );
  const nyquistLimitHz = fs / 2;
  const isNyquistValid = nyquistLimitHz > fc + preEmphasizedPeakDevHz + msgBandHz;

  return {
    t,
    message,
    carrier,
    modulated,
    preEmphasized,
    received,
    demodBeforeDe,
    demodAfterDe,
    spectrumMessage,
    spectrumModulated,
    spectrumPreEmphasized,
    spectrumDemodBeforeDe,
    spectrumDemodAfterDe,
    filterResponse,
    linkBudget,
    noiseFigure,
    metrics: {
      peakDeviationHz,
      preEmphasizedPeakDevHz,
      modulationIndexBeta,
      carsonBandwidthHz,
      preEmphasizedCarsonBwHz,
      nyquistLimitHz,
      isNyquistValid,
      preEmphasisTauMs: (1 / (2 * Math.PI * preEmphasisCutoffHz)) * 1000,
      deEmphasisTauMs: (1 / (2 * Math.PI * deEmphasisCutoffHz)) * 1000,
      preEmphasisShelfHz: preCoeffs.shelfHz,
      transmittedPowerW: channel.transmittedPowerW,
      receivedSignalPowerW: channel.attenuatedSignalPowerW,
      channelNoisePowerW: channel.noisePowerW,
      measuredChannelSnrDb: channel.measuredSnrDb,
      beforeDeRmseV: beforeStats.rmse,
      beforeDeCorrelation: beforeStats.correlation,
      beforeDeOutputSnrDb: beforeStats.outputSnrDb,
      afterDeRmseV: afterStats.rmse,
      afterDeCorrelation: afterStats.correlation,
      afterDeOutputSnrDb: afterStats.outputSnrDb,
      deEmphasisSnrGainDb: afterStats.outputSnrDb - beforeStats.outputSnrDb,
      highFreqNoiseReductionDb,
    },
  };
}
