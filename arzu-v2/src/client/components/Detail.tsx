// The details shared by «Сводка» and the department pages: number cards, the tables behind the
// numbers and the chart opened on the whole screen.
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { formatDateShort } from '../../shared/dates';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatTiyn } from '../../shared/numbers';
import type { Metrics } from '../../shared/types';
import { type ChartView, belowMin, type change, signedKg } from '../metricsView';
import { useNarrow } from '../narrow';
import { useTheme } from '../theme';
import { Chart, tone } from './Chart';
import { ItemThumb } from './ItemThumb';
import { Modal, Segmented } from './ui';

export function Stat({ label, value, sub, note, delta, off }: {
  label: string; value: string; sub?: ReactNode; note?: ReactNode; delta?: ReturnType<typeof change>;
  /** Stepped back: this number does not follow the chosen product. */
  off?: boolean;
}) {
  return (
    <article className={`stat${off ? ' stat-off' : ''}`}>
      <h2>{label}</h2>
      <p className="stat-value">{value}</p>
      {delta && <p className="stat-sub"><span className={`delta ${delta.up ? 'delta-up' : 'delta-down'}`}>{delta.up ? '▲' : '▼'} {delta.text}</span> к прошлому периоду</p>}
      {sub && <p className="stat-sub">{sub}</p>}
      {note && <p className="stat-note">{note}</p>}
    </article>
  );
}

// ---------------- charts ----------------

/** Which view of a chart is shown and which of its series are switched off. */
export function useChartView(views: ChartView[]) {
  const [key, setKey] = useState<string | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const view = views.find(v => v.key === key) ?? views[0] as ChartView | undefined;
  return {
    view, hidden,
    choose: (k: string) => { setKey(k); setHidden(new Set()); },
    toggle: (k: string) => setHidden(h => {
      const next = new Set(h);
      if (next.has(k)) next.delete(k);
      else if (view && view.series.filter(s => !next.has(s.key)).length > 1) next.add(k); // the last visible one stays
      return next;
    }),
  };
}
export type ChartChoice = ReturnType<typeof useChartView>;

export function ViewSwitch({ views, choice, compact }: { views: ChartView[]; choice: ChartChoice; compact?: boolean }) {
  if (views.length < 2 || !choice.view) return null;
  return <Segmented label="Что показать на графике" value={choice.view.key} onChange={choice.choose} options={views.map(v => ({ value: v.key, label: (compact && v.short) || v.label }))} />;
}

export function ChartLegend({ choice: { view, hidden, toggle } }: { choice: ChartChoice }) {
  const theme = useTheme();
  if (!view) return null;
  return (
    <div className="legend">
      {view.series.map(s => (view.series.length > 1 ? (
        <button key={s.key} type="button" className={`legend-item${hidden.has(s.key) ? ' off' : ''}`} aria-pressed={!hidden.has(s.key)} onClick={() => toggle(s.key)}>
          {s.line ? <span className="key-line" /> : <span className="key" style={{ background: tone(s.color, theme) }} />}{s.label}
        </button>
      ) : <span key={s.key} className="keys"><span><i className="key" style={{ background: tone(s.color, theme) }} />{s.label}</span></span>))}
    </div>
  );
}

/** The same chart on almost the whole screen, with zoom; a tap on a day opens its report. */
export function ChartModal({ title, views, choice, onPick, onClose }: {
  title: string; views: ChartView[]; choice: ChartChoice; onPick: (index: number) => void; onClose: () => void;
}) {
  const { view, hidden } = choice;
  const option = useMemo(() => view?.option(hidden, false), [view, hidden]);
  if (!view || !option) return null;
  return (
    <Modal title={title} onClose={onClose} full>
      <div className="chart-tools"><ViewSwitch views={views} choice={choice} /><ChartLegend choice={choice} /></div>
      <div className="chart-full"><Chart option={option} height="100%" zoom label={view.description} onPick={onPick} /></div>
      <p className="muted small">Колесом мыши или двумя пальцами — приблизить, ползунок снизу — выбрать часть периода. Нажмите на день, чтобы открыть его отчёт.</p>
    </Modal>
  );
}

// ---------------- tables ----------------

/** A card with a table; with `fold` it can be closed, and the choice is remembered on this device. */
function Block({ title, fold, phone, children }: { title: ReactNode; fold?: string; phone?: boolean; children: ReactNode }) {
  const key = `arzu-fold-${fold}`;
  const [open] = useState(() => {
    try { const saved = localStorage.getItem(key); if (saved) return saved === 'open'; } catch { /* private mode */ }
    return window.innerWidth > 760; // a table is a long stack of cards on a phone
  });
  if (!fold) return <section className="card"><div className="panel-head"><h2>{title}</h2></div>{children}</section>;
  return (
    <details className={`card fold${phone ? ' fold-phone' : ''}`} open={open} onToggle={e => {
      if (e.target !== e.currentTarget) return; // a list folded inside the table
      try { localStorage.setItem(key, e.currentTarget.open ? 'open' : 'closed'); } catch { /* private mode */ }
    }}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

/** On a phone the block is one line until it is opened; on a wide screen it is shown as it is. */
export function PhoneFold({ name, title, hint, children }: { name: string; title: string; hint?: string; children: ReactNode }) {
  if (!useNarrow()) return children;
  return <Block phone fold={name} title={<span>{title}{hint && <span className="muted"> · {hint}</span>}</span>}>{children}</Block>;
}

export function SalesTable({ sales, fold, title = 'Продажи по товарам' }: { sales: NonNullable<Metrics['sales']>; fold?: string; title?: string }) {
  if (!sales.byItem.length) return null;
  return (
    <Block title={title} fold={fold}>
      <div className="table-wrap">
        <table className="table table-cards">
          <thead><tr><th>Товар</th><th className="num">Выручка</th><th className="num">Штук</th><th className="num">Вес</th><th className="num">Цена за шт.</th></tr></thead>
          <tbody>
            {[...sales.byItem].sort((a, b) => b.revenueTiyn - a.revenueTiyn || b.pieces - a.pieces).map(i => (
              <tr key={i.itemId}>
                <td><span className="cell-item"><ItemThumb item={{ id: i.itemId, photo: i.photo }} size={34} />{i.label}</span></td>
                <td className="num">{i.unpricedPieces === i.pieces && !i.revenueTiyn ? '—' : formatTiyn(i.revenueTiyn)}{i.unpricedPieces > 0 && ' *'}</td>
                <td className="num">{formatCount(i.pieces)}</td>
                <td className="num">{i.weightMg !== null ? formatMgAsKg(i.weightMg) : <span className="muted">неизв.</span>}</td>
                <td className="num">{i.priceTiyn !== null ? formatTiyn(i.priceTiyn) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sales.byItem.some(i => i.unpricedPieces > 0) && (
        <p className="muted small">* Часть штук продана без суммы по товару: в v17 выручка вводилась одной суммой на день, она — в строке «Продукция без разбивки (v17)». Цена за штуку посчитана только по строкам с суммой.</p>
      )}
    </Block>
  );
}

/** Brings the row a search result points at into view. */
export function useFoundRow(found: string | null, ready: boolean) {
  useEffect(() => { if (found && ready) document.querySelector('[data-found]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [found, ready]);
}

export function StockTable({ w, to, fold, found = null }: { w: NonNullable<Metrics['warehouse']>; to: string; fold?: string; found?: string | null }) {
  useFoundRow(found, true);
  if (!w.materials.length) return null;
  return (
    <Block title={`Остатки сырья на ${formatDateShort(to)}`} fold={fold}>
      <div className="table-wrap">
        <table className="table table-cards">
          <thead><tr><th>Материал</th><th className="num">Остаток</th><th className="num">Минимум</th><th>Примечание</th></tr></thead>
          <tbody>
            {[...w.materials].sort((a, b) => Number(belowMin(b)) - Number(belowMin(a))).map(m => (
              <tr key={m.itemId} data-found={m.itemId === found || undefined}>
                <td>{m.label}</td>
                <td className="num">{m.stockG !== null ? <strong>{formatGramsAsKg(m.stockG)}</strong> : m.lastKnownG !== null ? <span className="muted">{formatGramsAsKg(m.lastKnownG)}</span> : '—'}</td>
                <td className="num">{m.minStockG !== null ? formatGramsAsKg(m.minStockG) : '—'}</td>
                <td className="small">
                  {belowMin(m) && <span className="badge badge-submitted">Ниже минимума</span>}{' '}
                  {m.stockG === null && m.lastKnownDate && <span className="muted">Остаток на конец {formatDateShort(m.lastKnownDate)}. </span>}
                  {m.reason && <span className="muted">{m.reason}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {w.discrepancies.length > 0 && (
        <details className="fold fold-inner">
          <summary>Расхождения при пересчёте ({w.discrepancies.length})</summary>
          <ul className="plain-list">
            {[...w.discrepancies].reverse().map(d => (
              <li key={`${d.date}${d.itemId}`}>{formatDateShort(d.date)} · {d.label}: по учёту {formatGramsAsKg(d.bookG)}, по факту {formatGramsAsKg(d.countedG)} — <strong>{d.diffG === 0 ? 'совпало' : signedKg(d.diffG)}</strong></li>
            ))}
          </ul>
        </details>
      )}
    </Block>
  );
}
