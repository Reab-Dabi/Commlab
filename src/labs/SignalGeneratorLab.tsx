import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Columns2,
  Film,
  FlaskConical,
  HelpCircle,
  Play,
  RotateCcw,
  Sparkles,
  Upload,
  Volume2,
  Waves,
  XCircle,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { AudioBufferPlayer } from '../components/AudioBufferPlayer';
import { ControlSlider } from '../components/ControlSlider';
import { PlotlyChart } from '../components/PlotlyChart';
import {
  computeContinuousFourierTransform,
  computeContinuousHilbert,
  computeSampledSignalFourierTransform,
  computeSampledSignalHilbert,
  extractVideoScanlineSignal,
  generateCTSignal,
  type CTComponentType,
  type CTCompositeComponent,
  type CTSignalParams,
  type CTSignalType,
  type VideoScanlineComponent,
  type VideoScanlineOrientation,
} from '../dsp/continuousTime';
import {
  createNotTestedCTReport,
  runContinuousTimeTestSuite,
  type CTTestReportRow,
} from '../dsp/continuousTimeTests';
import {
  extractVideoFrames,
  generateSampleWebmFile,
  type ExtractedFrame,
  type VideoMetadataInfo,
} from '../dsp/videoTx';
import {
  decodeMediaAudioFile,
  generateSampleTestAudio,
  selectAudioChannelSamples,
  type AudioChannelChoice,
  type DecodedAudioInfo,
} from '../dsp/webAudio';

export const DEFAULT_CT_PARAMS: CTSignalParams = {
  signalType: 'cosine',
  amplitude: 2.0,
  frequencyHz: 4.0,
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
    amplitude: 2.0,
    frequencyHz: 3.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp2: {
    enabled: true,
    type: 'sine',
    amplitude: 1.2,
    frequencyHz: 7.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  comp3: {
    enabled: false,
    type: 'cosine',
    amplitude: 0.8,
    frequencyHz: 11.0,
    phaseDeg: 0,
    timeShiftSec: 0,
    expRate: -2.0,
  },
  maxFreqHz: 15,
};

type CTInputSource = 'math' | 'audio' | 'video';

const SIGNAL_OPTIONS: { id: CTSignalType; label: string }[] = [
  { id: 'sine', label: 'Sinusoidal' },
  { id: 'cosine', label: 'Cosine' },
  { id: 'exponential', label: 'Exponential' },
  { id: 'step', label: 'Unit Step' },
  { id: 'impulse', label: 'Unit Impulse' },
  { id: 'rect', label: 'Rectangular Pulse' },
  { id: 'ramp', label: 'Ramp' },
  { id: 'square', label: 'Square Wave' },
  { id: 'triangle', label: 'Triangular Wave' },
  { id: 'sawtooth', label: 'Sawtooth Wave' },
  { id: 'composite', label: 'Composite Signal' },
];

const COMPONENT_TYPE_OPTIONS: { id: CTComponentType; label: string }[] = [
  { id: 'cosine', label: 'Cosine' },
  { id: 'sine', label: 'Sine' },
  { id: 'square', label: 'Square' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'sawtooth', label: 'Sawtooth' },
  { id: 'exponential', label: 'Exponential' },
  { id: 'step', label: 'Unit Step' },
];

interface GuidedExperiment {
  id: string;
  title: string;
  objective: string;
  instructions: string;
  expectedObservation: string;
  explanation: string;
  apply: () => void;
}

function ScanlinePreviewCanvas({
  frame,
  orientation,
  positionIndex,
}: {
  frame: ExtractedFrame;
  orientation: VideoScanlineOrientation;
  positionIndex: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height),
      0,
      0
    );

    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = Math.max(1, Math.round(frame.width / 80));
    ctx.beginPath();
    if (orientation === 'horizontal') {
      const y = Math.max(0, Math.min(frame.height - 1, positionIndex)) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(frame.width, y);
    } else {
      const x = Math.max(0, Math.min(frame.width - 1, positionIndex)) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, frame.height);
    }
    ctx.stroke();
    ctx.restore();
  }, [frame, orientation, positionIndex]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full aspect-4/3 rounded border border-slate-200 bg-slate-950 object-contain"
      style={{ imageRendering: 'pixelated' }}
    />
  );
}

export function SignalGeneratorLab() {
  const [inputSource, setInputSource] = useState<CTInputSource>('math');
  const [params, setParams] = useState<CTSignalParams>(DEFAULT_CT_PARAMS);
  const [activeView, setActiveView] = useState<'time' | 'fourier' | 'hilbert'>('time');
  const [comparisonMode, setComparisonMode] = useState(true);
  const [fourierSubTab, setFourierSubTab] = useState<'mag-phase' | 'real-imag'>('mag-phase');
  const [hilbertSubTab, setHilbertSubTab] = useState<'pair-analytic' | 'instantaneous'>(
    'pair-analytic'
  );
  const [eduTab, setEduTab] = useState<'experiments' | 'tests' | 'theory' | 'guide'>(
    'experiments'
  );
  const [generationNonce, setGenerationNonce] = useState(0);
  const [testReport, setTestReport] = useState<CTTestReportRow[]>(() => createNotTestedCTReport());

  // Audio Input state
  const [audioInfo, setAudioInfo] = useState<DecodedAudioInfo>(() => generateSampleTestAudio());
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalSec, setAudioIntervalSec] = useState(0.06);
  const [audioMaxFreqHz, setAudioMaxFreqHz] = useState(2500);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isDecodingAudio, setIsDecodingAudio] = useState(false);

  // Video Input state
  const [videoMetadata, setVideoMetadata] = useState<VideoMetadataInfo | null>(null);
  const [videoFrames, setVideoFrames] = useState<ExtractedFrame[]>([]);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [scanOrientation, setScanOrientation] = useState<VideoScanlineOrientation>('horizontal');
  const [scanPosition, setScanPosition] = useState(40);
  const [scanComponent, setScanComponent] = useState<VideoScanlineComponent>('luminance');
  const [videoRemoveDc, setVideoRemoveDc] = useState(true);
  const [videoMaxSpatialFreq, setVideoMaxSpatialFreq] = useState(0.5);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [isLoadingVideo, setIsLoadingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);

  const executeTestSuite = () => {
    setTestReport(runContinuousTimeTestSuite());
  };

  useEffect(() => {
    setTestReport(runContinuousTimeTestSuite());
  }, []);

  const testSummary = useMemo(() => {
    const passed = testReport.filter((r) => r.status === 'PASS').length;
    const failed = testReport.filter((r) => r.status === 'FAIL').length;
    const notTested = testReport.filter((r) => r.status === 'NOT TESTED').length;
    return { passed, failed, notTested, total: testReport.length };
  }, [testReport]);

  // Audio upload handler
  const handleAudioUpload = async (file: File | undefined) => {
    if (!file) return;
    setAudioError(null);
    setIsDecodingAudio(true);
    try {
      const decoded = await decodeMediaAudioFile(file);
      if (decoded.monoSamples.length < 32) {
        throw new Error('Decoded audio file is empty or too short.');
      }
      setAudioInfo(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(Math.min(0.08, Math.max(0.02, decoded.durationSec * 0.25)));
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Failed to decode audio file.');
    } finally {
      setIsDecodingAudio(false);
    }
  };

  // Video upload & extraction handler
  const handleVideoFile = async (file: File) => {
    setVideoError(null);
    setIsLoadingVideo(true);
    setVideoProgress(0);
    const ext = file.name.toLowerCase();
    const isValidType =
      file.type.includes('mp4') ||
      file.type.includes('webm') ||
      ext.endsWith('.mp4') ||
      ext.endsWith('.webm');
    if (!isValidType) {
      setIsLoadingVideo(false);
      setVideoError(`Unsupported video format "${file.name}". Please upload an MP4 or WebM file.`);
      return;
    }

    const url = URL.createObjectURL(file);
    try {
      const { metadata, frames } = await extractVideoFrames(
        url,
        file.name,
        128,
        5,
        (pct) => setVideoProgress(pct)
      );
      setVideoMetadata(metadata);
      setVideoFrames(frames);
      setSelectedFrameIdx(0);
      if (frames[0]) {
        setScanPosition(Math.floor(frames[0].height / 2));
      }
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Failed to extract video frames.');
    } finally {
      URL.revokeObjectURL(url);
      setIsLoadingVideo(false);
    }
  };

  const handleGenerateSampleVideo = async () => {
    setVideoError(null);
    setIsLoadingVideo(true);
    try {
      const sampleFile = await generateSampleWebmFile(2.5);
      await handleVideoFile(sampleFile);
    } catch (err) {
      setVideoError(
        err instanceof Error ? err.message : 'Failed to generate built-in sample WebM video.'
      );
      setIsLoadingVideo(false);
    }
  };

  // Active Audio Interval & Overview Extraction
  const audioDerived = useMemo(() => {
    const selectedChannel = selectAudioChannelSamples(audioInfo, audioChannel);
    const mono = audioInfo.monoSamples;
    const fs = Math.max(100, audioInfo.sampleRate);
    const maxStart = Math.max(0, audioInfo.durationSec - 0.01);
    const clampedStart = Math.max(0, Math.min(maxStart, audioStartSec));
    const startIdx = Math.floor(clampedStart * fs);
    const desiredCount = Math.max(16, Math.round(audioIntervalSec * fs));
    const endIdx = Math.min(selectedChannel.length, startIdx + desiredCount);
    const count = Math.max(2, endIdx - startIdx);

    const intervalSelected = new Float64Array(count);
    const intervalMono = new Float64Array(count);
    const intervalTime: number[] = new Array(count);

    let energySum = 0;
    let meanSum = 0;
    let peakMax = -Infinity;
    let peakMin = Infinity;
    const dt = 1 / fs;

    for (let i = 0; i < count; i++) {
      const v = selectedChannel[startIdx + i] ?? 0;
      const m = mono[startIdx + i] ?? 0;
      intervalSelected[i] = v;
      intervalMono[i] = m;
      intervalTime[i] = (startIdx + i) * dt;
      const w = i === 0 || i === count - 1 ? 0.5 : 1;
      energySum += w * v * v * dt;
      meanSum += v;
      if (v > peakMax) peakMax = v;
      if (v < peakMin) peakMin = v;
    }

    // Downsampled full-clip waveform for Original Audio & Mono overview (<= 1500 pts)
    const stride = Math.max(1, Math.floor(selectedChannel.length / 1400));
    const fullTime: number[] = [];
    const fullSelected: number[] = [];
    const fullMono: number[] = [];
    for (let i = 0; i < selectedChannel.length; i += stride) {
      fullTime.push(i / fs);
      fullSelected.push(selectedChannel[i]);
      fullMono.push(mono[i]);
    }

    return {
      fs,
      startSec: startIdx / fs,
      endSec: (startIdx + count - 1) / fs,
      intervalSelected,
      intervalMono,
      intervalTime,
      fullTime,
      fullSelected,
      fullMono,
      energyEstimate: energySum,
      meanValue: meanSum / count,
      peakMax,
      peakMin,
      selectedChannelFull: selectedChannel,
    };
  }, [audioInfo, audioChannel, audioStartSec, audioIntervalSec]);

  // Active Video Frame & Scanline Extraction
  const activeVideoFrame =
    videoFrames.length > 0
      ? videoFrames[Math.min(selectedFrameIdx, videoFrames.length - 1)]
      : null;

  const videoDerived = useMemo(() => {
    if (!activeVideoFrame) return null;
    const maxPos =
      scanOrientation === 'horizontal'
        ? activeVideoFrame.height - 1
        : activeVideoFrame.width - 1;
    const clampedPos = Math.max(0, Math.min(maxPos, scanPosition));
    const rawScan = extractVideoScanlineSignal(
      activeVideoFrame,
      scanOrientation,
      clampedPos,
      scanComponent,
      false
    );
    const procScan = extractVideoScanlineSignal(
      activeVideoFrame,
      scanOrientation,
      clampedPos,
      scanComponent,
      videoRemoveDc
    );

    let energySum = 0;
    for (let i = 0; i < procScan.values.length; i++) {
      const w = i === 0 || i === procScan.values.length - 1 ? 0.5 : 1;
      energySum += w * procScan.values[i] * procScan.values[i];
    }

    return {
      rawScan,
      procScan,
      energyEstimate: energySum,
    };
  }, [activeVideoFrame, scanOrientation, scanPosition, scanComponent, videoRemoveDc]);

  // Unified Time-Domain, Fourier & Hilbert Data across all 3 Input Sources
  const signalData = useMemo(() => {
    void generationNonce;
    if (inputSource === 'math') {
      return generateCTSignal(params, 1001);
    }
    if (inputSource === 'audio') {
      return {
        t: audioDerived.intervalTime,
        x: Array.from(audioDerived.intervalSelected),
        equationText: `Audio[${audioChannel.toUpperCase()}]: ${audioInfo.fileName} · t ∈ [${audioDerived.startSec.toFixed(
          3
        )}, ${audioDerived.endSec.toFixed(3)}] s @ ${audioDerived.fs} Hz`,
        energyEstimate: audioDerived.energyEstimate,
        meanValue: audioDerived.meanValue,
        peakMax: audioDerived.peakMax,
        peakMin: audioDerived.peakMin,
      };
    }
    if (videoDerived) {
      return {
        t: videoDerived.procScan.positions,
        x: Array.from(videoDerived.procScan.values),
        equationText: `Video ${videoDerived.procScan.orientation === 'horizontal' ? 'Row y=' : 'Col x='}${
          videoDerived.procScan.positionIndex
        } · ${videoDerived.procScan.componentLabel}${videoRemoveDc ? ' (DC-centered)' : ' [0..1]'}`,
        energyEstimate: videoDerived.energyEstimate,
        meanValue: videoDerived.procScan.meanValue,
        peakMax: videoDerived.procScan.peakMax,
        peakMin: videoDerived.procScan.peakMin,
      };
    }
    return {
      t: [] as number[],
      x: [] as number[],
      equationText: 'Upload or generate a video to extract scanline signals.',
      energyEstimate: 0,
      meanValue: 0,
      peakMax: 0,
      peakMin: 0,
    };
  }, [
    inputSource,
    params,
    generationNonce,
    audioDerived,
    audioChannel,
    audioInfo.fileName,
    videoDerived,
    videoRemoveDc,
  ]);

  const fourierData = useMemo(() => {
    void generationNonce;
    if (inputSource === 'math') {
      return computeContinuousFourierTransform(params, 1001, 401);
    }
    if (inputSource === 'audio') {
      return computeSampledSignalFourierTransform(
        audioDerived.intervalSelected,
        audioDerived.fs,
        audioDerived.startSec,
        audioMaxFreqHz,
        401,
        'Hz'
      );
    }
    if (videoDerived) {
      return computeSampledSignalFourierTransform(
        videoDerived.procScan.values,
        1.0,
        0,
        videoMaxSpatialFreq,
        401,
        'cycles/px'
      );
    }
    return computeSampledSignalFourierTransform(new Float64Array(0), 1, 0, 0.5);
  }, [
    inputSource,
    params,
    generationNonce,
    audioDerived,
    audioMaxFreqHz,
    videoDerived,
    videoMaxSpatialFreq,
  ]);

  const hilbertData = useMemo(() => {
    void generationNonce;
    if (inputSource === 'math') {
      return computeContinuousHilbert(params, 801);
    }
    if (inputSource === 'audio') {
      return computeSampledSignalHilbert(
        audioDerived.intervalSelected,
        audioDerived.fs,
        audioDerived.startSec,
        true
      );
    }
    if (videoDerived) {
      return computeSampledSignalHilbert(
        videoDerived.procScan.values,
        1.0,
        0,
        true
      );
    }
    return computeSampledSignalHilbert(new Float64Array(0), 1, 0, true);
  }, [inputSource, params, generationNonce, audioDerived, videoDerived]);

  const updateParam = <K extends keyof CTSignalParams>(key: K, value: CTSignalParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const updateComponent = (
    compKey: 'comp1' | 'comp2' | 'comp3',
    patch: Partial<CTCompositeComponent>
  ) => {
    setParams((prev) => ({
      ...prev,
      [compKey]: { ...prev[compKey], ...patch },
    }));
  };

  const hasFrequency =
    params.signalType === 'sine' ||
    params.signalType === 'cosine' ||
    params.signalType === 'square' ||
    params.signalType === 'triangle' ||
    params.signalType === 'sawtooth';

  const activeFreqSpan =
    inputSource === 'math'
      ? params.maxFreqHz
      : inputSource === 'audio'
        ? Math.min(audioDerived.fs / 2, audioMaxFreqHz)
        : videoMaxSpatialFreq;

  const domainXLabel = inputSource === 'video' ? 'Pixel Position (px)' : 'Time t (s)';
  const freqXLabel =
    inputSource === 'video' ? 'Spatial Frequency f (cycles/px)' : 'Frequency f (Hz)';
  const ampUnit = inputSource === 'math' ? 'V' : 'norm';

  // Time-domain Plot
  const timeTraces = useMemo<Data[]>(() => {
    if (inputSource === 'audio') {
      const traces: Data[] = [
        {
          x: signalData.t,
          y: signalData.x,
          type: 'scatter',
          mode: 'lines',
          name: `Selected Channel (${audioChannel.toUpperCase()})`,
          line: { color: '#2563eb', width: 2.0 },
          hovertemplate: 't = %{x:.4f} s<br>x(t) = %{y:.4f}<extra></extra>',
        },
      ];
      if (audioChannel !== 'mono') {
        traces.push({
          x: signalData.t,
          y: Array.from(audioDerived.intervalMono),
          type: 'scatter',
          mode: 'lines',
          name: 'Mono Downmix (L+R)/2',
          line: { color: '#64748b', width: 1.5, dash: 'dash' },
          hovertemplate: 't = %{x:.4f} s<br>Mono = %{y:.4f}<extra></extra>',
        });
      }
      return traces;
    }

    if (inputSource === 'video' && videoDerived) {
      const traces: Data[] = [
        {
          x: signalData.t,
          y: signalData.x,
          type: 'scatter',
          mode: 'lines',
          name: `${videoDerived.procScan.componentLabel}${videoRemoveDc ? ' (AC)' : ''}`,
          line: { color: '#2563eb', width: 2.2 },
          hovertemplate: 'px = %{x}<br>val = %{y:.4f}<extra></extra>',
        },
      ];
      if (videoRemoveDc) {
        traces.push({
          x: videoDerived.rawScan.positions,
          y: Array.from(videoDerived.rawScan.values),
          type: 'scatter',
          mode: 'lines',
          name: 'Raw Intensity [0..1]',
          line: { color: '#94a3b8', width: 1.4, dash: 'dot' },
        });
      }
      return traces;
    }

    return [
      {
        x: signalData.t,
        y: signalData.x,
        type: 'scatter',
        mode: 'lines',
        name: 'x(t)',
        line: { color: '#2563eb', width: 2.2 },
        hovertemplate: 't = %{x:.3f} s<br>x(t) = %{y:.3f} V<extra></extra>',
      },
    ];
  }, [inputSource, signalData, audioChannel, audioDerived, videoDerived, videoRemoveDc]);

  const timeLayout = useMemo<Partial<Layout>>(() => {
    if (inputSource === 'audio') {
      return {
        title: {
          text: `Audio Waveform Interval — ${audioChannel.toUpperCase()} (${audioDerived.startSec.toFixed(
            3
          )}s to ${audioDerived.endSec.toFixed(3)}s)`,
        },
        xaxis: { title: { text: 'Time t (s)' } },
        yaxis: { title: { text: 'Normalized Amplitude' } },
      };
    }
    if (inputSource === 'video') {
      return {
        title: {
          text: videoDerived
            ? `Extracted ${videoDerived.procScan.orientation === 'horizontal' ? 'Horizontal' : 'Vertical'} Scanline — ${videoDerived.procScan.componentLabel}`
            : 'Extracted Video Scanline Waveform',
        },
        xaxis: { title: { text: 'Spatial Pixel Position (px)' } },
        yaxis: { title: { text: 'Normalized Intensity [0..1]' } },
      };
    }
    return {
      title: {
        text: `Continuous-Time Signal — ${
          SIGNAL_OPTIONS.find((s) => s.id === params.signalType)?.label
        }`,
      },
      xaxis: { title: { text: 'Time t (s)' } },
      yaxis: { title: { text: 'Amplitude x(t) (V)' } },
    };
  }, [inputSource, audioChannel, audioDerived.startSec, audioDerived.endSec, videoDerived, params.signalType]);

  // Full-File Audio Overview Traces (shown in Audio Input mode)
  const audioOverviewTraces = useMemo<Data[]>(() => {
    if (inputSource !== 'audio') return [];
    const traces: Data[] = [
      {
        x: audioDerived.fullTime,
        y: audioDerived.fullSelected,
        type: 'scatter',
        mode: 'lines',
        name: `Original (${audioChannel.toUpperCase()})`,
        line: { color: '#2563eb', width: 1.2 },
      },
    ];
    if (audioChannel !== 'mono') {
      traces.push({
        x: audioDerived.fullTime,
        y: audioDerived.fullMono,
        type: 'scatter',
        mode: 'lines',
        name: 'Mono Waveform',
        line: { color: '#64748b', width: 1.0, dash: 'dot' },
      });
    }
    return traces;
  }, [inputSource, audioDerived, audioChannel]);

  const audioOverviewLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: `Full Decoded Audio Overview (Highlighted Selected Interval)` },
      xaxis: { title: { text: 'Time t (s)' } },
      yaxis: { title: { text: 'Amplitude' }, range: [-1.05, 1.05] },
      shapes: [
        {
          type: 'rect',
          xref: 'x',
          yref: 'paper',
          x0: audioDerived.startSec,
          x1: audioDerived.endSec,
          y0: 0,
          y1: 1,
          fillcolor: 'rgba(37, 99, 235, 0.14)',
          line: { color: '#2563eb', width: 1.5 },
        },
      ],
    }),
    [audioDerived.startSec, audioDerived.endSec]
  );

  // Fourier Magnitude & Phase Plots
  const fourierMagTraces = useMemo<Data[]>(
    () => [
      {
        x: fourierData.f,
        y: fourierData.magnitude,
        type: 'scatter',
        mode: 'lines',
        name: '|X(f)|',
        line: { color: '#0891b2', width: 2.2 },
        fill: 'tozeroy',
        fillcolor: 'rgba(8, 145, 178, 0.12)',
        hovertemplate: `f = %{x:.3f}<br>|X(f)| = %{y:.4f}<extra></extra>`,
      },
    ],
    [fourierData]
  );

  const fourierMagLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Fourier Transform Magnitude Spectrum |X(f)| (Positive & Negative f)' },
      xaxis: {
        title: { text: freqXLabel },
        range: [-activeFreqSpan, activeFreqSpan],
      },
      yaxis: { title: { text: `Magnitude |X(f)|` } },
    }),
    [freqXLabel, activeFreqSpan]
  );

  const fourierPhaseTraces = useMemo<Data[]>(
    () => [
      {
        x: fourierData.f,
        y: fourierData.phaseDeg,
        type: 'scatter',
        mode: 'lines',
        name: '∠X(f)',
        line: { color: '#d97706', width: 2 },
        hovertemplate: 'f = %{x:.3f}<br>∠X(f) = %{y:.1f}°<extra></extra>',
      },
    ],
    [fourierData]
  );

  const fourierPhaseLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Fourier Transform Phase Spectrum ∠X(f)' },
      xaxis: {
        title: { text: freqXLabel },
        range: [-activeFreqSpan, activeFreqSpan],
      },
      yaxis: { title: { text: 'Phase (degrees)' }, range: [-190, 190] },
    }),
    [freqXLabel, activeFreqSpan]
  );

  const fourierRealImagTraces = useMemo<Data[]>(
    () => [
      {
        x: fourierData.f,
        y: fourierData.real,
        type: 'scatter',
        mode: 'lines',
        name: 'Re{X(f)}',
        line: { color: '#2563eb', width: 2.1 },
      },
      {
        x: fourierData.f,
        y: fourierData.imag,
        type: 'scatter',
        mode: 'lines',
        name: 'Im{X(f)}',
        line: { color: '#dc2626', width: 2.1, dash: 'dash' },
      },
    ],
    [fourierData]
  );

  const fourierRealImagLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Fourier Transform Real & Imaginary Components' },
      xaxis: {
        title: { text: freqXLabel },
        range: [-activeFreqSpan, activeFreqSpan],
      },
      yaxis: { title: { text: 'Amplitude Density' } },
    }),
    [freqXLabel, activeFreqSpan]
  );

  // Hilbert Transform Plot
  const hilbertPairTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.x,
        type: 'scatter',
        mode: 'lines',
        name: 'Original x(t)',
        line: { color: '#2563eb', width: 2.2 },
      },
      {
        x: hilbertData.t,
        y: hilbertData.hilbert,
        type: 'scatter',
        mode: 'lines',
        name: 'Hilbert Transform x̂(t) = H{x(t)}',
        line: { color: '#059669', width: 2.2, dash: 'dash' },
      },
    ],
    [hilbertData]
  );

  const hilbertPairLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Original Signal x(t) and Hilbert Transform x̂(t) on Same Axis' },
      xaxis: { title: { text: domainXLabel } },
      yaxis: { title: { text: `Amplitude (${ampUnit})` } },
    }),
    [domainXLabel, ampUnit]
  );

  const analyticTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.analyticReal,
        type: 'scatter',
        mode: 'lines',
        name: 'Re{z(t)}',
        line: { color: '#2563eb', width: 1.8 },
      },
      {
        x: hilbertData.t,
        y: hilbertData.analyticImag,
        type: 'scatter',
        mode: 'lines',
        name: 'Im{z(t)} = H{x(t)}',
        line: { color: '#059669', width: 1.8, dash: 'dot' },
      },
      {
        x: hilbertData.t,
        y: hilbertData.instantaneousAmplitude,
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope |z(t)|',
        line: { color: '#dc2626', width: 2.3 },
      },
    ],
    [hilbertData]
  );

  const analyticLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Analytic Signal z(t) = x(t) + jH{x(t)} & Instantaneous Envelope |z(t)|' },
      xaxis: { title: { text: domainXLabel } },
      yaxis: { title: { text: `Amplitude (${ampUnit})` } },
    }),
    [domainXLabel, ampUnit]
  );

  const instPhaseTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.instantaneousPhaseDeg,
        type: 'scatter',
        mode: 'lines',
        name: 'θ(t) = arg(z(t))',
        line: { color: '#d97706', width: 2.1 },
      },
    ],
    [hilbertData]
  );

  const instPhaseLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Instantaneous Phase θ(t) (Unwrapped)' },
      xaxis: { title: { text: domainXLabel } },
      yaxis: { title: { text: 'Phase θ(t) (deg)' } },
    }),
    [domainXLabel]
  );

  const instFreqTraces = useMemo<Data[]>(
    () => [
      {
        x: hilbertData.t,
        y: hilbertData.instantaneousFreqHz,
        type: 'scatter',
        mode: 'lines',
        name: inputSource === 'video' ? 'Spatial f_i(x)' : 'f_i(t) = (1/2π) dθ/dt',
        line: { color: '#0891b2', width: 2.1 },
      },
    ],
    [hilbertData, inputSource]
  );

  const instFreqLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text:
          inputSource === 'video'
            ? 'Instantaneous Spatial Frequency f_i(x)'
            : 'Instantaneous Frequency f_i(t)',
      },
      xaxis: { title: { text: domainXLabel } },
      yaxis: {
        title: { text: inputSource === 'video' ? 'Frequency (cycles/px)' : 'Frequency (Hz)' },
      },
    }),
    [domainXLabel, inputSource]
  );

  const guidedExperiments: GuidedExperiment[] = [
    {
      id: 'exp-freq-shift',
      title: '1. Sinusoidal Frequency & Its Fourier Transform',
      objective:
        'Observe how changing the frequency f₀ of a continuous-time cosine signal shifts its spectral peaks in |X(f)|.',
      instructions:
        'Load this experiment (f = 4 Hz), view |X(f)|, then increase the Frequency slider to 8 Hz and 12 Hz.',
      expectedObservation:
        'Symmetric spectral peaks appear at −f₀ and +f₀ and move outward symmetrically as f₀ increases, while peak height stays A·T/2.',
      explanation:
        'By the Fourier frequency-scaling/modulation relation, cos(2πf₀t) ↔ ½[δ(f − f₀) + δ(f + f₀)]. Over a finite observation duration T, each Dirac impulse takes the shape of a sinc lobe centered at ±f₀.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'cosine',
          amplitude: 2.0,
          frequencyHz: 4.0,
          phaseDeg: 0,
          timeShiftSec: 0,
          dcOffset: 0,
          durationSec: 2.0,
          maxFreqHz: 16,
        });
        setActiveView('fourier');
        setComparisonMode(true);
        setFourierSubTab('mag-phase');
      },
    },
    {
      id: 'exp-waveform-compare',
      title: '2. Compare Cosine, Square & Triangular Spectra',
      objective:
        'Compare the Fourier Transform harmonic structure of sinusoidal, square, and triangular waveforms at the same fundamental frequency.',
      instructions:
        'Start with Square Wave (f = 3 Hz) to observe odd harmonics (3, 9, 15 Hz), then switch the Signal Type dropdown to Triangular and Cosine.',
      expectedObservation:
        'Cosine has a single pair of lobes at ±3 Hz; Square shows strong 1/n odd harmonics (3, 9, 15 Hz); Triangular odd harmonics decay much faster (1/n²).',
      explanation:
        'Discontinuous jumps in a square wave require high-frequency energy (1/n decay), whereas continuous slopes in a triangular wave converge rapidly (1/n²), and a pure cosine contains only one frequency.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'square',
          amplitude: 2.0,
          frequencyHz: 3.0,
          phaseDeg: 0,
          timeShiftSec: 0,
          dcOffset: 0,
          durationSec: 2.0,
          maxFreqHz: 18,
        });
        setActiveView('fourier');
        setComparisonMode(true);
        setFourierSubTab('mag-phase');
      },
    },
    {
      id: 'exp-exponential',
      title: '3. Fourier Transform of Exponential Signals',
      objective:
        'Investigate the continuous-time magnitude, phase, real, and imaginary parts of a causal decaying exponential x(t) = A e^(−at) u(t).',
      instructions:
        'Load this experiment (a = −3 s⁻¹), inspect |X(f)| and ∠X(f), then vary the Exponential Rate toward −1 s⁻¹ and −6 s⁻¹.',
      expectedObservation:
        '|X(f)| forms a smooth low-pass Lorentzian curve peaking at f = 0 Hz with height A/a, while ∠X(f) follows −arctan(2πf/a). Faster decay widens the spectrum.',
      explanation:
        'The time-frequency uncertainty principle states that faster decay in time (larger |a|) spreads energy across a wider band of frequencies. Switching to Real/Imaginary view confirms X(f) = A/(a + j2πf).',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'exponential',
          amplitude: 3.0,
          expRate: -3.0,
          causalExponential: true,
          timeShiftSec: 0,
          dcOffset: 0,
          durationSec: 3.0,
          maxFreqHz: 6,
        });
        setActiveView('fourier');
        setComparisonMode(true);
        setFourierSubTab('mag-phase');
      },
    },
    {
      id: 'exp-hilbert-phase',
      title: '4. Phase Relationship in the Hilbert Transform',
      objective:
        'Observe the exact −90° quadrature phase shift between a cosine signal x(t) and its Hilbert transform x̂(t).',
      instructions:
        'Load this experiment and inspect x(t) (solid blue) alongside H{x(t)} (dashed green) on the same time axis.',
      expectedObservation:
        'For x(t) = A cos(2πft), x̂(t) equals A sin(2πft) — identical amplitude and frequency, delayed by one-quarter period (−90°).',
      explanation:
        'In the frequency domain, the Hilbert Transform multiplies positive frequencies by −j (−90°) and negative frequencies by +j (+90°), transforming cos(ωt) into sin(ωt) and sin(ωt) into −cos(ωt).',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'cosine',
          amplitude: 2.0,
          frequencyHz: 3.0,
          phaseDeg: 0,
          timeShiftSec: 0,
          dcOffset: 0,
          durationSec: 1.5,
        });
        setActiveView('hilbert');
        setHilbertSubTab('pair-analytic');
      },
    },
    {
      id: 'exp-analytic-inst',
      title: '5. Analytic Signal, Instantaneous Amplitude & Phase',
      objective:
        'Generate z(t) = x(t) + jH{x(t)} and examine its instantaneous envelope |z(t)|, phase θ(t), and frequency f_i(t).',
      instructions:
        'Load this experiment (composite of 4 Hz + 5.5 Hz cosines, creating a beating envelope) and view both Analytic Signal and Instantaneous Parameters.',
      expectedObservation:
        'The red envelope |z(t)| smoothly traces the outer boundary of the beating waveform, while θ(t) increases monotonically and f_i(t) tracks the effective instantaneous frequency.',
      explanation:
        'For a real bandpass signal, the analytic signal z(t) suppresses negative frequencies and isolates the true time-varying envelope |z(t)| = √(x² + x̂²) and instantaneous phase θ(t) = arg(z(t)).',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_CT_PARAMS,
          signalType: 'composite',
          dcOffset: 0,
          durationSec: 2.0,
          maxFreqHz: 12,
          comp1: {
            enabled: true,
            type: 'cosine',
            amplitude: 1.5,
            frequencyHz: 4.0,
            phaseDeg: 0,
            timeShiftSec: 0,
            expRate: -2,
          },
          comp2: {
            enabled: true,
            type: 'cosine',
            amplitude: 1.5,
            frequencyHz: 5.5,
            phaseDeg: 0,
            timeShiftSec: 0,
            expRate: -2,
          },
          comp3: {
            enabled: false,
            type: 'cosine',
            amplitude: 0,
            frequencyHz: 1,
            phaseDeg: 0,
            timeShiftSec: 0,
            expRate: -2,
          },
        });
        setActiveView('hilbert');
        setHilbertSubTab('instantaneous');
      },
    },
    {
      id: 'exp-audio-hilbert',
      title: '6. Audio & Video Media Transform Analysis',
      objective:
        'Switch the input source to Audio Input (or Video Input) to inspect real decoded waveforms, Fourier spectra, and Hilbert envelopes.',
      instructions:
        'Click Load Experiment to jump to Audio Input with the stereo harmonic clip, compare Left/Right/Mono channels, and switch between Fourier & Hilbert views.',
      expectedObservation:
        'The magnitude spectrum reveals the exact harmonic tones inside the selected time interval while the Hilbert envelope |z(t)| tracks the note attack and exponential decay.',
      explanation:
        'Real-world audio and video scanlines obey the exact same Fourier and Hilbert theorems as analytical signals over finite observation windows.',
      apply: () => {
        setInputSource('audio');
        setAudioChannel('left');
        setAudioStartSec(0.05);
        setAudioIntervalSec(0.08);
        setAudioMaxFreqHz(2500);
        setActiveView('fourier');
        setComparisonMode(true);
      },
    },
  ];

  const renderComponentEditor = (
    compKey: 'comp1' | 'comp2' | 'comp3',
    label: string,
    comp: CTCompositeComponent,
    allowDisable: boolean
  ) => (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">{label}</span>
        <div className="flex items-center gap-2">
          <select
            value={comp.type}
            disabled={!comp.enabled}
            onChange={(e) =>
              updateComponent(compKey, { type: e.target.value as CTComponentType })
            }
            className="rounded border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-800 disabled:opacity-50"
          >
            {COMPONENT_TYPE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          {allowDisable && (
            <label className="flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={comp.enabled}
                onChange={(e) => updateComponent(compKey, { enabled: e.target.checked })}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>On</span>
            </label>
          )}
        </div>
      </div>

      {comp.enabled && (
        <div className="space-y-3 pt-1">
          <ControlSlider
            label="Amplitude"
            value={comp.amplitude}
            min={0.1}
            max={5.0}
            step={0.1}
            unit="V"
            decimals={1}
            onChange={(v) => updateComponent(compKey, { amplitude: v })}
          />
          {comp.type !== 'exponential' && comp.type !== 'step' && (
            <>
              <ControlSlider
                label="Frequency"
                value={comp.frequencyHz}
                min={0.5}
                max={20}
                step={0.5}
                unit="Hz"
                decimals={1}
                onChange={(v) => updateComponent(compKey, { frequencyHz: v })}
              />
              <ControlSlider
                label="Phase"
                value={comp.phaseDeg}
                min={-180}
                max={180}
                step={15}
                unit="deg"
                decimals={0}
                onChange={(v) => updateComponent(compKey, { phaseDeg: v })}
              />
            </>
          )}
          {comp.type === 'exponential' && (
            <ControlSlider
              label="Rate a"
              value={comp.expRate}
              min={-8}
              max={4}
              step={0.5}
              unit="1/s"
              decimals={1}
              onChange={(v) => updateComponent(compKey, { expRate: v })}
            />
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Lab Header & Primary Transform Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Continuous-Time Signal Generation &amp; Transformation
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Analyze mathematical signals, uploaded audio waveforms, or extracted video scanlines
            using the Fourier Transform X(f) and Hilbert Transform H&#123;x(t)&#125;.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setGenerationNonce((n) => n + 1);
              setActiveView('time');
            }}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              activeView === 'time'
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Generate Signal
          </button>

          <button
            type="button"
            onClick={() => {
              setGenerationNonce((n) => n + 1);
              setActiveView('fourier');
            }}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              activeView === 'fourier'
                ? 'border-cyan-700 bg-cyan-700 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Waves className="h-3.5 w-3.5" />
            Apply Fourier Transform
          </button>

          <button
            type="button"
            onClick={() => {
              setGenerationNonce((n) => n + 1);
              setActiveView('hilbert');
            }}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              activeView === 'hilbert'
                ? 'border-emerald-700 bg-emerald-700 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Apply Hilbert Transform
          </button>

          <button
            type="button"
            onClick={() => setComparisonMode((c) => !c)}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              comparisonMode
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
            Comparison Mode
          </button>

          <button
            type="button"
            onClick={() => {
              setInputSource('math');
              setParams(DEFAULT_CT_PARAMS);
              setActiveView('time');
              setComparisonMode(true);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Input Source Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 mr-1">
            Input Source:
          </span>
          <button
            type="button"
            onClick={() => setInputSource('math')}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              inputSource === 'math'
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Mathematical Signal Generator
          </button>
          <button
            type="button"
            onClick={() => setInputSource('audio')}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              inputSource === 'audio'
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Volume2 className="h-3.5 w-3.5" />
            Audio Input
          </button>
          <button
            type="button"
            onClick={() => setInputSource('video')}
            className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              inputSource === 'video'
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            Video Input
          </button>
        </div>

        <div className="font-mono text-[11px] text-slate-500">
          {inputSource === 'math' && 'Analytical Continuous-Time Generator'}
          {inputSource === 'audio' &&
            `${audioInfo.fileName} (${audioInfo.sampleRate} Hz, ${audioInfo.channels} ch)`}
          {inputSource === 'video' &&
            (videoMetadata
              ? `${videoMetadata.fileName} (${videoMetadata.extractWidth}×${videoMetadata.extractHeight}, ${videoFrames.length} frames)`
              : 'No video loaded')}
        </div>
      </div>

      {/* Main Split Console */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Control Deck */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          {inputSource === 'math' && (
            <>
              <div className="space-y-2">
                <label
                  htmlFor="ct-signal-select"
                  className="text-xs font-semibold uppercase tracking-wider text-slate-500 block"
                >
                  Continuous-Time Signal Type
                </label>
                <select
                  id="ct-signal-select"
                  value={params.signalType}
                  onChange={(e) => updateParam('signalType', e.target.value as CTSignalType)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  {SIGNAL_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Active Mathematical Equation
                </div>
                <div className="mt-1.5 font-mono text-xs font-semibold text-slate-900 break-words leading-relaxed">
                  {signalData.equationText}
                </div>
              </div>

              {params.signalType !== 'composite' ? (
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  <ControlSlider
                    label="Amplitude (A)"
                    value={params.amplitude}
                    min={0.2}
                    max={5.0}
                    step={0.1}
                    unit="V"
                    decimals={2}
                    onChange={(v) => updateParam('amplitude', v)}
                  />

                  {hasFrequency && (
                    <>
                      <ControlSlider
                        label="Frequency (f)"
                        value={params.frequencyHz}
                        min={0.5}
                        max={20}
                        step={0.5}
                        unit="Hz"
                        decimals={1}
                        onChange={(v) => updateParam('frequencyHz', v)}
                      />
                      <ControlSlider
                        label="Phase Shift (φ)"
                        value={params.phaseDeg}
                        min={-180}
                        max={180}
                        step={15}
                        unit="deg"
                        decimals={0}
                        onChange={(v) => updateParam('phaseDeg', v)}
                      />
                    </>
                  )}

                  {params.signalType === 'exponential' && (
                    <div className="space-y-3">
                      <ControlSlider
                        label="Growth / Decay Rate (a)"
                        value={params.expRate}
                        min={-8.0}
                        max={4.0}
                        step={0.25}
                        unit="1/s"
                        decimals={2}
                        helperText={
                          params.expRate < 0
                            ? 'Decaying (a < 0)'
                            : params.expRate > 0
                              ? 'Growing (a > 0)'
                              : 'Constant'
                        }
                        onChange={(v) => updateParam('expRate', v)}
                      />
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={params.causalExponential}
                          onChange={(e) => updateParam('causalExponential', e.target.checked)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Causal u(t − t₀) (unchecked = two-sided e^(−|a||t − t₀|))</span>
                      </label>
                    </div>
                  )}

                  {params.signalType === 'impulse' && (
                    <ControlSlider
                      label="Numerical Pulse Width (ε)"
                      value={params.impulseWidthSec}
                      min={0.01}
                      max={0.08}
                      step={0.005}
                      unit="s"
                      decimals={3}
                      helperText="Unit-area approximation"
                      onChange={(v) => updateParam('impulseWidthSec', v)}
                    />
                  )}

                  {params.signalType === 'rect' && (
                    <ControlSlider
                      label="Pulse Duration (τ)"
                      value={params.pulseWidthSec}
                      min={0.05}
                      max={1.0}
                      step={0.05}
                      unit="s"
                      decimals={2}
                      helperText={`Zeros at ±${(1 / Math.max(0.05, params.pulseWidthSec)).toFixed(1)} Hz`}
                      onChange={(v) => updateParam('pulseWidthSec', v)}
                    />
                  )}

                  <ControlSlider
                    label="Time Shift (t₀)"
                    value={params.timeShiftSec}
                    min={-1.0}
                    max={1.0}
                    step={0.05}
                    unit="s"
                    decimals={2}
                    helperText="x(t − t₀)"
                    onChange={(v) => updateParam('timeShiftSec', v)}
                  />

                  <ControlSlider
                    label="DC Offset (C)"
                    value={params.dcOffset}
                    min={-3.0}
                    max={3.0}
                    step={0.1}
                    unit="V"
                    decimals={2}
                    onChange={(v) => updateParam('dcOffset', v)}
                  />
                </div>
              ) : (
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  {renderComponentEditor('comp1', 'Component 1 · x₁(t)', params.comp1, false)}
                  {renderComponentEditor('comp2', 'Component 2 · x₂(t)', params.comp2, true)}
                  {renderComponentEditor('comp3', 'Component 3 · x₃(t)', params.comp3, true)}
                  <ControlSlider
                    label="DC Offset (C)"
                    value={params.dcOffset}
                    min={-3.0}
                    max={3.0}
                    step={0.1}
                    unit="V"
                    decimals={2}
                    onChange={(v) => updateParam('dcOffset', v)}
                  />
                </div>
              )}

              <div className="space-y-4 border-t border-slate-100 pt-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Time &amp; Frequency Span
                </span>
                <ControlSlider
                  label="Signal Duration (T)"
                  value={params.durationSec}
                  min={0.5}
                  max={6.0}
                  step={0.5}
                  unit="s"
                  decimals={1}
                  helperText={`[−${(params.durationSec / 2).toFixed(1)}, +${(
                    params.durationSec / 2
                  ).toFixed(1)}] s`}
                  onChange={(v) => updateParam('durationSec', v)}
                />
                <ControlSlider
                  label="Fourier Frequency Span (±fmax)"
                  value={params.maxFreqHz}
                  min={4}
                  max={40}
                  step={2}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => updateParam('maxFreqHz', v)}
                />
              </div>
            </>
          )}

          {inputSource === 'audio' && (
            <>
              <div className="space-y-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 block">
                  Audio File Source
                </span>
                <div className="flex flex-wrap gap-2">
                  <label className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer transition-colors">
                    <Upload className="h-3.5 w-3.5" />
                    {isDecodingAudio ? 'Decoding…' : 'Upload Audio File'}
                    <input
                      type="file"
                      accept="audio/*,video/mp4,video/webm"
                      className="hidden"
                      onChange={(e) => void handleAudioUpload(e.target.files?.[0])}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAudioError(null);
                      setAudioInfo(generateSampleTestAudio());
                      setAudioStartSec(0.05);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Sample Stereo Clip
                  </button>
                </div>

                {audioError && (
                  <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    ✖ {audioError}
                  </div>
                )}

                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                  <div className="font-semibold text-slate-900 truncate">{audioInfo.fileName}</div>
                  <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                    {audioInfo.durationSec.toFixed(2)} s · {audioInfo.sampleRate} Hz ·{' '}
                    {audioInfo.channels} ch
                  </div>
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 block">
                  Channel Selection
                </span>
                <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1">
                  {(['mono', 'left', 'right'] as AudioChannelChoice[]).map((ch) => {
                    const disabled = ch === 'right' && !audioInfo.rightSamples;
                    return (
                      <button
                        key={ch}
                        type="button"
                        disabled={disabled}
                        onClick={() => setAudioChannel(ch)}
                        className={`rounded px-2 py-1.5 text-xs font-medium capitalize disabled:opacity-40 ${
                          audioChannel === ch
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {ch === 'mono' ? 'Mono' : ch === 'left' ? 'Left (L)' : 'Right (R)'}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-4 border-t border-slate-100 pt-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 block">
                  Selected Time Interval &amp; Spectrum Span
                </span>
                <ControlSlider
                  label="Interval Start (t_start)"
                  value={audioStartSec}
                  min={0}
                  max={Math.max(0.01, Number((audioInfo.durationSec - 0.02).toFixed(2)))}
                  step={0.01}
                  unit="s"
                  decimals={2}
                  onChange={setAudioStartSec}
                />
                <ControlSlider
                  label="Interval Width (ΔT)"
                  value={audioIntervalSec}
                  min={0.01}
                  max={Math.min(0.25, Math.max(0.05, audioInfo.durationSec))}
                  step={0.01}
                  unit="s"
                  decimals={2}
                  helperText={`${audioDerived.intervalSelected.length} samples`}
                  onChange={setAudioIntervalSec}
                />
                <ControlSlider
                  label="Fourier Span (±fmax)"
                  value={audioMaxFreqHz}
                  min={250}
                  max={Math.min(12000, Math.floor(audioDerived.fs / 2))}
                  step={250}
                  unit="Hz"
                  decimals={0}
                  onChange={setAudioMaxFreqHz}
                />
              </div>

              <div className="space-y-2.5 border-t border-slate-100 pt-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 block">
                  Audio Playback Controls
                </span>
                <AudioBufferPlayer
                  label={`Full Clip (${audioChannel.toUpperCase()})`}
                  samples={audioDerived.selectedChannelFull}
                  sampleRate={audioInfo.sampleRate}
                  accentClass="bg-slate-900 hover:bg-slate-800"
                />
                <AudioBufferPlayer
                  label="Selected Time Interval"
                  samples={audioDerived.selectedChannelFull}
                  sampleRate={audioInfo.sampleRate}
                  intervalStartSec={audioDerived.startSec}
                  intervalDurationSec={audioIntervalSec}
                  accentClass="bg-blue-600 hover:bg-blue-700"
                />
              </div>
            </>
          )}

          {inputSource === 'video' && (
            <>
              <div className="space-y-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 block">
                  Video File Source (HTML5 Video + Canvas)
                </span>
                <div className="flex flex-wrap gap-2">
                  <label className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer transition-colors">
                    <Upload className="h-3.5 w-3.5" />
                    {isLoadingVideo ? `Extracting (${videoProgress}%)…` : 'Upload MP4 / WebM'}
                    <input
                      type="file"
                      accept="video/mp4,video/webm"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleVideoFile(f);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={isLoadingVideo}
                    onClick={() => void handleGenerateSampleVideo()}
                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Sample Test Video
                  </button>
                </div>

                {videoError && (
                  <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    ✖ {videoError}
                  </div>
                )}

                {activeVideoFrame && videoMetadata ? (
                  <div className="space-y-2">
                    <ScanlinePreviewCanvas
                      frame={activeVideoFrame}
                      orientation={scanOrientation}
                      positionIndex={scanPosition}
                    />
                    <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                      Frame #{activeVideoFrame.index + 1}/{videoFrames.length} · t ={' '}
                      {activeVideoFrame.timestampSec.toFixed(2)} s · {activeVideoFrame.width}×
                      {activeVideoFrame.height}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500">
                    Upload a short MP4/WebM video (≤ 30 s) or click Sample Test Video to extract
                    frames and scanlines.
                  </div>
                )}
              </div>

              {activeVideoFrame && (
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  <ControlSlider
                    label="Video Frame Index"
                    value={selectedFrameIdx + 1}
                    min={1}
                    max={Math.max(1, videoFrames.length)}
                    step={1}
                    unit="frm"
                    decimals={0}
                    onChange={(v) => setSelectedFrameIdx(Math.max(0, Math.round(v) - 1))}
                  />

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 block">
                      Scanline Orientation
                    </span>
                    <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
                      {(['horizontal', 'vertical'] as VideoScanlineOrientation[]).map((ori) => (
                        <button
                          key={ori}
                          type="button"
                          onClick={() => {
                            setScanOrientation(ori);
                            setScanPosition(
                              ori === 'horizontal'
                                ? Math.floor(activeVideoFrame.height / 2)
                                : Math.floor(activeVideoFrame.width / 2)
                            );
                          }}
                          className={`rounded px-2 py-1 text-xs font-medium capitalize ${
                            scanOrientation === ori
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {ori}
                        </button>
                      ))}
                    </div>
                  </div>

                  <ControlSlider
                    label={
                      scanOrientation === 'horizontal'
                        ? 'Horizontal Row (y)'
                        : 'Vertical Column (x)'
                    }
                    value={scanPosition}
                    min={0}
                    max={
                      scanOrientation === 'horizontal'
                        ? activeVideoFrame.height - 1
                        : activeVideoFrame.width - 1
                    }
                    step={1}
                    unit="px"
                    decimals={0}
                    onChange={setScanPosition}
                  />

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 block">
                      Color / Luminance Component
                    </span>
                    <div className="grid grid-cols-4 gap-1 rounded-md bg-slate-100 p-1">
                      {(
                        [
                          { id: 'luminance', label: 'Y (Luma)' },
                          { id: 'r', label: 'Red' },
                          { id: 'g', label: 'Green' },
                          { id: 'b', label: 'Blue' },
                        ] as { id: VideoScanlineComponent; label: string }[]
                      ).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setScanComponent(c.id)}
                          className={`rounded px-1.5 py-1 text-[11px] font-medium ${
                            scanComponent === c.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={videoRemoveDc}
                      onChange={(e) => setVideoRemoveDc(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Subtract DC Mean (improves AC spectrum &amp; Hilbert view)</span>
                  </label>

                  <ControlSlider
                    label="Spatial Frequency Span"
                    value={videoMaxSpatialFreq}
                    min={0.1}
                    max={0.5}
                    step={0.05}
                    unit="c/px"
                    decimals={2}
                    onChange={setVideoMaxSpatialFreq}
                  />
                </div>
              )}
            </>
          )}
        </aside>

        {/* Right Interactive Visualization Stage */}
        <div className="space-y-5 lg:col-span-8">
          {/* Overview plot in Audio mode */}
          {inputSource === 'audio' && (
            <PlotlyChart data={audioOverviewTraces} layout={audioOverviewLayout} height={190} />
          )}

          {/* Time / Spatial Domain View */}
          {(activeView === 'time' || comparisonMode) && (
            <div className="space-y-4">
              <PlotlyChart data={timeTraces} layout={timeLayout} height={300} />

              {activeView === 'time' && (
                <div className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-4">
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Peak Maximum
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {signalData.peakMax.toFixed(3)}{' '}
                      <span className="text-xs font-normal text-slate-500">{ampUnit}</span>
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Peak Minimum
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {signalData.peakMin.toFixed(3)}{' '}
                      <span className="text-xs font-normal text-slate-500">{ampUnit}</span>
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Window Mean
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {signalData.meanValue.toFixed(3)}{' '}
                      <span className="text-xs font-normal text-slate-500">{ampUnit}</span>
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Signal Energy
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {signalData.energyEstimate.toFixed(4)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Fourier Transform View */}
          {activeView === 'fourier' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
                <div className="text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">
                    Continuous-Time Fourier Transform:{' '}
                  </span>
                  <span className="font-mono">X(f) = ∫ x(t) e^(−j2πft) dt</span>
                </div>

                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setFourierSubTab('mag-phase')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      fourierSubTab === 'mag-phase'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Magnitude &amp; Phase
                  </button>
                  <button
                    type="button"
                    onClick={() => setFourierSubTab('real-imag')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      fourierSubTab === 'real-imag'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Real &amp; Imaginary
                  </button>
                </div>
              </div>

              {fourierSubTab === 'mag-phase' ? (
                <div className="space-y-4">
                  <PlotlyChart data={fourierMagTraces} layout={fourierMagLayout} height={300} />
                  <PlotlyChart
                    data={fourierPhaseTraces}
                    layout={fourierPhaseLayout}
                    height={250}
                  />
                </div>
              ) : (
                <PlotlyChart
                  data={fourierRealImagTraces}
                  layout={fourierRealImagLayout}
                  height={360}
                />
              )}

              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Dominant Frequency Components &amp; Spectrum Analysis
                  </h2>
                  <span className="text-xs text-slate-500 font-mono">{signalData.equationText}</span>
                </div>

                <p className="text-xs leading-relaxed text-slate-700">
                  {fourierData.theoreticalSummary}
                </p>

                {fourierData.dominantFrequencies.length > 0 && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 pt-1">
                    {fourierData.dominantFrequencies.map((pk, idx) => (
                      <div
                        key={`${pk.frequencyHz}-${idx}`}
                        className="rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs tabular-nums"
                      >
                        <div className="text-[11px] text-slate-500">Peak {idx + 1}</div>
                        <div className="font-semibold text-slate-900">
                          {pk.frequencyHz.toFixed(inputSource === 'video' ? 3 : 2)}{' '}
                          {inputSource === 'video' ? 'cyc/px' : 'Hz'} · {pk.magnitude.toExponential(2)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Hilbert Transform View */}
          {activeView === 'hilbert' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
                <div className="text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Hilbert &amp; Analytic Signal: </span>
                  <span className="font-mono">z(t) = x(t) + jH&#123;x(t)&#125;</span>
                </div>

                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setHilbertSubTab('pair-analytic')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      hilbertSubTab === 'pair-analytic'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Hilbert Pair &amp; Analytic z(t)
                  </button>
                  <button
                    type="button"
                    onClick={() => setHilbertSubTab('instantaneous')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      hilbertSubTab === 'instantaneous'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Instantaneous Amplitude, Phase &amp; Freq
                  </button>
                </div>
              </div>

              {hilbertSubTab === 'pair-analytic' ? (
                <div className="space-y-4">
                  <PlotlyChart
                    data={hilbertPairTraces}
                    layout={hilbertPairLayout}
                    height={300}
                  />
                  <PlotlyChart data={analyticTraces} layout={analyticLayout} height={300} />
                </div>
              ) : (
                <div className="space-y-4">
                  <PlotlyChart data={analyticTraces} layout={analyticLayout} height={270} />
                  <PlotlyChart data={instPhaseTraces} layout={instPhaseLayout} height={240} />
                  <PlotlyChart data={instFreqTraces} layout={instFreqLayout} height={240} />
                </div>
              )}

              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Hilbert Transform &amp; Analytic Signal Interpretation
                  </h2>
                  {hilbertData.measuredPhaseShiftDeg !== null && (
                    <span className="font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                      Measured Quadrature Shift: {hilbertData.measuredPhaseShiftDeg.toFixed(2)}°
                    </span>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-slate-700">
                  {hilbertData.theoreticalRelationship}
                </p>

                <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 leading-relaxed">
                  <span className="font-semibold text-slate-800">
                    Mathematical Definition &amp; Numerical Note:{' '}
                  </span>
                  The continuous-time Hilbert transform is defined by{' '}
                  <span className="font-mono">
                    H&#123;x(t)&#125; = (1/π) P.V. ∫ x(τ)/(t − τ) dτ
                  </span>
                  . DC offsets are excluded from H&#123;x(t)&#125; because H&#123;C&#125; = 0, and
                  boundary extensions are tapered so interior samples remain clean for both
                  mathematical and audio/video-derived signals.
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Educational Experiments, Test Suite, Equations & Guide */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Continuous-Time Theory, Media Analysis &amp; Guided Experiments
            </h2>
          </div>

          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setEduTab('experiments')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'experiments'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Guided Experiments ({guidedExperiments.length})
            </button>
            <button
              type="button"
              onClick={() => setEduTab('tests')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'tests'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Test Suite ({testSummary.total})
            </button>
            <button
              type="button"
              onClick={() => setEduTab('theory')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'theory'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Equations &amp; Parameters
            </button>
            <button
              type="button"
              onClick={() => setEduTab('guide')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                eduTab === 'guide'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Lab Guide &amp; Limitations
            </button>
          </div>
        </div>

        <div className="p-5">
          {eduTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {guidedExperiments.map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-col justify-between rounded-md border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="space-y-2 text-xs leading-relaxed">
                    <h3 className="text-sm font-semibold text-slate-900">{exp.title}</h3>
                    <p className="text-slate-700">
                      <span className="font-semibold text-slate-900">Objective: </span>
                      {exp.objective}
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">Instructions: </span>
                      {exp.instructions}
                    </p>
                    <p className="text-slate-700">
                      <span className="font-semibold text-slate-900">Expected Observation: </span>
                      {exp.expectedObservation}
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">Explanation: </span>
                      {exp.explanation}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={exp.apply}
                    className="mt-4 w-full rounded-md border border-blue-600 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 transition-colors whitespace-nowrap"
                  >
                    Load Experiment
                  </button>
                </div>
              ))}
            </div>
          )}

          {eduTab === 'tests' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900">
                    Continuous-Time &amp; Media Verification Test Report ({testSummary.total} Test
                    Cases)
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 font-mono tabular-nums">
                    <span className="text-emerald-700 font-semibold">
                      PASS: {testSummary.passed}
                    </span>
                    <span className="text-rose-700 font-semibold">
                      FAIL: {testSummary.failed}
                    </span>
                    <span className="text-slate-600 font-semibold">
                      NOT TESTED: {testSummary.notTested}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={executeTestSuite}
                    className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Execute All {testSummary.total} Tests
                  </button>
                  <button
                    type="button"
                    onClick={() => setTestReport(createNotTestedCTReport())}
                    className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Clear (NOT TESTED)
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">ID</th>
                      <th className="px-3 py-2.5 font-semibold">Test Case Name</th>
                      <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Category</th>
                      <th className="px-3 py-2.5 font-semibold">Input Parameters</th>
                      <th className="px-3 py-2.5 font-semibold">Theoretical Result</th>
                      <th className="px-3 py-2.5 font-semibold">Measured Result</th>
                      <th className="px-3 py-2.5 font-semibold">Error / Deviation</th>
                      <th className="px-3 py-2.5 font-semibold">Acceptance Criteria</th>
                      <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {testReport.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/70 align-top">
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {row.id}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-900 min-w-[160px]">
                          {row.name}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">
                          {row.category}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 min-w-[180px]">
                          {row.inputParams}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 min-w-[180px]">
                          {row.theoretical}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-900 min-w-[190px]">
                          {row.measured}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 min-w-[150px]">
                          {row.errorDesc}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 min-w-[170px]">
                          {row.acceptanceCriteria}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {row.status === 'PASS' ? (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              PASS
                            </span>
                          ) : row.status === 'FAIL' ? (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-rose-700">
                              <XCircle className="h-3.5 w-3.5" />
                              FAIL
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-500">
                              <Clock className="h-3.5 w-3.5" />
                              NOT TESTED
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {eduTab === 'theory' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-7">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-500">
                    Continuous-Time Fourier Transform (CTFT)
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                    X(f) = ∫ x(t) e^(−j2πft) dt
                  </div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Decomposes mathematical, audio, or spatial scanline signals into complex
                    exponentials across positive and negative frequencies f. Magnitude |X(f)|
                    gives spectral strength; phase ∠X(f) captures alignment and shifts.
                  </p>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-500">
                    Continuous-Time Hilbert Transform &amp; Analytic Signal
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                    H&#123;x(t)&#125; = (1/π) P.V. ∫ x(τ)/(t − τ) dτ | z(t) = x(t) + jH&#123;x(t)&#125;
                  </div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Shifts positive frequencies by −90° and negative frequencies by +90°. Combining
                    x(t) and jH&#123;x(t)&#125; forms the complex analytic signal z(t), from which
                    instantaneous envelope |z(t)|, phase θ(t), and frequency f_i(t) = (1/2π)dθ/dt
                    are directly extracted.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Signal &amp; Media Input Roles
                </h3>
                <div className="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200 text-xs">
                  <div className="px-3.5 py-2">
                    <span className="font-semibold text-slate-900">Math Generator: </span>
                    <span className="text-slate-600">
                      Exact evaluation of sinusoids, exponentials, steps, impulses, and composites.
                    </span>
                  </div>
                  <div className="px-3.5 py-2">
                    <span className="font-semibold text-slate-900">Audio Input: </span>
                    <span className="text-slate-600">
                      Web Audio decoding with Left, Right, Mono channels and time-interval slicing.
                    </span>
                  </div>
                  <div className="px-3.5 py-2">
                    <span className="font-semibold text-slate-900">Video Input: </span>
                    <span className="text-slate-600">
                      HTML5 Video + Canvas frame extraction of Horizontal/Vertical Y, R, G, B scanlines.
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {eduTab === 'guide' && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 text-xs leading-relaxed text-slate-700">
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">How to Use This Laboratory</h3>
                <ol className="space-y-1.5 list-decimal list-inside">
                  <li>
                    Select an input source: <strong>Mathematical Signal Generator</strong>,{' '}
                    <strong>Audio Input</strong>, or <strong>Video Input</strong>.
                  </li>
                  <li>
                    For Audio, upload a WAV/MP3/OGG/WebM file (or use the stereo clip), select
                    Left/Right/Mono, play back audio, and adjust the time interval.
                  </li>
                  <li>
                    For Video, upload an MP4/WebM file (or generate the test pattern), select a
                    frame, horizontal/vertical scanline position, and Luminance/RGB component.
                  </li>
                  <li>
                    Click <strong>Generate Signal</strong>, <strong>Apply Fourier Transform</strong>
                    , or <strong>Apply Hilbert Transform</strong> to inspect spectra, analytic
                    signals, envelopes, and instantaneous phase.
                  </li>
                </ol>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="font-semibold text-slate-900">Numerical Method Notes</h3>
                <p>
                  Fourier transforms of finite windows [t_start, t_end] exhibit sinc broadening
                  inversely proportional to window duration. For video scanlines, the horizontal
                  axis is spatial position (px) and frequencies are expressed in cycles/pixel.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
