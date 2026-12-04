import { useEffect, useRef } from 'react';
import Plotly from 'plotly.js-dist-min';
import type { Config, Data, Layout } from 'plotly.js';

interface PlotlyChartProps {
  data: Data[];
  layout: Partial<Layout>;
  className?: string;
  height?: number;
}

export function PlotlyChart({
  data,
  layout,
  className = '',
  height = 340,
}: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const titleObj =
      typeof layout.title === 'object' && layout.title !== null ? layout.title : {};

    const mergedLayout: Partial<Layout> = {
      autosize: true,
      height,
      paper_bgcolor: '#ffffff',
      plot_bgcolor: '#f8fafc',
      font: {
        family: 'DM Sans, ui-sans-serif, system-ui, sans-serif',
        size: 12,
        color: '#334155',
      },
      margin: { l: 64, r: 24, t: 44, b: 52 },
      hovermode: 'closest',
      ...layout,
      title: {
        font: {
          family: 'Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif',
          size: 14,
          color: '#0f172a',
        },
        x: 0.01,
        xanchor: 'left',
        ...titleObj,
      },
      xaxis: {
        gridcolor: '#e2e8f0',
        zerolinecolor: '#cbd5e1',
        linecolor: '#cbd5e1',
        mirror: true,
        tickfont: { family: 'IBM Plex Mono, monospace', size: 11, color: '#475569' },
        title: layout.xaxis?.title,
        ...layout.xaxis,
      },
      yaxis: {
        gridcolor: '#e2e8f0',
        zerolinecolor: '#cbd5e1',
        linecolor: '#cbd5e1',
        mirror: true,
        tickfont: { family: 'IBM Plex Mono, monospace', size: 11, color: '#475569' },
        title: layout.yaxis?.title,
        ...layout.yaxis,
      },
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'right',
        x: 1,
        bgcolor: 'rgba(255,255,255,0.85)',
        font: { size: 11, color: '#334155' },
        ...layout.legend,
      },
    };

    const config: Partial<Config> = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d'],
      scrollZoom: false,
    };

    void Plotly.react(el, data, mergedLayout, config);

    const observer = new ResizeObserver(() => {
      if (el) {
        Plotly.Plots.resize(el);
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [data, layout, height]);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (el) {
        Plotly.purge(el);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`w-full overflow-hidden rounded-lg border border-slate-200 bg-white ${className}`}
      style={{ minHeight: height }}
    />
  );
}
