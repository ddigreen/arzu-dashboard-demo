import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useRef } from 'react';

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

export const COLORS = {
  blue: '#2f5fe0',
  violet: '#7b5ae0',
  gold: '#b8892f',
  graphite: '#1d2127',
  grid: '#e6e9ef',
  muted: '#6b7380',
};

/** Thin React wrapper; a click on a bar/point reports the category (date) index. */
export function Chart({ option, height = 280, onPick, label }: {
  option: echarts.EChartsCoreOption; height?: number; onPick?: (index: number) => void; label: string;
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

  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    chart.current?.setOption({ animation: !reduce, ...option }, { notMerge: true });
  }, [option]);

  return <div className="chart" ref={ref} style={{ height }} role="img" aria-label={label} />;
}
