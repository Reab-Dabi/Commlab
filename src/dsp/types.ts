export type WaveformType = 'sinusoid' | 'triangle' | 'square' | 'pulse';

export type WindowType = 'rectangular' | 'hann';

export interface SignalParams {
  waveform: WaveformType;
  amplitude: number; // Volts (V)
  frequency: number; // Hertz (Hz)
  phaseDeg: number; // Degrees
  dcOffset: number; // Volts (V)
  samplingRate: number; // Hz (fs)
  duration: number; // Seconds (s)
  dutyCycle: number; // 0.05 to 0.95 for pulse wave
  windowType: WindowType;
}

export interface SignalMetrics {
  sampleCount: number;
  fftSize: number;
  frequencyResolutionHz: number;
  nyquistRateHz: number;
  nyquistLimitHz: number; // fs / 2
  isNyquistSatisfied: boolean;
  aliasFrequencyHz: number;
  measuredPeakFreqHz: number;
  measuredPeakAmpV: number;
  theoreticalMeanV: number;
  measuredMeanV: number;
  theoreticalRmsV: number;
  measuredRmsV: number;
  theoreticalPowerW: number;
  measuredPowerW: number;
  peakMaxV: number;
  peakMinV: number;
}

export interface SampledSignal {
  t: Float64Array; // Discrete sample times (s)
  x: Float64Array; // Sampled values (V)
  tContinuous: Float64Array; // High-density reference times (s)
  xContinuous: Float64Array; // High-density continuous-time reference (V)
  metrics: SignalMetrics;
}

export interface SpectrumResult {
  fftSize: number;
  sampleCount: number;
  fs: number;
  df: number;
  freqsSingle: Float64Array; // 0 to fs/2
  ampSingle: Float64Array; // Single-sided amplitude (V)
  dbSingle: Float64Array; // 20*log10(ampSingle)
  phaseSingleDeg: Float64Array; // Phase in degrees at significant bins
  freqsDouble: Float64Array; // -fs/2 to +fs/2
  ampDouble: Float64Array; // Double-sided amplitude (V)
  re: Float64Array; // Raw unwindowed DFT real part (if needed for IFFT)
  im: Float64Array; // Raw unwindowed DFT imag part
}

export interface AMParams {
  messageWaveform: 'sinusoid' | 'triangle' | 'square';
  messageAmplitude: number; // Am (V)
  messageFrequency: number; // fm (Hz)
  carrierAmplitude: number; // Ac (V)
  carrierFrequency: number; // fc (Hz)
  modulationIndex: number; // mu = Am / Ac (when linked) or direct ka*Am
  linkModulationIndex: boolean;
  samplingRate: number; // fs (Hz)
  duration: number; // s
  envelopeTauMs: number; // RC time constant for diode envelope detector (ms)
  loPhaseErrorDeg: number; // Coherent detector LO phase error (deg)
  loFreqOffsetHz: number; // Coherent detector LO frequency offset (Hz)
  windowType: WindowType;
}

export interface AMMetrics {
  modulationRegime: 'Under-modulated' | 'Critical (100%)' | 'Over-modulated';
  theoreticalBandwidthHz: number; // 2 * fm
  measuredBandwidthHz: number; // Measured span containing significant sidebands
  carrierPowerW: number; // Ac^2 / 2
  sidebandPowerW: number; // Pc * mu^2 / 2 (single-tone)
  theoreticalTotalPowerW: number; // Pc * (1 + mu^2 / 2)
  measuredTotalPowerW: number; // mean(s^2)
  powerEfficiencyPct: number; // Psb / Pt * 100
  measuredUpperSidebandV: number;
  measuredLowerSidebandV: number;
  measuredCarrierPeakV: number;
  theoreticalSidebandV: number; // Ac * mu / 2
  envelopeRmseV: number;
  envelopeCorrelation: number;
  coherentRmseV: number;
  coherentCorrelation: number;
  recommendedTauMs: number;
  nyquistCarrierValid: boolean;
}

export interface AMSimulationResult {
  t: Float64Array;
  message: Float64Array;
  normalizedMessage: Float64Array;
  carrier: Float64Array;
  modulated: Float64Array;
  idealEnvelopeUpper: Float64Array;
  idealEnvelopeLower: Float64Array;
  diodeEnvelopeRaw: Float64Array; // Rectified + RC output before DC removal
  demodEnvelope: Float64Array; // DC-removed envelope detector output
  demodCoherent: Float64Array; // Synchronous product + LPF output
  spectrumMessage: SpectrumResult;
  spectrumModulated: SpectrumResult;
  spectrumEnvelope: SpectrumResult;
  spectrumCoherent: SpectrumResult;
  metrics: AMMetrics;
}

export interface VerificationResult {
  id: string;
  name: string;
  category: string;
  inputParams?: string;
  theoretical: string;
  measured: string;
  errorDesc: string;
  acceptanceCriteria?: string;
  status?: 'PASS' | 'FAIL' | 'NOT TESTED';
  passed: boolean;
}
