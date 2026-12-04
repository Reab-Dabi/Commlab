import { useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, FlaskConical, HelpCircle } from 'lucide-react';

export interface EquationItem {
  label: string;
  formula: string;
  description: string;
}

export interface ExperimentPreset {
  title: string;
  goal: string;
  expectedObservation: string;
  onApply: () => void;
}

interface LabEducationalPanelProps {
  title: string;
  summary: string;
  equations: EquationItem[];
  parameterNotes: { name: string; unit: string; role: string }[];
  experiments: ExperimentPreset[];
  helpSteps: string[];
}

export function LabEducationalPanel({
  title,
  summary,
  equations,
  parameterNotes,
  experiments,
  helpSteps,
}: LabEducationalPanelProps) {
  const [activeTab, setActiveTab] = useState<'theory' | 'experiments' | 'help'>('experiments');
  const [collapsed, setCollapsed] = useState(false);

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 truncate">{title}</h2>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="text-xs text-slate-500 truncate">Theory, Equations & Guided Lab</span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab('experiments');
                setCollapsed(false);
              }}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'experiments' && !collapsed
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Guided Experiments
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('theory');
                setCollapsed(false);
              }}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'theory' && !collapsed
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Theory & Equations
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('help');
                setCollapsed(false);
              }}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'help' && !collapsed
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Lab Guide
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand educational panel' : 'Collapse educational panel'}
            className="rounded border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
          >
            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-5">
          {activeTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {experiments.map((exp) => (
                <div
                  key={exp.title}
                  className="flex flex-col justify-between rounded-md border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-slate-900">{exp.title}</h3>
                    <p className="text-xs leading-relaxed text-slate-600">{exp.goal}</p>
                    <p className="text-xs leading-relaxed text-slate-700">
                      <span className="font-semibold text-slate-900">Expected: </span>
                      {exp.expectedObservation}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={exp.onApply}
                    className="mt-4 w-full rounded-md border border-blue-600 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50 whitespace-nowrap"
                  >
                    Load Experiment Parameters
                  </button>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'theory' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <p className="text-sm leading-relaxed text-slate-700">{summary}</p>
                <div className="space-y-3">
                  {equations.map((eq) => (
                    <div
                      key={eq.label}
                      className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3"
                    >
                      <div className="text-xs font-medium text-slate-500">{eq.label}</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                        {eq.formula}
                      </div>
                      <div className="mt-1 text-xs text-slate-600">{eq.description}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Parameter Definitions & Units
                </h3>
                <div className="mt-2 divide-y divide-slate-200 rounded-md border border-slate-200">
                  {parameterNotes.map((p) => (
                    <div key={p.name} className="px-3.5 py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{p.name}</span>
                        <span className="font-mono text-slate-500">{p.unit}</span>
                      </div>
                      <p className="mt-0.5 text-slate-600">{p.role}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'help' && (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Step-by-Step Laboratory Procedure
                </h3>
                <ol className="mt-3 space-y-2 text-sm text-slate-700">
                  {helpSteps.map((step, idx) => (
                    <li key={step} className="flex items-start gap-2.5">
                      <span className="font-mono text-xs font-semibold text-blue-700 mt-0.5 tabular-nums">
                        0{idx + 1}.
                      </span>
                      <span className="text-xs leading-relaxed">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600 space-y-2">
                <h3 className="font-semibold text-slate-900">Interactive Plot Controls</h3>
                <p>
                  All plots are powered by Plotly.js. Drag across any region on a waveform or
                  spectrum to zoom in horizontally and vertically.
                </p>
                <p>
                  Hover over any trace to inspect exact numerical time, frequency, voltage, and dBV
                  coordinates. Double-click inside any plot (or click the home icon in the plot
                  toolbar) to reset the zoom range.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
