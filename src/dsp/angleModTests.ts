import {
  computeLinkBudget,
  computeNoiseFigureAnalysis,
  simulateAngleModulation,
  type AngleModMode,
  type AngleModParams,
} from './angleMod';
import type { VerificationResult } from './types';

export function getDefaultAngleModParams(mode: AngleModMode): AngleModParams {
  return {
    mode,
    waveform: 'two-tone',
    messageAmplitude: 0.8,
    messageFrequency: 50,
    carrierAmplitude: 1.5,
    carrierFrequency: 4000,
    fmSensitivityHzPerV: 400,
    pmSensitivityRadPerV: 1.1,
    samplingRate: 48000,
    duration: 0.16,
    receiverBandwidthHz: 2000,
    preEmphasisEnabled: true,
    preEmphasisCutoffHz: 80,
    preEmphasisShelfRatio: 20,
    deEmphasisEnabled: true,
    matchDeEmphasisToPre: true,
    deEmphasisCutoffHz: 80,
    channelGain: 0.85,
    channelSnrDb: 18,
    channelSeed: 2026,
    txPowerDbm: 30,
    txAntennaGainDbi: 3,
    rxAntennaGainDbi: 2,
    operatingFreqMhz: 100,
    distanceKm: 10,
    additionalLossesDb: 2.5,
    rxSensitivityDbm: -90,
    receiverNoiseFigureDb: 3.5,
    referenceTempK: 290,
    coupleNoiseFigureToChannel: false,
    windowType: 'hann',
  };
}

function rms(arr: Float64Array, skipRatio = 0.1): number {
  const start = Math.floor(arr.length * skipRatio);
  let sum = 0;
  let count = 0;
  for (let i = start; i < arr.length; i++) {
    sum += arr[i] * arr[i];
    count++;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

export function runAngleModTestSuite(modeFilter?: AngleModMode): VerificationResult[] {
  const results: VerificationResult[] = [];
  const modes: AngleModMode[] = modeFilter ? [modeFilter] : ['FM', 'PM'];

  for (const mode of modes) {
    const base = getDefaultAngleModParams(mode);

    // 1. Disabled Pre/De-Emphasis preservation + baseline recovery
    {
      const sim = simulateAngleModulation({
        ...base,
        waveform: 'sinusoid',
        messageFrequency: 80,
        preEmphasisEnabled: false,
        deEmphasisEnabled: false,
        channelSnrDb: 60,
      });

      let maxPreDiff = 0;
      for (let i = 0; i < sim.modulated.length; i++) {
        const d = Math.abs(sim.preEmphasized[i] - sim.modulated[i]);
        if (d > maxPreDiff) maxPreDiff = d;
      }
      let maxDeDiff = 0;
      for (let i = 0; i < sim.demodBeforeDe.length; i++) {
        const d = Math.abs(sim.demodAfterDe[i] - sim.demodBeforeDe[i]);
        if (d > maxDeDiff) maxDeDiff = d;
      }

      results.push({
        id: `${mode.toLowerCase()}-disabled-bypass`,
        name: `${mode} Disabled Pre/De-Emphasis Exact Bypass & Recovery`,
        category: `${mode} Modulation`,
        theoretical: 'Δpre = 0, Δde = 0, Recovery ρ > 0.998 (60 dB SNR)',
        measured: `Δpre=${maxPreDiff.toExponential(1)}, Δde=${maxDeDiff.toExponential(1)}, ρ=${sim.metrics.afterDeCorrelation.toFixed(4)}`,
        errorDesc: `RMSE=${sim.metrics.afterDeRmseV.toFixed(4)} V`,
        passed:
          maxPreDiff === 0 &&
          maxDeDiff === 0 &&
          sim.metrics.afterDeCorrelation > 0.998 &&
          sim.metrics.afterDeRmseV < 0.04,
      });
    }

    // 2. Pre-Emphasis boosts high-frequency modulated components before channel
    {
      const sim = simulateAngleModulation({
        ...base,
        waveform: 'sinusoid',
        messageFrequency: 240,
        messageAmplitude: 0.6,
        preEmphasisEnabled: true,
        preEmphasisCutoffHz: 60,
        deEmphasisEnabled: false,
        channelSnrDb: 60,
      });

      const msgRms = rms(sim.message);
      const beforeDeRms = rms(sim.demodBeforeDe);
      const boostRatio = beforeDeRms / Math.max(1e-9, msgRms);
      const devRatio =
        sim.metrics.preEmphasizedPeakDevHz / Math.max(1e-6, sim.metrics.peakDeviationHz);

      results.push({
        id: `${mode.toLowerCase()}-preemphasis-boost`,
        name: `${mode} Post-Modulation Pre-Emphasis High-Freq Boost`,
        category: 'Pre-Emphasis',
        theoretical: 'High-tone (240 Hz vs f_pe=60 Hz) boosted > 3× in RF & pre-de output',
        measured: `Δf boost=${devRatio.toFixed(2)}×, Demod boost=${boostRatio.toFixed(2)}×`,
        errorDesc: `Peak Δf: ${sim.metrics.peakDeviationHz.toFixed(0)} → ${sim.metrics.preEmphasizedPeakDevHz.toFixed(0)} Hz`,
        passed: devRatio > 3.0 && boostRatio > 3.0,
      });
    }

    // 3. Flat combined frequency response across amplitudes & frequencies (ideal channel)
    {
      const simLow = simulateAngleModulation({
        ...base,
        waveform: 'sinusoid',
        messageFrequency: 40,
        messageAmplitude: 0.4,
        preEmphasisEnabled: true,
        deEmphasisEnabled: true,
        preEmphasisCutoffHz: 80,
        matchDeEmphasisToPre: true,
        channelSnrDb: 60,
      });
      const simHigh = simulateAngleModulation({
        ...base,
        waveform: 'two-tone',
        messageFrequency: 60,
        messageAmplitude: 0.7,
        preEmphasisEnabled: true,
        deEmphasisEnabled: true,
        preEmphasisCutoffHz: 80,
        matchDeEmphasisToPre: true,
        channelSnrDb: 60,
      });

      const maxCombinedErrDb = simHigh.filterResponse.combinedDb.reduce(
        (m, v) => Math.max(m, Math.abs(v)),
        0
      );

      results.push({
        id: `${mode.toLowerCase()}-flat-combined`,
        name: `${mode} Matched Pre+De-Emphasis Flat Combined Response`,
        category: 'De-Emphasis',
        theoretical: '|H_pe·H_de| = 0.00 dB, Two-tone & Single-tone ρ > 0.995',
        measured: `Max |H_comb|=${maxCombinedErrDb.toFixed(4)} dB, ρ_low=${simLow.metrics.afterDeCorrelation.toFixed(4)}, ρ_2tone=${simHigh.metrics.afterDeCorrelation.toFixed(4)}`,
        errorDesc: `Two-tone RMSE=${simHigh.metrics.afterDeRmseV.toFixed(4)} V`,
        passed:
          maxCombinedErrDb < 0.01 &&
          simLow.metrics.afterDeCorrelation > 0.995 &&
          simHigh.metrics.afterDeCorrelation > 0.995,
      });
    }

    // 4. Noise reduction under AWGN channel
    {
      const simNoisy = simulateAngleModulation({
        ...base,
        waveform: 'two-tone',
        messageFrequency: 50,
        messageAmplitude: 0.8,
        preEmphasisEnabled: true,
        deEmphasisEnabled: true,
        preEmphasisCutoffHz: 60,
        matchDeEmphasisToPre: true,
        receiverBandwidthHz: 2200,
        channelSnrDb: 15,
        channelSeed: 777,
      });

      results.push({
        id: `${mode.toLowerCase()}-noise-reduction`,
        name: `${mode} De-Emphasis High-Frequency AWGN Noise Reduction`,
        category: 'De-Emphasis + Channel',
        theoretical: 'Output SNR improves > 3 dB, HF noise (> f_pe) drops > 5 dB',
        measured: `SNR: ${simNoisy.metrics.beforeDeOutputSnrDb.toFixed(2)} → ${simNoisy.metrics.afterDeOutputSnrDb.toFixed(2)} dB (HF Δ=${simNoisy.metrics.highFreqNoiseReductionDb.toFixed(2)} dB)`,
        errorDesc: `ΔSNR = +${simNoisy.metrics.deEmphasisSnrGainDb.toFixed(2)} dB`,
        passed:
          simNoisy.metrics.deEmphasisSnrGainDb > 3.0 &&
          simNoisy.metrics.highFreqNoiseReductionDb > 5.0 &&
          simNoisy.metrics.afterDeCorrelation > simNoisy.metrics.beforeDeCorrelation,
      });
    }
  }

  // 5. Link Budget FSPL, Received Power & Link Margin Verification
  {
    const lb = computeLinkBudget({
      txPowerDbm: 30,
      txAntennaGainDbi: 3,
      rxAntennaGainDbi: 2,
      operatingFreqMhz: 100,
      distanceKm: 10,
      additionalLossesDb: 2.5,
      rxSensitivityDbm: -90,
    });
    const expectedFspl = 20 * Math.log10(10) + 20 * Math.log10(100) + 32.44778322;
    const expectedPrx = 30 + 3 + 2 - expectedFspl - 2.5;
    const expectedMargin = expectedPrx - -90;
    const fsplErr = Math.abs(lb.fsplDb - expectedFspl);
    const prxErr = Math.abs(lb.receivedPowerDbm - expectedPrx);
    const txPwrErr = Math.abs(lb.txPowerW - 1.0);

    results.push({
      id: 'link-budget-fspl',
      name: 'Link Budget: FSPL, Received Power & Link Margin',
      category: 'Link Budget',
      theoretical: `FSPL=${expectedFspl.toFixed(2)} dB, P_rx=${expectedPrx.toFixed(2)} dBm, Margin=+${expectedMargin.toFixed(2)} dB`,
      measured: `FSPL=${lb.fsplDb.toFixed(2)} dB, P_rx=${lb.receivedPowerDbm.toFixed(2)} dBm, Margin=+${lb.linkMarginDb.toFixed(2)} dB`,
      errorDesc: `ΔFSPL=${fsplErr.toExponential(1)} dB, ΔP_tx=${txPwrErr.toExponential(1)} W`,
      passed: fsplErr < 0.01 && prxErr < 0.01 && txPwrErr < 1e-6 && lb.linkCloses,
    });
  }

  // 6. Noise Figure, Noise Factor & Equivalent Noise Temperature Verification
  {
    const nfDb = 10 * Math.log10(2); // ~3.0103 dB -> F = 2.0
    const nf = computeNoiseFigureAnalysis({
      receiverNoiseFigureDb: nfDb,
      referenceTempK: 290,
      inputSnrDb: 25,
      rfBandwidthHz: 20000,
    });
    const fErr = Math.abs(nf.noiseFactorLinear - 2.0);
    const teErr = Math.abs(nf.equivalentNoiseTempK - 290.0);
    const ratioErr = Math.abs(nf.inputSnrLinear / nf.outputSnrLinear - nf.noiseFactorLinear);

    results.push({
      id: 'noise-figure-relations',
      name: 'Noise Figure: F = SNR_in/SNR_out, NF = 10·log10(F), T_e = T_0(F−1)',
      category: 'Noise Figure',
      theoretical: `F=2.000, T_e=290.0 K, SNR_out=${(25 - nfDb).toFixed(2)} dB`,
      measured: `F=${nf.noiseFactorLinear.toFixed(4)}, T_e=${nf.equivalentNoiseTempK.toFixed(2)} K, SNR_out=${nf.outputSnrDb.toFixed(2)} dB`,
      errorDesc: `ΔF=${fErr.toExponential(1)}, ΔT_e=${teErr.toExponential(1)} K`,
      passed: fErr < 1e-5 && teErr < 1e-3 && ratioErr < 1e-6,
    });
  }

  return results;
}
