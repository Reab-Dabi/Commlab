import { simulateAM } from './am';
import { processAudioTransmission } from './audioTx';
import { applyAWGNChannel } from './channel';
import { runContinuousTimeTestSuite } from './continuousTimeTests';
import { computeSpectrum } from './fft';
import { computeHilbertTransform } from './hilbert';
import { transmitAndReconstructVideoFrames, type ExtractedFrame } from './videoTx';
import type { VerificationResult } from './types';

export function runMathVerificationSuite(): VerificationResult[] {
  const results: VerificationResult[] = [...runContinuousTimeTestSuite()];

  // 5. AM Sideband Amplitudes, Power, and Bandwidth (50% Modulation)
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

    results.push({
      id: 'am-spectrum-power',
      name: 'AM Sidebands, Power & Bandwidth (μ = 0.5)',
      category: 'AM Modulation',
      theoretical: `Sidebands=${expectedSb.toFixed(3)} V, Pt=${am.metrics.theoreticalTotalPowerW.toFixed(3)} W, B=${2 * fm} Hz`,
      measured: `USB=${am.metrics.measuredUpperSidebandV.toFixed(3)} V, LSB=${am.metrics.measuredLowerSidebandV.toFixed(3)} V, Pt=${am.metrics.measuredTotalPowerW.toFixed(3)} W`,
      errorDesc: `ΔUSB=${usbErr.toFixed(4)} V, ΔPt=${pwrErr.toFixed(4)} W, ΔBW=${bwErr.toFixed(1)} Hz`,
      passed: usbErr < 0.02 && lsbErr < 0.02 && pwrErr < 0.02 && bwErr < 8.0,
    });
  }

  // 6. AM Envelope vs Coherent Detection Under Over-modulation (μ = 1.5)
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

    results.push({
      id: 'am-overmod-detectors',
      name: 'Over-modulation (μ = 1.5): Envelope vs Coherent',
      category: 'AM Demodulation',
      theoretical: 'Envelope distorts (RMSE > 0.30 V), Coherent recovers (ρ > 0.99)',
      measured: `Envelope ρ=${am.metrics.envelopeCorrelation.toFixed(4)} (RMSE=${am.metrics.envelopeRmseV.toFixed(3)} V), Coherent ρ=${am.metrics.coherentCorrelation.toFixed(4)}`,
      errorDesc: `Env RMSE=${am.metrics.envelopeRmseV.toFixed(3)} V vs Coh RMSE=${am.metrics.coherentRmseV.toFixed(3)} V`,
      passed:
        am.metrics.envelopeRmseV > 0.3 &&
        am.metrics.envelopeCorrelation < 0.97 &&
        am.metrics.coherentCorrelation > 0.99 &&
        am.metrics.coherentRmseV < 0.05,
    });
  }

  // 7. Coherent Detector Quadrature Null Effect (Δφ = 90°)
  {
    const Ac = 1.0;
    const mu = 0.6;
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
      duration: 0.4,
      envelopeTauMs: 1000 / Math.sqrt(fc * fm),
      loPhaseErrorDeg: 90,
      loFreqOffsetHz: 0,
      windowType: 'hann',
    });

    let maxAmp = 0;
    for (let i = 0; i < am.demodCoherent.length; i++) {
      const a = Math.abs(am.demodCoherent[i]);
      if (a > maxAmp) maxAmp = a;
    }

    results.push({
      id: 'am-quadrature-null',
      name: 'Coherent Quadrature Null (Δφ = 90°)',
      category: 'AM Demodulation',
      theoretical: 'cos(90°) = 0 → Output amplitude ≈ 0.000 V',
      measured: `Peak output = ${maxAmp.toFixed(5)} V`,
      errorDesc: 'Residual < 0.01 V',
      passed: maxAmp < 0.01,
    });
  }

  // 8. Discrete Hilbert Transform: H{cos(wt)} = sin(wt)
  {
    const fs = 1024;
    const N = 1024;
    const f = 32;
    const x = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      x[n] = Math.cos((2 * Math.PI * f * n) / fs);
    }
    const hilbert = computeHilbertTransform(x);
    let maxErr = 0;
    for (let n = 0; n < N; n++) {
      const expected = Math.sin((2 * Math.PI * f * n) / fs);
      const e = Math.abs(hilbert[n] - expected);
      if (e > maxErr) maxErr = e;
    }

    results.push({
      id: 'hilbert-transform',
      name: 'Hilbert Transform H{cos(2πft)} = sin(2πft)',
      category: 'SSB & Hilbert',
      theoretical: 'Max |H{cos} - sin| < 1e-6',
      measured: `Max Error = ${maxErr.toExponential(2)}`,
      errorDesc: `${N}-point analytic FFT`,
      passed: maxErr < 1e-6,
    });
  }

  // 9. AWGN Channel Calibration & Attenuation
  {
    const N = 16384;
    const tx = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      tx[i] = 2.0 * Math.cos((2 * Math.PI * 100 * i) / 16384);
    }
    const targetSnr = 15.0;
    const ch = applyAWGNChannel(tx, 0.5, targetSnr, 42);
    const snrErr = Math.abs(ch.measuredSnrDb - targetSnr);

    results.push({
      id: 'awgn-channel-snr',
      name: 'AWGN Channel Attenuation & SNR Calibration',
      category: 'Channel Model',
      theoretical: `Target SNR = ${targetSnr.toFixed(2)} dB, g = 0.50`,
      measured: `Measured SNR = ${ch.measuredSnrDb.toFixed(2)} dB`,
      errorDesc: `ΔSNR = ${snrErr.toFixed(3)} dB`,
      passed: snrErr < 0.25,
    });
  }

  // 10. Audio Chain: 44.1 kHz Resampled Audio Transmission (AM, SSB-USB, FM)
  {
    const srcFs = 44100;
    const dur = 0.25;
    const L = Math.round(srcFs * dur);
    const audio = new Float32Array(L);
    for (let i = 0; i < L; i++) {
      const t = i / srcFs;
      audio[i] = 0.6 * Math.sin(2 * Math.PI * 500 * t) + 0.4 * Math.cos(2 * Math.PI * 1200 * t);
    }

    const resAM = processAudioTransmission(
      audio,
      srcFs,
      {
        modulation: 'AM',
        amDemodulator: 'coherent',
        basebandBandwidthHz: 4000,
        carrierFrequencyHz: 24000,
        carrierAmplitude: 1.0,
        modulationIndex: 0.75,
        fmDeviationHz: 8000,
        channelGain: 0.8,
        channelSnrDb: 30,
        agcEnabled: true,
        loPhaseErrorDeg: 0,
      },
      1,
      101
    );

    const resSSB = processAudioTransmission(
      audio,
      srcFs,
      {
        modulation: 'SSB-USB',
        amDemodulator: 'coherent',
        basebandBandwidthHz: 4000,
        carrierFrequencyHz: 24000,
        carrierAmplitude: 1.0,
        modulationIndex: 0.75,
        fmDeviationHz: 8000,
        channelGain: 0.8,
        channelSnrDb: 30,
        agcEnabled: true,
        loPhaseErrorDeg: 0,
      },
      1,
      101
    );

    const resFM = processAudioTransmission(
      audio,
      srcFs,
      {
        modulation: 'FM',
        amDemodulator: 'coherent',
        basebandBandwidthHz: 4000,
        carrierFrequencyHz: 24000,
        carrierAmplitude: 1.0,
        modulationIndex: 0.75,
        fmDeviationHz: 8000,
        channelGain: 0.8,
        channelSnrDb: 30,
        agcEnabled: true,
        loPhaseErrorDeg: 0,
      },
      1,
      101
    );

    results.push({
      id: 'audio-tx-chain',
      name: 'Audio Transmission (44.1 kHz → RF → AM / SSB / FM Recovery)',
      category: 'Audio Transmission',
      theoretical: 'Correlation ρ > 0.98 across AM, SSB-USB & FM at 30 dB SNR',
      measured: `AM ρ=${resAM.metrics.correlation.toFixed(4)}, SSB ρ=${resSSB.metrics.correlation.toFixed(4)}, FM ρ=${resFM.metrics.correlation.toFixed(4)}`,
      errorDesc: `f_RF=${resFM.metrics.rfSampleRate / 1000} kHz (${resFM.metrics.oversampleFactor}× oversampled)`,
      passed:
        resAM.metrics.correlation > 0.98 &&
        resSSB.metrics.correlation > 0.98 &&
        resFM.metrics.correlation > 0.98 &&
        resFM.metrics.isCarrierNyquistSafe,
    });
  }

  // 11. Video Scanline Frame Transmission & PSNR Degradation at Low SNR
  {
    const width = 64;
    const height = 48;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const val = Math.round(((x / width) * 0.7 + (y < height / 2 ? 0.25 : 0.05)) * 255);
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }
    const frames: ExtractedFrame[] = [
      { index: 0, timestampSec: 0, width, height, rgba },
    ];

    const highSnr = transmitAndReconstructVideoFrames(frames, {
      modulation: 'AM-Scanline',
      colorMode: 'grayscale',
      resolutionWidth: width,
      extractFps: 4,
      bandwidthFraction: 0.95,
      fmDeviationIndex: 1.8,
      channelGain: 0.9,
      channelSnrDb: 35,
      agcEnabled: true,
    });

    const lowSnr = transmitAndReconstructVideoFrames(frames, {
      modulation: 'AM-Scanline',
      colorMode: 'grayscale',
      resolutionWidth: width,
      extractFps: 4,
      bandwidthFraction: 0.95,
      fmDeviationIndex: 1.8,
      channelGain: 0.9,
      channelSnrDb: 4,
      agcEnabled: true,
    });

    results.push({
      id: 'video-scanline-tx',
      name: 'Video Frame Scanline Transmission & PSNR vs. SNR',
      category: 'Video Transmission',
      theoretical: 'High SNR (35 dB) PSNR > 28 dB; Low SNR (4 dB) PSNR drops',
      measured: `35 dB → PSNR=${highSnr.avgPsnrDb.toFixed(2)} dB (ρ=${highSnr.avgCorrelation.toFixed(3)}), 4 dB → PSNR=${lowSnr.avgPsnrDb.toFixed(2)} dB`,
      errorDesc: `ΔPSNR = ${(highSnr.avgPsnrDb - lowSnr.avgPsnrDb).toFixed(2)} dB`,
      passed:
        highSnr.avgPsnrDb > 28 &&
        highSnr.avgCorrelation > 0.98 &&
        lowSnr.avgPsnrDb < highSnr.avgPsnrDb - 5,
    });
  }

  return results;
}

export { computeSpectrum };
