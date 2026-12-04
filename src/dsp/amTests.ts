import { simulateAM } from './am';
import {
  reconstructVideoFrameAM,
  simulateAudioAM,
  simulateVideoScanlineAM,
  type AudioAMParams,
  type VideoAMParams,
} from './amMedia';
import type { VerificationResult } from './types';
import type { ExtractedFrame } from './videoTx';

export interface AMTestReportRow extends VerificationResult {
  inputParams: string;
  acceptanceCriteria: string;
  status: 'PASS' | 'FAIL' | 'NOT TESTED';
}

export function createNotTestedAMReport(): AMTestReportRow[] {
  const specs: Array<{
    id: string;
    name: string;
    category: string;
    inputParams: string;
    theoretical: string;
    acceptanceCriteria: string;
  }> = [
    {
      id: 'AM-01',
      name: 'DSB-FC Sidebands, Total Power & Bandwidth',
      category: 'Mathematical AM',
      inputParams: 'Ac = 2.0 V, μ = 0.50, fm = 20 Hz, fc = 400 Hz, fs = 8 kHz',
      theoretical: 'USB/LSB = Ac·μ/2 = 0.500 V, Pt = 2.250 W, BAM = 2fm = 40 Hz',
      acceptanceCriteria: 'ΔUSB/ΔLSB < 0.02 V, ΔPt < 0.02 W, ΔBW < 8 Hz',
    },
    {
      id: 'AM-02',
      name: 'Over-modulation (μ = 1.5): Envelope vs. Coherent',
      category: 'Demodulation Physics',
      inputParams: 'Ac = 1.0 V, μ = 1.50, fm = 20 Hz, fc = 500 Hz',
      theoretical: 'Envelope folds over (RMSE > 0.30 V, ρ < 0.97); Coherent recovers (ρ > 0.99)',
      acceptanceCriteria: 'Env RMSE > 0.30 V & ρ < 0.97; Coh ρ > 0.99 & RMSE < 0.05 V',
    },
    {
      id: 'AM-03',
      name: 'Coherent Detector Quadrature Null (Δφ = 90°)',
      category: 'Coherent Receiver',
      inputParams: 'Ac = 1.0 V, μ = 0.60, Δφ = 90°, Δf = 0 Hz',
      theoretical: 'Output scales by cos(90°) = 0 → peak |v_coh(t)| ≈ 0.000 V',
      acceptanceCriteria: 'max |v_coh(t)| < 0.01 V',
    },
    {
      id: 'AM-04',
      name: 'Envelope Detector RC Time Constant (Optimal vs. Clipping)',
      category: 'Envelope Receiver',
      inputParams: 'Ac = 2.0 V, μ = 0.50, fm = 20 Hz, fc = 2000 Hz, fs = 16 kHz; τ = 5.0 ms vs. τ = 50 ms',
      theoretical: '1/fc = 0.5 ms ≪ τ = 5.0 ms < τ_max = 13.8 ms yields ρ > 0.99; τ = 50 ms clips diagonally',
      acceptanceCriteria: 'ρ(5.0 ms) > 0.99 and RMSE(50 ms) > 3 × RMSE(5.0 ms)',
    },
    {
      id: 'AM-05',
      name: 'AM Modulation & Demodulation Using Audio Input',
      category: 'Audio Input AM',
      inputParams: '44.1 kHz two-tone audio (400 + 950 Hz), W = 3 kHz, fc = 24 kHz, μ = 0.75, SNR = 32 dB',
      theoretical: 'Both Envelope & Coherent detectors accurately recover baseband audio (ρ > 0.97)',
      acceptanceCriteria: 'Env ρ > 0.97, Coh ρ > 0.98, |SNR_ch − 32| < 0.5 dB',
    },
    {
      id: 'AM-06',
      name: 'AM Modulation & Frame Reconstruction Using Video Input',
      category: 'Video Input AM',
      inputParams: '64×48 synthetic RGBA frame, fc = 900 Hz, μ = 0.80, SNR = 34 dB, Coherent/Envelope',
      theoretical: 'Recovered scanline ρ > 0.97; reconstructed frame PSNR > 26 dB',
      acceptanceCriteria: 'Scanline ρ_env > 0.96, ρ_coh > 0.98, Frame PSNR > 26 dB',
    },
    {
      id: 'AM-07',
      name: 'Modulation Index (μ) Effect on Audio & Video AM Recovery',
      category: 'Parameter Effects',
      inputParams: 'Audio & Video scanline at μ = 0.70 vs. μ = 2.40 (SNR = 32 dB)',
      theoretical: 'Over-modulation (μ = 2.40) degrades Envelope ρ and increases RMSE while Coherent stays > 0.97',
      acceptanceCriteria: 'ρ_env(2.4) < ρ_env(0.7) − 0.08 (both), Audio RMSE > 3×, Video RMSE increases, Coh ρ > 0.97',
    },
    {
      id: 'AM-08',
      name: 'Channel Gain (g) & AWGN Noise (SNR) Degradation',
      category: 'Channel Effects',
      inputParams: 'Audio & Video AM at SNR = 35 dB vs. 5 dB; attenuation g = 0.40 (AGC ON vs OFF)',
      theoretical: 'Lower SNR increases RMSE & drops PSNR; AGC compensates g = 0.40 amplitude loss',
      acceptanceCriteria: 'RMSE(5 dB) > 2 × RMSE(35 dB); Frame PSNR drops > 5 dB; AGC restores scale',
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

export function runAMTestSuite(): AMTestReportRow[] {
  const results: AMTestReportRow[] = [];

  // AM-01
  {
    const Ac = 2.0;
    const mu = 0.5;
    const fm = 20;
    const fc = 400;
    const am = simulateAM({
      messageWaveform: 'sinusoid',
      messageAmplitude: Ac * mu,
      messageFrequency: fm,
      carrierAmplitude: Ac,
      carrierFrequency: fc,
      modulationIndex: mu,
      linkModulationIndex: true,
      samplingRate: 8000,
      duration: 0.5,
      envelopeTauMs: 1000 / Math.sqrt(fc * fm),
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      windowType: 'hann',
    });

    const expectedSb = (Ac * mu) / 2;
    const usbErr = Math.abs(am.metrics.measuredUpperSidebandV - expectedSb);
    const lsbErr = Math.abs(am.metrics.measuredLowerSidebandV - expectedSb);
    const pwrErr = Math.abs(am.metrics.measuredTotalPowerW - am.metrics.theoreticalTotalPowerW);
    const bwErr = Math.abs(am.metrics.measuredBandwidthHz - 2 * fm);
    const passed = usbErr < 0.02 && lsbErr < 0.02 && pwrErr < 0.02 && bwErr < 8.0;

    results.push({
      id: 'AM-01',
      name: 'DSB-FC Sidebands, Total Power & Bandwidth',
      category: 'Mathematical AM',
      inputParams: 'Ac = 2.0 V, μ = 0.50, fm = 20 Hz, fc = 400 Hz, fs = 8 kHz',
      theoretical: `USB/LSB = ${expectedSb.toFixed(3)} V, Pt = ${am.metrics.theoreticalTotalPowerW.toFixed(3)} W, BAM = 40 Hz`,
      measured: `USB=${am.metrics.measuredUpperSidebandV.toFixed(3)} V, LSB=${am.metrics.measuredLowerSidebandV.toFixed(3)} V, Pt=${am.metrics.measuredTotalPowerW.toFixed(3)} W, BW=${am.metrics.measuredBandwidthHz.toFixed(1)} Hz`,
      errorDesc: `ΔUSB=${usbErr.toFixed(4)} V, ΔPt=${pwrErr.toFixed(4)} W, ΔBW=${bwErr.toFixed(1)} Hz`,
      acceptanceCriteria: 'ΔUSB/ΔLSB < 0.02 V, ΔPt < 0.02 W, ΔBW < 8 Hz',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AM-02
  {
    const Ac = 1.0;
    const mu = 1.5;
    const fm = 20;
    const fc = 500;
    const am = simulateAM({
      messageWaveform: 'sinusoid',
      messageAmplitude: Ac * mu,
      messageFrequency: fm,
      carrierAmplitude: Ac,
      carrierFrequency: fc,
      modulationIndex: mu,
      linkModulationIndex: true,
      samplingRate: 10000,
      duration: 0.4,
      envelopeTauMs: 1000 / Math.sqrt(fc * fm),
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      windowType: 'hann',
    });

    const passed =
      am.metrics.envelopeRmseV > 0.3 &&
      am.metrics.envelopeCorrelation < 0.97 &&
      am.metrics.coherentCorrelation > 0.99 &&
      am.metrics.coherentRmseV < 0.05;

    results.push({
      id: 'AM-02',
      name: 'Over-modulation (μ = 1.5): Envelope vs. Coherent',
      category: 'Demodulation Physics',
      inputParams: 'Ac = 1.0 V, μ = 1.50, fm = 20 Hz, fc = 500 Hz',
      theoretical: 'Envelope folds over (RMSE > 0.30 V, ρ < 0.97); Coherent recovers (ρ > 0.99)',
      measured: `Env ρ=${am.metrics.envelopeCorrelation.toFixed(4)} (RMSE=${am.metrics.envelopeRmseV.toFixed(3)} V), Coh ρ=${am.metrics.coherentCorrelation.toFixed(4)} (RMSE=${am.metrics.coherentRmseV.toFixed(3)} V)`,
      errorDesc: `Env RMSE=${am.metrics.envelopeRmseV.toFixed(3)} V vs Coh RMSE=${am.metrics.coherentRmseV.toFixed(3)} V`,
      acceptanceCriteria: 'Env RMSE > 0.30 V & ρ < 0.97; Coh ρ > 0.99 & RMSE < 0.05 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AM-03
  {
    const am = simulateAM({
      messageWaveform: 'sinusoid',
      messageAmplitude: 0.6,
      messageFrequency: 20,
      carrierAmplitude: 1.0,
      carrierFrequency: 400,
      modulationIndex: 0.6,
      linkModulationIndex: true,
      samplingRate: 8000,
      duration: 0.4,
      envelopeTauMs: 1000 / Math.sqrt(400 * 20),
      loPhaseErrorDeg: 90,
      loFreqOffsetHz: 0,
      windowType: 'hann',
    });
    let maxAmp = 0;
    for (let i = 0; i < am.demodCoherent.length; i++) {
      maxAmp = Math.max(maxAmp, Math.abs(am.demodCoherent[i]));
    }
    const passed = maxAmp < 0.01;
    results.push({
      id: 'AM-03',
      name: 'Coherent Detector Quadrature Null (Δφ = 90°)',
      category: 'Coherent Receiver',
      inputParams: 'Ac = 1.0 V, μ = 0.60, Δφ = 90°, Δf = 0 Hz',
      theoretical: 'Output scales by cos(90°) = 0 → peak |v_coh(t)| ≈ 0.000 V',
      measured: `Peak |v_coh(t)| = ${maxAmp.toFixed(5)} V`,
      errorDesc: `Residual = ${maxAmp.toExponential(2)} V`,
      acceptanceCriteria: 'max |v_coh(t)| < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AM-04
  {
    const opt = simulateAM({
      messageWaveform: 'sinusoid',
      messageAmplitude: 1.0,
      messageFrequency: 20,
      carrierAmplitude: 2.0,
      carrierFrequency: 2000,
      modulationIndex: 0.5,
      linkModulationIndex: true,
      samplingRate: 16000,
      duration: 0.25,
      envelopeTauMs: 5.0,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      windowType: 'hann',
    });
    const clip = simulateAM({
      messageWaveform: 'sinusoid',
      messageAmplitude: 1.0,
      messageFrequency: 20,
      carrierAmplitude: 2.0,
      carrierFrequency: 2000,
      modulationIndex: 0.5,
      linkModulationIndex: true,
      samplingRate: 16000,
      duration: 0.25,
      envelopeTauMs: 50,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      windowType: 'hann',
    });
    const passed =
      opt.metrics.envelopeCorrelation > 0.99 &&
      clip.metrics.envelopeRmseV > opt.metrics.envelopeRmseV * 3;
    results.push({
      id: 'AM-04',
      name: 'Envelope Detector RC Time Constant (Optimal vs. Clipping)',
      category: 'Envelope Receiver',
      inputParams: 'Ac = 2.0 V, μ = 0.50, fm = 20 Hz, fc = 2000 Hz, fs = 16 kHz; τ = 5.0 ms vs. τ = 50 ms',
      theoretical: '1/fc = 0.5 ms ≪ τ = 5.0 ms < τ_max = 13.8 ms yields ρ > 0.99; τ = 50 ms clips diagonally',
      measured: `τ=5.0ms: ρ=${opt.metrics.envelopeCorrelation.toFixed(4)} (RMSE=${opt.metrics.envelopeRmseV.toFixed(3)} V); τ=50ms: ρ=${clip.metrics.envelopeCorrelation.toFixed(4)} (RMSE=${clip.metrics.envelopeRmseV.toFixed(3)} V)`,
      errorDesc: `Clipping RMSE ratio = ${(clip.metrics.envelopeRmseV / Math.max(1e-6, opt.metrics.envelopeRmseV)).toFixed(2)}×`,
      acceptanceCriteria: 'ρ(5.0 ms) > 0.99 and RMSE(50 ms) > 3 × RMSE(5.0 ms)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // Synthesize reusable deterministic audio & video test inputs for AM-05..AM-08
  const audioFs = 44100;
  const audioDur = 0.25;
  const audioN = Math.round(audioFs * audioDur);
  const audioBuf = new Float32Array(audioN);
  for (let i = 0; i < audioN; i++) {
    const t = i / audioFs;
    audioBuf[i] = 0.6 * Math.sin(2 * Math.PI * 400 * t) + 0.4 * Math.cos(2 * Math.PI * 950 * t);
  }

  const baseAudioParams: AudioAMParams = {
    messageAmplitude: 0.75,
    messageBandwidthHz: 3000,
    carrierAmplitude: 1.0,
    carrierFrequencyHz: 24000,
    modulationIndex: 0.75,
    linkModulationIndex: true,
    channelGain: 0.9,
    channelSnrDb: 32,
    envelopeTauMs: 0.14,
    loPhaseErrorDeg: 0,
    loFreqOffsetHz: 0,
    agcEnabled: true,
    windowType: 'hann',
    inspectStartSec: 0.02,
    inspectSpanSec: 0.05,
  };

  const width = 64;
  const height = 48;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const lum = Math.round(
        (0.5 + 0.48 * Math.cos(2 * Math.PI * (x / width) * 3) * (y < height / 2 ? 1.0 : 0.6)) * 255
      );
      rgba[idx] = lum;
      rgba[idx + 1] = lum;
      rgba[idx + 2] = lum;
      rgba[idx + 3] = 255;
    }
  }
  const testFrame: ExtractedFrame = { index: 0, timestampSec: 0, width, height, rgba };
  const midScanline = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    midScanline[x] = rgba[(12 * width + x) * 4] / 255;
  }

  const baseVideoParams: VideoAMParams = {
    messageAmplitude: 0.8,
    bandwidthFraction: 0.95,
    carrierAmplitude: 1.0,
    carrierFrequencyHz: 900,
    modulationIndex: 0.8,
    linkModulationIndex: true,
    channelGain: 0.9,
    channelSnrDb: 34,
    envelopeTauMs: 2.0,
    loPhaseErrorDeg: 0,
    loFreqOffsetHz: 0,
    agcEnabled: true,
    activeDetector: 'coherent',
    windowType: 'hann',
  };

  // AM-05: Audio Input AM
  {
    const res = simulateAudioAM(audioBuf, audioFs, baseAudioParams, 1, 201);
    const snrErr = Math.abs(res.metrics.measuredChannelSnrDb - 32);
    const passed =
      res.metrics.envelopeCorrelation > 0.97 &&
      res.metrics.coherentCorrelation > 0.98 &&
      snrErr < 0.5;

    results.push({
      id: 'AM-05',
      name: 'AM Modulation & Demodulation Using Audio Input',
      category: 'Audio Input AM',
      inputParams: '44.1 kHz two-tone audio (400 + 950 Hz), W = 3 kHz, fc = 24 kHz, μ = 0.75, SNR = 32 dB',
      theoretical: 'Both Envelope & Coherent detectors accurately recover baseband audio (ρ > 0.97)',
      measured: `Env ρ=${res.metrics.envelopeCorrelation.toFixed(4)} (SNR=${res.metrics.envelopeSnrDb.toFixed(1)} dB), Coh ρ=${res.metrics.coherentCorrelation.toFixed(4)} (SNR=${res.metrics.coherentSnrDb.toFixed(1)} dB)`,
      errorDesc: `Env RMSE=${res.metrics.envelopeRmse.toFixed(4)} V, Coh RMSE=${res.metrics.coherentRmse.toFixed(4)} V, ΔSNR=${snrErr.toFixed(2)} dB`,
      acceptanceCriteria: 'Env ρ > 0.97, Coh ρ > 0.98, |SNR_ch − 32| < 0.5 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AM-06: Video Input AM
  {
    const scanRes = simulateVideoScanlineAM(midScanline, baseVideoParams, 501);
    const frameRes = reconstructVideoFrameAM(testFrame, baseVideoParams, 'grayscale', 701);
    const passed =
      scanRes.metrics.envelopeCorrelation > 0.96 &&
      scanRes.metrics.coherentCorrelation > 0.98 &&
      frameRes.psnrDb > 26;

    results.push({
      id: 'AM-06',
      name: 'AM Modulation & Frame Reconstruction Using Video Input',
      category: 'Video Input AM',
      inputParams: '64×48 synthetic RGBA frame, fc = 900 Hz, μ = 0.80, SNR = 34 dB, Coherent/Envelope',
      theoretical: 'Recovered scanline ρ > 0.97; reconstructed frame PSNR > 26 dB',
      measured: `Scanline Env ρ=${scanRes.metrics.envelopeCorrelation.toFixed(4)}, Coh ρ=${scanRes.metrics.coherentCorrelation.toFixed(4)}; Frame PSNR=${frameRes.psnrDb.toFixed(2)} dB (ρ=${frameRes.correlation.toFixed(4)})`,
      errorDesc: `Env RMSE=${scanRes.metrics.envelopeRmse.toFixed(4)}, Frame MSE=${frameRes.mse.toFixed(2)}`,
      acceptanceCriteria: 'Scanline ρ_env > 0.96, ρ_coh > 0.98, Frame PSNR > 26 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AM-07: Modulation Index (μ) Effect on Audio & Video AM Recovery
  {
    const audioUnder = simulateAudioAM(
      audioBuf,
      audioFs,
      { ...baseAudioParams, messageAmplitude: 0.7, modulationIndex: 0.7 },
      1,
      201
    );
    const audioOver = simulateAudioAM(
      audioBuf,
      audioFs,
      { ...baseAudioParams, messageAmplitude: 2.4, modulationIndex: 2.4 },
      1,
      201
    );
    const videoUnder = simulateVideoScanlineAM(
      midScanline,
      { ...baseVideoParams, messageAmplitude: 0.7, modulationIndex: 0.7 },
      501
    );
    const videoOver = simulateVideoScanlineAM(
      midScanline,
      { ...baseVideoParams, messageAmplitude: 2.4, modulationIndex: 2.4 },
      501
    );

    const passed =
      audioOver.metrics.envelopeCorrelation < audioUnder.metrics.envelopeCorrelation - 0.08 &&
      audioOver.metrics.envelopeRmse > audioUnder.metrics.envelopeRmse * 3 &&
      audioOver.metrics.coherentCorrelation > 0.97 &&
      videoOver.metrics.envelopeCorrelation < videoUnder.metrics.envelopeCorrelation - 0.08 &&
      videoOver.metrics.envelopeRmse > videoUnder.metrics.envelopeRmse &&
      videoOver.metrics.coherentCorrelation > 0.97;

    results.push({
      id: 'AM-07',
      name: 'Modulation Index (μ) Effect on Audio & Video AM Recovery',
      category: 'Parameter Effects',
      inputParams: 'Audio & Video scanline at μ = 0.70 vs. μ = 2.40 (SNR = 32 dB)',
      theoretical:
        'Over-modulation (μ = 2.40) degrades Envelope ρ and increases RMSE while Coherent stays > 0.97',
      measured: `Audio Env ρ: ${audioUnder.metrics.envelopeCorrelation.toFixed(3)}→${audioOver.metrics.envelopeCorrelation.toFixed(3)} (Coh=${audioOver.metrics.coherentCorrelation.toFixed(3)}); Video Env ρ: ${videoUnder.metrics.envelopeCorrelation.toFixed(3)}→${videoOver.metrics.envelopeCorrelation.toFixed(3)} (Coh=${videoOver.metrics.coherentCorrelation.toFixed(3)})`,
      errorDesc: `Δρ_audio=${(audioUnder.metrics.envelopeCorrelation - audioOver.metrics.envelopeCorrelation).toFixed(3)}, Δρ_video=${(videoUnder.metrics.envelopeCorrelation - videoOver.metrics.envelopeCorrelation).toFixed(3)}`,
      acceptanceCriteria: 'ρ_env(2.4) < ρ_env(0.7) − 0.08 (both), Audio RMSE > 3×, Video RMSE increases, Coh ρ > 0.97',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AM-08: Channel Gain & AWGN Noise Degradation
  {
    const audioHi = simulateAudioAM(
      audioBuf,
      audioFs,
      { ...baseAudioParams, channelSnrDb: 35 },
      1,
      301
    );
    const audioLo = simulateAudioAM(
      audioBuf,
      audioFs,
      { ...baseAudioParams, channelSnrDb: 5 },
      1,
      301
    );
    const frameHi = reconstructVideoFrameAM(
      testFrame,
      { ...baseVideoParams, channelSnrDb: 35, channelGain: 0.4, agcEnabled: true },
      'grayscale',
      701
    );
    const frameLo = reconstructVideoFrameAM(
      testFrame,
      { ...baseVideoParams, channelSnrDb: 5, channelGain: 0.4, agcEnabled: true },
      'grayscale',
      701
    );
    const frameNoAgc = reconstructVideoFrameAM(
      testFrame,
      { ...baseVideoParams, channelSnrDb: 35, channelGain: 0.4, agcEnabled: false },
      'grayscale',
      701
    );

    const psnrDrop = frameHi.psnrDb - frameLo.psnrDb;
    const passed =
      audioLo.metrics.coherentRmse > audioHi.metrics.coherentRmse * 2 &&
      psnrDrop > 5 &&
      frameHi.psnrDb > frameNoAgc.psnrDb + 5;

    results.push({
      id: 'AM-08',
      name: 'Channel Gain (g) & AWGN Noise (SNR) Degradation',
      category: 'Channel Effects',
      inputParams: 'Audio & Video AM at SNR = 35 dB vs. 5 dB; attenuation g = 0.40 (AGC ON vs OFF)',
      theoretical: 'Lower SNR increases RMSE & drops PSNR; AGC compensates g = 0.40 amplitude loss',
      measured: `Audio Coh RMSE: ${audioHi.metrics.coherentRmse.toFixed(4)}→${audioLo.metrics.coherentRmse.toFixed(4)} V; Frame PSNR: ${frameHi.psnrDb.toFixed(1)} dB (AGC ON) vs ${frameLo.psnrDb.toFixed(1)} dB (5 dB) vs ${frameNoAgc.psnrDb.toFixed(1)} dB (AGC OFF)`,
      errorDesc: `ΔPSNR_noise = ${psnrDrop.toFixed(2)} dB, AGC gain = ${(frameHi.psnrDb - frameNoAgc.psnrDb).toFixed(2)} dB`,
      acceptanceCriteria: 'RMSE(5 dB) > 2 × RMSE(35 dB); Frame PSNR drops > 5 dB; AGC restores scale',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}
