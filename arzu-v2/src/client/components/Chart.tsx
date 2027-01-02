import { BarChart, LineChart } from 'echarts/charts';
import { DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef } from 'react';
import { type Theme, currentTheme, useTheme } from '../theme';

echarts.use([BarChart, LineChart, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

export const COLORS = {
  graphite: '#1d2127',
  grid: '#eceef1',
  axis: '#c9cdd4',
  muted: '#6b7280',
};

/**
 * Every section has one colour everywhere (the same values as in sections.css): `main` for its charts, `light`
 * for the money or material that goes out. Checked to stay apart for colour-blind readers; green, yellow and red
 * are not used here, they only say what state a report is in.
 */
export const SECTION = {
  production: { main: '#2f5fe0', light: '#94b0f2' },
  sales: { main: '#8f2f86', light: '#cf97c9' },
  finance: { main: '#009e8e', light: '#6fc5bb' },
  warehouse: { main: '#e4620c', light: '#f0a878' },
};

// Charts are drawn on a canvas, so CSS variables do not reach them: in the dark theme the same
// palette is swapped for lighter equivalents here.
const DARK: Record<string, string> = {
  [SECTION.production.main]: '#5b84f5', [SECTION.sales.main]: '#d03978', [SECTION.finance.main]: '#00b5a6', [SECTION.warehouse.main]: '#e76624',
  [SECTION.production.light]: '#34497f', [SECTION.sales.light]: '#7a2c4d', [SECTION.finance.light]: '#1f6b64', [SECTION.warehouse.light]: '#8a4a24',
  [COLORS.graphite]: '#d5dbe4', [COLORS.grid]: '#232731', [COLORS.axis]: '#3a404b', [COLORS.muted]: '#969ca7',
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

/** Charts of the same days next to each other: they point at one day together and show the chosen one. */
export interface Linked {
  count: number;
  hover: number | null;
  selected: number | null;
  onHover: (index: number | null) => void;
}

type Series = { name?: string; type?: string; data?: unknown[]; showSymbol?: boolean } & Record<string, unknown>;
/** No tooltip (the numbers are written above the chart), the other days step back while one is chosen. */
function linkedOption(option: echarts.EChartsCoreOption, selected: number | null): echarts.EChartsCoreOption {
  const { tooltip: _tooltip, series, ...rest } = option as Record<string, unknown>;
  return {
    ...rest, animationDurationUpdate: 380, animationEasingUpdate: 'cubicOut',
    series: ((series ?? []) as Series[]).map(s => ({
      ...s, id: s.name, silent: true,
      data: s.type !== 'bar' ? s.data : s.data?.map((value, i) => ({ value, itemStyle: { opacity: selected === null || i === selected ? 1 : 0.28 } })),
    })),
  };
}

/**
 * Thin React wrapper; a click on a bar/point reports the category (date) index.
 * `height` may be CSS ("100%" in a square tile); `zoom` adds wheel/pinch zoom and a range slider.
 */
export function Chart({ option: plain, height = 280, onPick, label, zoom = false, linked }: {
  option: echarts.EChartsCoreOption; height?: number | string; onPick?: (index: number) => void; label: string; zoom?: boolean; linked?: Linked;
}) {
  const isLinked = !!linked;
  const selected = linked?.selected ?? null;
  const option = useMemo(() => (isLinked ? linkedOption(plain, selected) : plain), [plain, isLinked, selected]);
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
      const index = instance.convertFromPixel({ xAxisIndex: 0 }, event.offsetX) as number;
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
      ...(tooltip && dark ? { tooltip: { ...tooltip, backgroundColor: '#1f232b', borderColor: '#353b46', textStyle: { color: '#e8eaed' } } } : {}),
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
    }, isLinked ? { replaceMerge: ['series'] } : { notMerge: true }); // the same series moves to its new values instead of starting over
  }, [option, theme, zoom, isLinked]);

  // The day under the pointer, marked in every linked chart.
  const band = useRef<HTMLDivElement>(null);
  const hover = linked?.hover ?? null;
  const count = linked?.count ?? 0;
  // Bars step back around the chosen day; a line has nothing to dim, so its day keeps the mark.
  const marked = hover ?? (((plain as { series?: Series[] }).series ?? []).some(s => s.type === 'bar') ? null : selected);
  useEffect(() => {
    const el = band.current;
    if (!el) return;
    const c = chart.current;
    const x = marked !== null && marked < count ? c?.convertToPixel({ xAxisIndex: 0 }, marked) as number | undefined : undefined;
    if (!c || x === undefined || !Number.isFinite(x)) { el.style.opacity = '0'; return; }
    const step = count > 1 ? Math.abs((c.convertToPixel({ xAxisIndex: 0 }, 1) as number) - (c.convertToPixel({ xAxisIndex: 0 }, 0) as number)) : 40;
    el.style.width = `${Math.max(3, step)}px`;
    el.style.transform = `translateX(${x - step / 2}px)`;
    el.style.opacity = '1';
  }, [marked, count, option]);

  if (linked) {
    const { onHover } = linked;
    const at = (e: PointerEvent<HTMLDivElement>) => {
      const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
      const i = chart.current?.convertFromPixel({ xAxisIndex: 0 }, x) as number | undefined;
      return i === undefined || !Number.isFinite(i) ? null : Math.max(0, Math.min(count - 1, Math.round(i)));
    };
    const onKey = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (step) { e.preventDefault(); onHover(Math.max(0, Math.min(count - 1, (hover ?? selected ?? count) + step))); }
      else if (e.key === 'Enter' && hover !== null) { e.preventDefault(); onPick?.(hover); }
    };
    return (
      <div className="chart chart-linked" style={{ height }} role="group" tabIndex={0} aria-label={`${label}. Стрелки выбирают день, Enter показывает его на всех графиках.`}
        onPointerMove={e => { if (e.pointerType !== 'touch') onHover(at(e)); }} onPointerLeave={() => onHover(null)} onKeyDown={onKey} onBlur={() => onHover(null)}>
        <div className="chart-band" ref={band} />
        <div className="chart-canvas" ref={ref} />
      </div>
    );
  }
  return <div className="chart" ref={ref} style={{ height }} role="img" aria-label={label} />;
}
