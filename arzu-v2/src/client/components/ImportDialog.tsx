import { useEffect, useMemo, useState } from 'react';
import { formatDateShort } from '../../shared/dates';
import {
  FIELDS, type FieldKey, type ImportDept, type Mapping, aliasKey, analyzeRows, articleAliasKey, findTable, guessMapping,
} from '../../shared/importRows';
import { formatTiyn } from '../../shared/numbers';
import type { Article, Counterparty, DayView, Item, Report, ReportStatus } from '../../shared/types';
import { type SheetData, colName, readSpreadsheet } from '../../shared/xlsx';
import { api, errorText } from '../api';
import { downloadTemplate } from '../importTemplates';
import { draftKey, dropLocal, newLineId, newMutationId } from '../offline';
import { useSession } from '../session';
import { Icon } from './Icon';
import { itemLabel } from './ProductionForm';
import { Banner, Modal } from './ui';

const TITLE: Record<ImportDept, string> = { sales: 'продаж', finance: 'финансов' };
const ALIASES_KEY = 'arzu:import-aliases:v1';
type Aliases = { items: Record<string, string>; articles: Record<string, string> };
const loadAliases = (): Aliases => {
  try { return { items: {}, articles: {}, ...JSON.parse(localStorage.getItem(ALIASES_KEY) ?? '{}') }; } catch { return { items: {}, articles: {} }; }
};

/** What happens to one day: depends on the report already on the site for it. */
type DayPlan = { kind: 'new' | 'replace'; version: number } | { kind: 'skip'; reason: string };
const SKIP_REASON: Partial<Record<ReportStatus, string>> = {
  submitted: 'уже отправлен на проверку', approved: 'уже подтверждён', superseded: 'уже подтверждён',
};

interface Outcome { sent: string[]; skipped: Array<{ date: string; reason: string }>; failed: Array<{ date: string; error: string }> }

/**
 * «Загрузить из Excel» for the sales and finance reports: our template or the person's own table.
 * The file is read in the browser; each day becomes a draft and is sent for review like a report typed by hand.
 */
export default function ImportDialog({ dept, onClose, onDone }: { dept: ImportDept; onClose: () => void; onDone: () => void }) {
  const { me, today } = useSession();
  const [dirs, setDirs] = useState<{ items: Item[]; parties: Counterparty[]; articles: Article[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string; sheets: SheetData[] } | null>(null);
  const [sheet, setSheet] = useState(0);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<Mapping>({});
  const [aliases, setAliases] = useState<Aliases>(loadAliases);
  const [plans, setPlans] = useState<Record<string, DayPlan> | null>(null);
  const [replaceDrafts, setReplaceDrafts] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [showIssues, setShowIssues] = useState(false);

  useEffect(() => {
    Promise.all([
      dept === 'sales' ? api.get<Item[]>('/items') : Promise.resolve([] as Item[]),
      api.get<Counterparty[]>('/counterparties'),
      dept === 'finance' ? api.get<Article[]>('/articles') : Promise.resolve([] as Article[]),
    ]).then(([items, parties, articles]) => setDirs({ items, parties, articles }), e => setError(errorText(e)));
  }, [dept]);

  useEffect(() => { localStorage.setItem(ALIASES_KEY, JSON.stringify(aliases)); }, [aliases]);

  async function pick(f: File) {
    setError(null); setPlans(null); setOutcome(null);
    try {
      if (f.size > 10_000_000) throw new Error('Файл больше 10 МБ. Разбейте его на части, например по месяцам.');
      const sheets = readSpreadsheet(f.name, new Uint8Array(await f.arrayBuffer()));
      const table = findTable(dept, sheets);
      if (!table) {
        const need = FIELDS[dept].filter(x => x.required).map(x => `«${x.label}»`).join(', ');
        throw new Error(`Не нашёл таблицу: нужна строка заголовков с колонками ${need}. Проще всего — скачать шаблон и заполнить его.`);
      }
      setFile({ name: f.name, sheets });
      setSheet(table.sheet); setHeaderRow(table.headerRow); setMapping(table.mapping);
    } catch (e) { setFile(null); setError(errorText(e)); }
  }

  const rows = file?.sheets[sheet]?.rows ?? [];
  const columns = (rows[headerRow] ?? []).map((c, i) => `${colName(i)}: ${c === null || c === '' ? '(без заголовка)' : String(c)}`);
  const missing = FIELDS[dept].filter(f => f.required && mapping[f.key] === undefined)
    .concat(dept === 'finance' && mapping.amount === undefined && mapping.inflow === undefined && mapping.outflow === undefined
      ? [FIELDS.finance.find(f => f.key === 'amount')!] : []);

  const analysis = useMemo(() => {
    if (!file || !dirs || missing.length) return null;
    return analyzeRows(dept, rows, headerRow, mapping, { ...dirs, itemAliases: aliases.items, articleAliases: aliases.articles }, today, newLineId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, dirs, sheet, headerRow, mapping, aliases, today, dept]);

  // What is already on the site for each day of the file.
  const dates = analysis?.days.map(d => d.date).join(',') ?? '';
  useEffect(() => {
    if (!dates) { setPlans(null); return; }
    let cancelled = false;
    (async () => {
      const list = dates.split(',');
      const out: Record<string, DayPlan> = {};
      for (let i = 0; i < list.length; i += 6) {
        await Promise.all(list.slice(i, i + 6).map(async date => {
          try {
            const day = await api.get<DayView>(`/days/${dept}/${date}`);
            const open = day.open;
            if (open) out[date] = SKIP_REASON[open.status] ? { kind: 'skip', reason: SKIP_REASON[open.status]! } : { kind: 'replace', version: open.version };
            else if (day.approved) out[date] = { kind: 'skip', reason: 'уже подтверждён' };
            else out[date] = { kind: 'new', version: 0 };
          } catch (e) { out[date] = { kind: 'skip', reason: errorText(e) }; }
        }));
      }
      if (!cancelled) setPlans(out);
    })();
    return () => { cancelled = true; };
  }, [dates, dept]);

  const effective = (date: string): DayPlan | null => {
    const p = plans?.[date];
    if (!p) return null;
    return p.kind === 'replace' && !replaceDrafts ? { kind: 'skip', reason: 'есть черновик — не заменять' } : p;
  };
  const toSend = analysis?.days.filter(d => effective(d.date)?.kind !== 'skip') ?? [];
  const drafts = analysis?.days.filter(d => plans?.[d.date]?.kind === 'replace').length ?? 0;

  async function send() {
    if (!analysis) return;
    const result: Outcome = { sent: [], skipped: [], failed: [] };
    setProgress({ done: 0, total: analysis.days.length });
    for (const [n, d] of analysis.days.entries()) {
      try {
        // Checked again right before writing: someone may have sent the day meanwhile.
        const day = await api.get<DayView>(`/days/${dept}/${d.date}`);
        const open = day.open;
        const skip = open ? SKIP_REASON[open.status] : day.approved ? 'уже подтверждён' : null;
        if (skip || (open && !replaceDrafts)) { result.skipped.push({ date: d.date, reason: skip ?? 'есть черновик — не заменять' }); continue; }
        const saved = await api.put<Report>(`/days/${dept}/${d.date}/draft`, { baseVersion: open?.version ?? 0, clientMutationId: newMutationId(), data: d.data });
        await api.post(`/reports/${saved.id}/submit`, { baseVersion: saved.version });
        // A copy kept on this phone for the form must not overwrite what was just sent.
        await dropLocal(draftKey(me.id, dept, d.date));
        result.sent.push(d.date);
      } catch (e) {
        result.failed.push({ date: d.date, error: errorText(e) });
      } finally {
        setProgress({ done: n + 1, total: analysis.days.length });
      }
    }
    setProgress(null);
    setOutcome(result);
    if (result.sent.length) onDone();
  }

  const setField = (key: FieldKey, value: string) => setMapping(m => {
    const next = { ...m };
    if (value === '') delete next[key]; else next[key] = Number(value);
    return next;
  });
  const total = analysis?.days.reduce((s, d) => s + d.totalTiyn, 0) ?? 0;
  const span = analysis?.days.length ? `${formatDateShort(analysis.days[0].date)} — ${formatDateShort(analysis.days.at(-1)!.date)}` : '';
  const sending = progress !== null;

  const footer = outcome ? (
    <button type="button" className="btn btn-primary" onClick={onClose}>Готово</button>
  ) : (
    <>
      <button type="button" className="btn" onClick={onClose} disabled={sending}>Отмена</button>
      {analysis && (
        <button type="button" className="btn btn-primary" disabled={sending || !plans || toSend.length === 0 || analysis.unknownItems.length > 0}
          onClick={() => void send()}>
          {sending ? `Отправляем ${progress!.done} из ${progress!.total}…` : `Отправить на проверку: ${toSend.length} ${days(toSend.length)}`}
        </button>
      )}
    </>
  );

  return (
    <Modal title={`Загрузка отчёта ${TITLE[dept]} из Excel`} onClose={sending ? () => {} : onClose} wide footer={footer}>
      <div className="form-stack import">
        {!file && !outcome && (
          <>
            <p>Заполните шаблон или загрузите свою таблицу: сайт узнает колонки по заголовкам, разложит строки по дням и отправит отчёты на проверку руководителю.</p>
            <div className="import-start">
              <button type="button" className="btn" disabled={!dirs} onClick={() => dirs && downloadTemplate(dept, dirs, today)}>
                <Icon name="file" />Скачать шаблон
              </button>
              <label className={`btn btn-primary${!dirs ? ' btn-disabled' : ''}`}>
                <Icon name="upload" />Выбрать файл
                <input type="file" className="sr-only" disabled={!dirs}
                  accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} />
              </label>
            </div>
            <p className="muted small">Подходят .xlsx и .csv. Старый формат .xls (Excel 97–2003, выгрузки 1С) откройте в Excel и сохраните как «Книга Excel (.xlsx)».</p>
          </>
        )}
        {error && <Banner tone="error">{error}</Banner>}

        {file && !outcome && (
          <>
            <div className="import-file">
              <Icon name="file" />
              <div><strong>{file.name}</strong>
                <div className="muted small">лист «{file.sheets[sheet]?.name}» · заголовки в строке {headerRow + 1}</div></div>
              <label className="btn btn-small btn-ghost">Другой файл
                <input type="file" className="sr-only" accept=".xlsx,.csv" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pick(f); }} />
              </label>
            </div>

            <details className="import-mapping" open={missing.length > 0}>
              <summary>Какая колонка что значит{missing.length ? ` — не хватает: ${missing.map(f => f.label).join(', ')}` : ''}</summary>
              {file.sheets.filter(s => !s.hidden).length > 1 && (
                <label className="import-field">Лист
                  <select value={sheet} onChange={e => {
                    const s = Number(e.target.value);
                    const found = findTable(dept, [file.sheets[s]]);
                    setSheet(s); setHeaderRow(found?.headerRow ?? 0); setMapping(found?.mapping ?? guessMapping(dept, file.sheets[s].rows[0] ?? []));
                  }}>
                    {file.sheets.map((s, i) => !s.hidden && <option key={i} value={i}>{s.name}</option>)}
                  </select>
                </label>
              )}
              <label className="import-field">Строка заголовков
                <input type="number" min={1} max={Math.max(1, rows.length)} value={headerRow + 1}
                  onChange={e => { const r = Math.max(0, Number(e.target.value) - 1); setHeaderRow(r); setMapping(guessMapping(dept, rows[r] ?? [])); }} />
              </label>
              <div className="import-fields">
                {FIELDS[dept].map(f => (
                  <label key={f.key} className="import-field">
                    <span>{f.label}{f.required ? ' *' : ''}</span>
                    <select value={mapping[f.key] ?? ''} onChange={e => setField(f.key, e.target.value)}>
                      <option value="">— нет —</option>
                      {columns.map((c, i) => <option key={i} value={i}>{c}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              {dept === 'finance' && <p className="muted small">Сумма: одна колонка «Сумма» вместе с «Тип» или две колонки — «Приход» и «Расход». «Дебет» считается выплатой, «Кредит» — поступлением, как в банковской выписке.</p>}
            </details>

            {analysis && analysis.unknownItems.length > 0 && (
              <section className="import-unknown">
                <h3>Каких товаров нет в номенклатуре</h3>
                <p className="muted small">Выберите, какой это товар — сайт запомнит и в следующий раз узнает сам. Или пропустите эти строки.</p>
                {analysis.unknownItems.map(u => (
                  <label key={u.name} className="import-field">
                    <span>«{u.name}» <span className="muted small">· строки {rowsText(u.rows)}</span></span>
                    <select value="" onChange={e => setAliases(a => ({ ...a, items: { ...a.items, [aliasKey(u.name)]: e.target.value === '-' ? '' : e.target.value } }))}>
                      <option value="" disabled>Выберите товар…</option>
                      {(dirs?.items ?? []).filter(i => i.kind === 'finished' && i.status === 'active').map(i => <option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
                      <option value="-">Пропустить эти строки</option>
                    </select>
                  </label>
                ))}
              </section>
            )}
            {analysis && analysis.unknownArticles.length > 0 && (
              <section className="import-unknown">
                <h3>Каких статей нет в справочнике</h3>
                {analysis.unknownArticles.map(u => (
                  <label key={`${u.kind}:${u.name}`} className="import-field">
                    <span>«{u.name}» <span className="muted small">· {u.kind === 'income' ? 'поступления' : 'выплаты'}, строки {rowsText(u.rows)}</span></span>
                    <select value="" onChange={e => setAliases(a => ({ ...a, articles: { ...a.articles, [articleAliasKey(u.kind, u.name)]: e.target.value === '-' ? '' : e.target.value } }))}>
                      <option value="" disabled>Выберите статью…</option>
                      {(dirs?.articles ?? []).filter(x => x.status === 'active' && x.kind === u.kind).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                      <option value="-">Без статьи — бухгалтер укажет позже</option>
                    </select>
                  </label>
                ))}
              </section>
            )}

            {analysis && (
              <>
                <div className="summary">
                  <div><span className="muted">Принято строк</span><strong>{analysis.rowsTaken} из {analysis.rowsRead}</strong></div>
                  <div><span className="muted">Дней</span><strong>{analysis.days.length}{span ? ` · ${span}` : ''}</strong></div>
                  <div><span className="muted">{dept === 'sales' ? 'Выручка' : 'Поступления − выплаты'}</span><strong>{formatTiyn(total)}</strong></div>
                </div>
                {drafts > 0 && (
                  <label className="check">
                    <input type="checkbox" checked={replaceDrafts} onChange={e => setReplaceDrafts(e.target.checked)} />
                    Заменить неотправленные черновики ({drafts}) данными из файла
                  </label>
                )}
                {analysis.days.length > 0 && (
                  <div className="table-wrap">
                    <table className="table table-cards">
                      <thead><tr><th>День</th><th className="num">Строк</th><th className="num">{dept === 'sales' ? 'Выручка' : 'Итог'}</th><th>Что будет</th></tr></thead>
                      <tbody>
                        {analysis.days.map(d => {
                          const p = effective(d.date);
                          return (
                            <tr key={d.date}>
                              <td>{formatDateShort(d.date)}</td>
                              <td className="num">{d.rows}</td>
                              <td className="num">{formatTiyn(d.totalTiyn)}</td>
                              <td>{!p ? <span className="muted">проверяем…</span>
                                : p.kind === 'skip' ? <span className="text-warn">пропустить: {p.reason}</span>
                                  : p.kind === 'replace' ? 'заменить черновик и отправить' : 'отправить на проверку'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {analysis.issues.length > 0 && (
                  <section className="import-issues">
                    <button type="button" className="link-button" onClick={() => setShowIssues(v => !v)}>
                      {showIssues ? 'Скрыть' : 'Показать'} замечания: {(() => {
                        const skipped = analysis.issues.filter(i => i.skipped).length;
                        const fixed = analysis.issues.filter(i => !i.skipped).length;
                        return [skipped && `не принято ${skipped} ${rowsWord(skipped)}`, fixed && `с поправкой ${fixed}`].filter(Boolean).join(', ');
                      })()}
                    </button>
                    {showIssues && (
                      <ul className="plain-list">
                        {analysis.issues.map((i, k) => (
                          <li key={k} className={i.skipped ? 'text-warn' : 'muted'}>{i.row ? `Строка ${i.row}: ` : ''}{i.message}{i.skipped ? ' — не принята' : ''}</li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
                {analysis.unknownItems.length > 0 && <Banner tone="warn">Выберите товары выше — тогда можно будет отправить.</Banner>}
              </>
            )}
            {sending && (
              <div className="progress" aria-label="Отправка">
                <span className="progress-approved" style={{ width: `${Math.round((progress!.done / Math.max(1, progress!.total)) * 100)}%` }} />
              </div>
            )}
          </>
        )}

        {outcome && (
          <>
            {outcome.sent.length > 0 && <Banner tone="ok">Отправлено на проверку: {outcome.sent.length} {days(outcome.sent.length)} ({rangeText(outcome.sent)}). Руководитель увидит их в «Проверке»; после подтверждения цифры появятся на графиках.</Banner>}
            {outcome.skipped.length > 0 && (
              <Banner tone="warn">Пропущено: {outcome.skipped.length} {days(outcome.skipped.length)}.
                <ul className="plain-list">{outcome.skipped.map(s => <li key={s.date}>{formatDateShort(s.date)} — {s.reason}</li>)}</ul></Banner>
            )}
            {outcome.failed.length > 0 && (
              <Banner tone="error">Не удалось отправить: {outcome.failed.length} {days(outcome.failed.length)}.
                <ul className="plain-list">{outcome.failed.map(f => <li key={f.date}>{formatDateShort(f.date)} — {f.error}</li>)}</ul></Banner>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

function plural(n: number, [one, few, many]: [string, string, string]) {
  const m10 = n % 10; const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
const days = (n: number) => plural(n, ['день', 'дня', 'дней']);
const rowsWord = (n: number) => plural(n, ['строка', 'строки', 'строк']);
const rowsText = (rows: number[]) => (rows.length > 6 ? `${rows.slice(0, 6).join(', ')} и ещё ${rows.length - 6}` : rows.join(', '));
const rangeText = (dates: string[]) => (dates.length === 1 ? formatDateShort(dates[0]) : `${formatDateShort(dates[0])} — ${formatDateShort(dates.at(-1)!)}`);
