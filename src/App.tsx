import { useState } from 'react';
import { AMModulationLab } from './labs/AMModulationLab';
import { DashboardView, type ActiveRoute } from './labs/DashboardView';
import { FMModulationLab } from './labs/FMModulationLab';
import { PMModulationLab } from './labs/PMModulationLab';
import { SignalGeneratorLab } from './labs/SignalGeneratorLab';
import { TheoryAndHelpView } from './labs/TheoryAndHelpView';

const NAV_ITEMS: { id: ActiveRoute; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'signals', label: 'Signals & Transforms' },
  { id: 'am', label: 'AM Modulation' },
  { id: 'fm', label: 'FM Modulation' },
  { id: 'pm', label: 'PM Modulation' },
  { id: 'theory', label: 'Theory & Tests' },
];

export default function App() {
  const [route, setRoute] = useState<ActiveRoute>('dashboard');

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Single text wordmark */}
          <button
            type="button"
            onClick={() => setRoute('dashboard')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-blue-700 transition-colors"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            CommLab Studio
          </button>

          {/* Zone 2: Concise single-line nav links */}
          <nav
            aria-label="Primary simulator navigation"
            className="flex items-center gap-5 overflow-x-auto text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRoute(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                    active
                      ? 'border-blue-600 text-slate-900 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="hidden lg:flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setRoute(route === 'am' ? 'signals' : 'am')}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {route === 'am' ? 'Signals Lab' : 'AM Lab'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Simulator Stage */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 py-6">
        {route === 'dashboard' && <DashboardView onNavigate={setRoute} />}
        {route === 'signals' && <SignalGeneratorLab />}
        {route === 'am' && <AMModulationLab />}
        {route === 'fm' && <FMModulationLab />}
        {route === 'pm' && <PMModulationLab />}
        {route === 'theory' && <TheoryAndHelpView />}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-3.5 text-xs text-slate-500">
          <span>CommLab Studio · Analog Communication Systems Educational Simulator</span>
          <span>Browser DSP Engine · Signals &amp; AM Labs with Audio/Video Inputs Active</span>
        </div>
      </footer>
    </div>
  );
}
