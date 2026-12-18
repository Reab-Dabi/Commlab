import { useMemo, useState } from 'react';
import type { Data, Layout } from 'plotly.js';
import {
  Activity,
  CheckCircle2,
  Play,
  Radio,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  Sliders,
  XCircle,
} from 'lucide-react';
import { ControlSlider } from '../components/ControlSlider';
import {
  LabEducationalPanel,
  type EquationItem,
  type ExperimentPreset,
} from '../components/LabEducationalPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import {
  simulateAngleModulation,
  type AngleModMode,
  type AngleModParams,
  type AngleWaveformType,
} from '../dsp/angleMod';
import {
  getDefaultAngleModParams,
  runAngleModTestSuite,
} from '../dsp/angleModTests';
import type { VerificationResult, WindowType } from '../dsp/types';

interface AngleModulationLabProps {
  mode: AngleModMode;
}

type StageTab = 'pre' | 'de' | 'link' | 'noise';

function formatWatts(w: number): string {
  if (w >= 1) return `${w.toFixed(3)} W`;
  if (w >= 1e-3) return `${(w * 1e3).toFixed(3)} mW`;
  if (w >= 1e-6) return `${(w * 1e6).toFixed(3)} µW`;
  if (w >= 1e-9) return `${(w * 1e9).toFixed(3)} nW`;
  return `${w.toExponential(2)} W`;
}

export function AngleModulationLab({ mode }: AngleModulationLabProps) {
  const [params, setParams] = useState<AngleModParams>(() =>
    getDefaultAngleModParams(mode)
  );
  const [stageTab, setStageTab] = useState<StageTab>('pre');
  const [rfZoomMs, setRfZoomMs] = useState(6);
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('db');
  const [showOriginalInDe, setShowOriginalInDe] = useState(true);
  const [showBeforeDe, setShowBeforeDe] = useState(true);
  const [showAfterDe, setShowAfterDe] = useState(true);
  const [testRunNonce, setTestRunNonce] = useState(1);

  const sim = useMemo(() => simulateAngleModulation(params), [params]);

  const verificationTests = useMemo<VerificationResult[]>(() => {
    void testRunNonce;
    return runAngleModTestSuite(mode);
  }, [mode, testRunNonce]);

  const passedTests = verificationTests.filter((r) => r.passed).length;

  const handleReset = () => {
    setParams(getDefaultAngleModParams(mode));
    setRfZoomMs(6);
  };

  // Time arrays in ms
  const timeMs = useMemo(() => {
    const arr = new Array<number>(sim.t.length);
    for (let i = 0; i < sim.t.length; i++) {
      arr[i] = sim.t[i] * 1000;
    }
    return arr;
  }, [sim.t]);

  // 1. Pre-Emphasis Stage: Time-Domain Before vs After Pre-Emphasis (RF Zoom)
  const preTimeTraces = useMemo<Data[]>(() => {
    const maxIdx = Math.min(
      timeMs.length,
      Math.max(64, Math.round((rfZoomMs / 1000) * params.samplingRate))
    );
    const tSlice = timeMs.slice(0, maxIdx);
    return [
      {
        x: tSlice,
        y: Array.from(sim.modulated.subarray(0, maxIdx)),
        type: 'scatter',
        mode: 'lines',
        name: `Before Pre-Emphasis s_mod(t)`,
        line: { color: '#64748b', width: 1.5, dash: 'dot' },
      },
      {
        x: tSlice,
        y: Array.from(sim.preEmphasized.subarray(0, maxIdx)),
        type: 'scatter',
        mode: 'lines',
        name: params.preEmphasisEnabled
          ? 'After Pre-Emphasis s_pe(t)'
          : 'Pre-Emphasis Output (Bypassed)',
        line: { color: '#2563eb', width: 1.75 },
      },
    ];
  }, [
    timeMs,
    sim.modulated,
    sim.preEmphasized,
    rfZoomMs,
    params.samplingRate,
    params.preEmphasisEnabled,
  ]);

  const preTimeLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `${mode} Modulated RF Signal: Before vs. After Pre-Emphasis (First ${rfZoomMs} ms)`,
      },
      xaxis: { title: { text: 'Time (ms)' } },
      yaxis: { title: { text: 'Amplitude (V)' } },
    }),
    [mode, rfZoomMs]
  );

  // 1b. Pre-Emphasis RF Magnitude Spectrum
  const preSpecTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumModulated.freqsSingle);
    const yBefore = Array.from(
      spectrumScale === 'db'
        ? sim.spectrumModulated.dbSingle
        : sim.spectrumModulated.ampSingle
    );
    const yAfter = Array.from(
      spectrumScale === 'db'
        ? sim.spectrumPreEmphasized.dbSingle
        : sim.spectrumPreEmphasized.ampSingle
    );
    return [
      {
        x: freqs,
        y: yBefore,
        type: 'scatter',
        mode: 'lines',
        name: 'RF Spectrum Before Pre-Emphasis',
        line: { color: '#64748b', width: 1.5, dash: 'dot' },
      },
      {
        x: freqs,
        y: yAfter,
        type: 'scatter',
        mode: 'lines',
        name: params.preEmphasisEnabled
          ? 'RF Spectrum After Pre-Emphasis'
          : 'RF Spectrum (Bypassed)',
        line: { color: '#2563eb', width: 1.8 },
      },
    ];
  }, [
    sim.spectrumModulated,
    sim.spectrumPreEmphasized,
    spectrumScale,
    params.preEmphasisEnabled,
  ]);

  const preSpecLayout = useMemo<Partial<Layout>>(() => {
    const span = Math.max(
      1800,
      sim.metrics.preEmphasizedCarsonBwHz * 0.9,
      params.receiverBandwidthHz * 1.3
    );
    const minF = Math.max(0, params.carrierFrequency - span);
    const maxF = Math.min(params.samplingRate / 2, params.carrierFrequency + span);
    return {
      title: {
        text: `RF Magnitude Spectrum Around fc = ${params.carrierFrequency} Hz (Sideband Emphasis)`,
      },
      xaxis: { title: { text: 'Frequency (Hz)' }, range: [minF, maxF] },
      yaxis: {
        title: { text: spectrumScale === 'db' ? 'Magnitude (dBV)' : 'Amplitude (V)' },
        range: spectrumScale === 'db' ? [-95, 10] : undefined,
      },
    };
  }, [
    params.carrierFrequency,
    params.samplingRate,
    params.receiverBandwidthHz,
    sim.metrics.preEmphasizedCarsonBwHz,
    spectrumScale,
  ]);

  // 2. De-Emphasis & Recovery Time-Domain Traces
  const deTimeTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [];
    if (showOriginalInDe) {
      traces.push({
        x: timeMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message m(t)',
        line: { color: '#0f172a', width: 1.8, dash: 'dash' },
      });
    }
    if (showBeforeDe) {
      traces.push({
        x: timeMs,
        y: Array.from(sim.demodBeforeDe),
        type: 'scatter',
        mode: 'lines',
        name: 'Demodulated Before De-Emphasis',
        line: { color: '#d97706', width: 1.35 },
      });
    }
    if (showAfterDe) {
      traces.push({
        x: timeMs,
        y: Array.from(sim.demodAfterDe),
        type: 'scatter',
        mode: 'lines',
        name: params.deEmphasisEnabled
          ? 'Final Recovered After De-Emphasis'
          : 'Final Output (De-Emphasis Bypassed)',
        line: { color: '#059669', width: 1.9 },
      });
    }
    return traces;
  }, [
    timeMs,
    sim.message,
    sim.demodBeforeDe,
    sim.demodAfterDe,
    showOriginalInDe,
    showBeforeDe,
    showAfterDe,
    params.deEmphasisEnabled,
  ]);

  const deTimeLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `${mode} Recovery Comparison: Original vs. Before De-Emphasis vs. Final Output`,
      },
      xaxis: { title: { text: 'Time (ms)' } },
      yaxis: { title: { text: 'Voltage (V)' } },
    }),
    [mode]
  );

  // 2b. Baseband Recovery Magnitude Spectra
  const deSpecTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumMessage.freqsSingle);
    const pick = (s: typeof sim.spectrumMessage) =>
      Array.from(spectrumScale === 'db' ? s.dbSingle : s.ampSingle);
    const traces: Data[] = [];
    if (showOriginalInDe) {
      traces.push({
        x: freqs,
        y: pick(sim.spectrumMessage),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message Spectrum',
        line: { color: '#0f172a', width: 1.6, dash: 'dash' },
      });
    }
    if (showBeforeDe) {
      traces.push({
        x: freqs,
        y: pick(sim.spectrumDemodBeforeDe),
        type: 'scatter',
        mode: 'lines',
        name: 'Demodulated Before De-Emphasis (Emphasized + HF Noise)',
        line: { color: '#d97706', width: 1.4 },
      });
    }
    if (showAfterDe) {
      traces.push({
        x: freqs,
        y: pick(sim.spectrumDemodAfterDe),
        type: 'scatter',
        mode: 'lines',
        name: params.deEmphasisEnabled
          ? 'Final Recovered After De-Emphasis'
          : 'Final Spectrum (Bypassed)',
        line: { color: '#059669', width: 1.9 },
      });
    }
    return traces;
  }, [
    sim.spectrumMessage,
    sim.spectrumDemodBeforeDe,
    sim.spectrumDemodAfterDe,
    spectrumScale,
    showOriginalInDe,
    showBeforeDe,
    showAfterDe,
    params.deEmphasisEnabled,
  ]);

  const deSpecLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Baseband Spectrum (0–${params.receiverBandwidthHz} Hz): High-Frequency Noise Attenuation & Tone Restoration`,
      },
      xaxis: {
        title: { text: 'Frequency (Hz)' },
        range: [0, Math.min(params.samplingRate / 2, params.receiverBandwidthHz * 1.15)],
      },
      yaxis: {
        title: { text: spectrumScale === 'db' ? 'Magnitude (dBV)' : 'Amplitude (V)' },
        range: spectrumScale === 'db' ? [-95, 15] : undefined,
      },
    }),
    [params.receiverBandwidthHz, params.samplingRate, spectrumScale]
  );

  // 2c. Filter Response Curves (Pre-Emphasis, De-Emphasis, Combined)
  const filterRespTraces = useMemo<Data[]>(
    () => [
      {
        x: sim.filterResponse.freqsHz,
        y: sim.filterResponse.preEmphasisDb,
        type: 'scatter',
        mode: 'lines',
        name: `Pre-Emphasis |H_pe(f)| (f_pe = ${params.preEmphasisCutoffHz} Hz)`,
        line: { color: '#2563eb', width: 2 },
      },
      {
        x: sim.filterResponse.freqsHz,
        y: sim.filterResponse.deEmphasisDb,
        type: 'scatter',
        mode: 'lines',
        name: `De-Emphasis |H_de(f)| (f_de = ${
          params.matchDeEmphasisToPre
            ? params.preEmphasisCutoffHz
            : params.deEmphasisCutoffHz
        } Hz)`,
        line: { color: '#059669', width: 2 },
      },
      {
        x: sim.filterResponse.freqsHz,
        y: sim.filterResponse.combinedDb,
        type: 'scatter',
        mode: 'lines',
        name: 'Combined Response |H_pe(f)·H_de(f)|',
        line: { color: '#0f172a', width: 2, dash: 'dash' },
      },
    ],
    [
      sim.filterResponse,
      params.preEmphasisCutoffHz,
      params.deEmphasisCutoffHz,
      params.matchDeEmphasisToPre,
    ]
  );

  const filterRespLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: 'Filter Frequency Response: Pre-Emphasis, De-Emphasis & Combined Flatness',
      },
      xaxis: { title: { text: 'Baseband Frequency (Hz)' }, type: 'log' },
      yaxis: { title: { text: 'Magnitude Response (dB)' } },
    }),
    []
  );

  // 3. Link Budget Plots
  const linkProfileTraces = useMemo<Data[]>(() => {
    const lb = sim.linkBudget;
    return [
      {
        x: lb.stageLabels,
        y: lb.stagePowersDbm,
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Signal Power (dBm)',
        line: { color: '#2563eb', width: 2.5 },
        marker: { size: 8, color: '#1d4ed8' },
      },
      {
        x: lb.stageLabels,
        y: lb.stageLabels.map(() => lb.rxSensitivityDbm),
        type: 'scatter',
        mode: 'lines',
        name: `Rx Sensitivity (${lb.rxSensitivityDbm.toFixed(1)} dBm)`,
        line: { color: '#dc2626', width: 1.8, dash: 'dash' },
      },
    ];
  }, [sim.linkBudget]);

  const linkProfileLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'End-to-End Link Budget Power Profile (dBm)' },
      xaxis: { title: { text: 'Link Stage' } },
      yaxis: { title: { text: 'Power Level (dBm)' } },
    }),
    []
  );

  const linkDistTraces = useMemo<Data[]>(() => {
    const lb = sim.linkBudget;
    return [
      {
        x: lb.distanceCurveKm,
        y: lb.distanceCurvePrxDbm,
        type: 'scatter',
        mode: 'lines',
        name: 'Received Power P_rx(d)',
        line: { color: '#2563eb', width: 2 },
      },
      {
        x: [lb.distanceKm],
        y: [lb.receivedPowerDbm],
        type: 'scatter',
        mode: 'markers',
        name: `Operating Point (${lb.distanceKm.toFixed(1)} km)`,
        marker: { size: 10, color: lb.linkCloses ? '#059669' : '#dc2626' },
      },
      {
        x: [lb.distanceCurveKm[0], lb.distanceCurveKm[lb.distanceCurveKm.length - 1]],
        y: [lb.rxSensitivityDbm, lb.rxSensitivityDbm],
        type: 'scatter',
        mode: 'lines',
        name: 'Sensitivity Threshold',
        line: { color: '#dc2626', width: 1.5, dash: 'dash' },
      },
    ];
  }, [sim.linkBudget]);

  const linkDistLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Received Power vs. Distance at f_op = ${sim.linkBudget.operatingFreqMhz.toFixed(1)} MHz`,
      },
      xaxis: { title: { text: 'Distance d (km)' } },
      yaxis: { title: { text: 'Received Power P_rx (dBm)' } },
    }),
    [sim.linkBudget.operatingFreqMhz]
  );

  // 4. Noise Figure Plot
  const nfSweepTraces = useMemo<Data[]>(() => {
    const nf = sim.noiseFigure;
    return [
      {
        x: nf.sweepNfDb,
        y: nf.sweepSnrOutDb,
        type: 'scatter',
        mode: 'lines',
        name: 'SNR_out = SNR_in − NF',
        line: { color: '#2563eb', width: 2.2 },
      },
      {
        x: [nf.noiseFigureDb],
        y: [nf.outputSnrDb],
        type: 'scatter',
        mode: 'markers',
        name: `Current Receiver (NF=${nf.noiseFigureDb.toFixed(1)} dB)`,
        marker: { size: 11, color: '#dc2626' },
      },
      {
        x: [0, 15],
        y: [nf.inputSnrDb, nf.inputSnrDb],
        type: 'scatter',
        mode: 'lines',
        name: `Input SNR_in = ${nf.inputSnrDb.toFixed(1)} dB`,
        line: { color: '#0f172a', width: 1.5, dash: 'dash' },
      },
    ];
  }, [sim.noiseFigure]);

  const nfSweepLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: 'Receiver Output SNR Degradation vs. Noise Figure (NF = SNR_in − SNR_out)',
      },
      xaxis: { title: { text: 'Receiver Noise Figure NF (dB)' } },
      yaxis: { title: { text: 'Signal-to-Noise Ratio (dB)' } },
    }),
    []
  );

  // Educational panel data (distinct for FM vs PM)
  const equations: EquationItem[] =
    mode === 'FM'
      ? [
          {
            label: 'Frequency Modulation (Tx)',
            formula: 's(t) = Ac cos(2πfc·t + 2πkf ∫ m(τ)dτ),  Δf = kf·max|m|',
            description:
              'Instantaneous frequency shifts linearly with m(t); Carson bandwidth B_T = 2(Δf + W).',
          },
          {
            label: 'Pre-Emphasis & De-Emphasis',
            formula: 'H_pe(s) = (1 + τs)/(1 + τs/α),   H_de(s) = 1 / H_pe(s)',
            description:
              'Pre-emphasis (τ = 1/(2πf_pe)) boosts high-frequency deviation after modulation; matched de-emphasis restores flat message response while cutting high-frequency f² FM noise.',
          },
          {
            label: 'Free-Space Path Loss & Link Budget',
            formula: 'FSPL(dB) = 20log10(4π·d·f/c),   P_rx = P_tx + G_tx + G_rx − FSPL − L_sys',
            description:
              'Determines received signal power (dBm/W) and Link Margin = P_rx − P_sens.',
          },
          {
            label: 'Noise Factor, Noise Figure & Noise Temp',
            formula: 'F = SNR_in / SNR_out,   NF = 10log10(F),   T_e = T_0(F − 1)',
            description:
              'Quantifies SNR degradation across the receiver frontend independently of absolute received signal power.',
          },
        ]
      : [
          {
            label: 'Phase Modulation (Tx)',
            formula: 's(t) = Ac cos(2πfc·t + kp·m(t)),  Δθ = kp·max|m|,  Δf = kp·max|m\'|/2π',
            description:
              'Instantaneous carrier phase varies directly with m(t); Carson bandwidth B_T = 2(Δf_peak + W).',
          },
          {
            label: 'Pre-Emphasis & De-Emphasis',
            formula: 'H_pe(s) = (1 + τs)/(1 + τs/α),   H_de(s) = 1 / H_pe(s)',
            description:
              'Pre-emphasis boosts high-frequency phase deviation after modulation; de-emphasis restores flat response and suppresses high-frequency demodulated noise.',
          },
          {
            label: 'Free-Space Path Loss & Link Budget',
            formula: 'FSPL(dB) = 20log10(4π·d·f/c),   P_rx = P_tx + G_tx + G_rx − FSPL − L_sys',
            description:
              'Determines received signal power (dBm/W) and Link Margin = P_rx − P_sens.',
          },
          {
            label: 'Noise Factor, Noise Figure & Noise Temp',
            formula: 'F = SNR_in / SNR_out,   NF = 10log10(F),   T_e = T_0(F − 1)',
            description:
              'Quantifies SNR degradation introduced by receiver noise relative to reference temperature T_0.',
          },
        ];

  const experiments: ExperimentPreset[] = [
    {
      title: '1. Pre/De-Emphasis Flat Response (High SNR)',
      goal: 'Send a two-tone signal (50 Hz + 200 Hz) with pre-emphasis (f_pe = 80 Hz) and matched de-emphasis under clean channel conditions.',
      expectedObservation:
        'Pre-emphasis boosts the 200 Hz RF sidebands before the channel; de-emphasis restores the 200 Hz tone cleanly (ρ > 0.999, combined |H| = 0.00 dB).',
      onApply: () => {
        setParams((p) => ({
          ...p,
          waveform: 'two-tone',
          messageFrequency: 50,
          messageAmplitude: 0.75,
          preEmphasisEnabled: true,
          deEmphasisEnabled: true,
          matchDeEmphasisToPre: true,
          preEmphasisCutoffHz: 80,
          channelSnrDb: 55,
          coupleNoiseFigureToChannel: false,
        }));
        setStageTab('de');
      },
    },
    {
      title: '2. High-Frequency AWGN Noise Suppression',
      goal: 'Inject strong channel AWGN (SNR = 12 dB) and compare demodulated output before vs. after de-emphasis.',
      expectedObservation:
        'Before de-emphasis shows severe high-frequency noise above f_pe; after de-emphasis suppresses high-frequency noise (>20 dB) and boosts output SNR.',
      onApply: () => {
        setParams((p) => ({
          ...p,
          waveform: 'two-tone',
          messageFrequency: 50,
          messageAmplitude: 0.8,
          preEmphasisEnabled: true,
          deEmphasisEnabled: true,
          matchDeEmphasisToPre: true,
          preEmphasisCutoffHz: 60,
          receiverBandwidthHz: 2200,
          channelSnrDb: 12,
          coupleNoiseFigureToChannel: false,
        }));
        setStageTab('de');
      },
    },
    {
      title: '3. Long-Range Link Budget & Receiver NF Coupling',
      goal: 'Evaluate a 915 MHz, 25 km link with NF = 6 dB coupled to the live AWGN channel.',
      expectedObservation:
        'FSPL rises above 119 dB, Link Margin tightens, T_e jumps to ~865 K, and receiver NF directly lowers effective channel SNR by 6 dB.',
      onApply: () => {
        setParams((p) => ({
          ...p,
          operatingFreqMhz: 915,
          distanceKm: 25,
          txPowerDbm: 27,
          txAntennaGainDbi: 6,
          rxAntennaGainDbi: 3,
          additionalLossesDb: 3,
          rxSensitivityDbm: -92,
          receiverNoiseFigureDb: 6,
          channelSnrDb: 20,
          coupleNoiseFigureToChannel: true,
        }));
        setStageTab('link');
      },
    },
  ];

  const parameterNotes = [
    {
      name: mode === 'FM' ? 'Frequency Sensitivity (kf)' : 'Phase Sensitivity (kp)',
      unit: mode === 'FM' ? 'Hz/V' : 'rad/V',
      role:
        mode === 'FM'
          ? 'Sets peak frequency deviation Δf = kf·Am and FM modulation index β = Δf/fm.'
          : 'Sets peak phase deviation Δθ = β_PM = kp·Am (rad) and peak frequency deviation.',
    },
    {
      name: 'Pre/De-Emphasis Cutoff (f_pe / τ)',
      unit: 'Hz / ms',
      role: '3 dB corner frequency f_pe = 1/(2πτ) above which high-frequency components are boosted at Tx and attenuated at Rx.',
    },
    {
      name: 'Free-Space Path Loss (FSPL)',
      unit: 'dB',
      role: 'Calculated as 20·log10(4π·d·f_op/c) from operating frequency and distance.',
    },
    {
      name: 'Noise Figure (NF) & Temp (T_e)',
      unit: 'dB / K',
      role: 'NF = 10·log10(SNR_in/SNR_out) and T_e = T_0(F − 1); measures receiver SNR degradation.',
    },
  ];

  const helpSteps = [
    `Inspect the signal-processing pipeline order: ${mode} Transmitter → Pre-Emphasis → AWGN Channel → ${mode} Receiver → De-Emphasis → Final Recovered Output.`,
    'In the Pre-Emphasis tab, toggle Pre-Emphasis ON/OFF and vary Cutoff Frequency f_pe (or message frequency) to see RF time-domain compression and sideband emphasis.',
    'In the De-Emphasis & Recovery tab, compare Original Message, Demodulated Before De-Emphasis, and Final Recovered Output under clean and noisy channels.',
    'Use Link Budget Analysis and Noise Figure Analysis tabs to explore FSPL, received power, link margin, noise factor F, equivalent noise temperature T_e, and optional NF coupling into the AWGN channel.',
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {mode === 'FM'
              ? 'FM Modulation, Pre/De-Emphasis & Link Analysis Laboratory'
              : 'PM Modulation, Pre/De-Emphasis & Link Analysis Laboratory'}
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            {mode === 'FM'
              ? 'Frequency Modulation (s(t) = Ac cos(2πfct + 2πkf∫m(τ)dτ)) with post-modulation pre-emphasis, AWGN channel, I/Q discriminator, post-demodulation de-emphasis, link budget, and noise figure analysis.'
              : 'Phase Modulation (s(t) = Ac cos(2πfct + kp·m(t))) with post-modulation pre-emphasis, AWGN channel, coherent phase demodulator, post-demodulation de-emphasis, link budget, and noise figure analysis.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-900 tabular-nums">
            β<sub>{mode}</sub> = {sim.metrics.modulationIndexBeta.toFixed(2)} · Δf ={' '}
            {sim.metrics.peakDeviationHz.toFixed(0)} Hz
            {params.preEmphasisEnabled
              ? ` → ${sim.metrics.preEmphasizedPeakDevHz.toFixed(0)} Hz (Pre-Emph)`
              : ''}
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Signal-Processing Pipeline Order & Stage Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-600">
          <span className="rounded bg-slate-100 px-2 py-1 font-semibold text-slate-900">
            1. {mode} Tx
          </span>
          <span>→</span>
          <span
            className={`rounded px-2 py-1 font-semibold ${
              params.preEmphasisEnabled
                ? 'bg-blue-50 text-blue-800 border border-blue-200'
                : 'bg-slate-100 text-slate-500'
            }`}
          >
            2. Pre-Emphasis {params.preEmphasisEnabled ? 'ON' : 'OFF'}
          </span>
          <span>→</span>
          <span className="rounded bg-slate-100 px-2 py-1 font-semibold text-slate-800">
            3. AWGN Channel ({params.coupleNoiseFigureToChannel ? `${sim.noiseFigure.effectiveChannelSnrDb.toFixed(1)} dB eff.` : `${params.channelSnrDb} dB`})
          </span>
          <span>→</span>
          <span className="rounded bg-slate-100 px-2 py-1 font-semibold text-slate-900">
            4. {mode} Rx
          </span>
          <span>→</span>
          <span
            className={`rounded px-2 py-1 font-semibold ${
              params.deEmphasisEnabled
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-slate-100 text-slate-500'
            }`}
          >
            5. De-Emphasis {params.deEmphasisEnabled ? 'ON' : 'OFF'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
          {(
            [
              { id: 'pre', label: '1. Pre-Emphasis (RF)' },
              { id: 'de', label: '2. De-Emphasis & Recovery' },
              { id: 'link', label: '3. Link Budget' },
              { id: 'noise', label: '4. Noise Figure' },
            ] as { id: StageTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStageTab(t.id)}
              className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                stageTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split Console */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Sidebar */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          {/* 1. Message & Modulation Parameters */}
          <div className="space-y-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Radio className="h-3.5 w-3.5 text-blue-600" />
              {mode} Transmitter &amp; Message
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'two-tone', label: '2-Tone' },
                  { id: 'sinusoid', label: 'Sine' },
                  { id: 'triangle', label: 'Tri' },
                  { id: 'square', label: 'Sq' },
                ] as { id: AngleWaveformType; label: string }[]
              ).map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, waveform: w.id }))}
                  className={`rounded border px-2 py-1.5 text-xs font-medium transition-colors ${
                    params.waveform === w.id
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>

            <ControlSlider
              label="Message Amplitude (Am)"
              value={params.messageAmplitude}
              min={0.2}
              max={1.2}
              step={0.05}
              unit="V"
              decimals={2}
              onChange={(v) => setParams((p) => ({ ...p, messageAmplitude: v }))}
            />
            <ControlSlider
              label={params.waveform === 'two-tone' ? 'Base Tone f1 (f2 = 4·f1)' : 'Message Freq (fm)'}
              value={params.messageFrequency}
              min={20}
              max={300}
              step={5}
              unit="Hz"
              decimals={0}
              helperText={
                params.waveform === 'two-tone'
                  ? `Tones: ${params.messageFrequency} & ${4 * params.messageFrequency} Hz`
                  : undefined
              }
              onChange={(v) => setParams((p) => ({ ...p, messageFrequency: v }))}
            />
            <ControlSlider
              label="Carrier Amplitude (Ac)"
              value={params.carrierAmplitude}
              min={0.5}
              max={3.0}
              step={0.1}
              unit="V"
              decimals={1}
              onChange={(v) => setParams((p) => ({ ...p, carrierAmplitude: v }))}
            />
            <ControlSlider
              label="Carrier Frequency (fc)"
              value={params.carrierFrequency}
              min={2000}
              max={10000}
              step={200}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, carrierFrequency: v }))}
            />

            {mode === 'FM' ? (
              <ControlSlider
                label="FM Sensitivity (kf)"
                value={params.fmSensitivityHzPerV}
                min={100}
                max={1200}
                step={20}
                unit="Hz/V"
                decimals={0}
                helperText={`Δf = ${sim.metrics.peakDeviationHz.toFixed(0)} Hz`}
                onChange={(v) => setParams((p) => ({ ...p, fmSensitivityHzPerV: v }))}
              />
            ) : (
              <ControlSlider
                label="PM Sensitivity (kp)"
                value={params.pmSensitivityRadPerV}
                min={0.2}
                max={2.4}
                step={0.05}
                unit="rad/V"
                decimals={2}
                helperText={`Δθ = ${sim.metrics.modulationIndexBeta.toFixed(2)} rad`}
                onChange={(v) => setParams((p) => ({ ...p, pmSensitivityRadPerV: v }))}
              />
            )}
          </div>

          {/* 2. Pre-Emphasis Controls (Post-Modulation, Pre-Channel) */}
          <div className="space-y-3 border-b border-slate-100 pb-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Pre-Emphasis (Pre-Channel)
              </span>
              <button
                type="button"
                onClick={() =>
                  setParams((p) => ({
                    ...p,
                    preEmphasisEnabled: !p.preEmphasisEnabled,
                  }))
                }
                className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  params.preEmphasisEnabled
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                {params.preEmphasisEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <ControlSlider
              label="Pre-Emphasis Cutoff (f_pe)"
              value={params.preEmphasisCutoffHz}
              min={20}
              max={400}
              step={5}
              unit="Hz"
              decimals={0}
              disabled={!params.preEmphasisEnabled}
              helperText={`τ = ${sim.metrics.preEmphasisTauMs.toFixed(2)} ms`}
              onChange={(v) => setParams((p) => ({ ...p, preEmphasisCutoffHz: v }))}
            />
            <ControlSlider
              label="High-Freq Shelf Ratio (α)"
              value={params.preEmphasisShelfRatio}
              min={4}
              max={30}
              step={1}
              unit="×"
              decimals={0}
              disabled={!params.preEmphasisEnabled}
              helperText={`f_shelf = ${sim.metrics.preEmphasisShelfHz.toFixed(0)} Hz`}
              onChange={(v) => setParams((p) => ({ ...p, preEmphasisShelfRatio: v }))}
            />
          </div>

          {/* 3. Communication Channel */}
          <div className="space-y-3 border-b border-slate-100 pb-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                AWGN Communication Channel
              </span>
              <button
                type="button"
                onClick={() =>
                  setParams((p) => ({ ...p, channelSeed: (p.channelSeed + 37) % 99999 }))
                }
                className="flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                <Shuffle className="h-3 w-3" />
                Re-seed
              </button>
            </div>

            <ControlSlider
              label="Channel Gain (g)"
              value={params.channelGain}
              min={0.1}
              max={1.5}
              step={0.05}
              unit="×"
              decimals={2}
              onChange={(v) => setParams((p) => ({ ...p, channelGain: v }))}
            />
            <ControlSlider
              label="Channel SNR"
              value={params.channelSnrDb}
              min={6}
              max={60}
              step={1}
              unit="dB"
              decimals={0}
              helperText={
                params.coupleNoiseFigureToChannel
                  ? `Eff. w/ NF: ${sim.noiseFigure.effectiveChannelSnrDb.toFixed(1)} dB`
                  : undefined
              }
              onChange={(v) => setParams((p) => ({ ...p, channelSnrDb: v }))}
            />
          </div>

          {/* 4. Receiver & De-Emphasis Controls */}
          <div className="space-y-3 border-b border-slate-100 pb-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Receiver &amp; De-Emphasis
              </span>
              <button
                type="button"
                onClick={() =>
                  setParams((p) => ({
                    ...p,
                    deEmphasisEnabled: !p.deEmphasisEnabled,
                  }))
                }
                className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  params.deEmphasisEnabled
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                {params.deEmphasisEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <ControlSlider
              label="Baseband Rx Bandwidth (W)"
              value={params.receiverBandwidthHz}
              min={600}
              max={4000}
              step={100}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, receiverBandwidthHz: v }))}
            />

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={params.matchDeEmphasisToPre}
                disabled={!params.deEmphasisEnabled}
                onChange={(e) =>
                  setParams((p) => ({
                    ...p,
                    matchDeEmphasisToPre: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Match De-Emphasis to Pre-Emphasis (f_de = f_pe)</span>
            </label>

            {!params.matchDeEmphasisToPre && (
              <ControlSlider
                label="De-Emphasis Cutoff (f_de)"
                value={params.deEmphasisCutoffHz}
                min={20}
                max={400}
                step={5}
                unit="Hz"
                decimals={0}
                disabled={!params.deEmphasisEnabled}
                helperText={`τ_de = ${sim.metrics.deEmphasisTauMs.toFixed(2)} ms`}
                onChange={(v) => setParams((p) => ({ ...p, deEmphasisCutoffHz: v }))}
              />
            )}
          </div>

          {/* 5. Contextual Link Budget & Noise Figure Controls */}
          {stageTab === 'link' && (
            <div className="space-y-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Sliders className="h-3.5 w-3.5 text-blue-600" />
                Link Budget Parameters
              </div>
              <ControlSlider
                label="Tx Output Power (P_tx)"
                value={params.txPowerDbm}
                min={0}
                max={50}
                step={1}
                unit="dBm"
                decimals={0}
                helperText={formatWatts(sim.linkBudget.txPowerW)}
                onChange={(v) => setParams((p) => ({ ...p, txPowerDbm: v }))}
              />
              <ControlSlider
                label="Tx Antenna Gain (G_tx)"
                value={params.txAntennaGainDbi}
                min={0}
                max={25}
                step={0.5}
                unit="dBi"
                decimals={1}
                onChange={(v) => setParams((p) => ({ ...p, txAntennaGainDbi: v }))}
              />
              <ControlSlider
                label="Rx Antenna Gain (G_rx)"
                value={params.rxAntennaGainDbi}
                min={0}
                max={25}
                step={0.5}
                unit="dBi"
                decimals={1}
                onChange={(v) => setParams((p) => ({ ...p, rxAntennaGainDbi: v }))}
              />
              <ControlSlider
                label="Operating Frequency (f_op)"
                value={params.operatingFreqMhz}
                min={30}
                max={2500}
                step={5}
                unit="MHz"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, operatingFreqMhz: v }))}
              />
              <ControlSlider
                label="Distance (d)"
                value={params.distanceKm}
                min={0.5}
                max={100}
                step={0.5}
                unit="km"
                decimals={1}
                onChange={(v) => setParams((p) => ({ ...p, distanceKm: v }))}
              />
              <ControlSlider
                label="Additional Losses (L_sys)"
                value={params.additionalLossesDb}
                min={0}
                max={20}
                step={0.5}
                unit="dB"
                decimals={1}
                onChange={(v) => setParams((p) => ({ ...p, additionalLossesDb: v }))}
              />
              <ControlSlider
                label="Rx Sensitivity (P_sens)"
                value={params.rxSensitivityDbm}
                min={-120}
                max={-50}
                step={1}
                unit="dBm"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, rxSensitivityDbm: v }))}
              />
            </div>
          )}

          {stageTab === 'noise' && (
            <div className="space-y-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Activity className="h-3.5 w-3.5 text-blue-600" />
                Receiver Noise Figure Parameters
              </div>
              <ControlSlider
                label="Receiver Noise Figure (NF)"
                value={params.receiverNoiseFigureDb}
                min={0}
                max={15}
                step={0.2}
                unit="dB"
                decimals={1}
                helperText={`F = ${sim.noiseFigure.noiseFactorLinear.toFixed(2)}×`}
                onChange={(v) => setParams((p) => ({ ...p, receiverNoiseFigureDb: v }))}
              />
              <ControlSlider
                label="Reference Temp (T_0)"
                value={params.referenceTempK}
                min={100}
                max={400}
                step={5}
                unit="K"
                decimals={0}
                helperText={`T_e = ${sim.noiseFigure.equivalentNoiseTempK.toFixed(1)} K`}
                onChange={(v) => setParams((p) => ({ ...p, referenceTempK: v }))}
              />
              <label className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={params.coupleNoiseFigureToChannel}
                  onChange={(e) =>
                    setParams((p) => ({
                      ...p,
                      coupleNoiseFigureToChannel: e.target.checked,
                    }))
                  }
                  className="mt-0.5 rounded border-slate-300 text-blue-600"
                />
                <span>
                  Couple receiver NF to live AWGN simulation (SNR_eff = SNR_ch − NF)
                </span>
              </label>
            </div>
          )}

          {/* FFT Window Toggle */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-600">FFT Window</span>
            <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5">
              {(['hann', 'rectangular'] as WindowType[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, windowType: w }))}
                  className={`rounded px-2 py-1 text-xs font-medium capitalize ${
                    params.windowType === w
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Plots & Analysis Column */}
        <div className="space-y-5 lg:col-span-8">
          {!sim.metrics.isNyquistValid && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              ▲ Sampling warning: f_s/2 ({sim.metrics.nyquistLimitHz.toFixed(0)} Hz) should exceed
              fc + Δf_pe + W ≈{' '}
              {(params.carrierFrequency + sim.metrics.preEmphasizedPeakDevHz + params.messageFrequency).toFixed(0)}{' '}
              Hz. Lower sensitivity/amplitude or raise carrier within f_s/2.
            </div>
          )}

          {/* ================= TAB 1: PRE-EMPHASIS (RF) ================= */}
          {stageTab === 'pre' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-slate-700">
                  <span className="font-semibold text-slate-900">
                    Post-Modulation Pre-Emphasis
                  </span>
                  <span className="font-mono tabular-nums text-slate-600">
                    f_pe = {params.preEmphasisCutoffHz} Hz (τ = {sim.metrics.preEmphasisTauMs.toFixed(2)} ms)
                  </span>
                  <span className="font-mono tabular-nums text-blue-700">
                    Carson B_T: {sim.metrics.carsonBandwidthHz.toFixed(0)} →{' '}
                    {sim.metrics.preEmphasizedCarsonBwHz.toFixed(0)} Hz
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-slate-600">
                    <span>RF Zoom:</span>
                    <select
                      value={rfZoomMs}
                      onChange={(e) => setRfZoomMs(Number(e.target.value))}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-xs text-slate-900"
                    >
                      <option value={3}>3 ms</option>
                      <option value={6}>6 ms</option>
                      <option value={12}>12 ms</option>
                      <option value={25}>25 ms</option>
                    </select>
                  </label>
                  <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                    {(['db', 'linear'] as const).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => setSpectrumScale(sc)}
                        className={`rounded px-2 py-0.5 text-xs font-medium ${
                          spectrumScale === sc
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        {sc === 'db' ? 'Log (dBV)' : 'Linear (V)'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <PlotlyChart data={preTimeTraces} layout={preTimeLayout} height={320} />
              <PlotlyChart data={preSpecTraces} layout={preSpecLayout} height={340} />
              <PlotlyChart data={filterRespTraces} layout={filterRespLayout} height={270} />
            </div>
          )}

          {/* ================= TAB 2: DE-EMPHASIS & RECOVERY ================= */}
          {stageTab === 'de' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showOriginalInDe}
                      onChange={(e) => setShowOriginalInDe(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Original Message</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showBeforeDe}
                      onChange={(e) => setShowBeforeDe(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600"
                    />
                    <span>Before De-Emphasis</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showAfterDe}
                      onChange={(e) => setShowAfterDe(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>After De-Emphasis (Final)</span>
                  </label>
                </div>

                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  {(['db', 'linear'] as const).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => setSpectrumScale(sc)}
                      className={`rounded px-2 py-0.5 text-xs font-medium ${
                        spectrumScale === sc
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {sc === 'db' ? 'Log (dBV)' : 'Linear (V)'}
                    </button>
                  ))}
                </div>
              </div>

              <PlotlyChart data={deTimeTraces} layout={deTimeLayout} height={330} />
              <PlotlyChart data={deSpecTraces} layout={deSpecLayout} height={340} />
              <PlotlyChart data={filterRespTraces} layout={filterRespLayout} height={260} />
            </div>
          )}

          {/* ================= TAB 3: LINK BUDGET ANALYSIS ================= */}
          {stageTab === 'link' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      {mode} RF Link Budget Calculation Table
                    </h2>
                    <p className="text-xs text-slate-500">
                      FSPL = 20·log10(4π·d·f_op/c) · Configured Inputs vs. Calculated Link Results
                    </p>
                  </div>
                  <span
                    className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold tabular-nums ${
                      sim.linkBudget.linkCloses
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    Margin: {sim.linkBudget.linkMarginDb >= 0 ? '+' : ''}
                    {sim.linkBudget.linkMarginDb.toFixed(2)} dB (
                    {sim.linkBudget.linkCloses ? 'LINK CLOSES' : 'OUTAGE'})
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Parameter</th>
                        <th className="px-3 py-2.5 font-semibold">Type</th>
                        <th className="px-3 py-2.5 font-semibold">Value</th>
                        <th className="px-3 py-2.5 font-semibold">Unit</th>
                        <th className="px-4 py-2.5 font-semibold">Equation / Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sim.linkBudget.tableRows.map((row) => (
                        <tr key={row.symbol} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2 font-medium text-slate-900">
                            {row.label}{' '}
                            <span className="font-mono text-slate-500">({row.symbol})</span>
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                row.kind === 'Configured Input'
                                  ? 'bg-slate-100 text-slate-700'
                                  : 'bg-blue-50 text-blue-800'
                              }`}
                            >
                              {row.kind}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums">
                            {row.value}
                          </td>
                          <td className="px-3 py-2 font-mono text-slate-600">{row.unit}</td>
                          <td className="px-4 py-2 font-mono text-[11px] text-slate-500">
                            {row.equation}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <PlotlyChart data={linkProfileTraces} layout={linkProfileLayout} height={310} />
                <PlotlyChart data={linkDistTraces} layout={linkDistLayout} height={310} />
              </div>
            </div>
          )}

          {/* ================= TAB 4: NOISE FIGURE ANALYSIS ================= */}
          {stageTab === 'noise' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      {mode} Receiver Noise Figure &amp; SNR Degradation Analysis
                    </h2>
                    <p className="text-xs text-slate-500">
                      F = SNR_in / SNR_out · NF = 10·log10(F) · T_e = T_0(F − 1) · RF Bandwidth B_RF ={' '}
                      {sim.noiseFigure.rfBandwidthHz.toFixed(0)} Hz (Carson)
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded px-2.5 py-1">
                    {params.coupleNoiseFigureToChannel
                      ? 'Coupled to Live Channel'
                      : 'Analytical Reference Mode'}
                  </span>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Important Distinction: </span>
                  Noise Figure (NF = {sim.noiseFigure.noiseFigureDb.toFixed(2)} dB) measures the{' '}
                  <span className="font-semibold">SNR degradation ratio</span> introduced by the
                  receiver hardware (SNR_in / SNR_out), whereas{' '}
                  <span className="font-semibold">received SNR</span> (SNR_in ={' '}
                  {sim.noiseFigure.inputSnrDb.toFixed(1)} dB, SNR_out ={' '}
                  {sim.noiseFigure.outputSnrDb.toFixed(1)} dB) depends on signal power and channel
                  noise.
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Noise Figure (NF)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {sim.noiseFigure.noiseFigureDb.toFixed(2)}{' '}
                      <span className="text-xs font-normal text-slate-500">dB</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Configured Input
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Noise Factor (F)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {sim.noiseFigure.noiseFactorLinear.toFixed(3)}{' '}
                      <span className="text-xs font-normal text-slate-500">linear</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      F = 10^(NF/10)
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Equiv. Noise Temp (T_e)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {sim.noiseFigure.equivalentNoiseTempK.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-500">K</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      T_0(F−1), T_0={sim.noiseFigure.referenceTempK} K
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Input SNR (SNR_in)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {sim.noiseFigure.inputSnrDb.toFixed(2)}{' '}
                      <span className="text-xs font-normal text-slate-500">dB</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Linear: {sim.noiseFigure.inputSnrLinear.toFixed(1)}×
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Receiver Output SNR
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-blue-700 tabular-nums">
                      {sim.noiseFigure.outputSnrDb.toFixed(2)}{' '}
                      <span className="text-xs font-normal text-slate-500">dB</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Linear: {sim.noiseFigure.outputSnrLinear.toFixed(1)}×
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Thermal Floor (k_B·T_0·B)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {sim.noiseFigure.thermalNoiseFloorDbm.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-500">dBm</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Out Noise: {sim.noiseFigure.totalOutputNoiseDbm.toFixed(1)} dBm
                    </div>
                  </div>
                </div>
              </div>

              <PlotlyChart data={nfSweepTraces} layout={nfSweepLayout} height={330} />
            </div>
          )}

          {/* Quantitative Telemetry Card (Always Visible) */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                {mode} System Telemetry (Channel, Pre/De-Emphasis, Link &amp; Noise)
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Measured Channel SNR = {sim.metrics.measuredChannelSnrDb.toFixed(2)} dB · B_T ={' '}
                {sim.metrics.preEmphasizedCarsonBwHz.toFixed(0)} Hz
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Before De-Emph SNR
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-amber-700 tabular-nums">
                  {sim.metrics.beforeDeOutputSnrDb.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500">dB</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  ρ = {sim.metrics.beforeDeCorrelation.toFixed(4)} · RMSE {sim.metrics.beforeDeRmseV.toFixed(3)} V
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  After De-Emph SNR
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
                  {sim.metrics.afterDeOutputSnrDb.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500">dB</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  ρ = {sim.metrics.afterDeCorrelation.toFixed(4)} · RMSE {sim.metrics.afterDeRmseV.toFixed(3)} V
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  HF Noise Reduction
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {sim.metrics.highFreqNoiseReductionDb >= 0 ? '+' : ''}
                  {sim.metrics.highFreqNoiseReductionDb.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500">dB</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  f ∈ [{params.preEmphasisCutoffHz}, {params.receiverBandwidthHz}] Hz
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Link / Noise Summary
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {sim.linkBudget.receivedPowerDbm.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-slate-500">dBm</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  FSPL {sim.linkBudget.fsplDb.toFixed(1)} dB · NF {sim.noiseFigure.noiseFigureDb.toFixed(1)} dB
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Mode-Specific Verification Bench */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {mode} Live Verification Suite ({passedTests}/{verificationTests.length} Passed)
              </h2>
              <p className="text-xs text-slate-500">
                Verifies {mode} pre-emphasis, de-emphasis flatness, AWGN noise reduction, link
                budget FSPL, and noise figure calculations in-browser.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTestRunNonce((n) => n + 1)}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Play className="h-3.5 w-3.5 text-blue-600" />
            Run {mode} Tests
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Test</th>
                <th className="px-3 py-2.5 font-semibold">Category</th>
                <th className="px-3 py-2.5 font-semibold">Theoretical</th>
                <th className="px-3 py-2.5 font-semibold">Measured</th>
                <th className="px-5 py-2.5 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {verificationTests.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-2.5 font-medium text-slate-900">{t.name}</td>
                  <td className="px-3 py-2.5 text-slate-600">{t.category}</td>
                  <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums">
                    {t.theoretical}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-900 tabular-nums">
                    {t.measured}
                  </td>
                  <td className="px-5 py-2.5 text-right">
                    {t.passed ? (
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        PASS
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-rose-700">
                        <XCircle className="h-3.5 w-3.5" />
                        FAIL
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Educational Panel */}
      <LabEducationalPanel
        title={`${mode} Modulation, Emphasis & Link Engineering Reference`}
        summary={`Complete ${mode} simulation pipeline connecting post-modulation pre-emphasis, AWGN channel propagation, demodulation, matched post-demodulation de-emphasis, RF link budget, and receiver noise figure analysis.`}
        equations={equations}
        parameterNotes={parameterNotes}
        experiments={experiments}
        helpSteps={helpSteps}
      />
    </div>
  );
}
