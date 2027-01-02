// A sent or accepted report as its author sees it: the same rows as in the form, but to read.
import type { ReactNode } from 'react';
import { DEPT_LABEL } from '../../shared/depts';
import { formatCount, formatGramsAsKg, formatMgAsKg, formatPackagingCount, formatTiyn, isProductionBoxUnit } from '../../shared/numbers';
import type { Item, Report } from '../../shared/types';
import { ItemThumb } from './ItemThumb';
import { ReportPhotos } from './ReportPhotos';

const NO_WORK: Record<string, string> = {
  production: 'Выпуска в этот день не было.', warehouse: 'Движений сырья в этот день не было.', sales: 'Продаж в этот день не было.', finance: 'Движений денег в этот день не было.',
};
const kg = (g: number | null) => (g === null ? '—' : formatGramsAsKg(g));
const title = (l: { itemName: string; itemVariant: string | null }) => `${l.itemName}${l.itemVariant ? ` · ${l.itemVariant}` : ''}`;
const packed = (l: { qty: number | null; unit: string; piecesPerUnit: number | null }) => (l.piecesPerUnit !== null && l.piecesPerUnit > 1 && l.qty !== null ? `${formatCount(l.qty)} ${l.unit} × ${l.piecesPerUnit}` : '');
/** Production is counted in boxes of packs, everything else in pieces. */
const boxed = (l: { qty: number | null; piecesPerUnit: number | null }) =>
  `${l.qty === null ? '— коробок' : formatPackagingCount(l.qty, 'box')} × ${l.piecesPerUnit === null ? '— пачек' : formatPackagingCount(l.piecesPerUnit, 'pack')}`;
function producedText(report: Report): string {
  const inBoxes = report.lines.filter(l => isProductionBoxUnit(l.unit));
  const packs = inBoxes.reduce((s, l) => s + (l.pieces ?? 0), 0);
  const other = (report.totals.pieces ?? 0) - packs;
  const weight = report.totals.weightMg && report.lines.every(l => l.weightMg !== null) ? formatMgAsKg(report.totals.weightMg) : '';
  return [
    inBoxes.length ? formatPackagingCount(inBoxes.reduce((s, l) => s + (l.qty ?? 0), 0), 'box') : '', inBoxes.length ? formatPackagingCount(packs, 'pack') : '',
    other || !inBoxes.length ? `${inBoxes.length ? 'ещё ' : ''}${formatCount(other)} шт.` : '', weight,
  ].filter(Boolean).join(' · ');
}

function Row({ mark, name, sub, value, extra }: { mark: ReactNode; name: string; sub?: string; value: string; extra?: string }) {
  return (
    <li>{mark}
      <span className="sent-name"><strong>{name}</strong>{sub && <small>{sub}</small>}</span>
      <span className="sent-value"><b>{value}</b>{extra && <small>{extra}</small>}</span>
    </li>
  );
}

export function SentReport({ report, items }: { report: Report; items: Item[] }) {
  const photo = (id: string) => <ItemThumb item={items.find(i => i.id === id) ?? { id, photo: null }} size={44} />;
  const t = report.totals;
  const facts: [string, string][] =
    report.dept === 'production' ? [['Брак', report.defectPieces !== null ? `${formatCount(report.defectPieces)} шт.` : '—'], ['Сырьё в работу', kg(report.rawUsedG)]]
      : report.dept === 'finance' ? [['Поступило', formatTiyn(t.inflowTiyn)], ['Выплачено', formatTiyn(t.outflowTiyn)]]
        : report.dept === 'warehouse' ? [['Приход за день', formatGramsAsKg(t.receivedG)], ['Выдано в цех', formatGramsAsKg(t.issuedG)]]
          : [['Продано', `${formatCount(t.pieces ?? 0)} шт.`], ['Сумма продаж', formatTiyn(t.revenueTiyn)]];
  return (
    <section className="card form-card">
      <div className="panel-head"><h2>{DEPT_LABEL[report.dept]}: что в отчёте</h2>
        {report.dept === 'production' && !report.noActivity && <span className="muted small">всего {producedText(report)}</span>}
      </div>
      {report.noActivity ? <p className="muted">{NO_WORK[report.dept]}</p> : (
        <>
          <ul className="sent-lines">
            {report.lines.map(l => (
              <Row key={l.id} mark={photo(l.itemId)} name={title(l)} sub={isProductionBoxUnit(l.unit) ? boxed(l) : packed(l)}
                value={l.pieces === null ? '—' : isProductionBoxUnit(l.unit) ? formatPackagingCount(l.pieces, 'pack') : `${formatCount(l.pieces)} шт.`}
                extra={l.weightMg !== null ? formatMgAsKg(l.weightMg) : 'вес неизвестен'} />
            ))}
            {report.salesLines.map(l => (
              <Row key={l.id} mark={photo(l.itemId)} name={title(l)} sub={[l.customer, packed(l)].filter(Boolean).join(' · ')}
                value={l.amountTiyn !== null ? formatTiyn(l.amountTiyn) : '—'} extra={l.pieces !== null ? `${formatCount(l.pieces)} шт.` : ''} />
            ))}
            {report.warehouseLines.map(l => (
              <Row key={l.id} mark={photo(l.itemId)} name={title(l)} sub={l.countedG !== null ? `по факту ${formatGramsAsKg(l.countedG)}` : 'не пересчитывали'}
                value={l.issuedG ? `−${formatGramsAsKg(l.issuedG)}` : l.receivedG ? `+${formatGramsAsKg(l.receivedG)}` : kg(l.countedG)}
                extra={l.issuedG && l.receivedG ? `приход +${formatGramsAsKg(l.receivedG)}` : l.issuedG ? 'выдано' : l.receivedG ? 'приход' : 'остаток'} />
            ))}
            {report.operations.map(o => (
              <Row key={o.id} mark={<span className={`op-sign op-sign-${o.direction}`} aria-hidden="true">{o.direction === 'in' ? '+' : o.direction === 'out' ? '−' : '⇄'}</span>}
                name={o.purpose || '—'} sub={o.counterparty ?? undefined} value={o.amountTiyn !== null ? formatTiyn(o.amountTiyn) : '—'}
                extra={o.direction === 'in' ? 'поступление' : o.direction === 'out' ? (o.isOpex ? 'операционный расход' : 'выплата') : 'перевод'} />
            ))}
          </ul>
          <dl className="sent-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </>
      )}
      <ReportPhotos photos={report.photos ?? []} editable={false} />
      {report.note && <p className="report-note"><span className="muted small">Комментарий</span>{report.note}</p>}
    </section>
  );
}
