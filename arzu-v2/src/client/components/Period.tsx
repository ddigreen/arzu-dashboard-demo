// The period of the numbers: quick choices, or two dates. It is shared by «Сводка» and the department
// pages, so «Открыть →» shows the same days, and it is remembered until the tab is closed.
import { useCallback, useState } from 'react';
import { addDays, formatDateLong, formatDateShort } from '../../shared/dates';
import { Segmented } from './ui';

export type Preset = '7' | '30' | 'month' | 'custom';
export interface Range { from: string; to: string }
const MAX_DAYS = 400; // the server refuses longer periods

export const spanDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
const monthStart = (date: string) => date.slice(0, 8) + '01';

function rangeFor(preset: Exclude<Preset, 'custom'>, today: string): Range {
  if (preset === '7') return { from: addDays(today, -6), to: today };
  if (preset === '30') return { from: addDays(today, -29), to: today };
  return { from: monthStart(today), to: today };
}

export const rangeTitle = (r: Range) => (r.from === r.to ? formatDateLong(r.from)
  : r.from.slice(0, 4) === r.to.slice(0, 4) ? `${formatDateShort(r.from)} — ${formatDateLong(r.to)}` : `${formatDateLong(r.from)} — ${formatDateLong(r.to)}`);

let remembered: { preset: Preset; range: Range; today: string } | null = null;

export function usePeriod(today: string) {
  const [state, setState] = useState(() => {
    // A quick choice always ends today, also when the page stayed open overnight.
    if (remembered && remembered.today === today) return remembered;
    if (remembered?.preset === 'custom') return { ...remembered, today };
    const preset = (remembered?.preset ?? '30') as Exclude<Preset, 'custom'>;
    return { preset: preset as Preset, range: rangeFor(preset, today), today };
  });
  const update = useCallback((preset: Preset, range: Range) => {
    remembered = { preset, range, today };
    setState(remembered);
  }, [today]);
  return { ...state, update };
}

export function PeriodPicker({ today, preset, range, onChange }: {
  today: string; preset: Preset; range: Range; onChange: (preset: Preset, range: Range) => void;
}) {
  // A typed date moves the other end if needed, so the period is never upside down or too long.
  const setFrom = (from: string) => {
    if (!from || from > today) return;
    onChange('custom', { from, to: range.to < from ? from : spanDays(from, range.to) > MAX_DAYS ? addDays(from, MAX_DAYS - 1) : range.to });
  };
  const setTo = (to: string) => {
    if (!to || to > today) return;
    onChange('custom', { to, from: range.from > to ? to : spanDays(range.from, to) > MAX_DAYS ? addDays(to, -(MAX_DAYS - 1)) : range.from });
  };
  const prevEnd = addDays(monthStart(today), -1);
  const yesterday = addDays(today, -1);
  const quick: Array<[string, Range]> = [
    ['Сегодня', { from: today, to: today }], ['Вчера', { from: yesterday, to: yesterday }], ['Прошлый месяц', { from: monthStart(prevEnd), to: prevEnd }],
  ];
  return (
    <div className="period">
      <Segmented label="Период" value={preset} onChange={p => onChange(p, p === 'custom' ? range : rangeFor(p, today))} options={[
        { value: '7', label: '7 дней' }, { value: '30', label: '30 дней' }, { value: 'month', label: 'Месяц' }, { value: 'custom', label: 'Даты…' },
      ]} />
      {preset === 'custom' && (
        <div className="period-dates" role="group" aria-label="Даты периода">
          <label htmlFor="period-from">с</label>
          <input id="period-from" type="date" value={range.from} max={today} onChange={e => setFrom(e.target.value)} />
          <label htmlFor="period-to">по</label>
          <input id="period-to" type="date" value={range.to} max={today} onChange={e => setTo(e.target.value)} />
          <div className="period-quick">
            {quick.map(([label, r]) => (
              <button key={label} type="button" className="link-button" onClick={() => onChange('custom', r)}>{label}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
