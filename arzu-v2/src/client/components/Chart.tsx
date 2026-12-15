import { BarChart, LineChart } from 'echarts/charts';
import { DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useRef } from 'react';
import { type Theme, currentTheme, useTheme } from '../theme';

echarts.use([BarChart, LineChart, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

export const COLORS = {
  blue: '#2f5fe0',
  violet: '#7b5ae0',
  gold: '#b8892f',
  graphite: '#1d2127',
  grid: '#e6e9ef',
  muted: '#6b7380',
};

// Charts are drawn on a canvas, so CSS variables do not reach them: in the dark theme the same
// palette is swapped for lighter equivalents here.
const DARK: Record<string, string> = {
  [COLORS.blue]: '#5b84f5', [COLORS.violet]: '#9b82f0', [COLORS.gold]: '#d6a84c',
  [COLORS.graphite]: '#d5dbe4', [COLORS.grid]: '#2b313b', [COLORS.muted]: '#98a1b0',
};

/** A palette colour as it should look in the current theme (also for legend swatches). */
export const tone = (color: string, theme: Theme = currentTheme()) => (theme === 'dark' ? DARK[color] ?? color : color);

function themed(value: unknown, theme: Theme): unknown {
  if (theme === 'light') return value;
  if (typeof value === 'string') return DARK[value] ?? value;
  if (Array.isArray(value)) return value.map(v => themed(v, theme));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, themed(v, theme)]));
  }
  return value; // functions (formatters) and anything else stay as they are
}

/**
 * Thin React wrapper; a click on a bar/point reports the category (date) index.
 * `height` may be CSS ("100%" in a square tile); `zoom` adds wheel/pinch zoom and a range slider.
 */
export function Chart({ option, height = 280, onPick, label, zoom = false }: {
  option: echarts.EChartsCoreOption; height?: number | string; onPick?: (index: number) => void; label: string; zoom?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    if (!ref.current) return;
    const instance = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    chart.current = instance;
    // Clicking anywhere in a day's column (not only on the bar) opens that day,
    // so days without data can be opened too.
    instance.getZr().on('click', event => {
      const point = [event.offsetX, event.offsetY];
      if (!instance.containPixel('grid', point)) return;
      const [index] = instance.convertFromPixel({ seriesIndex: 0 }, point) as number[];
      if (Number.isFinite(index)) pick.current?.(Math.round(index));
    });
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(ref.current);
    return () => { observer.disconnect(); instance.dispose(); chart.current = null; };
  }, []);

  const theme = useTheme();
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dark = theme === 'dark';
    const tooltip = (option as { tooltip?: object }).tooltip;
    const grid = (option as { grid?: Record<string, unknown> }).grid;
    chart.current?.setOption({
      animation: !reduce,
      ...(themed(option, theme) as object),
      ...(tooltip && dark ? { tooltip: { ...tooltip, backgroundColor: '#20252c', borderColor: '#3a424e', textStyle: { color: '#e7eaf0' } } } : {}),
      ...(zoom ? {
        grid: { ...grid, bottom: 64 },
        dataZoom: [
          { type: 'inside', xAxisIndex: 0 },
          {
            type: 'slider', xAxisIndex: 0, height: 22, bottom: 12, brushSelect: false,
            textStyle: { color: tone(COLORS.muted, theme) }, borderColor: tone(COLORS.grid, theme),
          },
        ],
      } : {}),
    }, { notMerge: true });
  }, [option, theme, zoom]);

  return <div className="chart" ref={ref} style={{ height }} role="img" aria-label={label} />;
}
