import { DEPT_LABEL, can, deptsWith, isAdmin, isCompanyReviewer } from '../shared/depts';
import type { Me } from '../shared/types';
import type { Route } from './router';

export interface TourStep {
  id: string;
  title: string;
  description: string;
  target: string;
  route?: Route;
}

/** Tours describe only the screens already allowed by the current profile's grants. */
export function tourStepsFor(me: Me, availableRoutes: readonly Route[]): TourStep[] {
  const routes = new Set(availableRoutes);
  const manager = isAdmin(me.grants) || isCompanyReviewer(me.grants);
  const steps: TourStep[] = [{
    id: 'navigation', title: 'Ваше рабочее пространство',
    description: 'В меню собраны разделы, доступные вашей учётной записи. Пройдём по ним и покажем, где вводить данные, проверять отчёты и находить результаты.',
    target: '[data-guide="navigation"]',
  }];

  if (routes.has('report')) {
    const enters = deptsWith(me.grants, 'enter').filter(dept => dept !== 'accounting');
    const fields = enters.length === 1 ? {
      production: 'Укажите количество гофрокартонов и коробок в одном гофрокартоне. Общее количество коробок и вес нетто считаются автоматически по массе товарной коробки из справочника. Ниже укажите брак и расход сырья. Отметка об отсутствии выпуска находится под фотографиями.',
      warehouse: 'Для каждого материала укажите приход, выдачу в цех и, когда проводите пересчёт, фактический остаток. Система рассчитывает остаток и показывает расхождение с пересчётом.',
      sales: 'Внесите проданную продукцию, количество, сумму продажи и покупателя. Штуки и вес считаются по упаковке. Продажа и оплата учитываются в разных отчётах.',
      finance: 'Добавляйте поступления, выплаты и внутренние переводы отдельными строками. Укажите сумму и назначение, для поступления — плательщика. Переводы между своими счетами не входят во внешние потоки.',
    }[enters[0] as 'production' | 'warehouse' | 'sales' | 'finance'] :
      'Выберите свой участок и заполните его показатели. Количество, вес и денежные суммы имеют свои подписанные единицы. Если операций за день не было, подтвердите это отдельной отметкой.';
    const mayImport = can(me.grants, 'enter', 'sales') || can(me.grants, 'enter', 'finance');
    steps.push(
      { id: 'report-date', title: 'Рабочая дата', description: `Перед вводом проверьте дату отчёта${enters.length > 1 ? ' и выбранный участок' : ` — ${DEPT_LABEL[enters[0]] ?? 'ваш участок'}`}.${mayImport ? ' Продажи и финансы можно загрузить из Excel: сначала проверьте распознанные строки в окне импорта.' : ' За каждый день участок закрывает один отчёт.'}`, target: '[data-guide="report-date"]', route: 'report' },
      { id: 'report-status', title: 'Где сохранён черновик', description: 'Каждое изменение сначала сохраняется на этом устройстве, затем синхронизируется с сервером. Здесь видно состояние сохранения и статус отчёта. Без сети продолжайте ввод, а перед отправкой дождитесь связи.', target: '[data-guide="report-status"]', route: 'report' },
      { id: 'report-fields', title: 'Данные вашего участка', description: fields, target: '[data-guide="report-fields"]', route: 'report' },
      { id: 'report-documents', title: 'Подтверждающие документы', description: 'Прикрепите фотографию или скан документа. Изображение видно прямо в отчёте и открывается крупно по нажатию. Цифры отчёта нужно заполнить в полях выше.', target: '[data-guide="report-documents"]', route: 'report' },
      { id: 'report-submit', title: 'Передать на проверку', description: 'Когда данные готовы, отправьте отчёт. Руководитель подтвердит его или вернёт с причиной. Подтверждённые цифры появятся на графиках. Исправление принятого отчёта оформляется новой версией с причиной.', target: '[data-guide="report-submit"]', route: 'report' },
    );
  }

  if (routes.has('overview')) steps.push(
    { id: 'overview-period', title: 'Период обзора', description: 'Выберите даты или быстрый период. Карточки и графики показывают подтверждённые отчёты за этот промежуток. Прочерк означает, что данных пока недостаточно.', target: '[data-guide="overview-period"]', route: 'overview' },
    { id: 'overview-charts', title: 'Динамика по дням', description: 'Наведите указатель или нажмите на день, чтобы увидеть точные значения и исходный отчёт. Легенда включает и скрывает ряды, кнопка в углу разворачивает график.', target: '[data-guide="overview-charts"]', route: 'overview' },
    { id: 'overview-metrics', title: 'Главные показатели', description: can(me.grants, 'view', 'production')
      ? `Здесь собраны итоги и план выпуска. ${manager ? 'Задавайте план по товарам с датой начала действия.' : 'План по товарам задаёт руководитель.'} Непроверенные отчёты не попадают в факт, а дни без отчёта остаются пропусками.`
      : 'Показатели собраны по доступным вам участкам. Выручка из продаж и поступления денег из финансов учитываются отдельно. У неполных данных есть пояснение.',
      target: '[data-guide="overview-metrics"]', route: 'overview' },
  );

  if (routes.has('review')) steps.push({
    id: 'review', title: 'Отчёты ждут решения',
    description: 'Здесь собраны отправленные отчёты за любые даты. Откройте запись, проверьте цифры и документы, затем подтвердите или верните с причиной. Красный счётчик в меню показывает очередь.',
    target: '[data-guide="review-queue"]', route: 'review',
  });
  if (routes.has('tasks')) steps.push({
    id: 'tasks', title: 'Задания участкам',
    description: deptsWith(me.grants, 'review').length
      ? 'Создавайте задания с исполнителем, сроком и количеством продукции. После публикации сотрудники увидят их в своих отчётах. Выполнение по товарам считается по ежедневным отчётам участка.'
      : 'Здесь опубликованные задания вашего участка и сроки. Они также появляются в форме отчёта. Выполнение по товарам считается из ежедневных отчётов; отправить отчёт можно и без задания.',
    target: '[data-guide="tasks-list"]', route: 'tasks',
  });
  if (routes.has('registry')) steps.push({
    id: 'registry', title: 'Найти отчёт и его историю',
    description: 'Отберите записи по датам, участку и статусу. Откройте отчёт, чтобы посмотреть строки, фотографии и историю. При исправлении принятого отчёта прежняя версия сохраняется до нового подтверждения.',
    target: '[data-guide="registry-filters"]', route: 'registry',
  });
  if (routes.has('accounting')) steps.push({
    id: 'accounting', title: 'Бухгалтерия по месяцам',
    description: can(me.grants, 'enter', 'accounting')
      ? 'На вкладке «Отчёт за месяц» внесите начисления по статьям и отправьте их на проверку. Остальные вкладки показывают прибыль, движение денег и долги покупателей. Прибыль появляется после закрытия и подтверждения месяца.'
      : 'Переключайтесь между прибылью и убытками, движением денег и долгами. Прибыль рассчитывается за закрытый месяц по подтверждённым продажам и месячному отчёту бухгалтерии.',
    target: '[data-guide="accounting-tabs"]', route: 'accounting',
  });
  if (routes.has('catalog')) {
    steps.push({
      id: 'catalog', title: 'Общий справочник позиций',
      description: 'Готовая продукция и сырьё находятся в разных группах. Найдите позицию по названию. Упаковка задаёт число штук, а масса одной штуки нужна для расчёта веса.',
      target: '[data-guide="catalog-filters"]', route: 'catalog',
    });
    if (manager && !routes.has('overview')) steps.push({
      id: 'catalog-edit', title: 'Фасовка сохраняется в отчёте',
      description: 'Добавляйте позиции и изменяйте их параметры. Снимок названия и упаковки в уже внесённой строке сохраняется. Позицию, которая больше не используется, отправьте в архив.',
      target: '[data-guide="catalog-head"]', route: 'catalog',
    });
  }
  if (routes.has('users')) {
    steps.push({
      id: 'users', title: 'Кто вводит и проверяет данные',
      description: 'Назначьте каждому сотруднику роль и участок. Новому сотруднику можно выдать личную ссылку для первого входа — пароль он придумает сам. Просьбы о восстановлении доступа появляются здесь.',
      target: '[data-guide="users-head"]', route: 'users',
    });
    if (!routes.has('overview')) steps.push({
      id: 'users-list', title: 'Карточка сотрудника',
      description: 'В строке видны логин, роль и состояние входа. Кнопка с карандашом открывает карточку, где можно изменить данные и доступ. Отключение входа сохраняет историю отчётов сотрудника.',
      target: '[data-guide="users-list"]', route: 'users',
    });
  }
  if (routes.has('settings')) steps.push({
    id: 'settings', title: 'Настройки и начальный остаток',
    description: 'Настройте профиль и, если это разрешено вашей роли, начальный остаток денег на выбранную дату. От него строится остаток по подтверждённым финансовым отчётам. План выпуска задаётся на обзоре.',
    target: '[data-guide="settings-head"]', route: 'settings',
  });

  // Keep mixed/custom grants concise while always explaining how to replay the guide.
  return [...steps.slice(0, 12),
    { id: 'theme', title: 'Светлая и тёмная тема', description: 'Эта кнопка меняет оформление. Выбор запоминается в этом браузере, а интерфейс плавно переходит между темами.', target: '[data-guide="theme"]' },
    { id: 'guide-launch', title: 'Обучение всегда под рукой', description: 'Повторите этот показ кнопкой «Обучение» в верхней панели или пунктом «Знакомство с ARZU» в меню. Закрыть подсказки можно крестиком или клавишей Escape.', target: '[data-guide="guide-launch"]' },
  ];
}
