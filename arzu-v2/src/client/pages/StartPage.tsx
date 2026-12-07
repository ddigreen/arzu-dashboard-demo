import type { ReactNode } from 'react';
import { DAILY_DEPTS, DEPT_LABEL, isAdmin } from '../../shared/depts';
import type { PeopleCount, SetupStatus } from '../../shared/types';
import { Banner, Help } from '../components/ui';
import { type Route, navigate } from '../router';
import { useSession } from '../session';

/** Required steps of a new installation; the rest are optional or informational. */
export function setupProgress(s: SetupStatus) {
  const required = [
    s.directors.total > 0,
    s.finishedItems > 0,
    s.materials > 0,
    DAILY_DEPTS.every(d => s.staff[d as keyof SetupStatus['staff']].total > 0),
    s.planSet,
  ];
  return { done: required.filter(Boolean).length, total: required.length, complete: required.every(Boolean) };
}

const people = (c: PeopleCount) => (c.total === 0 ? 'пока никого'
  : `${c.total} чел.${c.waiting ? ` · ${c.waiting} ещё не вошли по ссылке` : ''}`);

function Step({ n, done, optional, title, children, action }: {
  n: number; done: boolean; optional?: boolean; title: string; children: ReactNode;
  action?: { label: string; route: Route; params?: Record<string, string> };
}) {
  return (
    <li className={`step${done ? ' step-done' : ''}`}>
      <span className="step-mark" aria-hidden="true">{done ? '✓' : n}</span>
      <div className="step-body">
        <h3>{title}{optional && <span className="muted small"> · по желанию</span>}<span className="sr-only">{done ? ' — сделано' : ' — не сделано'}</span></h3>
        <div className="muted small">{children}</div>
      </div>
      {action && (
        <button type="button" className={`btn btn-small${done ? '' : ' btn-primary'}`} onClick={() => navigate(action.route, action.params)}>{action.label}</button>
      )}
    </li>
  );
}

export function StartPage() {
  const { me, setup } = useSession();
  if (!setup) return <p className="muted">Проверяем, что уже настроено…</p>;
  const progress = setupProgress(setup);
  const admin = isAdmin(me.grants);
  const staffDone = DAILY_DEPTS.filter(d => setup.staff[d as keyof SetupStatus['staff']].total > 0).length;

  return (
    <div className="page page-narrow">
      <header className="page-head">
        <div>
          <div className="title-row"><h1>Первые шаги</h1><Help>
            <p>Что нужно, чтобы участки начали сдавать отчёты, а «Обзор» показывал цифры. Галочки ставятся сами, когда шаг сделан.</p>
            <p>Кнопка у каждого шага открывает нужную форму. Когда обязательные шаги сделаны, этот раздел исчезнет из меню.</p>
          </Help></div>
          <p className="muted">Сделано {progress.done} из {progress.total} обязательных шагов.</p>
        </div>
      </header>
      <div className="progress progress-large" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}
        aria-label="Настройка системы">
        <div className="progress-approved" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
      </div>
      {progress.complete && <Banner tone="ok">Система настроена. Сотрудники могут сдавать отчёты, руководитель — проверять их в «Проверке».</Banner>}

      <ol className="steps">
        <Step n={1} done={setup.directors.total > 0} title="Руководитель"
          action={admin ? { label: setup.directors.total ? 'Ещё руководитель' : 'Добавить руководителя', route: 'users', params: { new: 'director' } } : undefined}>
          Проверяет отчёты, видит все показатели, добавляет сотрудников. Сейчас: {people(setup.directors)}.
        </Step>
        <Step n={2} done={setup.finishedItems > 0} title="Готовая продукция"
          action={{ label: setup.finishedItems ? 'Добавить ещё' : 'Добавить продукцию', route: 'catalog', params: { new: 'finished' } }}>
          Что выпускает цех: название, упаковка, масса одной штуки. Сейчас позиций: {setup.finishedItems}.
        </Step>
        <Step n={3} done={setup.materials > 0} title="Сырьё и материалы"
          action={{ label: setup.materials ? 'Добавить ещё' : 'Добавить сырьё', route: 'catalog', params: { new: 'material' } }}>
          Что учитывает склад: мука, масло, упаковка. Сейчас позиций: {setup.materials}.
        </Step>
        <li className={`step${staffDone === DAILY_DEPTS.length ? ' step-done' : ''}`}>
          <span className="step-mark" aria-hidden="true">{staffDone === DAILY_DEPTS.length ? '✓' : 4}</span>
          <div className="step-body">
            <h3>Сотрудники участков</h3>
            <p className="muted small">На каждом участке нужен хотя бы один человек, который сдаёт ежедневный отчёт. Готово: {staffDone} из {DAILY_DEPTS.length}.</p>
            <ul className="step-depts">
              {DAILY_DEPTS.map(d => {
                const c = setup.staff[d as keyof SetupStatus['staff']];
                return (
                  <li key={d}>
                    <span><strong>{DEPT_LABEL[d]}</strong> <span className="muted small">— {people(c)}</span></span>
                    <button type="button" className={`btn btn-small${c.total ? '' : ' btn-primary'}`}
                      onClick={() => navigate('users', { new: 'staff', dept: d })}>+ Добавить</button>
                  </li>
                );
              })}
            </ul>
          </div>
        </li>
        <Step n={5} done={setup.planSet} title="План выпуска" action={{ label: setup.planSet ? 'Изменить' : 'Задать план', route: 'settings' }}>
          Сколько штук в день должен выпускать цех — с ним сравнивается выпуск на «Обзоре».
        </Step>
        <Step n={6} done={setup.openingSet} optional title="Начальный остаток денег" action={{ label: setup.openingSet ? 'Изменить' : 'Указать', route: 'settings' }}>
          Сколько денег было на начало первого дня учёта — тогда «Обзор» покажет остаток.
        </Step>
        <Step n={7} done={setup.accountants.total > 0} optional title="Бухгалтер"
          action={{ label: setup.accountants.total ? 'Ещё бухгалтер' : 'Добавить бухгалтера', route: 'users', params: { new: 'accountant' } }}>
          Заполняет месячный отчёт с расходами — тогда в «Бухгалтерии» появится прибыль. Сейчас: {people(setup.accountants)}.
        </Step>
        <Step n={8} done={setup.waitingForLink === 0} title="Все вошли в систему" action={setup.waitingForLink ? { label: 'Сотрудники', route: 'users' } : undefined}>
          {setup.waitingForLink
            ? `${setup.waitingForLink} чел. ещё не открыли ссылку. Если ссылка потерялась или истекла — откройте карточку сотрудника и создайте новую.`
            : 'Все добавленные сотрудники задали пароль.'}
        </Step>
        <Step n={9} done={setup.approvedReports > 0} title="Первый подтверждённый отчёт"
          action={!admin ? { label: 'Проверка', route: 'review' } : undefined}>
          {setup.approvedReports
            ? `Подтверждено отчётов: ${setup.approvedReports}. Цифры уже на «Обзоре».`
            : admin ? 'Отчёты сдают сотрудники, а подтверждает руководитель — после этого цифры появятся на «Обзоре».'
              : 'Когда сотрудник отправит отчёт, он появится в «Проверке». После подтверждения цифры попадут на «Обзор».'}
        </Step>
      </ol>
    </div>
  );
}
