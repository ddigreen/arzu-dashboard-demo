import { useEffect, useState } from 'react';
import { isAdmin, isCompanyReviewer } from '../../shared/depts';
import { formatDateLong, formatDateShort } from '../../shared/dates';
import { formatCount } from '../../shared/numbers';
import type { PlanEntry } from '../../shared/types';
import { api, errorText } from '../api';
import { useSession } from '../session';
import { Icon } from './Icon';
import { Banner, Field, Modal, NumberInput } from './ui';

const perDay = (p: PlanEntry) => (p.dailyPieces === null ? 'без плана' : `${formatCount(p.dailyPieces)} шт. в день`);

/**
 * The production plan where the director looks every day — next to the output on the overview.
 * Everyone who sees production sees the plan; the director and the administrator can change it.
 */
export function PlanCard({ onChanged }: { onChanged: () => void }) {
  const { me, today } = useSession();
  const mayPlan = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const [plans, setPlans] = useState<PlanEntry[] | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => { api.get<{ plans: PlanEntry[] }>('/settings').then(s => setPlans(s.plans), () => setPlans([])); }, []);
  if (!plans) return null;

  // Newest first: the first one already in force is today's plan; the last one still ahead is the next change.
  const current = plans.find(p => p.effectiveFrom <= today) ?? null;
  const next = plans.filter(p => p.effectiveFrom > today).at(-1) ?? null;
  const set = current !== null && current.dailyPieces !== null;
  if (!set && !next && !mayPlan) return null;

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
          <p className="kpi-sub">действует с {formatDateLong(current.effectiveFrom)}</p>
        </>
      ) : (
        <p className="kpi-sub">Не задан. Задайте, сколько штук в день должен выпускать цех: выпуск на «Обзоре» будет сравниваться с планом.</p>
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

function PlanDialog({ plans, current, onClose, onSaved }: {
  plans: PlanEntry[]; current: PlanEntry | null; onClose: () => void; onSaved: (plans: PlanEntry[]) => void;
}) {
  const { today } = useSession();
  const [from, setFrom] = useState(today);
  const [value, setValue] = useState<number | null>(current?.dailyPieces ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true); setError(null);
    try {
      const r = await api.put<{ plans: PlanEntry[] }>('/settings/plan', { effectiveFrom: from, dailyPieces: value });
      onSaved(r.plans);
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  return (
    <Modal title="План выпуска" onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        <button type="button" className="btn btn-primary" disabled={busy || !from} onClick={() => void save()}>{busy ? 'Сохраняем…' : 'Сохранить'}</button>
      </>
    }>
      <div className="form-stack">
        <p className="muted small">Сколько штук готовой продукции в день должен выпускать цех. Новый план действует с выбранной даты; прошлые дни считаются по плану, который действовал тогда.</p>
        <div className="row-2">
          <NumberInput label="Штук в день" value={value} onChange={setValue} hint="Пусто — без плана" />
          <Field label="Действует с" htmlFor="plan-from"><input id="plan-from" type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
        </div>
        {error && <Banner tone="error">{error}</Banner>}
        {plans.length > 0 && (
          <div>
            <h3>История</h3>
            <ul className="plain-list">
              {plans.map(p => (
                <li key={p.effectiveFrom}>с {formatDateLong(p.effectiveFrom)}: <strong>{perDay(p)}</strong> <span className="muted small">· {p.setByName ?? '—'}</span></li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
