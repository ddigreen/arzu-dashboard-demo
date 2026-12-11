import { useEffect, useMemo, useState } from 'react';
import { isAdmin, isCompanyReviewer } from '../../shared/depts';
import { formatDateLong, formatDateShort } from '../../shared/dates';
import { formatCount, formatMgAsKg } from '../../shared/numbers';
import type { Item, PlanEntry, PlanItemProgress } from '../../shared/types';
import { api, errorText } from '../api';
import { useSession } from '../session';
import { Icon } from './Icon';
import { ItemThumb } from './ItemThumb';
import { itemLabel } from './ProductionForm';
import { Banner, Field, Modal, NumberInput } from './ui';

const perDay = (p: PlanEntry) => (p.dailyPieces === null ? 'без плана' : `${formatCount(p.dailyPieces)} шт. в день`);
const SHOWN_LINES = 4;

/**
 * The production plan where the director looks every day — next to the output on the overview: the total,
 * the products it consists of and, for the chosen period, how much of each was made.
 * Everyone who sees production sees the plan; the director and the administrator can change it.
 */
export function PlanCard({ progress, onChanged }: { progress: PlanItemProgress[]; onChanged: () => void }) {
  const { me, today } = useSession();
  const mayPlan = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const [plans, setPlans] = useState<PlanEntry[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => { api.get<{ plans: PlanEntry[] }>('/settings').then(s => setPlans(s.plans), () => setPlans([])); }, []);
  if (!plans) return null;

  // Newest first: the first one already in force is today's plan; the last one still ahead is the next change.
  const current = plans.find(p => p.effectiveFrom <= today) ?? null;
  const next = plans.filter(p => p.effectiveFrom > today).at(-1) ?? null;
  const set = current !== null && current.dailyPieces !== null;
  if (!set && !next && !mayPlan) return null;
  const lines = set ? current.lines : [];
  const shown = all ? lines : lines.slice(0, SHOWN_LINES);
  const byItem = new Map(progress.map(p => [p.itemId, p]));

  return (
    <article className={`key-stat plan-card${set ? '' : ' plan-card-empty'}`}>
      <div className="plan-head">
        <h2>План выпуска</h2>
        {mayPlan && set && (
          <button type="button" className="btn btn-small btn-ghost" onClick={() => setEditing(true)}><Icon name="pen" />Изменить</button>
        )}
      </div>
      {set ? (
        <>
          <p className="key-value">{formatCount(current.dailyPieces!)} шт. <span className="key-unit">в день</span></p>
          <p className="kpi-sub">действует с {formatDateLong(current.effectiveFrom)}{lines.length ? '' : ' · общий, без товаров'}</p>
        </>
      ) : (
        <p className="kpi-sub">Не задан. Выберите товары из номенклатуры и сколько штук каждого цех должен выпускать в день.</p>
      )}
      {shown.length > 0 && (
        <ul className="plan-lines">
          {shown.map(l => {
            const p = byItem.get(l.itemId);
            const pct = p?.pct ?? null;
            return (
              <li key={l.itemId}>
                <ItemThumb item={{ id: l.itemId, photo: l.photo }} size={34} />
                <div className="plan-line-body">
                  <div className="plan-line-top"><span className="plan-line-name">{l.label}</span><strong>{formatCount(l.dailyPieces)}</strong></div>
                  {p && p.plannedReportedDays > 0 && (
                    <>
                      <div className="progress" aria-hidden="true">
                        <span className="progress-approved" style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
                      </div>
                      <span className="plan-line-fact">за период {formatCount(p.produced)} из {formatCount(p.plannedReportedDays)} · {pct}%</span>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {lines.length > SHOWN_LINES && (
        <button type="button" className="link-button plan-more" onClick={() => setAll(v => !v)}>
          {all ? 'Свернуть' : `Ещё ${lines.length - SHOWN_LINES}`}
        </button>
      )}
      {next && <p className="kpi-sub">с {formatDateShort(next.effectiveFrom)}: <strong>{perDay(next)}</strong></p>}
      {mayPlan && !set && (
        <button type="button" className="btn btn-primary btn-small" onClick={() => setEditing(true)}><Icon name="plus" />Задать план</button>
      )}
      {editing && (
        <PlanDialog plans={plans} current={current} onClose={() => setEditing(false)}
          onSaved={list => { setPlans(list); setEditing(false); onChanged(); }} />
      )}
    </article>
  );
}

interface Row { key: number; itemId: string; pieces: number | null }
let rowKey = 0;

function PlanDialog({ plans, current, onClose, onSaved }: {
  plans: PlanEntry[]; current: PlanEntry | null; onClose: () => void; onSaved: (plans: PlanEntry[]) => void;
}) {
  const { today } = useSession();
  const [items, setItems] = useState<Item[] | null>(null);
  const [from, setFrom] = useState(today);
  const [rows, setRows] = useState<Row[]>(() => current?.lines.length
    ? current.lines.map(l => ({ key: ++rowKey, itemId: l.itemId, pieces: l.dailyPieces }))
    : [{ key: ++rowKey, itemId: '', pieces: null }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<Item[]>('/items').then(list => setItems(list.filter(i => i.kind === 'finished' && i.status === 'active')), e => setError(errorText(e)));
  }, []);

  const byId = useMemo(() => new Map((items ?? []).map(i => [i.id, i])), [items]);
  const used = new Set(rows.map(r => r.itemId).filter(Boolean));
  const total = rows.reduce((s, r) => s + (r.pieces ?? 0), 0);
  const filled = rows.filter(r => r.itemId && r.pieces);
  const weightKnown = filled.length > 0 && filled.every(r => byId.get(r.itemId)?.mgPerPiece);
  const weight = weightKnown ? filled.reduce((s, r) => s + r.pieces! * byId.get(r.itemId)!.mgPerPiece!, 0) : null;
  const oldTotal = current && current.dailyPieces !== null && !current.lines.length ? current.dailyPieces : null;
  const change = (key: number, patch: Partial<Row>) => setRows(list => list.map(r => (r.key === key ? { ...r, ...patch } : r)));

  async function save() {
    if (rows.some(r => !r.itemId || !r.pieces)) { setError('В каждой строке выберите товар и укажите, сколько штук в день.'); return; }
    setBusy(true); setError(null);
    try {
      const r = await api.put<{ plans: PlanEntry[] }>('/settings/plan', {
        effectiveFrom: from, lines: rows.map(x => ({ itemId: x.itemId, dailyPieces: x.pieces })),
      });
      onSaved(r.plans);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  return (
    <Modal title="План выпуска" onClose={onClose} wide footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        <button type="button" className="btn btn-primary" disabled={busy || !from || !items} onClick={() => void save()}>
          {busy ? 'Сохраняем…' : rows.length ? 'Сохранить план' : 'Сохранить без плана'}
        </button>
      </>
    }>
      <div className="form-stack">
        <p className="muted small">Какие товары и сколько штук каждого цех должен выпускать в день. Общий план — сумма по товарам. Новый план действует с выбранной даты; прошлые дни считаются по плану, который действовал тогда.</p>
        {oldTotal !== null && <Banner tone="info">Сейчас общий план {formatCount(oldTotal)} шт. в день без разбивки по товарам. Укажите товары — план станет суммой по ним.</Banner>}
        <Field label="Действует с" htmlFor="plan-from"><input id="plan-from" type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
        <fieldset className="plan-rows">
          <legend>Товары</legend>
          {!items && <p className="muted small">Загружаем номенклатуру…</p>}
          {items && items.length === 0 && <Banner tone="warn">В номенклатуре нет готовой продукции. Сначала добавьте товары в «Номенклатуре».</Banner>}
          {rows.map((r, n) => {
            const item = byId.get(r.itemId);
            return (
              <div className="plan-row" key={r.key}>
                <ItemThumb item={item ?? { id: '', photo: null }} size={48} />
                <Field label={`Товар ${n + 1}`} htmlFor={`plan-item-${r.key}`}>
                  <select id={`plan-item-${r.key}`} value={r.itemId} onChange={e => change(r.key, { itemId: e.target.value })} disabled={!items}>
                    <option value="">Выберите товар</option>
                    {(items ?? []).filter(i => i.id === r.itemId || !used.has(i.id)).map(i => <option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
                  </select>
                </Field>
                <NumberInput label="Штук в день" value={r.pieces} onChange={v => change(r.key, { pieces: v })}
                  hint={item?.mgPerPiece && r.pieces ? `≈ ${formatMgAsKg(item.mgPerPiece * r.pieces)}` : undefined} />
                <button type="button" className="icon-button plan-row-remove" aria-label={`Убрать товар ${n + 1}`} title="Убрать"
                  onClick={() => setRows(list => list.filter(x => x.key !== r.key))}><Icon name="trash" /></button>
              </div>
            );
          })}
          {items && used.size < items.length && (
            <div><button type="button" className="btn btn-small" onClick={() => setRows(list => [...list, { key: ++rowKey, itemId: '', pieces: null }])}>
              <Icon name="plus" />Добавить товар
            </button></div>
          )}
          {rows.length === 0 && <p className="muted small">Товаров нет — с выбранной даты плана не будет.</p>}
          {rows.length > 0 && (
            <p className="plan-total">Итого: <strong>{formatCount(total)} шт. в день</strong>{weight !== null ? ` · ≈ ${formatMgAsKg(weight)}` : ''}</p>
          )}
        </fieldset>
        {error && <Banner tone="error">{error}</Banner>}
        {plans.length > 0 && (
          <details className="plan-history">
            <summary>История плана</summary>
            <ul className="plain-list">
              {plans.map(p => (
                <li key={p.effectiveFrom}>с {formatDateLong(p.effectiveFrom)}: <strong>{perDay(p)}</strong> <span className="muted small">· {p.setByName ?? '—'}</span>
                  {p.lines.length > 0 && <div className="muted small">{p.lines.map(l => `${l.label} — ${formatCount(l.dailyPieces)}`).join('; ')}</div>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Modal>
  );
}
