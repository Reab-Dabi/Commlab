import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Film,
  FlaskConical,
  HelpCircle,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipForward,
  Sliders,
  Square,
  Upload,
  Volume2,
  XCircle,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { AudioBufferPlayer } from '../components/AudioBufferPlayer';
import { ControlSlider } from '../components/ControlSlider';
import { PlotlyChart } from '../components/PlotlyChart';
import { simulateAM } from '../dsp/am';
import {
  reconstructVideoFrameAM,
  simulateAudioAM,
  simulateVideoScanlineAM,
  type AudioAMParams,
  type VideoAMParams,
  type VideoFrameAMResult,
} from '../dsp/amMedia';
import {
  createNotTestedAMReport,
  runAMTestSuite,
  type AMTestReportRow,
} from '../dsp/amTests';
import {
  extractVideoScanlineSignal,
  type VideoScanlineComponent,
  type VideoScanlineOrientation,
} from '../dsp/continuousTime';
import type { AMParams, WindowType } from '../dsp/types';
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

export const DEFAULT_AM_PARAMS: AMParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.0,
  messageFrequency: 25,
  carrierAmplitude: 2.0,
  carrierFrequency: 400,
  modulationIndex: 0.5,
  linkModulationIndex: true,
  samplingRate: 8000,
  duration: 0.12,
  envelopeTauMs: 10, // Optimal near 1000 / sqrt(400 * 25) = 10 ms
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  windowType: 'hann',
};

export const DEFAULT_AUDIO_AM_PARAMS: AudioAMParams = {
  messageAmplitude: 0.75,
  messageBandwidthHz: 3500,
  carrierAmplitude: 1.5,
  carrierFrequencyHz: 24000,
  modulationIndex: 0.5,
  linkModulationIndex: true,
  channelGain: 0.9,
  channelSnrDb: 30,
  envelopeTauMs: 0.14,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  agcEnabled: true,
  windowType: 'hann',
  inspectStartSec: 0.04,
  inspectSpanSec: 0.05,
};

export const DEFAULT_VIDEO_AM_PARAMS: VideoAMParams = {
  messageAmplitude: 1.2,
  bandwidthFraction: 0.9,
  carrierAmplitude: 1.5,
  carrierFrequencyHz: 900,
  modulationIndex: 0.8,
  linkModulationIndex: true,
  channelGain: 0.9,
  channelSnrDb: 32,
  envelopeTauMs: 2.0,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  agcEnabled: true,
  activeDetector: 'coherent',
  windowType: 'hann',
};

type AMInputSource = 'math' | 'audio' | 'video';

function FrameCanvas({
  rgba,
  width,
  height,
  highlightLine,
}: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  highlightLine?: { orientation: VideoScanlineOrientation; position: number };
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);

    if (highlightLine) {
      ctx.save();
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = Math.max(1, Math.round(width / 90));
      ctx.beginPath();
      if (highlightLine.orientation === 'horizontal') {
        const y = Math.max(0, Math.min(height - 1, highlightLine.position)) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      } else {
        const x = Math.max(0, Math.min(width - 1, highlightLine.position)) + 0.5;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      ctx.stroke();
      ctx.restore();
    }
  }, [rgba, width, height, highlightLine]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full aspect-4/3 rounded border border-slate-200 bg-slate-950 object-contain"
      style={{ imageRendering: 'pixelated' }}
    />
  );
}

export function AMModulationLab() {
  const [inputSource, setInputSource] = useState<AMInputSource>('math');
  const [params, setParams] = useState<AMParams>(DEFAULT_AM_PARAMS);
  const [activeStageTab, setActiveStageTab] = useState<'mod' | 'spectrum' | 'demod'>('mod');
  const [showCarrierTrace, setShowCarrierTrace] = useState(false);
  const [showIdealEnvelope, setShowIdealEnvelope] = useState(true);
  const [showTargetMessage, setShowTargetMessage] = useState(true);
  const [showEnvelopeTrace, setShowEnvelopeTrace] = useState(true);
  const [showCoherentTrace, setShowCoherentTrace] = useState(true);
  const [showRawDiodeCap, setShowRawDiodeCap] = useState(false);
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');
  const [eduTab, setEduTab] = useState<'experiments' | 'tests' | 'theory' | 'guide'>(
    'experiments'
  );
  const [testReport, setTestReport] = useState<AMTestReportRow[]>(() =>
    createNotTestedAMReport()
  );

  // Audio Input state
  const [audioInfo, setAudioInfo] = useState<DecodedAudioInfo>(() => generateSampleTestAudio());
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [audioParams, setAudioParams] = useState<AudioAMParams>(DEFAULT_AUDIO_AM_PARAMS);
  const [audioSeed, setAudioSeed] = useState(101);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isDecodingAudio, setIsDecodingAudio] = useState(false);
  const [showAudioOriginalOverlay, setShowAudioOriginalOverlay] = useState(true);
  const [showAudioCarrierOverlay, setShowAudioCarrierOverlay] = useState(true);
  const [showAudioModOverlay, setShowAudioModOverlay] = useState(true);
  const [showAudioReceivedOverlay, setShowAudioReceivedOverlay] = useState(true);

  // Video Input state
  const [videoMetadata, setVideoMetadata] = useState<VideoMetadataInfo | null>(null);
  const [videoFrames, setVideoFrames] = useState<ExtractedFrame[]>([]);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [scanOrientation, setScanOrientation] = useState<VideoScanlineOrientation>('horizontal');
  const [scanPosition, setScanPosition] = useState(40);
  const [scanComponent, setScanComponent] = useState<VideoScanlineComponent>('luminance');
  const [videoColorMode, setVideoColorMode] = useState<'grayscale' | 'rgb'>('grayscale');
  const [videoParams, setVideoParams] = useState<VideoAMParams>(DEFAULT_VIDEO_AM_PARAMS);
  const [videoSeed, setVideoSeed] = useState(501);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [isLoadingVideo, setIsLoadingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [isPlayingFrames, setIsPlayingFrames] = useState(false);
  const [processedFrameCache, setProcessedFrameCache] = useState<
    Record<number, VideoFrameAMResult>
  >({});
  const [showVideoCarrierOverlay, setShowVideoCarrierOverlay] = useState(false);
  const [showVideoModOverlay, setShowVideoModOverlay] = useState(true);
  const [showVideoReceivedOverlay, setShowVideoReceivedOverlay] = useState(true);

  useEffect(() => {
    setTestReport(runAMTestSuite());
  }, []);

  const executeTestSuite = () => {
    setTestReport(runAMTestSuite());
  };

  const testSummary = useMemo(() => {
    const passed = testReport.filter((r) => r.status === 'PASS').length;
    const failed = testReport.filter((r) => r.status === 'FAIL').length;
    const notTested = testReport.filter((r) => r.status === 'NOT TESTED').length;
    return { passed, failed, notTested, total: testReport.length };
  }, [testReport]);

  // Clear reconstructed frame cache whenever AM video parameters or component mode change
  useEffect(() => {
    setProcessedFrameCache({});
  }, [videoFrames, videoParams, videoColorMode, videoSeed]);

  // Successive frame playback timer
  useEffect(() => {
    if (!isPlayingFrames || videoFrames.length <= 1 || inputSource !== 'video') {
      return;
    }
    const timer = window.setTimeout(() => {
      setSelectedFrameIdx((idx) => {
        const next = idx + 1;
        if (next >= videoFrames.length) {
          setIsPlayingFrames(false);
          return idx;
        }
        return next;
      });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [isPlayingFrames, selectedFrameIdx, videoFrames.length, inputSource]);

  // Math Simulation
  const sim = useMemo(() => simulateAM(params), [params]);
  const { metrics } = sim;

  // Audio Simulation
  const selectedAudioSamples = useMemo(
    () => selectAudioChannelSamples(audioInfo, audioChannel),
    [audioInfo, audioChannel]
  );

  const audioSim = useMemo(() => {
    if (inputSource !== 'audio') return null;
    return simulateAudioAM(
      selectedAudioSamples,
      audioInfo.sampleRate,
      audioParams,
      5,
      audioSeed
    );
  }, [inputSource, selectedAudioSamples, audioInfo.sampleRate, audioParams, audioSeed]);

  // Active Video Frame & Scanline Simulation
  const activeVideoFrame =
    videoFrames.length > 0
      ? videoFrames[Math.min(selectedFrameIdx, videoFrames.length - 1)]
      : null;

  const maxScanPos = activeVideoFrame
    ? scanOrientation === 'horizontal'
      ? activeVideoFrame.height - 1
      : activeVideoFrame.width - 1
    : 0;
  const clampedScanPos = Math.max(0, Math.min(maxScanPos, scanPosition));

  const extractedScanline = useMemo(() => {
    if (inputSource !== 'video' || !activeVideoFrame) return null;
    return extractVideoScanlineSignal(
      activeVideoFrame,
      scanOrientation,
      clampedScanPos,
      scanComponent
    );
  }, [inputSource, activeVideoFrame, scanOrientation, clampedScanPos, scanComponent]);

  const videoScanSim = useMemo(() => {
    if (inputSource !== 'video' || !extractedScanline) return null;
    return simulateVideoScanlineAM(extractedScanline.values, videoParams, videoSeed);
  }, [inputSource, extractedScanline, videoParams, videoSeed]);

  // Reconstruct the active video frame on demand and store in cache for successive inspection
  const activeFrameRecon = useMemo(() => {
    if (inputSource !== 'video' || !activeVideoFrame) return null;
    const cached = processedFrameCache[activeVideoFrame.index];
    if (cached) return cached;
    return reconstructVideoFrameAM(
      activeVideoFrame,
      videoParams,
      videoColorMode,
      videoSeed + activeVideoFrame.index * 97
    );
  }, [
    inputSource,
    activeVideoFrame,
    processedFrameCache,
    videoParams,
    videoColorMode,
    videoSeed,
  ]);

  useEffect(() => {
    if (!activeFrameRecon) return;
    setProcessedFrameCache((prev) =>
      prev[activeFrameRecon.index] ? prev : { ...prev, [activeFrameRecon.index]: activeFrameRecon }
    );
  }, [activeFrameRecon]);

  // Parameter updaters for each input source
  const handleAmChange = (newAm: number) => {
    if (inputSource === 'math') {
      setParams((prev) => ({
        ...prev,
        messageAmplitude: newAm,
        modulationIndex: prev.linkModulationIndex
          ? newAm / prev.carrierAmplitude
          : prev.modulationIndex,
      }));
    } else if (inputSource === 'audio') {
      setAudioParams((prev) => ({
        ...prev,
        messageAmplitude: newAm,
        modulationIndex: prev.linkModulationIndex
          ? newAm / prev.carrierAmplitude
          : prev.modulationIndex,
      }));
    } else {
      setVideoParams((prev) => ({
        ...prev,
        messageAmplitude: newAm,
        modulationIndex: prev.linkModulationIndex
          ? newAm / prev.carrierAmplitude
          : prev.modulationIndex,
      }));
    }
  };

  const handleAcChange = (newAc: number) => {
    if (inputSource === 'math') {
      setParams((prev) => ({
        ...prev,
        carrierAmplitude: newAc,
        modulationIndex: prev.linkModulationIndex
          ? prev.messageAmplitude / newAc
          : prev.modulationIndex,
      }));
    } else if (inputSource === 'audio') {
      setAudioParams((prev) => ({
        ...prev,
        carrierAmplitude: newAc,
        modulationIndex: prev.linkModulationIndex
          ? prev.messageAmplitude / newAc
          : prev.modulationIndex,
      }));
    } else {
      setVideoParams((prev) => ({
        ...prev,
        carrierAmplitude: newAc,
        modulationIndex: prev.linkModulationIndex
          ? prev.messageAmplitude / newAc
          : prev.modulationIndex,
      }));
    }
  };

  const handleMuChange = (newMu: number) => {
    if (inputSource === 'math') {
      setParams((prev) => ({
        ...prev,
        modulationIndex: newMu,
        messageAmplitude: prev.linkModulationIndex
          ? Number((newMu * prev.carrierAmplitude).toFixed(3))
          : prev.messageAmplitude,
      }));
    } else if (inputSource === 'audio') {
      setAudioParams((prev) => ({
        ...prev,
        modulationIndex: newMu,
        messageAmplitude: prev.linkModulationIndex
          ? Number((newMu * prev.carrierAmplitude).toFixed(3))
          : prev.messageAmplitude,
      }));
    } else {
      setVideoParams((prev) => ({
        ...prev,
        modulationIndex: newMu,
        messageAmplitude: prev.linkModulationIndex
          ? Number((newMu * prev.carrierAmplitude).toFixed(3))
          : prev.messageAmplitude,
      }));
    }
  };

  const toggleLink = (linked: boolean) => {
    if (inputSource === 'math') {
      setParams((prev) => ({
        ...prev,
        linkModulationIndex: linked,
        modulationIndex: linked
          ? prev.messageAmplitude / prev.carrierAmplitude
          : prev.modulationIndex,
      }));
    } else if (inputSource === 'audio') {
      setAudioParams((prev) => ({
        ...prev,
        linkModulationIndex: linked,
        modulationIndex: linked
          ? prev.messageAmplitude / prev.carrierAmplitude
          : prev.modulationIndex,
      }));
    } else {
      setVideoParams((prev) => ({
        ...prev,
        linkModulationIndex: linked,
        modulationIndex: linked
          ? prev.messageAmplitude / prev.carrierAmplitude
          : prev.modulationIndex,
      }));
    }
  };

  // Upload handlers
  const handleAudioUpload = async (file: File | undefined) => {
    if (!file) return;
    setAudioError(null);
    setIsDecodingAudio(true);
    try {
      const decoded = await decodeMediaAudioFile(file);
      if (decoded.monoSamples.length < 64) {
        throw new Error('Decoded audio file is empty or too short.');
      }
      setAudioInfo(decoded);
      setAudioParams((prev) => ({ ...prev, inspectStartSec: 0 }));
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Failed to decode audio file.');
    } finally {
      setIsDecodingAudio(false);
    }
  };

  const handleVideoFile = async (file: File) => {
    setVideoError(null);
    setIsPlayingFrames(false);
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
      setVideoError(
        `Unsupported video format "${file.name}". Please upload an MP4 or WebM file.`
      );
      return;
    }

    const url = URL.createObjectURL(file);
    try {
      const { metadata, frames } = await extractVideoFrames(
        url,
        file.name,
        96,
        5,
        (pct) => setVideoProgress(pct)
      );
      setVideoMetadata(metadata);
      setVideoFrames(frames);
      setSelectedFrameIdx(0);
      setProcessedFrameCache({});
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

  const handleProcessSuccessiveFrames = () => {
    if (videoFrames.length === 0) return;
    const nextCache: Record<number, VideoFrameAMResult> = { ...processedFrameCache };
    for (const f of videoFrames) {
      if (!nextCache[f.index]) {
        nextCache[f.index] = reconstructVideoFrameAM(
          f,
          videoParams,
          videoColorMode,
          videoSeed + f.index * 97
        );
      }
    }
    setProcessedFrameCache(nextCache);
    setSelectedFrameIdx(0);
    setIsPlayingFrames(true);
  };

  const handleResetCurrentSource = () => {
    if (inputSource === 'math') {
      setParams(DEFAULT_AM_PARAMS);
    } else if (inputSource === 'audio') {
      setAudioParams(DEFAULT_AUDIO_AM_PARAMS);
      setAudioChannel('mono');
    } else {
      setVideoParams(DEFAULT_VIDEO_AM_PARAMS);
      setVideoColorMode('grayscale');
      setScanOrientation('horizontal');
      setScanComponent('luminance');
    }
  };

  const tMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);

  // --- MATH TRACES ---
  const modulationTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: tMs,
        y: Array.from(sim.modulated),
        type: 'scatter',
        mode: 'lines',
        name: 'AM Modulated s(t)',
        line: { color: '#2563eb', width: 1.4 },
        hovertemplate: 't = %{x:.2f} ms<br>s(t) = %{y:.3f} V<extra></extra>',
      },
      {
        x: tMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message m(t)',
        line: { color: '#059669', width: 2 },
        hovertemplate: 't = %{x:.2f} ms<br>m(t) = %{y:.3f} V<extra></extra>',
      },
    ];

    if (showCarrierTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.carrier),
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier c(t)',
        line: { color: '#94a3b8', width: 1, dash: 'dot' },
      });
    }

    if (showIdealEnvelope) {
      traces.push(
        {
          x: tMs,
          y: Array.from(sim.idealEnvelopeUpper),
          type: 'scatter',
          mode: 'lines',
          name: 'Upper Envelope |Ac(1 + μ·m_n)|',
          line: { color: '#dc2626', width: 2, dash: 'dash' },
        },
        {
          x: tMs,
          y: Array.from(sim.idealEnvelopeLower),
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          line: { color: '#dc2626', width: 1.5, dash: 'dash' },
          showlegend: false,
        }
      );
    }

    return traces;
  }, [tMs, sim, showCarrierTrace, showIdealEnvelope]);

  const modulationLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `AM Modulated Waveform & Envelope (μ = ${(params.linkModulationIndex
          ? params.messageAmplitude / params.carrierAmplitude
          : params.modulationIndex
        ).toFixed(2)} · ${metrics.modulationRegime})`,
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Voltage (V)' } },
    }),
    [params, metrics.modulationRegime]
  );

  const spectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumModulated.freqsSingle);
    const modY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumModulated.ampSingle)
        : Array.from(sim.spectrumModulated.dbSingle);
    const msgY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumMessage.ampSingle)
        : Array.from(sim.spectrumMessage.dbSingle);

    return [
      {
        x: freqs,
        y: modY,
        type: 'scatter',
        mode: 'lines',
        name: 'AM Spectrum |S(f)|',
        line: { color: '#2563eb', width: 2 },
        fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: 'rgba(37, 99, 235, 0.10)',
      },
      {
        x: freqs,
        y: msgY,
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Message |M(f)|',
        line: { color: '#059669', width: 1.8, dash: 'dot' },
      },
    ];
  }, [sim.spectrumModulated, sim.spectrumMessage, spectrumScale]);

  const spectrumLayout = useMemo<Partial<Layout>>(() => {
    const fc = params.carrierFrequency;
    const fm = params.messageFrequency;
    const maxSpan = Math.min(params.samplingRate / 2, Math.max(fc + fm * 4, 150));

    const yVal = (v: number) =>
      spectrumScale === 'linear' ? v : 20 * Math.log10(Math.max(v, 1e-12));

    return {
      title: {
        text: `AM Frequency Spectrum — Carrier (fc = ${fc} Hz) & Sidebands (fc ± fm, BAM = 2W = ${2 * fm} Hz)`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, maxSpan],
      },
      yaxis: {
        title: { text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: spectrumScale === 'db' ? [-85, 20] : undefined,
      },
      annotations: [
        {
          x: fc,
          y: yVal(metrics.measuredCarrierPeakV),
          text: `Carrier<br>${fc} Hz (${metrics.measuredCarrierPeakV.toFixed(2)} V)`,
          showarrow: true,
          arrowhead: 2,
          ax: 0,
          ay: -36,
          font: { family: 'IBM Plex Mono, monospace', size: 10, color: '#0f172a' },
          bgcolor: '#ffffff',
          bordercolor: '#cbd5e1',
          borderpad: 3,
        },
        {
          x: Math.max(0, fc - fm),
          y: yVal(metrics.measuredLowerSidebandV),
          text: `LSB (${Math.max(0, fc - fm)} Hz)`,
          showarrow: true,
          arrowhead: 2,
          ax: -42,
          ay: -24,
          font: { family: 'IBM Plex Mono, monospace', size: 10, color: '#1d4ed8' },
          bgcolor: '#ffffff',
          bordercolor: '#bfdbfe',
          borderpad: 3,
        },
        {
          x: fc + fm,
          y: yVal(metrics.measuredUpperSidebandV),
          text: `USB (${fc + fm} Hz)`,
          showarrow: true,
          arrowhead: 2,
          ax: 42,
          ay: -24,
          font: { family: 'IBM Plex Mono, monospace', size: 10, color: '#1d4ed8' },
          bgcolor: '#ffffff',
          bordercolor: '#bfdbfe',
          borderpad: 3,
        },
      ],
    };
  }, [params.carrierFrequency, params.messageFrequency, params.samplingRate, spectrumScale, metrics]);

  const demodTraces = useMemo<Data[]>(() => {
    const mu = params.linkModulationIndex
      ? params.messageAmplitude / params.carrierAmplitude
      : params.modulationIndex;
    const expectedScale = params.carrierAmplitude * mu;
    const expectedMsg = Array.from(sim.normalizedMessage, (mn) => expectedScale * mn);

    const traces: Data[] = [];
    if (showEnvelopeTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.demodEnvelope),
        type: 'scatter',
        mode: 'lines',
        name: `Envelope Detector (RC τ=${params.envelopeTauMs.toFixed(1)} ms)`,
        line: { color: '#d97706', width: 2.2 },
      });
    }
    if (showCoherentTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.demodCoherent),
        type: 'scatter',
        mode: 'lines',
        name: `Coherent Detector (Δφ=${params.loPhaseErrorDeg}°)`,
        line: { color: '#059669', width: 2.4 },
      });
    }
    if (showRawDiodeCap) {
      traces.push({
        x: tMs,
        y: Array.from(sim.diodeEnvelopeRaw),
        type: 'scatter',
        mode: 'lines',
        name: 'Diode Capacitor Voltage (pre-DC block)',
        line: { color: '#94a3b8', width: 1.5 },
      });
    }
    if (showTargetMessage) {
      traces.push({
        x: tMs,
        y: expectedMsg,
        type: 'scatter',
        mode: 'lines',
        name: 'Target Message (Ac·μ·m_n(t))',
        line: { color: '#0f172a', width: 2.4, dash: 'dash' },
      });
    }
    return traces;
  }, [tMs, sim, params, showTargetMessage, showEnvelopeTrace, showCoherentTrace, showRawDiodeCap]);

  const demodLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: 'Demodulated Message Comparison: Diode + RC Envelope vs. Coherent Detector',
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Recovered Amplitude (V)' } },
    }),
    []
  );

  const demodSpectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumEnvelope.freqsSingle);
    const mu = params.linkModulationIndex
      ? params.messageAmplitude / params.carrierAmplitude
      : params.modulationIndex;
    const msgScale =
      params.messageAmplitude > 0 ? (params.carrierAmplitude * mu) / params.messageAmplitude : 1;

    return [
      {
        x: freqs,
        y: Array.from(sim.spectrumEnvelope.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope Output |M_env(f)|',
        line: { color: '#d97706', width: 2.2 },
      },
      {
        x: freqs,
        y: Array.from(sim.spectrumCoherent.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Coherent Output |M_coh(f)|',
        line: { color: '#059669', width: 2.2 },
      },
      {
        x: freqs,
        y: Array.from(sim.spectrumMessage.ampSingle, (v) => v * msgScale),
        type: 'scatter',
        mode: 'lines',
        name: 'Target Message |M(f)|',
        line: { color: '#0f172a', width: 2, dash: 'dash' },
      },
    ];
  }, [
    sim.spectrumEnvelope,
    sim.spectrumCoherent,
    sim.spectrumMessage,
    params.linkModulationIndex,
    params.messageAmplitude,
    params.carrierAmplitude,
    params.modulationIndex,
  ]);

  const demodSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: 'Baseband Output Spectra (Shows Harmonic Distortion During Over-modulation)',
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, Math.min(params.samplingRate / 2, params.messageFrequency * 8)],
      },
      yaxis: { title: { text: 'Amplitude (V)' } },
    }),
    [params.samplingRate, params.messageFrequency]
  );

  // --- AUDIO INPUT TRACES ---
  const audioStage1Traces = useMemo<Data[]>(() => {
    if (!audioSim) return [];
    const traces: Data[] = [
      {
        x: audioSim.basebandTimeMs,
        y: audioSim.conditionedMessageWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Conditioned Message m(t) (BW=${audioParams.messageBandwidthHz} Hz, Am=${audioParams.messageAmplitude.toFixed(2)} V)`,
        line: { color: '#059669', width: 2 },
      },
    ];
    if (showAudioOriginalOverlay) {
      traces.unshift({
        x: audioSim.basebandTimeMs,
        y: audioSim.originalAudioWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Original Audio (${audioChannel})`,
        line: { color: '#94a3b8', width: 1.5 },
      });
    }
    return traces;
  }, [audioSim, audioParams.messageBandwidthHz, audioParams.messageAmplitude, showAudioOriginalOverlay, audioChannel]);

  const audioStage2Traces = useMemo<Data[]>(() => {
    if (!audioSim) return [];
    const traces: Data[] = [];
    if (showAudioReceivedOverlay) {
      traces.push({
        x: audioSim.rfTimeMs,
        y: audioSim.receivedWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Received r(t) (g=${audioParams.channelGain.toFixed(2)}, SNR=${audioParams.channelSnrDb} dB)`,
        line: { color: '#94a3b8', width: 1.1 },
      });
    }
    if (showAudioModOverlay) {
      traces.push({
        x: audioSim.rfTimeMs,
        y: audioSim.modulatedWindow,
        type: 'scatter',
        mode: 'lines',
        name: 'AM Modulated s(t)',
        line: { color: '#2563eb', width: 1.3 },
      });
    }
    if (showAudioCarrierOverlay) {
      traces.push({
        x: audioSim.rfTimeMs,
        y: audioSim.carrierWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Carrier c(t) (${(audioParams.carrierFrequencyHz / 1000).toFixed(1)} kHz)`,
        line: { color: '#64748b', width: 1, dash: 'dot' },
      });
    }
    if (showIdealEnvelope) {
      traces.push(
        {
          x: audioSim.rfTimeMs,
          y: audioSim.idealEnvelopeUpperWindow,
          type: 'scatter',
          mode: 'lines',
          name: 'Ideal Envelope',
          line: { color: '#dc2626', width: 1.6, dash: 'dash' },
        },
        {
          x: audioSim.rfTimeMs,
          y: audioSim.idealEnvelopeLowerWindow,
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          line: { color: '#dc2626', width: 1.3, dash: 'dash' },
          showlegend: false,
        }
      );
    }
    return traces;
  }, [
    audioSim,
    audioParams.channelGain,
    audioParams.channelSnrDb,
    audioParams.carrierFrequencyHz,
    showAudioReceivedOverlay,
    showAudioModOverlay,
    showAudioCarrierOverlay,
    showIdealEnvelope,
  ]);

  const audioStage3Traces = useMemo<Data[]>(() => {
    if (!audioSim) return [];
    const traces: Data[] = [];
    if (showEnvelopeTrace) {
      traces.push({
        x: audioSim.basebandTimeMs,
        y: audioSim.demodEnvelopeWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Envelope Detector (ρ=${audioSim.metrics.envelopeCorrelation.toFixed(3)})`,
        line: { color: '#d97706', width: 2 },
      });
    }
    if (showCoherentTrace) {
      traces.push({
        x: audioSim.basebandTimeMs,
        y: audioSim.demodCoherentWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Coherent Detector (ρ=${audioSim.metrics.coherentCorrelation.toFixed(3)})`,
        line: { color: '#059669', width: 2.1 },
      });
    }
    if (showTargetMessage) {
      traces.push({
        x: audioSim.basebandTimeMs,
        y: audioSim.targetMessageWindow,
        type: 'scatter',
        mode: 'lines',
        name: 'Target Scaled Message Ac·μ·m_n(t)',
        line: { color: '#0f172a', width: 2, dash: 'dash' },
      });
    }
    return traces;
  }, [audioSim, showEnvelopeTrace, showCoherentTrace, showTargetMessage]);

  const audioRfSpectrumTraces = useMemo<Data[]>(() => {
    if (!audioSim) return [];
    const freqs = Array.from(audioSim.spectrumModulated.freqsSingle);
    const modY =
      spectrumScale === 'linear'
        ? Array.from(audioSim.spectrumModulated.ampSingle)
        : Array.from(audioSim.spectrumModulated.dbSingle);
    return [
      {
        x: freqs,
        y: modY,
        type: 'scatter',
        mode: 'lines',
        name: 'Audio AM RF Spectrum |S(f)|',
        line: { color: '#2563eb', width: 1.8 },
        fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: 'rgba(37, 99, 235, 0.10)',
      },
    ];
  }, [audioSim, spectrumScale]);

  const audioBasebandSpecTraces = useMemo<Data[]>(() => {
    if (!audioSim) return [];
    const freqs = Array.from(audioSim.spectrumMessage.freqsSingle);
    const getY = (s: typeof audioSim.spectrumMessage) =>
      spectrumScale === 'linear' ? Array.from(s.ampSingle) : Array.from(s.dbSingle);
    return [
      {
        x: freqs,
        y: getY(audioSim.spectrumEnvelope),
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope Output |M_env(f)|',
        line: { color: '#d97706', width: 1.8 },
      },
      {
        x: freqs,
        y: getY(audioSim.spectrumCoherent),
        type: 'scatter',
        mode: 'lines',
        name: 'Coherent Output |M_coh(f)|',
        line: { color: '#059669', width: 1.9 },
      },
      {
        x: freqs,
        y: getY(audioSim.spectrumMessage),
        type: 'scatter',
        mode: 'lines',
        name: 'Target Message |M(f)|',
        line: { color: '#0f172a', width: 1.7, dash: 'dash' },
      },
    ];
  }, [audioSim, spectrumScale]);

  // --- VIDEO INPUT TRACES ---
  const videoMsgTraces = useMemo<Data[]>(() => {
    if (!videoScanSim) return [];
    return [
      {
        x: videoScanSim.pixelPos,
        y: videoScanSim.originalScanline,
        type: 'scatter',
        mode: 'lines',
        name: 'Extracted Scanline [0..1]',
        line: { color: '#475569', width: 1.8 },
      },
      {
        x: videoScanSim.pixelPos,
        y: videoScanSim.conditionedMessage,
        type: 'scatter',
        mode: 'lines',
        name: 'Conditioned AC Message m(t) (V)',
        line: { color: '#059669', width: 2 },
      },
    ];
  }, [videoScanSim]);

  const videoRfTraces = useMemo<Data[]>(() => {
    if (!videoScanSim) return [];
    const traces: Data[] = [];
    if (showVideoReceivedOverlay) {
      traces.push({
        x: videoScanSim.tMs,
        y: videoScanSim.received,
        type: 'scatter',
        mode: 'lines',
        name: `Received r(t) (SNR=${videoParams.channelSnrDb} dB)`,
        line: { color: '#94a3b8', width: 1.1 },
      });
    }
    if (showVideoModOverlay) {
      traces.push({
        x: videoScanSim.tMs,
        y: videoScanSim.modulated,
        type: 'scatter',
        mode: 'lines',
        name: 'AM Modulated s(t)',
        line: { color: '#2563eb', width: 1.4 },
      });
    }
    if (showVideoCarrierOverlay) {
      traces.push({
        x: videoScanSim.tMs,
        y: videoScanSim.carrier,
        type: 'scatter',
        mode: 'lines',
        name: `Carrier c(t) (${videoParams.carrierFrequencyHz} Hz)`,
        line: { color: '#64748b', width: 1, dash: 'dot' },
      });
    }
    if (showIdealEnvelope) {
      traces.push(
        {
          x: videoScanSim.tMs,
          y: videoScanSim.idealEnvelopeUpper,
          type: 'scatter',
          mode: 'lines',
          name: 'Ideal Envelope',
          line: { color: '#dc2626', width: 1.6, dash: 'dash' },
        },
        {
          x: videoScanSim.tMs,
          y: videoScanSim.idealEnvelopeLower,
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          line: { color: '#dc2626', width: 1.3, dash: 'dash' },
          showlegend: false,
        }
      );
    }
    return traces;
  }, [
    videoScanSim,
    videoParams.channelSnrDb,
    videoParams.carrierFrequencyHz,
    showVideoReceivedOverlay,
    showVideoModOverlay,
    showVideoCarrierOverlay,
    showIdealEnvelope,
  ]);

  const videoReconScanTraces = useMemo<Data[]>(() => {
    if (!videoScanSim) return [];
    const traces: Data[] = [
      {
        x: videoScanSim.pixelPos,
        y: videoScanSim.originalScanline,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Extracted Scanline',
        line: { color: '#0f172a', width: 2.2, dash: 'dash' },
      },
    ];
    if (showEnvelopeTrace) {
      traces.push({
        x: videoScanSim.pixelPos,
        y: videoScanSim.reconstructedScanlineEnv,
        type: 'scatter',
        mode: 'lines',
        name: `Envelope Reconstructed (ρ=${videoScanSim.metrics.envelopeCorrelation.toFixed(3)})`,
        line: { color: '#d97706', width: 2 },
      });
    }
    if (showCoherentTrace) {
      traces.push({
        x: videoScanSim.pixelPos,
        y: videoScanSim.reconstructedScanlineCoh,
        type: 'scatter',
        mode: 'lines',
        name: `Coherent Reconstructed (ρ=${videoScanSim.metrics.coherentCorrelation.toFixed(3)})`,
        line: { color: '#059669', width: 2.1 },
      });
    }
    return traces;
  }, [videoScanSim, showEnvelopeTrace, showCoherentTrace]);

  const videoSpectrumTraces = useMemo<Data[]>(() => {
    if (!videoScanSim) return [];
    const freqs = Array.from(videoScanSim.spectrumModulated.freqsSingle);
    const modY =
      spectrumScale === 'linear'
        ? Array.from(videoScanSim.spectrumModulated.ampSingle)
        : Array.from(videoScanSim.spectrumModulated.dbSingle);
    const msgY =
      spectrumScale === 'linear'
        ? Array.from(videoScanSim.spectrumMessage.ampSingle)
        : Array.from(videoScanSim.spectrumMessage.dbSingle);
    return [
      {
        x: freqs,
        y: modY,
        type: 'scatter',
        mode: 'lines',
        name: 'Scanline AM Spectrum |S(f)|',
        line: { color: '#2563eb', width: 1.9 },
        fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: 'rgba(37, 99, 235, 0.10)',
      },
      {
        x: freqs,
        y: msgY,
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Scanline |M(f)|',
        line: { color: '#059669', width: 1.7, dash: 'dot' },
      },
    ];
  }, [videoScanSim, spectrumScale]);

  // Unified current modulation index & regime badge values
  const effectiveMu =
    inputSource === 'math'
      ? params.linkModulationIndex
        ? params.messageAmplitude / params.carrierAmplitude
        : params.modulationIndex
      : inputSource === 'audio'
        ? (audioSim?.metrics.effectiveMu ?? audioParams.modulationIndex)
        : (videoScanSim?.metrics.effectiveMu ??
          (videoParams.linkModulationIndex
            ? videoParams.messageAmplitude / videoParams.carrierAmplitude
            : videoParams.modulationIndex));

  const regimeLabel: 'Under-modulated' | 'Critical (100%)' | 'Over-modulated' =
    Math.abs(effectiveMu - 1) < 0.03
      ? 'Critical (100%)'
      : effectiveMu > 1.03
        ? 'Over-modulated'
        : 'Under-modulated';

  const currentAm =
    inputSource === 'math'
      ? params.messageAmplitude
      : inputSource === 'audio'
        ? audioParams.messageAmplitude
        : videoParams.messageAmplitude;
  const currentAc =
    inputSource === 'math'
      ? params.carrierAmplitude
      : inputSource === 'audio'
        ? audioParams.carrierAmplitude
        : videoParams.carrierAmplitude;
  const currentLinked =
    inputSource === 'math'
      ? params.linkModulationIndex
      : inputSource === 'audio'
        ? audioParams.linkModulationIndex
        : videoParams.linkModulationIndex;

  return (
    <div className="space-y-6">
      {/* Header & Regime Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            AM Modulation &amp; Demodulation Laboratory
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Explore conventional DSB-FC amplitude modulation, sideband spectrum (B<sub>AM</sub> =
            2W), diode-RC envelope detection, and coherent synchronous detection across mathematical,
            audio, and video inputs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums ${
              regimeLabel === 'Over-modulated'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : regimeLabel === 'Critical (100%)'
                  ? 'border-blue-200 bg-blue-50 text-blue-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {regimeLabel === 'Over-modulated'
              ? `▲ Over-modulated (μ = ${effectiveMu.toFixed(2)} > 1.0)`
              : regimeLabel === 'Critical (100%)'
                ? `● 100% Modulation (μ = ${effectiveMu.toFixed(2)})`
                : `● Under-modulated (μ = ${effectiveMu.toFixed(2)} < 1.0)`}
          </div>

          <button
            type="button"
            onClick={handleResetCurrentSource}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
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
            Mathematical Message Signal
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
          {inputSource === 'math' && 'Analytical Continuous-Time Message'}
          {inputSource === 'audio' &&
            `${audioInfo.fileName} (${audioInfo.sampleRate} Hz · ${audioChannel.toUpperCase()})`}
          {inputSource === 'video' &&
            (videoMetadata
              ? `${videoMetadata.fileName} (${videoMetadata.extractWidth}×${videoMetadata.extractHeight}, ${videoFrames.length} frames)`
              : 'Simplified Educational Scanline AM Model')}
        </div>
      </div>

      {/* Quick Modulation Regime Buttons & Stage Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 mr-1">Modulation Regimes:</span>
          <button
            type="button"
            onClick={() => handleMuChange(0.5)}
            className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              Math.abs(effectiveMu - 0.5) < 0.05
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Under-modulation (μ = 0.50)
          </button>
          <button
            type="button"
            onClick={() => handleMuChange(1.0)}
            className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              Math.abs(effectiveMu - 1.0) < 0.04
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            100% Modulation (μ = 1.00)
          </button>
          <button
            type="button"
            onClick={() => handleMuChange(1.5)}
            className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              effectiveMu > 1.05
                ? 'border-rose-600 bg-rose-50 text-rose-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Over-modulation (μ = 1.50)
          </button>
        </div>

        {/* Visualization Stage Switch */}
        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveStageTab('mod')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'mod'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {inputSource === 'math' ? 'Modulation & Envelope' : 'End-to-End Signal Pipeline'}
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('spectrum')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'spectrum'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Frequency Spectrum
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('demod')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'demod'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Envelope vs. Coherent
          </button>
        </div>
      </div>

      {/* Main Split Console */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          {/* SOURCE-SPECIFIC UPLOAD / SIGNAL SELECTOR */}
          {inputSource === 'audio' && (
            <div className="space-y-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Volume2 className="h-3.5 w-3.5 text-blue-600" />
                Audio Message Source
              </div>

              <div className="flex flex-wrap gap-2">
                <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors">
                  <Upload className="h-3.5 w-3.5 text-blue-600" />
                  <span>{isDecodingAudio ? 'Decoding...' : 'Upload Audio'}</span>
                  <input
                    type="file"
                    accept="audio/*,.wav,.mp3,.ogg,.webm,.m4a"
                    className="hidden"
                    onChange={(e) => void handleAudioUpload(e.target.files?.[0])}
                  />
                </label>

                <button
                  type="button"
                  onClick={() => {
                    setAudioError(null);
                    setAudioInfo(generateSampleTestAudio());
                    setAudioParams((p) => ({ ...p, inspectStartSec: 0.04 }));
                  }}
                  className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors"
                >
                  Stereo Test Clip
                </button>
              </div>

              {audioError && (
                <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {audioError}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">Input Channel</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {audioInfo.channels > 1 ? 'Stereo' : 'Mono'} · {audioInfo.durationSec.toFixed(2)}s
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1">
                  {(['mono', 'left', 'right'] as AudioChannelChoice[]).map((ch) => {
                    const disabled = ch === 'right' && audioInfo.channels < 2;
                    return (
                      <button
                        key={ch}
                        type="button"
                        disabled={disabled}
                        onClick={() => setAudioChannel(ch)}
                        className={`rounded px-2 py-1 text-xs font-medium capitalize disabled:opacity-40 ${
                          audioChannel === ch
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {ch}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {inputSource === 'video' && (
            <div className="space-y-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <Film className="h-3.5 w-3.5 text-cyan-600" />
                Video Message Source (≤ 30 s)
              </div>

              <div className="flex flex-wrap gap-2">
                <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors">
                  <Upload className="h-3.5 w-3.5 text-blue-600" />
                  <span>{isLoadingVideo ? `Extracting ${videoProgress}%` : 'Upload Video'}</span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,.mp4,.webm"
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
                  className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 transition-colors disabled:opacity-50"
                >
                  Generate Test Video
                </button>
              </div>

              {videoError && (
                <div className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {videoError}
                </div>
              )}

              {videoFrames.length > 0 && activeVideoFrame && (
                <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-3">
                  <ControlSlider
                    label="Frame Number"
                    value={selectedFrameIdx + 1}
                    min={1}
                    max={videoFrames.length}
                    step={1}
                    unit={`/ ${videoFrames.length}`}
                    decimals={0}
                    helperText={`t = ${activeVideoFrame.timestampSec.toFixed(2)} s`}
                    onChange={(v) => {
                      setIsPlayingFrames(false);
                      setSelectedFrameIdx(Math.max(0, Math.min(videoFrames.length - 1, v - 1)));
                    }}
                  />

                  <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-200/70 p-0.5">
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
                        className={`rounded px-2 py-1 text-[11px] font-medium capitalize ${
                          scanOrientation === ori
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {ori} Scanline
                      </button>
                    ))}
                  </div>

                  <ControlSlider
                    label={scanOrientation === 'horizontal' ? 'Row Position (y)' : 'Column Position (x)'}
                    value={clampedScanPos}
                    min={0}
                    max={Math.max(1, maxScanPos)}
                    step={1}
                    unit="px"
                    decimals={0}
                    onChange={setScanPosition}
                  />

                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-slate-700">
                      Scanline Component (Message Source)
                    </span>
                    <div className="grid grid-cols-4 gap-1 rounded-md bg-slate-200/70 p-0.5">
                      {(
                        [
                          { id: 'luminance', label: 'Y' },
                          { id: 'r', label: 'R' },
                          { id: 'g', label: 'G' },
                          { id: 'b', label: 'B' },
                        ] as const
                      ).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setScanComponent(c.id)}
                          className={`rounded px-2 py-1 text-[11px] font-semibold ${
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

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[11px] font-medium text-slate-700">
                        Frame Recon Mode
                      </span>
                      <div className="mt-1 grid grid-cols-2 gap-1 rounded bg-slate-200/70 p-0.5">
                        {(['grayscale', 'rgb'] as const).map((cm) => (
                          <button
                            key={cm}
                            type="button"
                            onClick={() => setVideoColorMode(cm)}
                            className={`rounded px-1.5 py-1 text-[11px] font-medium uppercase ${
                              videoColorMode === cm
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {cm === 'grayscale' ? 'Gray' : 'RGB'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="text-[11px] font-medium text-slate-700">
                        Frame Detector
                      </span>
                      <div className="mt-1 grid grid-cols-2 gap-1 rounded bg-slate-200/70 p-0.5">
                        {(['coherent', 'envelope'] as const).map((det) => (
                          <button
                            key={det}
                            type="button"
                            onClick={() => setVideoParams((p) => ({ ...p, activeDetector: det }))}
                            className={`rounded px-1.5 py-1 text-[11px] font-medium capitalize ${
                              videoParams.activeDetector === det
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {det === 'coherent' ? 'Coh' : 'Env'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MESSAGE & CARRIER PARAMETERS */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Message &amp; Carrier
              </span>
              {inputSource === 'math' && (
                <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5">
                  {(['sinusoid', 'triangle', 'square'] as const).map((wf) => (
                    <button
                      key={wf}
                      type="button"
                      onClick={() => setParams((p) => ({ ...p, messageWaveform: wf }))}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                        params.messageWaveform === wf
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {wf === 'sinusoid' ? 'Sine' : wf}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <ControlSlider
              label="Message Amplitude (Am)"
              value={currentAm}
              min={0.1}
              max={inputSource === 'math' ? 6.0 : 4.0}
              step={0.05}
              unit="V"
              decimals={2}
              onChange={handleAmChange}
            />

            {inputSource === 'math' && (
              <ControlSlider
                label="Message Frequency (fm)"
                value={params.messageFrequency}
                min={5}
                max={150}
                step={1}
                unit="Hz"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, messageFrequency: v }))}
              />
            )}

            {inputSource === 'audio' && (
              <ControlSlider
                label="Message Bandwidth (W)"
                value={audioParams.messageBandwidthHz}
                min={500}
                max={6000}
                step={250}
                unit="Hz"
                decimals={0}
                helperText={`BAM = 2W = ${2 * audioParams.messageBandwidthHz} Hz`}
                onChange={(v) => setAudioParams((p) => ({ ...p, messageBandwidthHz: v }))}
              />
            )}

            {inputSource === 'video' && (
              <ControlSlider
                label="Scanline Bandwidth Fraction"
                value={videoParams.bandwidthFraction}
                min={0.15}
                max={1.0}
                step={0.05}
                unit="×Nyq"
                decimals={2}
                helperText="Lower values blur sharp edges"
                onChange={(v) => setVideoParams((p) => ({ ...p, bandwidthFraction: v }))}
              />
            )}

            <ControlSlider
              label="Carrier Amplitude (Ac)"
              value={currentAc}
              min={0.5}
              max={5.0}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={handleAcChange}
            />

            {inputSource === 'math' && (
              <ControlSlider
                label="Carrier Frequency (fc)"
                value={params.carrierFrequency}
                min={100}
                max={2000}
                step={10}
                unit="Hz"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, carrierFrequency: v }))}
              />
            )}

            {inputSource === 'audio' && (
              <ControlSlider
                label="Carrier Frequency (fc)"
                value={audioParams.carrierFrequencyHz}
                min={10000}
                max={48000}
                step={1000}
                unit="Hz"
                decimals={0}
                onChange={(v) => setAudioParams((p) => ({ ...p, carrierFrequencyHz: v }))}
              />
            )}

            {inputSource === 'video' && (
              <ControlSlider
                label="Scanline Carrier Frequency (fc)"
                value={videoParams.carrierFrequencyHz}
                min={400}
                max={2000}
                step={50}
                unit="Hz"
                decimals={0}
                onChange={(v) => setVideoParams((p) => ({ ...p, carrierFrequencyHz: v }))}
              />
            )}

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">Modulation Index (μ)</span>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={currentLinked}
                    onChange={(e) => toggleLink(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Link μ = Am / Ac</span>
                </label>
              </div>
              <ControlSlider
                label="Index μ"
                value={effectiveMu}
                min={0.05}
                max={2.2}
                step={0.05}
                unit="—"
                decimals={2}
                helperText={`${(effectiveMu * 100).toFixed(0)}% mod`}
                onChange={handleMuChange}
              />
            </div>
          </div>

          {/* CHANNEL PARAMETERS (AUDIO & VIDEO) */}
          {(inputSource === 'audio' || inputSource === 'video') && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  AWGN Channel
                </span>
                <button
                  type="button"
                  onClick={() =>
                    inputSource === 'audio'
                      ? setAudioSeed((s) => s + 17)
                      : setVideoSeed((s) => s + 17)
                  }
                  className="text-[11px] font-medium text-blue-700 hover:underline"
                >
                  New Noise Realization
                </button>
              </div>

              <ControlSlider
                label="Channel Gain (g)"
                value={inputSource === 'audio' ? audioParams.channelGain : videoParams.channelGain}
                min={0.1}
                max={2.0}
                step={0.05}
                unit="×"
                decimals={2}
                onChange={(v) =>
                  inputSource === 'audio'
                    ? setAudioParams((p) => ({ ...p, channelGain: v }))
                    : setVideoParams((p) => ({ ...p, channelGain: v }))
                }
              />

              <ControlSlider
                label="Channel SNR"
                value={inputSource === 'audio' ? audioParams.channelSnrDb : videoParams.channelSnrDb}
                min={0}
                max={50}
                step={1}
                unit="dB"
                decimals={0}
                onChange={(v) =>
                  inputSource === 'audio'
                    ? setAudioParams((p) => ({ ...p, channelSnrDb: v }))
                    : setVideoParams((p) => ({ ...p, channelSnrDb: v }))
                }
              />

              <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer pt-1">
                <span className="font-medium">Receiver AGC (Gain Compensation)</span>
                <input
                  type="checkbox"
                  checked={
                    inputSource === 'audio' ? audioParams.agcEnabled : videoParams.agcEnabled
                  }
                  onChange={(e) =>
                    inputSource === 'audio'
                      ? setAudioParams((p) => ({ ...p, agcEnabled: e.target.checked }))
                      : setVideoParams((p) => ({ ...p, agcEnabled: e.target.checked }))
                  }
                  className="rounded border-slate-300 text-blue-600"
                />
              </label>
            </div>
          )}

          {/* DEMODULATOR CONTROLS */}
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Demodulator Parameters
              </span>
              <button
                type="button"
                onClick={() => {
                  if (inputSource === 'math') {
                    setParams((p) => ({
                      ...p,
                      envelopeTauMs: Number(metrics.recommendedTauMs.toFixed(1)),
                    }));
                  } else if (inputSource === 'audio' && audioSim) {
                    setAudioParams((p) => ({
                      ...p,
                      envelopeTauMs: Number(audioSim.metrics.recommendedTauMs.toFixed(2)),
                    }));
                  } else if (inputSource === 'video' && videoScanSim) {
                    setVideoParams((p) => ({
                      ...p,
                      envelopeTauMs: Number(videoScanSim.metrics.recommendedTauMs.toFixed(2)),
                    }));
                  }
                }}
                className="text-[11px] font-medium text-blue-700 hover:underline"
              >
                Auto RC τ (
                {inputSource === 'math'
                  ? metrics.recommendedTauMs.toFixed(1)
                  : inputSource === 'audio'
                    ? (audioSim?.metrics.recommendedTauMs ?? 0.14).toFixed(2)
                    : (videoScanSim?.metrics.recommendedTauMs ?? 2.0).toFixed(2)}{' '}
                ms)
              </button>
            </div>

            {inputSource === 'math' && (
              <ControlSlider
                label="Envelope RC Constant (τ)"
                value={params.envelopeTauMs}
                min={0.5}
                max={60}
                step={0.5}
                unit="ms"
                decimals={1}
                helperText={`Opt: ${metrics.recommendedTauMs.toFixed(1)} ms`}
                onChange={(v) => setParams((p) => ({ ...p, envelopeTauMs: v }))}
              />
            )}

            {inputSource === 'audio' && (
              <ControlSlider
                label="Envelope RC Constant (τ)"
                value={audioParams.envelopeTauMs}
                min={0.02}
                max={2.0}
                step={0.02}
                unit="ms"
                decimals={2}
                helperText={`Opt: ${(audioSim?.metrics.recommendedTauMs ?? 0.14).toFixed(2)} ms`}
                onChange={(v) => setAudioParams((p) => ({ ...p, envelopeTauMs: v }))}
              />
            )}

            {inputSource === 'video' && (
              <ControlSlider
                label="Envelope RC Constant (τ)"
                value={videoParams.envelopeTauMs}
                min={0.2}
                max={20}
                step={0.2}
                unit="ms"
                decimals={1}
                helperText={`Opt: ${(videoScanSim?.metrics.recommendedTauMs ?? 2.0).toFixed(1)} ms`}
                onChange={(v) => setVideoParams((p) => ({ ...p, envelopeTauMs: v }))}
              />
            )}

            <ControlSlider
              label="Coherent LO Phase Error (Δφ)"
              value={
                inputSource === 'math'
                  ? params.loPhaseErrorDeg
                  : inputSource === 'audio'
                    ? audioParams.loPhaseErrorDeg
                    : videoParams.loPhaseErrorDeg
              }
              min={-180}
              max={180}
              step={5}
              unit="deg"
              decimals={0}
              helperText={`Gain: cos(Δφ)=${Math.cos(
                ((inputSource === 'math'
                  ? params.loPhaseErrorDeg
                  : inputSource === 'audio'
                    ? audioParams.loPhaseErrorDeg
                    : videoParams.loPhaseErrorDeg) *
                  Math.PI) /
                  180
              ).toFixed(2)}`}
              onChange={(v) =>
                inputSource === 'math'
                  ? setParams((p) => ({ ...p, loPhaseErrorDeg: v }))
                  : inputSource === 'audio'
                    ? setAudioParams((p) => ({ ...p, loPhaseErrorDeg: v }))
                    : setVideoParams((p) => ({ ...p, loPhaseErrorDeg: v }))
              }
            />

            <ControlSlider
              label="Coherent LO Freq Offset (Δf)"
              value={
                inputSource === 'math'
                  ? params.loFreqOffsetHz
                  : inputSource === 'audio'
                    ? audioParams.loFreqOffsetHz
                    : videoParams.loFreqOffsetHz
              }
              min={-25}
              max={25}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={(v) =>
                inputSource === 'math'
                  ? setParams((p) => ({ ...p, loFreqOffsetHz: v }))
                  : inputSource === 'audio'
                    ? setAudioParams((p) => ({ ...p, loFreqOffsetHz: v }))
                    : setVideoParams((p) => ({ ...p, loFreqOffsetHz: v }))
              }
            />
          </div>

          {/* INSPECTION WINDOW / SIMULATION GRID */}
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {inputSource === 'math'
                ? 'Simulation Grid'
                : inputSource === 'audio'
                  ? 'Audio Inspection Window & FFT'
                  : 'Spectral Window'}
            </span>

            {inputSource === 'math' && (
              <ControlSlider
                label="Sampling Rate (fs)"
                value={params.samplingRate}
                min={2000}
                max={20000}
                step={500}
                unit="Hz"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, samplingRate: v }))}
              />
            )}

            {inputSource === 'audio' && (
              <>
                <ControlSlider
                  label="Inspect Start Time"
                  value={audioParams.inspectStartSec}
                  min={0}
                  max={Math.max(0.05, (audioSim?.processedDurationSec ?? 2) - 0.05)}
                  step={0.01}
                  unit="s"
                  decimals={2}
                  onChange={(v) => setAudioParams((p) => ({ ...p, inspectStartSec: v }))}
                />
                <ControlSlider
                  label="Baseband View Span"
                  value={audioParams.inspectSpanSec}
                  min={0.02}
                  max={0.25}
                  step={0.01}
                  unit="s"
                  decimals={2}
                  onChange={(v) => setAudioParams((p) => ({ ...p, inspectSpanSec: v }))}
                />
              </>
            )}

            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
              {(['hann', 'rectangular'] as WindowType[]).map((w) => {
                const active =
                  (inputSource === 'math'
                    ? params.windowType
                    : inputSource === 'audio'
                      ? audioParams.windowType
                      : videoParams.windowType) === w;
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() =>
                      inputSource === 'math'
                        ? setParams((p) => ({ ...p, windowType: w }))
                        : inputSource === 'audio'
                          ? setAudioParams((p) => ({ ...p, windowType: w }))
                          : setVideoParams((p) => ({ ...p, windowType: w }))
                    }
                    className={`rounded px-2 py-1 text-xs font-medium capitalize ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {w} FFT
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Plots & Metrics Column */}
        <div className="space-y-5 lg:col-span-8">
          {/* ======================== MATH MODE ======================== */}
          {inputSource === 'math' && (
            <>
              {!metrics.nyquistCarrierValid && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
                  ▲ Sampling warning: f<sub>s</sub> ({params.samplingRate} Hz) should exceed 2(f
                  <sub>c</sub> + f<sub>m</sub>) ={' '}
                  {2 * (params.carrierFrequency + params.messageFrequency)} Hz to prevent RF carrier
                  aliasing.
                </div>
              )}

              {activeStageTab === 'mod' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Time-Domain Overlays</span>
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showIdealEnvelope}
                          onChange={(e) => setShowIdealEnvelope(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Ideal Envelope ±Ac|1 + μ·m_n(t)|</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showCarrierTrace}
                          onChange={(e) => setShowCarrierTrace(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Unmodulated Carrier c(t)</span>
                      </label>
                    </div>
                  </div>

                  <PlotlyChart data={modulationTraces} layout={modulationLayout} height={380} />

                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">
                      Demodulated Trace Visibility
                    </span>
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showTargetMessage}
                          onChange={(e) => setShowTargetMessage(e.target.checked)}
                          className="rounded border-slate-300 text-slate-900"
                        />
                        <span>Target Message (Dashed)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showEnvelopeTrace}
                          onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                          className="rounded border-slate-300 text-amber-600"
                        />
                        <span>Envelope Detector</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showCoherentTrace}
                          onChange={(e) => setShowCoherentTrace(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        <span>Coherent Detector</span>
                      </label>
                    </div>
                  </div>

                  <PlotlyChart data={demodTraces} layout={demodLayout} height={300} />
                </div>
              )}

              {activeStageTab === 'spectrum' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
                    <div className="flex items-center gap-2 text-slate-600">
                      <span className="font-semibold text-slate-900">AM Bandwidth Check</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Theory B<sub>AM</sub> = 2W = {metrics.theoreticalBandwidthHz.toFixed(0)} Hz
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Measured Span = {metrics.measuredBandwidthHz.toFixed(1)} Hz
                      </span>
                    </div>

                    <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                      <button
                        type="button"
                        onClick={() => setSpectrumScale('linear')}
                        className={`rounded px-2.5 py-1 text-xs font-medium ${
                          spectrumScale === 'linear'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Linear (V)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpectrumScale('db')}
                        className={`rounded px-2.5 py-1 text-xs font-medium ${
                          spectrumScale === 'db'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Log (dBV)
                      </button>
                    </div>
                  </div>

                  <PlotlyChart data={spectrumTraces} layout={spectrumLayout} height={420} />
                </div>
              )}

              {activeStageTab === 'demod' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Detector Traces</span>
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showTargetMessage}
                          onChange={(e) => setShowTargetMessage(e.target.checked)}
                          className="rounded border-slate-300 text-slate-900"
                        />
                        <span>Target Message (Dashed)</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showEnvelopeTrace}
                          onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                          className="rounded border-slate-300 text-amber-600"
                        />
                        <span>Envelope</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showCoherentTrace}
                          onChange={(e) => setShowCoherentTrace(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        <span>Coherent</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showRawDiodeCap}
                          onChange={(e) => setShowRawDiodeCap(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Diode Capacitor (pre-DC)</span>
                      </label>
                    </div>
                  </div>

                  <PlotlyChart data={demodTraces} layout={demodLayout} height={340} />
                  <PlotlyChart data={demodSpectrumTraces} layout={demodSpectrumLayout} height={310} />
                </div>
              )}

              {/* Quantitative Telemetry Card */}
              <div className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    AM Power, Spectrum &amp; Demodulation Telemetry
                  </h2>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    η = {metrics.powerEfficiencyPct.toFixed(2)}% (Max 33.33% for μ=1 sine)
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Bandwidth (2W)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {metrics.theoreticalBandwidthHz.toFixed(0)}{' '}
                      <span className="text-xs font-normal text-slate-500">Hz</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                      Measured: {metrics.measuredBandwidthHz.toFixed(1)} Hz
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Total Power (P<sub>t</sub>)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {metrics.measuredTotalPowerW.toFixed(3)}{' '}
                      <span className="text-xs font-normal text-slate-500">W</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                      Theory: {metrics.theoreticalTotalPowerW.toFixed(3)} W
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Sideband Amp (USB/LSB)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {metrics.measuredUpperSidebandV.toFixed(3)}{' '}
                      <span className="text-xs font-normal text-slate-500">V</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                      Theory (Ac·μ/2): {metrics.theoreticalSidebandV.toFixed(3)} V
                    </div>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Detector Correlation (ρ)
                    </div>
                    <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      Env: {metrics.envelopeCorrelation.toFixed(3)}
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                      Coh: {metrics.coherentCorrelation.toFixed(3)}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ======================== AUDIO INPUT MODE ======================== */}
          {inputSource === 'audio' && audioSim && (
            <>
              {activeStageTab === 'mod' && (
                <div className="space-y-4">
                  {/* 1 & 2: Original Audio & Conditioned Message */}
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        1. Original Audio &amp; 2. Conditioned Message m(t)
                      </span>
                      <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showAudioOriginalOverlay}
                          onChange={(e) => setShowAudioOriginalOverlay(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Show Unfiltered Original Audio</span>
                      </label>
                    </div>
                    <PlotlyChart
                      data={audioStage1Traces}
                      layout={{
                        title: {
                          text: `Baseband Audio Window (t = ${audioParams.inspectStartSec.toFixed(2)}–${(audioParams.inspectStartSec + audioParams.inspectSpanSec).toFixed(2)} s)`,
                        },
                        xaxis: { title: { text: 'Time t (ms)' } },
                        yaxis: { title: { text: 'Amplitude (V)' } },
                      }}
                      height={240}
                    />
                  </div>

                  {/* 3, 4 & 5: Carrier, AM-Modulated, Received */}
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        3. Carrier c(t), 4. AM-Modulated s(t) &amp; 5. Received r(t) (2.5 ms RF zoom)
                      </span>
                      <div className="flex flex-wrap items-center gap-3 text-slate-600">
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showAudioCarrierOverlay}
                            onChange={(e) => setShowAudioCarrierOverlay(e.target.checked)}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>Carrier</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showAudioModOverlay}
                            onChange={(e) => setShowAudioModOverlay(e.target.checked)}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>Modulated s(t)</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showAudioReceivedOverlay}
                            onChange={(e) => setShowAudioReceivedOverlay(e.target.checked)}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>Received r(t)</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showIdealEnvelope}
                            onChange={(e) => setShowIdealEnvelope(e.target.checked)}
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>Envelope</span>
                        </label>
                      </div>
                    </div>
                    <PlotlyChart
                      data={audioStage2Traces}
                      layout={{
                        title: {
                          text: `RF Passband Zoom (fc = ${(audioParams.carrierFrequencyHz / 1000).toFixed(1)} kHz, fs_RF = ${(audioSim.rfRate / 1000).toFixed(1)} kHz)`,
                        },
                        xaxis: { title: { text: 'Time t (ms)' } },
                        yaxis: { title: { text: 'Voltage (V)' } },
                      }}
                      height={270}
                    />
                  </div>

                  {/* 6: Demodulated Waveform */}
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        6. Demodulated Message Waveforms (Envelope vs. Coherent)
                      </span>
                      <div className="flex flex-wrap items-center gap-3 text-slate-600">
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showTargetMessage}
                            onChange={(e) => setShowTargetMessage(e.target.checked)}
                            className="rounded border-slate-300 text-slate-900"
                          />
                          <span>Target</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showEnvelopeTrace}
                            onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                            className="rounded border-slate-300 text-amber-600"
                          />
                          <span>Envelope</span>
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showCoherentTrace}
                            onChange={(e) => setShowCoherentTrace(e.target.checked)}
                            className="rounded border-slate-300 text-emerald-600"
                          />
                          <span>Coherent</span>
                        </label>
                      </div>
                    </div>
                    <PlotlyChart
                      data={audioStage3Traces}
                      layout={{
                        title: { text: 'Recovered Audio Message m̂(t) vs. Target Ac·μ·m_n(t)' },
                        xaxis: { title: { text: 'Time t (ms)' } },
                        yaxis: { title: { text: 'Amplitude (V)' } },
                      }}
                      height={250}
                    />
                  </div>
                </div>
              )}

              {activeStageTab === 'spectrum' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
                    <div className="font-mono text-slate-700">
                      RF Carrier f<sub>c</sub> = {(audioParams.carrierFrequencyHz / 1000).toFixed(1)}{' '}
                      kHz · Baseband W = {audioParams.messageBandwidthHz} Hz · B<sub>AM</sub> ={' '}
                      {2 * audioParams.messageBandwidthHz} Hz
                    </div>
                    <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                      <button
                        type="button"
                        onClick={() => setSpectrumScale('linear')}
                        className={`rounded px-2.5 py-1 text-xs font-medium ${
                          spectrumScale === 'linear'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Linear (V)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSpectrumScale('db')}
                        className={`rounded px-2.5 py-1 text-xs font-medium ${
                          spectrumScale === 'db'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Log (dBV)
                      </button>
                    </div>
                  </div>
                  <PlotlyChart
                    data={audioRfSpectrumTraces}
                    layout={{
                      title: { text: 'AM-Modulated Audio Passband Spectrum |S(f)|' },
                      xaxis: {
                        title: { text: 'Frequency f (Hz)' },
                        range: [0, Math.min(audioSim.rfRate / 2, audioParams.carrierFrequencyHz + audioParams.messageBandwidthHz * 2.2)],
                      },
                      yaxis: {
                        title: { text: spectrumScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
                      },
                    }}
                    height={330}
                  />
                  <PlotlyChart
                    data={audioBasebandSpecTraces}
                    layout={{
                      title: { text: 'Baseband Message vs. Demodulated Output Spectra' },
                      xaxis: {
                        title: { text: 'Frequency f (Hz)' },
                        range: [0, Math.min(8000, audioParams.messageBandwidthHz * 1.5)],
                      },
                      yaxis: {
                        title: { text: spectrumScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
                      },
                    }}
                    height={300}
                  />
                </div>
              )}

              {activeStageTab === 'demod' && (
                <div className="space-y-4">
                  <PlotlyChart
                    data={audioStage3Traces}
                    layout={{
                      title: { text: 'Envelope vs. Coherent Audio Demodulation' },
                      xaxis: { title: { text: 'Time t (ms)' } },
                      yaxis: { title: { text: 'Amplitude (V)' } },
                    }}
                    height={330}
                  />
                  <PlotlyChart
                    data={audioBasebandSpecTraces}
                    layout={{
                      title: { text: 'Recovered Baseband Audio Spectra (Shows Distortion at μ > 1)' },
                      xaxis: {
                        title: { text: 'Frequency f (Hz)' },
                        range: [0, Math.min(8000, audioParams.messageBandwidthHz * 1.6)],
                      },
                      yaxis: {
                        title: { text: spectrumScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
                      },
                    }}
                    height={300}
                  />
                </div>
              )}

              {/* 7. Reconstructed Audio Playback Panel */}
              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <h2 className="text-sm font-semibold text-slate-900">
                    7. Audio Playback &amp; WAV Export (Original vs. Demodulated)
                  </h2>
                  <span className="font-mono text-[11px] text-slate-500">
                    Processed: {audioSim.processedDurationSec.toFixed(2)} s at 16 kHz baseband
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <AudioBufferPlayer
                    label="Original Audio (Normalized)"
                    samples={audioSim.originalPlayable}
                    sampleRate={audioSim.basebandRate}
                    accentClass="bg-slate-900 hover:bg-slate-800"
                    downloadName="audio-am-original.wav"
                  />
                  <AudioBufferPlayer
                    label="Reconstructed (Envelope)"
                    samples={audioSim.recoveredEnvelopePlayable}
                    sampleRate={audioSim.basebandRate}
                    accentClass="bg-amber-600 hover:bg-amber-700"
                    downloadName="audio-am-envelope.wav"
                  />
                  <AudioBufferPlayer
                    label="Reconstructed (Coherent)"
                    samples={audioSim.recoveredCoherentPlayable}
                    sampleRate={audioSim.basebandRate}
                    accentClass="bg-emerald-700 hover:bg-emerald-800"
                    downloadName="audio-am-coherent.wav"
                  />
                </div>
              </div>

              {/* Audio AM Telemetry */}
              <div className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Audio AM Link &amp; Recovery Telemetry
                  </h2>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    RF fs = {(audioSim.rfRate / 1000).toFixed(1)} kHz ({audioSim.oversampleFactor}×)
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Channel SNR
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {audioSim.metrics.measuredChannelSnrDb.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-500">dB</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      Gain g = {audioParams.channelGain.toFixed(2)}×
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      RF Bandwidth (2W)
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                      {(audioSim.metrics.theoreticalBandwidthHz / 1000).toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-500">kHz</span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      Pt = {audioSim.metrics.transmittedPowerW.toFixed(3)} W
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Envelope Recovery
                    </div>
                    <div className="mt-1 font-mono text-base font-semibold text-amber-700 tabular-nums">
                      ρ = {audioSim.metrics.envelopeCorrelation.toFixed(3)}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      SNR: {audioSim.metrics.envelopeSnrDb.toFixed(1)} dB
                    </div>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3">
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">
                      Coherent Recovery
                    </div>
                    <div className="mt-1 font-mono text-base font-semibold text-emerald-700 tabular-nums">
                      ρ = {audioSim.metrics.coherentCorrelation.toFixed(3)}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                      SNR: {audioSim.metrics.coherentSnrDb.toFixed(1)} dB
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ======================== VIDEO INPUT MODE ======================== */}
          {inputSource === 'video' && (
            <>
              {/* Simplified Educational Model Notice */}
              <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 leading-relaxed">
                <strong>Simplified Educational Signal-Transmission Model:</strong> Extracted video
                frames are converted row-by-row (or column-by-column) into 1D numerical intensity
                signals centered on a mid-gray pedestal, modulated onto a 64 ms DSB-FC AM carrier,
                transmitted through a gain + AWGN channel, and recovered by the selected detector.
                Real broadcast television (NTSC/PAL) additionally incorporates horizontal/vertical
                sync &amp; blanking pulses, vestigial-sideband (VSB) shaping, and quadrature color
                subcarriers.
              </div>

              {videoFrames.length === 0 || !activeVideoFrame || !videoScanSim || !activeFrameRecon ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-16 text-center space-y-3">
                  <Film className="h-9 w-9 text-slate-400" />
                  <div className="text-sm font-semibold text-slate-900">
                    Load a Video File or Generate the Test Video
                  </div>
                  <p className="max-w-lg text-xs text-slate-600 leading-relaxed">
                    Upload an MP4 or WebM clip (≤ 30 s) or click{' '}
                    <strong>Generate Test Video</strong> on the left to extract real HTML5 Canvas
                    frames, convert scanlines into AM message signals, and observe frame-by-frame
                    reconstruction.
                  </p>
                  <button
                    type="button"
                    disabled={isLoadingVideo}
                    onClick={() => void handleGenerateSampleVideo()}
                    className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
                  >
                    {isLoadingVideo ? `Extracting (${videoProgress}%)...` : 'Generate & Load Test Video'}
                  </button>
                </div>
              ) : (
                <>
                  {/* 1 & 7 Frame Comparison + Successive Frame Processing Controls */}
                  <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">
                          1. Original Video Frame &amp; 7. Reconstructed Frame (Frame{' '}
                          {activeVideoFrame.index + 1} / {videoFrames.length})
                        </h2>
                        <p className="text-[11px] text-slate-500">
                          Active Detector:{' '}
                          <span className="font-semibold uppercase text-slate-700">
                            {videoParams.activeDetector}
                          </span>{' '}
                          · Color: <span className="uppercase">{videoColorMode}</span> · Scanline:{' '}
                          {scanOrientation} #{clampedScanPos} ({scanComponent.toUpperCase()})
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setIsPlayingFrames((p) => !p)}
                          className="flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                        >
                          {isPlayingFrames ? (
                            <>
                              <Pause className="h-3.5 w-3.5" /> Pause Sequence
                            </>
                          ) : (
                            <>
                              <Play className="h-3.5 w-3.5" /> Play Successive Frames
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsPlayingFrames(false);
                            setSelectedFrameIdx((i) => (i + 1) % videoFrames.length);
                          }}
                          className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <SkipForward className="h-3.5 w-3.5" /> Next Frame
                        </button>
                        <button
                          type="button"
                          onClick={handleProcessSuccessiveFrames}
                          className="flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                        >
                          <Sliders className="h-3.5 w-3.5" /> Process All Frames
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setIsPlayingFrames(false);
                            setSelectedFrameIdx(0);
                          }}
                          aria-label="Reset video sequence"
                          className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
                        >
                          <Square className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                          <span>1. Original Frame (Red Scanline)</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {activeVideoFrame.width}×{activeVideoFrame.height}
                          </span>
                        </div>
                        <FrameCanvas
                          rgba={activeFrameRecon.originalRgba}
                          width={activeFrameRecon.width}
                          height={activeFrameRecon.height}
                          highlightLine={{
                            orientation: scanOrientation,
                            position: clampedScanPos,
                          }}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                          <span>7. Reconstructed Frame (AM)</span>
                          <span className="font-mono text-[11px] text-emerald-700">
                            PSNR: {activeFrameRecon.psnrDb.toFixed(1)} dB
                          </span>
                        </div>
                        <FrameCanvas
                          rgba={activeFrameRecon.reconstructedRgba}
                          width={activeFrameRecon.width}
                          height={activeFrameRecon.height}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                          <span>Reconstruction Error Map (3×)</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            MSE: {activeFrameRecon.mse.toFixed(1)}
                          </span>
                        </div>
                        <FrameCanvas
                          rgba={activeFrameRecon.errorRgba}
                          width={activeFrameRecon.width}
                          height={activeFrameRecon.height}
                        />
                      </div>
                    </div>
                  </div>

                  {activeStageTab === 'mod' && (
                    <div className="space-y-4">
                      {/* 2: Extracted Message Signal */}
                      <div className="rounded-lg border border-slate-200 bg-white p-4">
                        <PlotlyChart
                          data={videoMsgTraces}
                          layout={{
                            title: {
                              text: `2. Extracted Scanline Signal & Conditioned Message m(t) (${scanOrientation} #${clampedScanPos}, ${scanComponent.toUpperCase()})`,
                            },
                            xaxis: { title: { text: 'Pixel Position' } },
                            yaxis: { title: { text: 'Normalized [0..1] / Voltage (V)' } },
                          }}
                          height={240}
                        />
                      </div>

                      {/* 3, 4 & 5: Carrier, AM-Modulated, Received */}
                      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900">
                            3. Carrier Signal c(t), 4. AM-Modulated s(t) &amp; 5. Received Signal r(t)
                          </span>
                          <div className="flex flex-wrap items-center gap-3 text-slate-600">
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showVideoCarrierOverlay}
                                onChange={(e) => setShowVideoCarrierOverlay(e.target.checked)}
                                className="rounded border-slate-300 text-blue-600"
                              />
                              <span>Carrier</span>
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showVideoModOverlay}
                                onChange={(e) => setShowVideoModOverlay(e.target.checked)}
                                className="rounded border-slate-300 text-blue-600"
                              />
                              <span>AM Modulated</span>
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showVideoReceivedOverlay}
                                onChange={(e) => setShowVideoReceivedOverlay(e.target.checked)}
                                className="rounded border-slate-300 text-blue-600"
                              />
                              <span>Received r(t)</span>
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showIdealEnvelope}
                                onChange={(e) => setShowIdealEnvelope(e.target.checked)}
                                className="rounded border-slate-300 text-blue-600"
                              />
                              <span>Envelope</span>
                            </label>
                          </div>
                        </div>
                        <PlotlyChart
                          data={videoRfTraces}
                          layout={{
                            title: {
                              text: `Scanline AM RF Carrier (fc = ${videoParams.carrierFrequencyHz} Hz, 64 ms Educational Window)`,
                            },
                            xaxis: { title: { text: 'Scanline Time t (ms)' } },
                            yaxis: { title: { text: 'Voltage (V)' } },
                          }}
                          height={270}
                        />
                      </div>

                      {/* 6 & 7: Demodulated & Reconstructed Scanline Signal */}
                      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900">
                            6. Demodulated &amp; 7. Reconstructed Scanline Signal
                          </span>
                          <div className="flex flex-wrap items-center gap-3 text-slate-600">
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showEnvelopeTrace}
                                onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                                className="rounded border-slate-300 text-amber-600"
                              />
                              <span>Envelope Detector</span>
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={showCoherentTrace}
                                onChange={(e) => setShowCoherentTrace(e.target.checked)}
                                className="rounded border-slate-300 text-emerald-600"
                              />
                              <span>Coherent Detector</span>
                            </label>
                          </div>
                        </div>
                        <PlotlyChart
                          data={videoReconScanTraces}
                          layout={{
                            title: { text: 'Original vs. Reconstructed Scanline Intensity [0..1]' },
                            xaxis: { title: { text: 'Pixel Position' } },
                            yaxis: { title: { text: 'Normalized Intensity' }, range: [-0.05, 1.05] },
                          }}
                          height={250}
                        />
                      </div>
                    </div>
                  )}

                  {activeStageTab === 'spectrum' && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
                        <span className="font-mono text-slate-700">
                          Scanline Carrier f<sub>c</sub> = {videoParams.carrierFrequencyHz} Hz ·
                          Sampling Rate f<sub>s</sub> = {videoScanSim.metrics.rfSampleRateHz.toFixed(0)} Hz
                        </span>
                        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                          <button
                            type="button"
                            onClick={() => setSpectrumScale('linear')}
                            className={`rounded px-2.5 py-1 text-xs font-medium ${
                              spectrumScale === 'linear'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Linear (V)
                          </button>
                          <button
                            type="button"
                            onClick={() => setSpectrumScale('db')}
                            className={`rounded px-2.5 py-1 text-xs font-medium ${
                              spectrumScale === 'db'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Log (dBV)
                          </button>
                        </div>
                      </div>
                      <PlotlyChart
                        data={videoSpectrumTraces}
                        layout={{
                          title: { text: 'Video Scanline AM Passband vs. Baseband Spectrum' },
                          xaxis: {
                            title: { text: 'Frequency f (Hz)' },
                            range: [0, Math.min(videoScanSim.metrics.rfSampleRateHz / 2, videoParams.carrierFrequencyHz * 2.5)],
                          },
                          yaxis: {
                            title: { text: spectrumScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
                          },
                        }}
                        height={360}
                      />
                    </div>
                  )}

                  {activeStageTab === 'demod' && (
                    <div className="space-y-4">
                      <PlotlyChart
                        data={videoReconScanTraces}
                        layout={{
                          title: { text: 'Envelope vs. Coherent Demodulated Scanline Reconstruction' },
                          xaxis: { title: { text: 'Pixel Position' } },
                          yaxis: { title: { text: 'Normalized Intensity' }, range: [-0.05, 1.05] },
                        }}
                        height={320}
                      />
                      <PlotlyChart
                        data={[
                          {
                            x: videoScanSim.pixelPos,
                            y: videoScanSim.demodEnvelope,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'Demodulated Envelope m̂_env(t) (V)',
                            line: { color: '#d97706', width: 2 },
                          },
                          {
                            x: videoScanSim.pixelPos,
                            y: videoScanSim.demodCoherent,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'Demodulated Coherent m̂_coh(t) (V)',
                            line: { color: '#059669', width: 2 },
                          },
                          {
                            x: videoScanSim.pixelPos,
                            y: videoScanSim.conditionedMessage,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'Conditioned Message m(t) (V)',
                            line: { color: '#0f172a', width: 1.8, dash: 'dash' },
                          },
                        ]}
                        layout={{
                          title: { text: 'Raw Demodulated Voltage Signals (Shows μ > 1 & Δφ Effects)' },
                          xaxis: { title: { text: 'Pixel Position' } },
                          yaxis: { title: { text: 'Voltage (V)' } },
                        }}
                        height={290}
                      />
                    </div>
                  )}

                  {/* Video Frame & Scanline Telemetry */}
                  <div className="rounded-lg border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Video Frame &amp; Scanline AM Telemetry
                      </h2>
                      <span className="font-mono text-xs text-slate-500">
                        Cached Frames: {Object.keys(processedFrameCache).length} / {videoFrames.length}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                      <div className="rounded-md bg-slate-50 p-3">
                        <div className="text-[11px] uppercase tracking-wider text-slate-500">
                          Frame PSNR
                        </div>
                        <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
                          {activeFrameRecon.psnrDb.toFixed(2)}{' '}
                          <span className="text-xs font-normal text-slate-500">dB</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          MSE: {activeFrameRecon.mse.toFixed(2)}
                        </div>
                      </div>

                      <div className="rounded-md bg-slate-50 p-3">
                        <div className="text-[11px] uppercase tracking-wider text-slate-500">
                          Frame Correlation
                        </div>
                        <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                          {activeFrameRecon.correlation.toFixed(4)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          Ch SNR: {activeFrameRecon.channelSnrDb.toFixed(1)} dB
                        </div>
                      </div>

                      <div className="rounded-md bg-slate-50 p-3">
                        <div className="text-[11px] uppercase tracking-wider text-slate-500">
                          Scanline Envelope
                        </div>
                        <div className="mt-1 font-mono text-base font-semibold text-amber-700 tabular-nums">
                          ρ = {videoScanSim.metrics.envelopeCorrelation.toFixed(3)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          RMSE: {videoScanSim.metrics.envelopeRmse.toFixed(3)}
                        </div>
                      </div>

                      <div className="rounded-md bg-slate-50 p-3">
                        <div className="text-[11px] uppercase tracking-wider text-slate-500">
                          Scanline Coherent
                        </div>
                        <div className="mt-1 font-mono text-base font-semibold text-emerald-700 tabular-nums">
                          ρ = {videoScanSim.metrics.coherentCorrelation.toFixed(3)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          RMSE: {videoScanSim.metrics.coherentRmse.toFixed(3)}
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Bottom Tabbed Panel: Guided Experiments | Test Suite (8) | Equations & Parameters | Lab Guide */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <span className="text-sm font-semibold text-slate-900">
            Experiments, Verification Test Cases &amp; AM Theory
          </span>
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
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
              Guided Experiments (4)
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
              Lab Guide &amp; Model Scope
            </button>
          </div>
        </div>

        <div className="p-5">
          {eduTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  title: '1. Over-modulation (μ = 1.5)',
                  goal: 'Set μ = 1.5 and compare the Diode Envelope Detector against the Coherent Detector.',
                  expected:
                    'The AM envelope folds over at 180° phase reversals. Envelope correlation drops sharply while Coherent stays ≈ 1.000.',
                  apply: () => {
                    setInputSource('math');
                    setParams({
                      ...DEFAULT_AM_PARAMS,
                      messageAmplitude: 3.0,
                      carrierAmplitude: 2.0,
                      modulationIndex: 1.5,
                      linkModulationIndex: true,
                    });
                    setActiveStageTab('demod');
                  },
                },
                {
                  title: '2. RC Diagonal Clipping (τ = 50 ms)',
                  goal: 'Increase the diode-RC time constant far above 1/fm so the capacitor cannot track falling troughs.',
                  expected:
                    'Capacitor voltage discharges too slowly and slices downward slopes, distorting the recovered waveform.',
                  apply: () => {
                    setInputSource('math');
                    setParams({
                      ...DEFAULT_AM_PARAMS,
                      messageAmplitude: 1.6,
                      carrierAmplitude: 2.0,
                      modulationIndex: 0.8,
                      envelopeTauMs: 50,
                      linkModulationIndex: true,
                    });
                    setShowRawDiodeCap(true);
                    setActiveStageTab('demod');
                  },
                },
                {
                  title: '3. Coherent Quadrature Null (Δφ = 90°)',
                  goal: 'Misalign the coherent receiver local oscillator by 90° relative to the incoming carrier.',
                  expected:
                    'Because cos(90°) = 0, coherent output collapses near 0 V while the envelope detector remains unaffected.',
                  apply: () => {
                    setInputSource('math');
                    setParams({
                      ...DEFAULT_AM_PARAMS,
                      loPhaseErrorDeg: 90,
                      loFreqOffsetHz: 0,
                    });
                    setActiveStageTab('demod');
                  },
                },
                {
                  title: '4. Noisy Audio AM Channel (SNR = 12 dB)',
                  goal: 'Switch to Audio Input and transmit the stereo clip through a noisy 12 dB AWGN AM channel.',
                  expected:
                    'Inspect additive passband noise in r(t) and listen to audible noise vs. clean recovery in the playback cards.',
                  apply: () => {
                    setInputSource('audio');
                    setAudioParams({
                      ...DEFAULT_AUDIO_AM_PARAMS,
                      channelSnrDb: 12,
                      modulationIndex: 0.85,
                      messageAmplitude: 1.275,
                    });
                    setActiveStageTab('mod');
                  },
                },
              ].map((exp) => (
                <div
                  key={exp.title}
                  className="flex flex-col justify-between rounded-md border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="space-y-2 text-xs leading-relaxed">
                    <h3 className="text-sm font-semibold text-slate-900">{exp.title}</h3>
                    <p className="text-slate-700">
                      <span className="font-semibold text-slate-900">Goal: </span>
                      {exp.goal}
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">Expected Observation: </span>
                      {exp.expected}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={exp.apply}
                    className="mt-4 w-full rounded-md border border-blue-600 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 transition-colors"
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
                    AM Modulation, Media &amp; Noise Verification Report ({testSummary.total} Test
                    Cases)
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 font-mono tabular-nums">
                    <span className="text-emerald-700 font-semibold">
                      PASS: {testSummary.passed}
                    </span>
                    <span className="text-rose-700 font-semibold">FAIL: {testSummary.failed}</span>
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
                    onClick={() => setTestReport(createNotTestedAMReport())}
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
                    Conventional AM Time-Domain Signal &amp; AWGN Channel
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                    s(t) = Ac [1 + μ·m_n(t)] cos(2πfc t) | r(t) = g·s(t) + n(t)
                  </div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Whether m(t) comes from a mathematical waveform, decoded audio channel, or video
                    scanline intensity, μ ≤ 1 preserves a non-negative envelope for diode-RC
                    detection, while μ &gt; 1 induces phase-reversal foldover distortion.
                  </p>
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold text-slate-500">
                    Envelope RC Constraint &amp; Coherent Synchronous Product
                  </div>
                  <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                    1/fc ≪ τ ≪ 1/W | v_coh(t) = LPF&#123; r(t) · 2 cos(2π(fc+Δf)t + Δφ) &#125;
                  </div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Coherent output scales by cos(Δφ); Δφ = 90° yields the quadrature null. AGC
                    divides out channel gain g to restore message amplitude and image contrast.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Parameter Reference
                </h3>
                <div className="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200 text-xs">
                  <div className="px-3.5 py-2">
                    <span className="font-semibold text-slate-900">Am, Ac, μ: </span>
                    <span className="text-slate-600">
                      Message &amp; carrier amplitudes and modulation depth μ = Am/Ac.
                    </span>
                  </div>
                  <div className="px-3.5 py-2">
                    <span className="font-semibold text-slate-900">W / BW Fraction: </span>
                    <span className="text-slate-600">
                      Baseband low-pass limit (sets BAM = 2W and spatial sharpness).
                    </span>
                  </div>
                  <div className="px-3.5 py-2">
                    <span className="font-semibold text-slate-900">Channel Gain g &amp; SNR: </span>
                    <span className="text-slate-600">
                      Path attenuation and additive white Gaussian noise calibrated in dB.
                    </span>
                  </div>
                  <div className="px-3.5 py-2">
                    <span className="font-semibold text-slate-900">τ, Δφ, Δf, AGC: </span>
                    <span className="text-slate-600">
                      Diode-RC discharge constant, coherent local oscillator errors, and AGC gain.
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {eduTab === 'guide' && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 text-xs leading-relaxed text-slate-700">
              <div className="space-y-2">
                <h3 className="font-semibold text-slate-900">How to Use AM Input Sources</h3>
                <ol className="space-y-1.5 list-decimal list-inside">
                  <li>
                    Choose <strong>Mathematical Message Signal</strong>, <strong>Audio Input</strong>
                    , or <strong>Video Input</strong> at the top of the lab.
                  </li>
                  <li>
                    In <strong>Audio Input</strong>, upload any audio file (or use the stereo test
                    clip), select Mono/Left/Right, tune AM &amp; channel controls, inspect all 7
                    waveforms, and audition Original vs. Envelope vs. Coherent playback.
                  </li>
                  <li>
                    In <strong>Video Input</strong>, upload an MP4/WebM (or generate the test
                    video), select Frame, Scanline orientation/position, and Y/R/G/B component. Step
                    or play successive frames to watch real-time scanline AM frame reconstruction.
                  </li>
                </ol>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2">
                <h3 className="font-semibold text-slate-900">Simplified Educational Scope</h3>
                <p>
                  Video transmission in this lab models each scanline independently over a 64 ms
                  educational AM carrier with AWGN noise so students can directly observe how
                  modulation index (μ), RC clipping (τ), carrier phase error (Δφ), and channel SNR
                  visibly distort real audio and images.
                </p>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
