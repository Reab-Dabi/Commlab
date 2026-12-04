export function TheoryAndHelpView() {
  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white px-6 py-5">
        <h1 className="text-xl font-bold text-slate-900">
          Theory Reference &amp; Verification Guide
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          Engineering equations, FFT normalization conventions, and practical laboratory test
          procedures for CommLab Studio (Stages 1 &amp; 2).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Stage 1 Theory */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            Stage 1 · Signals, Sampling &amp; Fourier Analysis
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            Discrete Sampling, Nyquist Criterion &amp; Normalized FFT
          </h2>
          <p className="text-xs leading-relaxed text-slate-600">
            Every waveform in CommLab Studio is synthesized numerically at discrete sample instants
            t<sub>n</sub> = n / f<sub>s</sub> for n = 0, 1, …, L − 1. An independent oversampled
            reference curve is rendered alongside the discrete samples so students can observe
            sub-Nyquist aliasing directly.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Waveform Equations</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>Sinusoid: x(t) = A cos(2πft + φ) + C</div>
                <div>Square: x(t) = A · sgn(cos(2πft + φ)) + C</div>
                <div>Triangle: x(t) = (2A/π) · arcsin(cos(2πft + φ)) + C</div>
                <div>Pulse: x(t) = A · rect_D(ft + φ/2π) + C</div>
              </div>
            </div>

            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">FFT Normalization &amp; Axis</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>Δf = fs / N_fft</div>
                <div>|X_1s[k]| = 2|X[k]| / Σw[n] (0 &lt; k &lt; N_fft/2)</div>
                <div>|X_1s[0]| = |X[0]| / Σw[n] (DC component)</div>
              </div>
              <p className="mt-1.5 text-slate-600">
                Normalizing by the coherent window sum Σw[n] guarantees that a sinusoid of peak
                amplitude A Volts reads exactly A Volts in the single-sided spectrum regardless of
                zero-padding or Hann windowing.
              </p>
            </div>
          </div>
        </section>

        {/* Stage 2 Theory */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            Stage 2 · Conventional Amplitude Modulation
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            AM Spectrum, Power Efficiency &amp; Detector Physics
          </h2>
          <p className="text-xs leading-relaxed text-slate-600">
            Conventional AM transmits the carrier alongside both upper and lower sidebands so a
            simple nonlinear diode-RC envelope detector can recover the message without carrier
            synchronization—provided μ ≤ 1.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Modulation &amp; Sidebands</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>s(t) = Ac [1 + μ·m_n(t)] cos(2πfc t)</div>
                <div>Single-tone sidebands: (Ac·μ/2) at fc ± fm</div>
                <div>Bandwidth: B_AM = 2W = 2fm</div>
                <div>Power efficiency: η = (μ²/2) / (1 + μ²/2) ≤ 33.33%</div>
              </div>
            </div>

            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Envelope vs. Coherent Detection</div>
              <p className="mt-1 text-slate-600 leading-relaxed">
                The diode-RC detector tracks positive carrier peaks with exponential decay exp(−Δt/τ).
                If τ is too small, carrier ripple leaks through; if τ is too large, diagonal clipping
                distorts falling slopes. If μ &gt; 1, envelope zero-crossings invert carrier phase
                and distort the rectified envelope, whereas a coherent product detector followed by a
                Blackman-Sinc FIR low-pass filter recovers m(t) cleanly (scaled by cos Δφ).
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* How to Verify */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          How to Verify Simulator Accuracy Manually
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs text-slate-700 leading-relaxed">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">1. Verify FFT Scaling</div>
            <p className="mt-1">
              In Signal Generator, set Sinusoid A = 3.0 V, f = 50 Hz, DC = 1.0 V, fs = 1000 Hz. Confirm
              FFT peak reads 50.00 Hz at 3.000 V and bin 0 reads 1.000 V.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">2. Verify AM Sidebands &amp; Power</div>
            <p className="mt-1">
              In AM Lab, set Ac = 2.0 V, μ = 0.5, fm = 25 Hz, fc = 400 Hz. Confirm Carrier = 2.00 V,
              LSB (375 Hz) = USB (425 Hz) = 0.50 V, B_AM = 50 Hz, and Total Power = 2.250 W.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">3. Verify Over-modulation Recovery</div>
            <p className="mt-1">
              Click “Over-modulation (μ = 1.50)” in AM Lab. Confirm Envelope correlation drops while
              Coherent correlation stays at 1.000, then adjust Δφ = 90° to verify the quadrature null.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
