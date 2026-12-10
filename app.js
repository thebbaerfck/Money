/* =====================================================================
   Деньги — офлайн-трекер расходов (PWA, без зависимостей)
   Данные хранятся локально в localStorage этого устройства.
   ===================================================================== */
'use strict';

/* ---------------------------------------------------------------- утиль */
const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const APP_VERSION = 13;   // меняется вместе с кэшем в sw.js — видно в настройках
const uid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
/** убрать записи-двойники с одинаковым id (оставляем первую) */
const uniqById = (arr) => { const seen = new Set(); return arr.filter((x) => (seen.has(x.id) ? false : seen.add(x.id))); };
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const buzz = (ms = 8) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (_) {} };

/* ------------------------------------------------------------- валюты */
const CURRENCIES = [
  { code: 'USD', sym: '$',  after: false },
  { code: 'EUR', sym: '€',  after: false },
  { code: 'RUB', sym: '₽',  after: true  },
  { code: 'AMD', sym: '֏',  after: true  },
  { code: 'GEL', sym: '₾',  after: true  },
  { code: 'KZT', sym: '₸',  after: true  },
  { code: 'UAH', sym: '₴',  after: true  },
  { code: 'GBP', sym: '£',  after: false },
  { code: 'TRY', sym: '₺',  after: false },
  { code: 'AED', sym: 'AED', after: true },
];

/* ------------------------------------------------------- цвета/иконки */
const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red', 'teal'];
/* иконки для категорий (сами svg — в icons.js) */
const CAT_ICONS = ['shopping-cart','utensils','coffee','pizza','apple','beer','car-taxi-front','bus','car','fuel','plane','house',
  'party-popper','film','gamepad-2','music','shirt','scissors','sparkles','pill','heart-pulse','dumbbell','smartphone','laptop',
  'wifi','globe','tv','gift','credit-card','book-open','graduation-cap','dog','baby','wrench','receipt','banknote','coins','package'];

/* старые данные хранили эмодзи — переводим в иконки */
const EMOJI_TO_ICON = {
  '🍔':'utensils','🛒':'shopping-cart','🚕':'car-taxi-front','🏠':'house','🎉':'party-popper','👕':'shirt','💊':'pill',
  '📱':'smartphone','🎁':'gift','💳':'credit-card','✈':'plane','☕':'coffee','🍺':'beer','⛽':'fuel','🐶':'dog',
  '📚':'book-open','💇':'scissors','🏋':'dumbbell','🎮':'gamepad-2','🧴':'sparkles','🧾':'receipt','🚌':'bus','🚗':'car',
  '🍎':'apple','🍕':'pizza','🎬':'film','💻':'laptop','🔧':'wrench','🌐':'globe','💸':'banknote','🪙':'coins','📦':'package',
  '💡':'lightbulb','💧':'droplet','🔥':'flame','📺':'tv','🏦':'landmark','🎓':'graduation-cap','👶':'baby','🛡':'shield',
};
function toIcon(obj, fallback) {
  if (obj && ICONS[obj.icon]) return obj.icon;
  const e = obj && obj.emoji ? String(obj.emoji).replace(/\uFE0F/g, '') : '';
  return EMOJI_TO_ICON[e] || fallback;
}
/** svg-иконка; цвет берётся из currentColor */
function icon(name, size = 18) {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.package}</svg>`;
}

const DEFAULT_CATEGORIES = [
  { name: 'Продукты',     icon: 'shopping-cart', color: 'green'  },
  { name: 'Кафе и еда',   icon: 'utensils', color: 'orange' },
  { name: 'Транспорт',    icon: 'car-taxi-front', color: 'blue'   },
  { name: 'Жильё',        icon: 'house', color: 'brown'  },
  { name: 'Развлечения',  icon: 'party-popper', color: 'purple' },
  { name: 'Здоровье',     icon: 'pill', color: 'red'    },
  { name: 'Одежда',       icon: 'shirt', color: 'pink'   },
  { name: 'Связь',        icon: 'smartphone', color: 'teal'   },
  { name: 'Подписки',     icon: 'credit-card', color: 'yellow' },
  { name: 'Прочее',       icon: 'package', color: 'gray'   },
];

/* ---------------------------------------------------- способ оплаты */
const PAY = {
  card: { label: 'Карта',    icon: 'credit-card' },
  cash: { label: 'Наличные', icon: 'banknote' },
};
const payOf = (e) => (e.method && PAY[e.method]) || null;

/* --------------------------------------------------------- хранилище */
const LS_KEY = 'money.v1';

const defaultState = () => ({
  version: 2,
  categories: DEFAULT_CATEGORIES.map((c) => ({ id: uid(), ...c })),
  expenses: [],
  incomes: [],          // доходы: { id, amount, date, note, createdAt }
  savings: [],          // копилка: amount > 0 — отложил, < 0 — снял
  bills: [],            // обязательные платежи: { id, name, icon, amount, from: 'YYYY-MM', to: 'YYYY-MM'|null }
  billMonths: {},       // { 'YYYY-MM': { billId: { amount?, paid? } } }
  settings: {
    currency: 'USD',
    weekStart: 1,        // 1 = понедельник, 0 = воскресенье
    theme: 'system',     // system | light | dark
    budgetMonth: 0,      // в минорных единицах, 0 = выключено
    budgetWeek: 0,
  },
});

/* Что лежит в хранилище, по нашим сведениям. Если там окажется другое — значит, данные поменяла
   другая открытая копия приложения (вкладка Safari, иконка на экране), и наша копия в памяти устарела. */
let lastRaw = null;
let state = load();

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    lastRaw = raw;
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const base = defaultState();
    const st = {
      version: 2,
      categories: Array.isArray(parsed.categories) && parsed.categories.length ? parsed.categories : base.categories,
      expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
      settings: Object.assign({}, base.settings, parsed.settings || {}),
    };
    const cleanEntries = (arr, allowNeg) => (Array.isArray(arr) ? arr : [])
      .filter((e) => e && e.id && Number.isFinite(e.amount) && (allowNeg ? e.amount !== 0 : e.amount > 0) && /^\d{4}-\d{2}-\d{2}$/.test(e.date || ''))
      .map((e) => ({ id: e.id, amount: Math.round(e.amount), note: e.note ? String(e.note).slice(0, 200) : '', date: e.date, createdAt: e.createdAt || Date.now(),
        ...(e.initial && e.amount > 0 ? { initial: true } : {}) }));
    st.incomes = uniqById(cleanEntries(parsed.incomes, false));
    st.savings = uniqById(cleanEntries(parsed.savings, true));
    st.bills = uniqById((Array.isArray(parsed.bills) ? parsed.bills : [])
      .filter((b) => b && b.id && b.name && Number.isFinite(b.amount)))
      .map((b) => ({ id: b.id, name: String(b.name).slice(0, 40), icon: toIcon(b, 'receipt'), amount: Math.max(0, Math.round(b.amount)),
        from: /^\d{4}-\d{2}$/.test(b.from || '') ? b.from : '2000-01', to: /^\d{4}-\d{2}$/.test(b.to || '') ? b.to : null }));
    st.billMonths = parsed.billMonths && typeof parsed.billMonths === 'object' ? parsed.billMonths : {};
    // подчистка мусора
    st.categories = uniqById(st.categories
      .filter((c) => c && c.id && c.name))
      .map((c) => ({ id: c.id, name: String(c.name), icon: toIcon(c, 'package'), color: COLORS.includes(c.color) ? c.color : 'gray' }));
    st.expenses = uniqById(st.expenses
      .filter((e) => e && e.id && Number.isFinite(e.amount) && /^\d{4}-\d{2}-\d{2}$/.test(e.date || '')))
      .map((e) => ({
        id: e.id,
        amount: Math.round(e.amount),
        categoryId: e.categoryId,
        note: e.note ? String(e.note).slice(0, 200) : '',
        date: e.date,
        createdAt: e.createdAt || Date.now(),
        method: PAY[e.method] ? e.method : null,   // старые траты — без способа оплаты
      }));
    return st;
  } catch (err) {
    console.warn('Не удалось прочитать данные, стартуем с чистого листа', err);
    return defaultState();
  }
}

/** пишем сразу, без задержки: телефон может усыпить приложение в любой момент */
function save() {
  try {
    const raw = JSON.stringify(state);
    localStorage.setItem(LS_KEY, raw);
    lastRaw = raw;
  } catch (err) { toast('Не удалось сохранить: закончилось место'); }
}

/** Подхватить данные, если их поменяла другая копия приложения. Без этого устаревшая копия
    при следующем сохранении затирала чужие изменения своими старыми данными. */
function refreshState() {
  let raw;
  try { raw = localStorage.getItem(LS_KEY); } catch (_) { return false; }
  if (raw === null || raw === lastRaw) return false;
  state = load();
  return true;
}
function syncFromStorage() {
  if (!refreshState()) return false;
  if (!$('#sheetRoot').hidden) closeSheet();   // открытая форма показывала старые данные
  render();
  return true;
}
/** Изменить данные надёжно: взять самую свежую версию из хранилища, применить правку, сразу записать.
    Правки ищут запись по id в свежих данных, а не держат ссылку на объект, — так устаревшая копия
    в памяти не может ни затереть чужое, ни задвоить запись. */
function commit(mutate) {
  refreshState();
  const res = mutate(state);
  save();
  return res;
}

/* --------------------------------------------------------- формат сумм */
function cur() {
  return CURRENCIES.find((c) => c.code === state.settings.currency) || CURRENCIES[0];
}
/** minor units -> «$1 234,50» (копейки скрываются, если их нет) */
function money(minor, opts = {}) {
  const c = cur();
  const neg = minor < 0;
  const abs = Math.abs(Math.round(minor));
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  const showCents = opts.cents === true || (opts.cents !== false && cents !== 0);
  let s = whole.toLocaleString('ru-RU');
  if (showCents) s += ',' + String(cents).padStart(2, '0');
  s = c.after ? s + ' ' + c.sym : c.sym + s;
  return (neg ? '−' : '') + s;
}
/** «12.5» -> 1250 */
function parseAmount(str) {
  const n = parseFloat(String(str).replace(',', '.'));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/* ------------------------------------------------------------- даты */
const MONTHS_NOM = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const MONTHS_GEN = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const WDAY = ['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];
const WDAY_SHORT = ['вс','пн','вт','ср','чт','пт','сб'];

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const sameDay = (a, b) => iso(a) === iso(b);

function startOfWeek(d) {
  const ws = state.settings.weekStart;
  const day = d.getDay();
  const diff = (day - ws + 7) % 7;
  return addDays(startOfDay(d), -diff);
}

/** Диапазон периода. offset: 0 — текущий, -1 — предыдущий и т.д. */
function periodRange(kind, offset) {
  const now = new Date();
  if (kind === 'all') return { kind, from: null, to: null, label: 'Всё время', days: null };
  if (kind === 'day') {
    const from = addDays(startOfDay(now), offset);
    return { kind, from, to: addDays(from, 1), label: humanDay(from), days: 1 };
  }
  if (kind === 'week') {
    const from = addDays(startOfWeek(now), offset * 7);
    const to = addDays(from, 7);
    const last = addDays(to, -1);
    const l = from.getMonth() === last.getMonth()
      ? `${from.getDate()}–${last.getDate()} ${MONTHS_GEN[last.getMonth()]}`
      : `${from.getDate()} ${MONTHS_GEN[from.getMonth()]} – ${last.getDate()} ${MONTHS_GEN[last.getMonth()]}`;
    const extra = from.getFullYear() !== now.getFullYear() ? ` ${from.getFullYear()}` : '';
    return { kind, from, to, label: l + extra, days: 7 };
  }
  const from = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
  const extra = from.getFullYear() !== now.getFullYear() ? ` ${from.getFullYear()}` : '';
  return { kind, from, to, label: MONTHS_NOM[from.getMonth()] + extra, days: Math.round((to - from) / 86400000) };
}

/** «Запись создана вчера в 23:14» — когда запись внесли в приложение (это не её дата) */
function createdLine(ts) {
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `Запись создана ${humanDay(startOfDay(d)).toLowerCase()} в ${hm}.`;
}

/** Поле-календарь. На iPhone событие change от календаря может прийти уже после нажатия
    «Добавить» — и запись уходила со старой датой (сегодняшней), а не с выбранной.
    Поэтому дату ловим по input, change и blur, а перед сохранением читаем поле ещё раз. */
function bindDateInput(input, draft, repaint) {
  const read = () => {
    const v = input.value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v !== draft.date) { draft.date = v; repaint(); }
  };
  ['input', 'change', 'blur'].forEach((ev) => input.addEventListener(ev, read));
  return read;
}

function humanDay(d) {
  const today = startOfDay(new Date());
  if (sameDay(d, today)) return 'Сегодня';
  if (sameDay(d, addDays(today, -1))) return 'Вчера';
  if (sameDay(d, addDays(today, 1))) return 'Завтра';
  const y = d.getFullYear() !== today.getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}${y}, ${WDAY_SHORT[d.getDay()]}`;
}

/* ---------------------------------------------------------- выборки */
const catById = (id) => state.categories.find((c) => c.id === id) || null;

function inRange(e, range) {
  if (!range.from) return true;
  const d = fromIso(e.date);
  return d >= range.from && d < range.to;
}
function expensesIn(range) {
  return state.expenses
    .filter((e) => inRange(e, range))
    .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : (a.date < b.date ? 1 : -1)));
}
const sum = (list) => list.reduce((acc, e) => acc + e.amount, 0);

function prevRange(range) {
  if (!range.from) return null;
  if (range.kind === 'day') return { kind: 'day', from: addDays(range.from, -1), to: range.from, days: 1 };
  if (range.kind === 'week') return { kind: 'week', from: addDays(range.from, -7), to: range.from, days: 7 };
  const from = new Date(range.from.getFullYear(), range.from.getMonth() - 1, 1);
  return { kind: 'month', from, to: range.from, days: Math.round((range.from - from) / 86400000) };
}

/* ==================================================================== */
/*                            СОСТОЯНИЕ UI                              */
/* ==================================================================== */
const ui = {
  view: 'list',            // list | budget | report | cats
  bOffset: 0,              // сдвиг месяца на экране «Бюджет»
  olderSavings: false,     // раскрыты ли записи копилки за прошлые месяцы
  period: 'month',         // week | month | all
  offset: 0,               // сдвиг периода назад
};

function currentRange() { return periodRange(ui.period, ui.offset); }

/* ==================================================================== */
/*                              РЕНДЕР                                  */
/* ==================================================================== */
function render() {
  applyTheme();
  $$('.segmented__btn', $('#periodSeg')).forEach((b) =>
    b.classList.toggle('is-active', b.dataset.period === ui.period));
  $$('.tabbar__btn').forEach((b) => b.classList.toggle('is-active', b.dataset.view === ui.view));
  $('#view-list').hidden   = ui.view !== 'list';
  $('#view-report').hidden = ui.view !== 'report';
  $('#view-budget').hidden = ui.view !== 'budget';
  $('#periodSeg').hidden   = ui.view === 'budget';
  $('#budgetHead').hidden  = ui.view !== 'budget';
  $('#view-cats').hidden   = ui.view !== 'cats';

  const range = currentRange();
  const list = expensesIn(range);
  const total = sum(list);

  renderHero(range, list, total);
  if (ui.view === 'list')   renderList(range, list, total);
  if (ui.view === 'report') renderReport(range, list, total);
  if (ui.view === 'cats')   renderCats(range);
  if (ui.view === 'budget') renderBudget();
}

function renderHero(range, list, total) {
  const isAll = range.kind === 'all';
  const nav = !isAll;

  ['#periodLabel', '#periodLabel2'].forEach((s) => { $(s).textContent = range.label; });
  ['#periodTotal', '#periodTotal2'].forEach((s) => { $(s).textContent = money(total, { cents: false }); });
  ['#prevPeriod', '#prevPeriod2'].forEach((s) => { $(s).disabled = !nav; });
  ['#nextPeriod', '#nextPeriod2'].forEach((s) => { $(s).disabled = !nav || ui.offset >= 0; });

  // подпись: количество, в день, сравнение с прошлым периодом
  const parts = [];
  parts.push(`<span><b>${list.length}</b> ${plural(list.length, 'трата', 'траты', 'трат')}</span>`);
  if (!isAll && range.kind !== 'day' && total > 0) {
    const elapsed = daysElapsed(range);
    parts.push(`<span><b>${money(Math.round(total / Math.max(1, elapsed)), { cents: false })}</b> в день</span>`);
  }
  const pr = prevRange(range);
  if (pr) {
    const prevTotal = sum(expensesIn(pr));
    if (prevTotal > 0 && total > 0) {
      const diff = Math.round(((total - prevTotal) / prevTotal) * 100);
      if (diff !== 0) {
        const cls = diff > 0 ? 'delta--up' : 'delta--down';
        // на прошлых днях «вчера» звучало бы про сегодняшнее вчера — уточняем формулировку
        const to = range.kind !== 'day' ? 'к прошлому' : (ui.offset === 0 ? 'ко вчера' : 'к пред. дню');
        parts.push(`<span class="delta ${cls}">${diff > 0 ? '↑' : '↓'} ${Math.abs(diff)}% ${to}</span>`);
      } else {
        const same = range.kind !== 'day' ? 'в прошлом периоде' : (ui.offset === 0 ? 'вчера' : 'в предыдущий день');
        parts.push(`<span>как ${same}</span>`);
      }
    }
  }
  const bm = byMethod(list);
  if (bm.card && bm.cash) {
    parts.push(`<span class="ic-txt">${icon('credit-card', 14)} <b>${money(bm.card, { cents: false })}</b></span><span class="ic-txt">${icon('banknote', 14)} <b>${money(bm.cash, { cents: false })}</b></span>`);
  }
  const metaHtml = parts.join('');
  $('#heroMeta').innerHTML = metaHtml;
  $('#heroMeta2').innerHTML = metaHtml;

  // бюджет
  const box = $('#budgetBox');
  const limit = range.kind === 'month' ? state.settings.budgetMonth
              : range.kind === 'week'  ? state.settings.budgetWeek : 0;
  if (limit > 0) {
    box.hidden = false;
    const pct = clamp(Math.round((total / limit) * 100), 0, 100);
    const fill = $('#budgetFill');
    fill.style.width = pct + '%';
    fill.classList.toggle('over', total > limit);
    const left = limit - total;
    $('#budgetTxt').textContent = left >= 0
      ? `Осталось ${money(left, { cents: false })} из ${money(limit, { cents: false })}`
      : `Перерасход ${money(-left, { cents: false })} — лимит ${money(limit, { cents: false })}`;
  } else box.hidden = true;
}

function daysElapsed(range) {
  if (!range.from) {
    if (!state.expenses.length) return 1;
    const min = state.expenses.reduce((m, e) => (e.date < m ? e.date : m), state.expenses[0].date);
    return clamp(Math.round((startOfDay(new Date()) - fromIso(min)) / 86400000) + 1, 1, 99999);
  }
  const now = startOfDay(new Date());
  if (now >= range.to) return range.days;
  if (now < range.from) return 1;
  return Math.round((now - range.from) / 86400000) + 1;
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/* --------------------------------------------------------- список */
function renderList(range, list) {
  const body = $('#listBody');
  if (!list.length) {
    body.innerHTML = !state.expenses.length
      ? emptyBlock('receipt', 'Пока пусто', 'Жми плюс и запиши первую трату. Заносить лучше сразу, а не вечером по памяти.')
      : range.kind === 'day'
        ? emptyBlock('calendar', 'За этот день ничего', 'Либо день был бесплатный, либо трата ещё не записана. Стрелками можно уйти на день назад.')
        : emptyBlock('calendar', 'За этот период пусто', 'Полистай стрелками назад или переключи период сверху.');
    return;
  }
  const groups = new Map();
  list.forEach((e) => {
    if (!groups.has(e.date)) groups.set(e.date, []);
    groups.get(e.date).push(e);
  });

  let html = '';
  for (const [date, items] of groups) {
    html += `<section class="daygroup">
      <div class="daygroup__head"><span>${esc(humanDay(fromIso(date)))}</span><b>${money(sum(items))}</b></div>`;
    items.forEach((e) => {
      const c = catById(e.categoryId);
      const color = c ? c.color : 'gray';
      html += `<button class="row" data-edit="${e.id}">
        <span class="row__ico" style="background:var(--c-${color}-b);color:var(--c-${color}-f)">${icon(c ? c.icon : 'package')}</span>
        <span class="row__main">
          <span class="row__title">${esc(e.note || (c ? c.name : 'Без категории'))}</span>
          ${rowSub(e, c)}
        </span>
        <span class="row__amt">${money(e.amount)}</span>
      </button>`;
    });
    html += '</section>';
  }
  body.innerHTML = html;
}

function rowSub(e, c) {
  const pm = payOf(e);
  const parts = [];
  if (e.note && c) parts.push(esc(c.name));
  if (pm) parts.push(`<span class="ic-txt">${icon(pm.icon, 13)} ${pm.label}</span>`);
  return parts.length ? `<span class="row__sub">${parts.join(' · ')}</span>` : '';
}

/** суммы по способу оплаты */
function byMethod(list) {
  const t = { card: 0, cash: 0, none: 0 };
  list.forEach((e) => { t[PAY[e.method] ? e.method : 'none'] += e.amount; });
  return t;
}

const emptyBlock = (ico, title, text) =>
  `<div class="empty"><div class="empty__ico">${icon(ico, 34)}</div><div class="empty__title">${esc(title)}</div><div class="empty__text">${esc(text)}</div></div>`;

/* ---------------------------------------------------------- отчёт */
function byCategory(list) {
  const map = new Map();
  list.forEach((e) => {
    const key = e.categoryId || 'none';
    map.set(key, (map.get(key) || 0) + e.amount);
  });
  return Array.from(map.entries())
    .map(([id, total]) => ({ cat: catById(id), total, count: list.filter((e) => (e.categoryId || 'none') === id).length }))
    .sort((a, b) => b.total - a.total);
}

function renderReport(range, list, total) {
  const body = $('#reportBody');
  if (!list.length) {
    body.innerHTML = emptyBlock('chart-pie', 'Считать нечего', 'Добавь хотя бы одну трату — здесь появится разбивка по категориям.');
    return;
  }
  const rows = byCategory(list);
  const elapsed = daysElapsed(range);
  const maxDay = topDay(list);
  const avgCheck = Math.round(total / list.length);

  let html = '';

  // Кольцевая диаграмма
  html += `<div class="donut-wrap">${donutSvg(rows, total)}
    <div class="donut-mid"><b>${money(total, { cents: false })}</b><span>${rows.length} ${plural(rows.length, 'категория', 'категории', 'категорий')}</span></div>
  </div>`;

  // Плитки
  html += `<div class="stats">
    <div class="stat"><div class="stat__k">Средний чек</div><div class="stat__v">${money(avgCheck, { cents: false })}</div></div>
    ${range.kind === 'day' ? '' : `<div class="stat"><div class="stat__k">В день</div><div class="stat__v">${money(Math.round(total / Math.max(1, elapsed)), { cents: false })}</div></div>`}
    <div class="stat"><div class="stat__k">Всего трат</div><div class="stat__v">${list.length}</div></div>
    ${range.kind === 'day' ? '' : `<div class="stat"><div class="stat__k">Самый дорогой день</div><div class="stat__v">${maxDay ? money(maxDay.total, { cents: false }) : '—'}</div>${maxDay ? `<div class="stat__k">${esc(humanDay(fromIso(maxDay.date)))}</div>` : ''}</div>`}
  </div>`;

  // Полосы по категориям
  html += '<div class="section"><div class="section__title">По категориям</div></div><div class="card">';
  rows.forEach((r) => {
    const color = r.cat ? r.cat.color : 'gray';
    const pct = Math.round((r.total / total) * 100);
    html += `<button class="bar" data-cat-detail="${r.cat ? r.cat.id : 'none'}">
      <span class="bar__top">
        <span class="bar__dot" style="background:var(--c-${color}-b);color:var(--c-${color}-f)">${icon(r.cat ? r.cat.icon : 'package', 15)}</span>
        <span class="bar__name">${esc(r.cat ? r.cat.name : 'Без категории')}</span>
        <span class="bar__val">${money(r.total, { cents: false })}</span>
      </span>
      <span class="bar__track"><span class="bar__fill" style="width:${Math.max(2, pct)}%;background:var(--c-${color}-f)"></span></span>
      <span class="bar__sub"><span>${pct}%</span><span>${r.count} ${plural(r.count, 'трата', 'траты', 'трат')}</span></span>
    </button>`;
  });
  html += '</div>';

  // Нал / карта
  const bmr = byMethod(list);
  if (bmr.card || bmr.cash) {
    html += '<div class="section"><div class="section__title">Способ оплаты</div></div><div class="card">';
    [['card', bmr.card], ['cash', bmr.cash], ['none', bmr.none]].filter(([, v]) => v > 0).forEach(([k, v]) => {
      const pm = PAY[k];
      const pct = Math.round((v / total) * 100);
      const cnt = list.filter((e) => (PAY[e.method] ? e.method : 'none') === k).length;
      const color = k === 'cash' ? 'green' : k === 'card' ? 'blue' : 'gray';
      html += `<div class="bar">
        <span class="bar__top">
          <span class="bar__dot" style="background:var(--c-${color}-b);color:var(--c-${color}-f)">${icon(pm ? pm.icon : 'circle-help', 15)}</span>
          <span class="bar__name">${pm ? pm.label : 'Не указано'}</span>
          <span class="bar__val">${money(v, { cents: false })}</span>
        </span>
        <span class="bar__track"><span class="bar__fill" style="width:${Math.max(2, pct)}%;background:var(--c-${color}-f)"></span></span>
        <span class="bar__sub"><span>${pct}%</span><span>${cnt} ${plural(cnt, 'трата', 'траты', 'трат')}</span></span>
      </div>`;
    });
    html += '</div>';
  }

  // Топ трат
  const top = list.slice().sort((a, b) => b.amount - a.amount).slice(0, 5);
  html += '<div class="section"><div class="section__title">Самые крупные</div></div><div class="card">';
  top.forEach((e) => {
    const c = catById(e.categoryId);
    const color = c ? c.color : 'gray';
    html += `<button class="row" data-edit="${e.id}">
      <span class="row__ico" style="background:var(--c-${color}-b);color:var(--c-${color}-f)">${icon(c ? c.icon : 'package')}</span>
      <span class="row__main">
        <span class="row__title">${esc(e.note || (c ? c.name : 'Без категории'))}</span>
        <span class="row__sub">${esc(humanDay(fromIso(e.date)))}${c && e.note ? ' · ' + esc(c.name) : ''}</span>
      </span>
      <span class="row__amt">${money(e.amount)}</span>
    </button>`;
  });
  html += '</div><div class="hint">Нажми на категорию, чтобы посмотреть все траты внутри неё.</div>';
  body.innerHTML = html;
}

function topDay(list) {
  const map = new Map();
  list.forEach((e) => map.set(e.date, (map.get(e.date) || 0) + e.amount));
  let best = null;
  for (const [date, total] of map) if (!best || total > best.total) best = { date, total };
  return best;
}

function donutSvg(rows, total) {
  const R = 62, S = 26, C = 2 * Math.PI * R, size = (R + S / 2) * 2 + 8;
  let acc = 0, seg = '';
  rows.forEach((r) => {
    const frac = r.total / total;
    const len = Math.max(0, C * frac - 3);
    const color = r.cat ? r.cat.color : 'gray';
    seg += `<circle cx="${size / 2}" cy="${size / 2}" r="${R}" fill="none"
      stroke="var(--c-${color}-f)" stroke-width="${S}" stroke-linecap="butt"
      stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-acc * C + 0.0001}"
      transform="rotate(-90 ${size / 2} ${size / 2})"></circle>`;
    acc += frac;
  });
  return `<svg class="donut" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${R}" fill="none" stroke="var(--surface-2)" stroke-width="${S}"></circle>${seg}</svg>`;
}

/* ------------------------------------------------------ категории */
function renderCats(range) {
  const list = expensesIn(range);
  const total = sum(list);
  const rows = byCategory(list);
  const totalsById = new Map(rows.map((r) => [r.cat ? r.cat.id : 'none', r.total]));

  let html = `<div class="section"><div class="section__title">Категории · ${esc(range.label)}</div></div><div class="card">`;
  const ordered = state.categories.slice().sort((a, b) => (totalsById.get(b.id) || 0) - (totalsById.get(a.id) || 0));
  ordered.forEach((c) => {
    const t = totalsById.get(c.id) || 0;
    const pct = total > 0 ? Math.round((t / total) * 100) : 0;
    html += `<button class="catrow" data-cat-edit="${c.id}">
      <span class="catrow__ico" style="background:var(--c-${c.color}-b);color:var(--c-${c.color}-f)">${icon(c.icon, 19)}</span>
      <span class="catrow__name">${esc(c.name)}</span>
      <span class="catrow__sum">${t ? money(t, { cents: false }) + ' · ' + pct + '%' : '—'}</span>
      <span class="catrow__chev"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
    </button>`;
  });
  html += `</div>
  <div class="btnrow" style="padding-top:8px"><button class="btn btn--ghost" id="addCatBtn">+ Новая категория</button></div>
  <div class="hint">Категорию можно переименовать, поменять ей иконку и цвет. При удалении траты не пропадут — они переедут в «Прочее».</div>`;
  $('#catsBody').innerHTML = html;
}

/* ==================================================================== */
/*                              ШТОРКА                                  */
/* ==================================================================== */
function openSheet(html, onMount, footerHtml) {
  const root = $('#sheetRoot');
  const sheet = $('#sheet');
  const foot = $('#sheetFoot');
  clearTimeout(closeTimer);              // не дать прошлому закрытию стереть новую шторку
  root.classList.remove('is-closing');
  sheet.classList.remove('is-closing');
  sheet.style.transform = '';
  $('#sheetBody').innerHTML = html;
  foot.innerHTML = footerHtml || '';
  foot.hidden = !footerHtml;
  root.hidden = false;
  $('#sheetBody').scrollTop = 0;   // только после показа: у скрытого элемента прокрутку не сбросить
  document.body.style.overflow = 'hidden';
  if (onMount) onMount($('#sheet'));   // корень = вся шторка, вместе с подвалом
}

let closeTimer = null;
function closeSheet() {
  const root = $('#sheetRoot');
  if (root.hidden || root.classList.contains('is-closing')) return;
  const sheet = $('#sheet');
  root.classList.add('is-closing');      // шторка ещё ловит тапы, пока уезжает, но кнопки в ней уже выключены
  $$('#sheetFoot button, #sheetBody button').forEach((b) => { b.disabled = true; });
  sheet.classList.add('is-closing');
  closeTimer = setTimeout(() => {
    root.classList.remove('is-closing');
    root.hidden = true;
    $('#sheetBody').innerHTML = '';
    $('#sheetFoot').innerHTML = '';
    $('#sheetFoot').hidden = true;
    sheet.classList.remove('is-closing');
    sheet.style.transform = '';
    document.body.style.overflow = '';
  }, 180);
}

// свайп вниз по «ручке»
(function dragSheet() {
  const grip = $('#sheetGrip');
  const sheet = $('#sheet');
  let y0 = null;
  grip.addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; }, { passive: true });
  grip.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    const dy = Math.max(0, e.touches[0].clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  grip.addEventListener('touchend', (e) => {
    if (y0 === null) return;
    const dy = Math.max(0, (e.changedTouches[0].clientY - y0));
    sheet.style.transform = '';
    y0 = null;
    if (dy > 90) closeSheet();
  });
})();

/* ==================================================================== */
/*                        ДОБАВЛЕНИЕ / ПРАВКА                           */
/* ==================================================================== */
function expenseSheet(existing) {
  const isEdit = !!existing;
  const draft = {
    amountStr: isEdit ? (existing.amount / 100).toFixed(2).replace(/\.?0+$/, '') || '0' : '',
    categoryId: isEdit ? existing.categoryId : (lastUsedCategory() || (state.categories[0] && state.categories[0].id)),
    method: isEdit ? (existing.method || null) : lastUsedMethod(),
    note: isEdit ? existing.note : '',
    date: isEdit ? existing.date : iso(new Date()),
  };

  const html = `
    <div class="sheet__title">
      <span>${isEdit ? 'Правка траты' : 'Новая трата'}</span>
      <button type="button" data-close>Закрыть</button>
    </div>
    <div class="amount is-zero" id="amtView">0</div>
    <div class="keypad" id="keypad">
      ${[1,2,3,4,5,6,7,8,9].map((n) => `<button class="key" data-k="${n}">${n}</button>`).join('')}
      <button class="key key--fn" data-k=",">,</button>
      <button class="key" data-k="0">0</button>
      <button class="key key--fn" data-k="del" aria-label="Стереть">⌫</button>
    </div>
    <div class="field">
      <div class="field__lbl">Категория</div>
      <div class="chips chips--scroll" id="catChips"></div>
    </div>
    <div class="field">
      <div class="field__lbl">Оплата</div>
      <div class="seg2" id="paySeg">${Object.entries(PAY).map(([k, v]) =>
        `<button type="button" class="ic-txt" data-pay="${k}">${icon(v.icon, 16)} ${v.label}</button>`).join('')}</div>
    </div>
    <div class="field">
      <div class="field__lbl">Когда</div>
      <div class="chips chips--scroll" id="dateChips">
        <button class="chip" data-d="0">Сегодня</button>
        <button class="chip" data-d="-1">Вчера</button>
        <button class="chip" data-d="-2">Позавчера</button>
        <input class="input" type="date" id="dateInput" style="width:auto;padding:8px 10px;font-size:14.5px">
      </div>
    </div>
    <div class="field">
      <div class="field__lbl">Заметка <span style="text-transform:none;font-weight:400">— необязательно</span></div>
      <input class="input" id="noteInput" placeholder="Например: такси до аэропорта" maxlength="120" autocomplete="off">
    </div>
    ${isEdit ? `<div class="sheet-actions"><button class="btn btn--danger" id="delBtn">Удалить трату</button></div>
      <div class="hint">${createdLine(existing.createdAt)}</div>` : ''}`;

  const footer = `<button class="btn" id="saveBtn">${isEdit ? 'Сохранить' : 'Добавить трату'}</button>`;

  openSheet(html, (body) => {
    const amtView = $('#amtView', body);
    const noteInput = $('#noteInput', body);
    const dateInput = $('#dateInput', body);

    function paintAmount() {
      const c = cur();
      const shown = draft.amountStr === '' ? '0' : draft.amountStr.replace('.', ',');
      amtView.classList.toggle('is-zero', draft.amountStr === '' || parseAmount(draft.amountStr) === 0);
      amtView.innerHTML = c.after ? `${esc(shown)} <small>${c.sym}</small>` : `<small>${c.sym}</small>${esc(shown)}`;
    }
    function paintCats() {
      $('#catChips', body).innerHTML = state.categories.map((c) => `
        <button class="chip chip--cat${c.id === draft.categoryId ? ' is-on' : ''}" data-cat="${c.id}"
          style="background:var(--c-${c.color}-b);color:var(--c-${c.color}-f)">${icon(c.icon, 15)} ${esc(c.name)}</button>`).join('')
        + '<button class="chip" data-new-cat>＋ Категория</button>';
    }
    function paintPay() {
      $$('#paySeg [data-pay]', body).forEach((b) => b.classList.toggle('is-on', b.dataset.pay === draft.method));
    }
    function paintDate() {
      const today = startOfDay(new Date());
      $$('#dateChips .chip', body).forEach((ch) => {
        const d = iso(addDays(today, Number(ch.dataset.d)));
        ch.classList.toggle('is-on', d === draft.date);
      });
      dateInput.value = draft.date;
    }

    paintAmount(); paintCats(); paintDate(); paintPay();
    $('#paySeg', body).addEventListener('click', (e) => {
      const b = e.target.closest('[data-pay]'); if (!b) return;
      draft.method = b.dataset.pay; buzz(6); paintPay();
    });
    noteInput.value = draft.note || '';

    $('#keypad', body).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-k]');
      if (!btn) return;
      const k = btn.dataset.k;
      buzz(6);
      if (k === 'del') draft.amountStr = draft.amountStr.slice(0, -1);
      else if (k === ',') { if (!draft.amountStr.includes('.')) draft.amountStr = (draft.amountStr || '0') + '.'; }
      else {
        const [, dec] = draft.amountStr.split('.');
        if (dec && dec.length >= 2) return;
        if (draft.amountStr.replace('.', '').length >= 9) return;
        draft.amountStr = draft.amountStr === '0' ? k : draft.amountStr + k;
      }
      paintAmount();
    });

    $('#catChips', body).addEventListener('click', (e) => {
      if (e.target.closest('[data-new-cat]')) {
        const keep = { ...draft, note: noteInput.value };
        categorySheet(null, (newId) => { keep.categoryId = newId; expenseSheetWith(existing, keep); });
        return;
      }
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      draft.categoryId = b.dataset.cat;
      buzz(6); paintCats();
    });

    $('#dateChips', body).addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      draft.date = iso(addDays(startOfDay(new Date()), Number(b.dataset.d)));
      paintDate();
    });
    const readDate = bindDateInput(dateInput, draft, paintDate);

    $('#saveBtn', body).addEventListener('click', () => {
      readDate();
      const amount = parseAmount(draft.amountStr);
      if (amount <= 0) { amtView.animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(0)' }],
        { duration: 220 }); buzz(30); return; }
      const note = noteInput.value.trim();
      const fields = { amount, categoryId: draft.categoryId, note, date: draft.date, method: draft.method };
      commit((st) => {
        const target = isEdit && st.expenses.find((x) => x.id === existing.id);
        if (target) Object.assign(target, fields);
        else st.expenses.push({ id: isEdit ? existing.id : uid(), ...fields, createdAt: isEdit ? existing.createdAt : Date.now() });
      });
      if (!isEdit) jumpToDate(draft.date);
      buzz(14); closeSheet(); render();
      toast(isEdit ? 'Сохранено' : `Записано ${money(amount)}`);
    });

    const del = $('#delBtn', body);
    if (del) del.addEventListener('click', () => { deleteExpense(existing.id); closeSheet(); });

    noteInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#saveBtn', body).click(); } });
    noteInput.addEventListener('focus', () => {
      setTimeout(() => noteInput.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
    });
  }, footer);
}

/** повторное открытие с сохранённым черновиком (после создания категории на лету) */
function expenseSheetWith(existing, keep) {
  expenseSheet(existing);
  const body = $('#sheetBody');
  const amtView = $('#amtView', body);
  const noteInput = $('#noteInput', body);
  if (!amtView) return;
  // восстановить черновик через синтетические действия
  setTimeout(() => {
    const cat = $(`[data-cat="${keep.categoryId}"]`, body);
    if (cat) cat.click();
    const pay = $(`[data-pay="${keep.method}"]`, body);
    if (pay) pay.click();
    noteInput.value = keep.note || '';
    const di = $('#dateInput', body);
    di.value = keep.date; di.dispatchEvent(new Event('change'));
    String(keep.amountStr || '').split('').forEach((ch) => {
      const k = ch === '.' ? ',' : ch;
      const btn = $(`#keypad [data-k="${k}"]`, body);
      if (btn) btn.click();
    });
  }, 0);
}

function lastUsedMethod() {
  const last = state.expenses.filter((e) => PAY[e.method]).sort((a, b) => b.createdAt - a.createdAt)[0];
  return last ? last.method : 'card';
}

function lastUsedCategory() {
  const last = state.expenses.slice().sort((a, b) => b.createdAt - a.createdAt)[0];
  return last && catById(last.categoryId) ? last.categoryId : null;
}

/** если трата вне текущего периода — перепрыгнуть туда, чтобы её было видно */
function jumpToDate(dateStr) {
  const r = currentRange();
  if (!r.from) return;
  const d = fromIso(dateStr);
  if (d >= r.from && d < r.to) return;
  const now = new Date();
  if (ui.period === 'day') {
    ui.offset = Math.round((startOfDay(d) - startOfDay(now)) / 86400000);
  } else if (ui.period === 'week') {
    ui.offset = Math.round((startOfWeek(d) - startOfWeek(now)) / (7 * 86400000));
  } else {
    ui.offset = (d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth());
  }
}

function deleteExpense(id) {
  const removed = commit((st) => {
    const i = st.expenses.findIndex((e) => e.id === id);
    return i === -1 ? null : st.expenses.splice(i, 1)[0];
  });
  if (!removed) return;
  render(); buzz(14);
  toast(`Удалено ${money(removed.amount)}`, 'Отменить', () => {
    commit((st) => { if (!st.expenses.some((e) => e.id === removed.id)) st.expenses.push(removed); });
    render();
  });
}

/* ==================================================================== */
/*                            КАТЕГОРИИ                                 */
/* ==================================================================== */
function categorySheet(existing, onCreated) {
  const isEdit = !!existing;
  const draft = existing
    ? { name: existing.name, icon: existing.icon, color: existing.color }
    : { name: '', icon: CAT_ICONS[Math.floor(Math.random() * 12)], color: COLORS[Math.floor(Math.random() * COLORS.length)] };

  const html = `
    <div class="sheet__title">
      <span>${isEdit ? 'Категория' : 'Новая категория'}</span>
      <button type="button" data-close>Закрыть</button>
    </div>
    <div class="field">
      <div class="field__lbl">Название</div>
      <input class="input" id="catName" placeholder="Например: Кофе" maxlength="30" autocomplete="off">
    </div>
    <div class="field">
      <div class="field__lbl">Иконка</div>
      <div class="grid-emoji" id="emojiGrid">${CAT_ICONS.map((e) => `<button type="button" data-e="${e}" aria-label="${e}">${icon(e, 20)}</button>`).join('')}</div>
    </div>
    <div class="field">
      <div class="field__lbl">Цвет</div>
      <div class="grid-color" id="colorGrid">${COLORS.map((c) =>
        `<button type="button" data-c="${c}" style="background:var(--c-${c}-b);color:var(--c-${c}-f)">Aa</button>`).join('')}</div>
    </div>
    ${isEdit ? '<div class="sheet-actions"><button class="btn btn--danger" id="catDel">Удалить категорию</button></div>' : ''}`;

  const footer = `<button class="btn" id="catSave">${isEdit ? 'Сохранить' : 'Создать'}</button>`;

  openSheet(html, (body) => {
    const nameInput = $('#catName', body);
    nameInput.value = draft.name;
    const paint = () => {
      $$('#emojiGrid button', body).forEach((b) => b.classList.toggle('is-on', b.dataset.e === draft.icon));
      $$('#colorGrid button', body).forEach((b) => b.classList.toggle('is-on', b.dataset.c === draft.color));
    };
    paint();
    if (!isEdit) setTimeout(() => nameInput.focus(), 260);

    $('#emojiGrid', body).addEventListener('click', (e) => {
      const b = e.target.closest('[data-e]'); if (!b) return;
      draft.icon = b.dataset.e; buzz(6); paint();
    });
    $('#colorGrid', body).addEventListener('click', (e) => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      draft.color = b.dataset.c; buzz(6); paint();
    });

    $('#catSave', body).addEventListener('click', () => {
      const name = nameInput.value.trim();
      if (!name) { nameInput.focus(); nameInput.animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }],
        { duration: 200 }); return; }
      if (isEdit) {
        commit((st) => {
          const c = st.categories.find((x) => x.id === existing.id);
          if (c) Object.assign(c, { name, icon: draft.icon, color: draft.color });
        });
        closeSheet(); render(); toast('Категория обновлена');
      } else {
        const cat = { id: uid(), name, icon: draft.icon, color: draft.color };
        commit((st) => { st.categories.push(cat); });
        render();
        // если категорию создавали прямо из формы траты — возвращаемся в неё,
        // не закрывая шторку, иначе анимация закрытия сотрёт восстановленный черновик
        if (onCreated) { onCreated(cat.id); return; }
        closeSheet(); toast('Категория создана');
      }
    });

    const del = $('#catDel', body);
    if (del) del.addEventListener('click', () => {
      const used = state.expenses.filter((e) => e.categoryId === existing.id);
      const msg = used.length
        ? `Удалить «${existing.name}»? ${used.length} ${plural(used.length, 'трата переедет', 'траты переедут', 'трат переедут')} в «Прочее».`
        : `Удалить «${existing.name}»?`;
      if (!confirm(msg)) return;
      commit((st) => {
        const moved = st.expenses.filter((e) => e.categoryId === existing.id);
        let fallback = st.categories.find((c) => c.name === 'Прочее' && c.id !== existing.id);
        if (moved.length && !fallback) {
          fallback = { id: uid(), name: 'Прочее', icon: 'package', color: 'gray' };
          st.categories.push(fallback);
        }
        moved.forEach((e) => { e.categoryId = fallback.id; });
        st.categories = st.categories.filter((c) => c.id !== existing.id);
        if (!st.categories.length) st.categories = defaultState().categories;
      });
      closeSheet(); render(); toast('Категория удалена');
    });
  }, footer);
}

/** Все траты выбранной категории за текущий период */
function categoryDetailSheet(catId) {
  const range = currentRange();
  const list = expensesIn(range).filter((e) => (e.categoryId || 'none') === catId);
  const c = catById(catId);
  const total = sum(list);
  const html = `
    <div class="sheet__title">
      <span class="ic-txt">${c ? `<span class="bar__dot" style="background:var(--c-${c.color}-b);color:var(--c-${c.color}-f)">${icon(c.icon, 15)}</span>` : ''}${esc(c ? c.name : 'Без категории')}</span>
      <button type="button" data-close>Закрыть</button>
    </div>
    <div style="padding:0 18px 6px">
      <div style="font-size:30px;font-weight:700;letter-spacing:-.03em">${money(total)}</div>
      <div style="font-size:13px;color:var(--text-2)">${esc(range.label)} · ${list.length} ${plural(list.length, 'трата', 'траты', 'трат')}</div>
    </div>
    <div class="card" style="margin-top:12px">
      ${list.map((e) => `<button class="row" data-edit="${e.id}">
        <span class="row__main">
          <span class="row__title">${esc(e.note || (c ? c.name : 'Без категории'))}</span>
          <span class="row__sub">${esc(humanDay(fromIso(e.date)))}</span>
        </span>
        <span class="row__amt">${money(e.amount)}</span>
      </button>`).join('') || '<div class="hint" style="padding:16px 18px">Здесь пока пусто.</div>'}
    </div>`;
  openSheet(html);
}


/* ==================================================================== */
/*                     БЮДЖЕТ: ДОХОД, ПЛАТЕЖИ, КОПИЛКА                  */
/* ==================================================================== */
const BILL_ICONS = ['house','lightbulb','droplet','flame','wifi','smartphone','tv','credit-card','landmark','car','bus','dumbbell','graduation-cap','baby','dog','receipt','shield','pill'];
const BILL_PRESETS = [
  { name: 'Аренда', icon: 'house' },
  { name: 'Коммуналка', icon: 'lightbulb' },
  { name: 'Интернет', icon: 'wifi' },
  { name: 'Связь', icon: 'smartphone' },
  { name: 'Кредит', icon: 'landmark' },
  { name: 'Подписки', icon: 'tv' },
];

const MONTHS_PREP = ['январе','феврале','марте','апреле','мае','июне','июле','августе','сентябре','октябре','ноябре','декабре'];
/** на сколько месяцев дата отстоит от текущего (для ui.bOffset) */
const monthOffsetOf = (isoDate) => { const d = fromIso(isoDate), now = new Date(); return (d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth()); };
const monthPrep = (isoDate) => MONTHS_PREP[fromIso(isoDate).getMonth()];
const ymOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
function budgetMonth() {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() + ui.bOffset, 1);
  const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
  return { kind: 'month', from, to, ym: ymOf(from), days: Math.round((to - from) / 86400000),
    label: MONTHS_NOM[from.getMonth()] + (from.getFullYear() !== now.getFullYear() ? ' ' + from.getFullYear() : '') };
}
const inMonth = (list, r) => list.filter((e) => inRange(e, r))
  .sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : (a.date < b.date ? 1 : -1)));
const billsFor = (ym) => state.bills.filter((b) => b.from <= ym && (!b.to || b.to >= ym));
const billMeta = (ym, id) => (state.billMonths[ym] && state.billMonths[ym][id]) || {};
const billAmount = (b, ym) => { const m = billMeta(ym, b.id); return Number.isFinite(m.amount) ? m.amount : b.amount; };
function setBillMeta(ym, id, patch) {
  const month = state.billMonths[ym] || (state.billMonths[ym] = {});
  const next = Object.assign({}, month[id] || {}, patch);
  Object.keys(next).forEach((k) => { if (next[k] === undefined || next[k] === false) delete next[k]; });
  if (Object.keys(next).length) month[id] = next; else delete month[id];
  if (!Object.keys(month).length) delete state.billMonths[ym];
}
/** сколько в копилке на конец месяца (until — первое число следующего); без until — всё */
const piggyTotal = (until) => state.savings.filter((e) => !until || fromIso(e.date) < until).reduce((a, e) => a + e.amount, 0);

function monthSummary(r) {
  const incomes = inMonth(state.incomes, r);
  const savings = inMonth(state.savings, r);
  const bills = billsFor(r.ym);
  const income = sum(incomes);
  const billsTotal = bills.reduce((a, b) => a + billAmount(b, r.ym), 0);
  const billsPaid = bills.filter((b) => billMeta(r.ym, b.id).paid).reduce((a, b) => a + billAmount(b, r.ym), 0);
  // чистыми: отложил минус снял; «уже было накоплено» на бюджет месяца не влияет
  const saved = sum(savings.filter((e) => !e.initial));
  const spent = sum(expensesIn(r));
  const free = income - billsTotal - saved - spent;
  return { incomes, savings, bills, income, billsTotal, billsPaid, saved, spent, free };
}

function renderBudget() {
  const r = budgetMonth();
  const m = monthSummary(r);
  const c0 = { cents: false };

  $('#bLabel').textContent = `${r.label} · свободно`;
  $('#budgetHead').textContent = `Бюджет · ${r.label}`;
  const freeEl = $('#bFree');
  freeEl.textContent = money(m.free, c0);
  freeEl.classList.toggle('is-neg', m.free < 0);
  $('#bNext').disabled = ui.bOffset >= 12;

  // подпись под суммой
  const meta = [];
  const now = startOfDay(new Date());
  const isCurrent = now >= r.from && now < r.to;
  if (isCurrent && m.income > 0) {
    const daysLeft = Math.round((r.to - now) / 86400000);
    meta.push(m.free > 0
      ? `<span><b>${money(Math.floor(m.free / daysLeft), c0)}</b> в день до конца месяца · ${daysLeft} ${plural(daysLeft, 'день', 'дня', 'дней')}</span>`
      : `<span class="delta delta--up">Денег до конца месяца не осталось</span>`);
  } else if (!m.income) {
    meta.push('<span>Добавь доход — посчитаю, сколько остаётся на жизнь</span>');
  }
  // сколько всего накоплено — видно сразу, тап открывает «Отложить»
  const piggy = piggyTotal(r.to);
  meta.push(`<button class="piggy" data-add="saving">${icon('piggy-bank', 17)} В копилке <b>${money(piggy, c0)}</b>${m.saved > 0 ? ` <span class="piggy__d">+${money(m.saved, c0)} за месяц</span>` : ''}</button>`);
  $('#bMeta').innerHTML = meta.join('');

  // полоса: куда ушёл доход
  const split = $('#bSplit');
  const base = Math.max(m.income, m.billsTotal + Math.max(0, m.saved) + m.spent);
  if (base > 0) {
    const parts = [
      { v: m.billsTotal, c: 'var(--c-orange-f)', k: 'Платежи' },
      { v: Math.max(0, m.saved), c: 'var(--c-green-f)', k: 'Отложено' },
      { v: m.spent, c: 'var(--c-blue-f)', k: 'Траты' },
      { v: Math.max(0, m.free), c: 'var(--line-strong)', k: 'Свободно' },
    ].filter((p) => p.v > 0);
    split.hidden = false;
    split.innerHTML = parts.map((p) => `<span style="flex:0 0 calc(${(p.v / base) * 100}% - 2px);background:${p.c}"></span>`).join('');
    split.nextElementSibling && split.nextElementSibling.classList.contains('legend') && split.nextElementSibling.remove();
    split.insertAdjacentHTML('afterend', `<div class="legend">${parts.map((p) => `<span><i style="background:${p.c}"></i>${p.k}</span>`).join('')}</div>`);
  } else {
    split.hidden = true;
    split.nextElementSibling && split.nextElementSibling.classList.contains('legend') && split.nextElementSibling.remove();
  }

  const signed = (v, sign) => (v ? sign : '') + money(v, c0);
  let html = '';

  // Итог месяца
  html += `<div class="section"><div class="section__title">Итог месяца</div></div>
  <div class="card flow">
    <div class="flow__row"><span>Доход</span><b class="${m.income ? 'pos' : ''}">${signed(m.income, '+')}</b></div>
    <div class="flow__row"><span>Обязательные платежи</span><b>${signed(m.billsTotal, '−')}</b></div>
    <div class="flow__row"><span>${m.saved >= 0 ? 'Отложено' : 'Взято из копилки'}</span><b>${signed(Math.abs(m.saved), m.saved >= 0 ? '−' : '+')}</b></div>
    <div class="flow__row"><span>Повседневные траты</span><b>${signed(m.spent, '−')}</b></div>
    <div class="flow__row flow__row--total"><span>Свободно</span><b class="${m.free < 0 ? 'neg' : ''}">${money(m.free, c0)}</b></div>
    <div class="flow__row"><span>${r.to <= now ? `В копилке на конец ${MONTHS_GEN[r.from.getMonth()]}` : 'Всего в копилке'}</span><b class="pos">${money(piggy, c0)}</b></div>
  </div>`;

  // Доход
  html += `<div class="section section--row"><div class="section__title">Доход · ${money(m.income, c0)}</div>
    <button class="section__act" data-add="income">＋ Доход</button></div>`;
  html += m.incomes.length
    ? `<div class="card">${m.incomes.map((e) => entryRow(e, 'income')).join('')}</div>`
    : `<div class="hint">Зарплата, аванс, подработка — всё, что пришло в этом месяце.</div>`;
  // чтобы доход, записанный на другой месяц, не «терялся»
  const near = [-1, 1].map((dlt) => {
    const from = new Date(r.from.getFullYear(), r.from.getMonth() + dlt, 1);
    const rr = { from, to: new Date(from.getFullYear(), from.getMonth() + 1, 1) };
    const list = inMonth(state.incomes, rr);
    return { dlt, from, total: sum(list), n: list.length };
  }).filter((x) => x.n > 0);
  if (near.length) {
    html += `<div class="chips chips--quick" style="padding-top:8px">${near.map((x) =>
      `<button class="chip" data-goto-month="${x.dlt}">${x.dlt < 0 ? '←' : ''} В ${MONTHS_PREP[x.from.getMonth()]}: ${money(x.total, c0)} · ${x.n} ${plural(x.n, 'доход', 'дохода', 'доходов')} ${x.dlt > 0 ? '→' : ''}</button>`).join('')}</div>`;
  }

  // Обязательные платежи
  const left = m.billsTotal - m.billsPaid;
  html += `<div class="section section--row"><div class="section__title">Обязательные · ${money(m.billsTotal, c0)}</div>
    <button class="section__act" data-add="bill">＋ Платёж</button></div>`;
  if (m.bills.length) {
    html += `<div class="card">${m.bills.map((b) => {
      const paid = !!billMeta(r.ym, b.id).paid;
      const amt = billAmount(b, r.ym);
      return `<div class="billrow${paid ? ' is-paid' : ''}">
        <button class="check${paid ? ' is-on' : ''}" data-bill-paid="${b.id}" aria-label="${paid ? 'Отметить неоплаченным' : 'Отметить оплаченным'}">${icon('check', 15)}</button>
        <button class="row" data-bill-edit="${b.id}">
          <span class="row__ico" style="background:var(--c-orange-b);color:var(--c-orange-f)">${icon(b.icon)}</span>
          <span class="row__main"><span class="row__title">${esc(b.name)}</span>
            <span class="row__sub">${paid ? 'оплачено' : 'не оплачено'}${amt !== b.amount ? ' · обычно ' + money(b.amount, c0) : ''}</span></span>
          <span class="row__amt">${money(amt)}</span>
        </button></div>`;
    }).join('')}</div>
    <div class="hint">${left > 0 ? `Осталось оплатить ${money(left, c0)}. ` : 'Всё оплачено. '}Платежи повторяются каждый месяц. Если сумма в этом месяце другая (коммуналка) — нажми на платёж и поменяй.</div>`;
  } else {
    html += `<div class="chips chips--quick">${BILL_PRESETS.map((p, i) =>
      `<button class="chip ic-txt" data-bill-preset="${i}">${icon(p.icon, 15)} ${p.name}</button>`).join('')}</div>
    <div class="hint">Аренда, коммуналка, интернет — то, что платишь каждый месяц. Добавь один раз, дальше повторяется само.</div>`;
  }

  // Копилка: записи этого месяца + то, что накоплено раньше, — чтобы «всего» складывалось на глазах
  const older = inMonth(state.savings, { from: new Date(2000, 0, 1), to: r.from });
  html += `<div class="section section--row"><div class="section__title">Копилка · всего ${money(piggy, c0)}</div>
    <button class="section__act" data-add="saving">＋ Отложить</button></div>`;
  if (m.savings.length || older.length) {
    const open = ui.olderSavings;
    html += `<div class="card">${m.savings.map((e) => entryRow(e, 'saving')).join('')}
      ${older.length ? `<button class="row" data-older-savings aria-expanded="${open}">
        <span class="row__ico" style="background:var(--surface-2);color:var(--text-2)">${icon('calendar')}</span>
        <span class="row__main"><span class="row__title">Накоплено до ${MONTHS_GEN[r.from.getMonth()]}</span>
          <span class="row__sub">${older.length} ${plural(older.length, 'запись', 'записи', 'записей')} · ${open ? 'скрыть' : 'показать'}</span></span>
        <span class="row__amt">${money(sum(older), c0)}</span>
      </button>${open ? older.map((e) => entryRow(e, 'saving')).join('') : ''}` : ''}</div>`;
    if (m.savings.length && older.length) html += `<div class="hint">${money(sum(older), c0)} накоплено раньше ${sum(m.savings) >= 0 ? '+' : '−'} ${money(Math.abs(sum(m.savings)), c0)} за ${MONTHS_NOM[r.from.getMonth()].toLowerCase()} = ${money(piggy, c0)}.</div>`;
  }
  if (!m.savings.length) html += `<div class="hint">«Отложить» — откладываешь из денег этого месяца, они вычитаются из свободных. «Уже было» — накопления, которые у тебя уже есть: попадут в копилку, но бюджет месяца не тронут. Взял из копилки — «Снять».</div>`;

  $('#budgetBody').innerHTML = html;
}

const entryTitle = (e, kind) => e.note
  || (kind === 'saving' ? (e.initial ? 'Уже было накоплено' : e.amount > 0 ? 'Отложено' : 'Снято из копилки') : 'Доход');
function entryRow(e, kind) {
  const isSave = kind === 'saving';
  const title = entryTitle(e, kind);
  const sign = isSave ? (e.amount > 0 ? '' : '−') : '+';
  const ico = isSave ? (e.initial ? 'coins' : e.amount > 0 ? 'piggy-bank' : 'undo-2') : 'wallet';
  const ahead = !e.initial && fromIso(e.date) > startOfDay(new Date());
  return `<button class="row" data-entry="${kind}:${e.id}">
    <span class="row__ico" style="background:var(--c-${isSave ? 'green' : 'blue'}-b);color:var(--c-${isSave ? 'green' : 'blue'}-f)">${icon(ico)}</span>
    <span class="row__main"><span class="row__title">${esc(title)}</span>
      <span class="row__sub">${esc(humanDay(fromIso(e.date)))}${e.initial ? ' · было раньше' : ''}${ahead ? ' · ожидается' : ''}</span></span>
    <span class="row__amt${!isSave ? ' pos' : ''}">${sign}${money(Math.abs(e.amount))}</span>
  </button>`;
}

/** Что добавить, когда жмут плюс на экране «Бюджет» */
function addChooserSheet() {
  openSheet(`
    <div class="sheet__title"><span>Добавить</span><button type="button" data-close>Закрыть</button></div>
    <div class="sheet-actions" style="padding-top:4px" id="pickList">
      <button class="btn btn--ghost ic-txt" data-pick="income">${icon('wallet')} Доход (зарплата и т.п.)</button>
      <button class="btn btn--ghost ic-txt" data-pick="bill">${icon('house')} Обязательный платёж</button>
      <button class="btn btn--ghost ic-txt" data-pick="saving">${icon('piggy-bank')} Отложить в копилку</button>
      <button class="btn btn--ghost ic-txt" data-pick="expense">${icon('receipt')} Обычную трату</button>
    </div>`, (root) => {
    $('#pickList', root).addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick]'); if (!b) return;
      const k = b.dataset.pick;
      closeSheet();
      setTimeout(() => {
        if (k === 'expense') expenseSheet(null);
        else if (k === 'bill') billSheet(null);
        else entrySheet(k, null);
      }, 190);
    });
  });
}

/** Ввод дохода или суммы в копилку: клавиатура, дата, заметка */
function entrySheet(kind, existing, preset) {
  const isSave = kind === 'saving';
  const isEdit = !!existing;
  const r = budgetMonth();
  const today = startOfDay(new Date());
  // по умолчанию — сегодня, а если смотрим другой месяц, то его первое число
  const defDate = today >= r.from && today < r.to ? iso(today) : iso(r.from);
  const draft = {
    amountStr: isEdit ? (Math.abs(existing.amount) / 100).toFixed(2).replace(/\.?0+$/, '') : '',
    dir: isEdit ? (existing.initial ? 0 : existing.amount < 0 ? -1 : 1) : (preset && preset.dir) || 1,   // 1 отложить, -1 снять, 0 уже было
    date: isEdit ? existing.date : defDate,
    note: isEdit ? existing.note : '',
  };
  const title = isSave ? (isEdit ? 'Копилка' : 'В копилку') : (isEdit ? 'Правка дохода' : 'Новый доход');
  const html = `
    <div class="sheet__title"><span>${title}</span><button type="button" data-close>Закрыть</button></div>
    ${isSave ? `<div class="field"><div class="seg2" id="dirSeg">
      <button data-dir="1">Отложить</button><button data-dir="0">Уже было</button><button data-dir="-1">Снять</button></div>
      <div class="hint" id="dirHint" style="padding:8px 2px 0"></div></div>` : ''}
    <div class="amount is-zero" id="amtView">0</div>
    <div class="keypad" id="keypad">
      ${[1,2,3,4,5,6,7,8,9].map((n) => `<button class="key" data-k="${n}">${n}</button>`).join('')}
      <button class="key key--fn" data-k=",">,</button>
      <button class="key" data-k="0">0</button>
      <button class="key key--fn" data-k="del" aria-label="Стереть">⌫</button>
    </div>
    <div class="field">
      <div class="field__lbl">Когда</div>
      <div class="chips chips--scroll" id="dateChips">
        <button class="chip" data-d="0">Сегодня</button>
        <button class="chip" data-d="-1">Вчера</button>
        <input class="input" type="date" id="dateInput" style="width:auto;padding:8px 10px;font-size:14.5px">
      </div>
      <div class="month-warn" id="monthHint" hidden></div>
      <div class="month-warn" id="dupHint" hidden></div>
    </div>
    <div class="field">
      <div class="field__lbl">Заметка <span style="text-transform:none;font-weight:400">— необязательно</span></div>
      ${isSave ? '' : `<div class="chips" id="noteChips" style="margin-bottom:8px">${['Зарплата', 'Аванс', 'Премия', 'Подработка'].map((t) => `<button class="chip" data-note="${t}">${t}</button>`).join('')}</div>`}
      <input class="input" id="noteInput" placeholder="${isSave ? 'Например: на отпуск' : 'Например: зарплата'}" maxlength="120" autocomplete="off">
    </div>
    ${isEdit ? `<div class="sheet-actions"><button class="btn btn--danger" id="delBtn">Удалить</button></div>
      <div class="hint">${createdLine(existing.createdAt)}</div>` : ''}`;
  const footer = `<button class="btn" id="saveBtn">${isEdit ? 'Сохранить' : 'Добавить'}</button>`;

  openSheet(html, (root) => {
    const amtView = $('#amtView', root);
    const noteInput = $('#noteInput', root);
    const dateInput = $('#dateInput', root);
    noteInput.value = draft.note || '';

    // такая же сумма в том же месяце уже записана — показать, чтобы не задвоить
    const paintDup = () => {
      const el = $('#dupHint', root);
      const abs = parseAmount(draft.amountStr);
      const signed = isSave && draft.dir === -1 ? -abs : abs;
      const initial = isSave && draft.dir === 0;
      const ym = draft.date.slice(0, 7);
      const twin = abs > 0 && (isSave ? state.savings : state.incomes).find((x) =>
        x.id !== (isEdit ? existing.id : null) && x.amount === signed && !!x.initial === initial && x.date.slice(0, 7) === ym);
      el.hidden = !twin;
      if (!twin) return;
      const what = `«${entryTitle(twin, kind)}» ${money(abs)}, ${humanDay(fromIso(twin.date)).toLowerCase()}`;
      el.textContent = isEdit
        ? `В ${monthPrep(draft.date)} есть ещё одна такая запись: ${what}. Если одна из них лишняя — удали её.`
        : `В ${monthPrep(draft.date)} это уже записано: ${what}. Если это ${isSave ? 'та же сумма' : 'тот же доход'} — второй раз добавлять не нужно.`;
    };
    const paintAmount = () => {
      const c = cur();
      const shown = draft.amountStr === '' ? '0' : draft.amountStr.replace('.', ',');
      amtView.classList.toggle('is-zero', parseAmount(draft.amountStr) === 0);
      amtView.innerHTML = c.after ? `${esc(shown)} <small>${c.sym}</small>` : `<small>${c.sym}</small>${esc(shown)}`;
      paintDup();
    };
    const paintDate = () => {
      $$('#dateChips .chip', root).forEach((ch) => ch.classList.toggle('is-on', iso(addDays(today, Number(ch.dataset.d))) === draft.date));
      dateInput.value = draft.date;
      const hint = $('#monthHint', root);
      const other = monthOffsetOf(draft.date) !== ui.bOffset;
      hint.hidden = !other;
      if (other) hint.textContent = `Это дата в ${monthPrep(draft.date)}, а сейчас открыт ${r.label.toLowerCase()}. Запись будет видна в ${monthPrep(draft.date)}, не здесь.`;
      paintDup();
    };
    const DIR_HINT = {
      '1': 'Из денег этого месяца — вычтется из свободных.',
      '0': 'Накопления, которые у тебя уже есть. Добавятся в копилку, бюджет месяца не изменится.',
      '-1': 'Взял из копилки — вернётся в свободные деньги месяца.',
    };
    const paintDir = () => {
      $$('#dirSeg button', root).forEach((b) => b.classList.toggle('is-on', Number(b.dataset.dir) === draft.dir));
      const h = $('#dirHint', root); if (h) h.textContent = DIR_HINT[String(draft.dir)];
      paintDup();
    };
    paintAmount(); paintDate(); paintDir();

    $('#keypad', root).addEventListener('click', (e) => {
      const btn = e.target.closest('[data-k]'); if (!btn) return;
      const k = btn.dataset.k; buzz(6);
      if (k === 'del') draft.amountStr = draft.amountStr.slice(0, -1);
      else if (k === ',') { if (!draft.amountStr.includes('.')) draft.amountStr = (draft.amountStr || '0') + '.'; }
      else {
        const [, dec] = draft.amountStr.split('.');
        if (dec && dec.length >= 2) return;
        if (draft.amountStr.replace('.', '').length >= 10) return;
        draft.amountStr = draft.amountStr === '0' ? k : draft.amountStr + k;
      }
      paintAmount();
    });
    const dirSeg = $('#dirSeg', root);
    if (dirSeg) dirSeg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-dir]'); if (!b) return;
      draft.dir = Number(b.dataset.dir); buzz(6); paintDir();
    });
    const noteChips = $('#noteChips', root);
    if (noteChips) noteChips.addEventListener('click', (e) => {
      const b = e.target.closest('[data-note]'); if (!b) return;
      noteInput.value = b.dataset.note; buzz(6);
    });
    $('#dateChips', root).addEventListener('click', (e) => {
      const b = e.target.closest('.chip'); if (!b) return;
      draft.date = iso(addDays(today, Number(b.dataset.d))); paintDate();
    });
    const readDate = bindDateInput(dateInput, draft, paintDate);

    $('#saveBtn', root).addEventListener('click', () => {
      readDate();
      const abs = parseAmount(draft.amountStr);
      if (abs <= 0) { amtView.animate([{ transform: 'translateX(-7px)' }, { transform: 'translateX(7px)' }, { transform: 'none' }], { duration: 200 }); buzz(30); return; }
      const initial = isSave && draft.dir === 0;
      const amount = isSave ? abs * (draft.dir === -1 ? -1 : 1) : abs;
      const note = noteInput.value.trim();
      const newId = uid();
      commit((st) => {
        const arr = isSave ? st.savings : st.incomes;
        const target = isEdit && arr.find((x) => x.id === existing.id);
        if (target) {
          Object.assign(target, { amount, date: draft.date, note });
          if (initial) target.initial = true; else delete target.initial;
        } else {
          arr.push({ id: isEdit ? existing.id : newId, amount, date: draft.date, note,
            createdAt: isEdit ? existing.createdAt : Date.now(), ...(initial ? { initial: true } : {}) });
        }
      });
      // остаёмся в открытом месяце; если запись ушла в другой — говорим об этом прямо
      const otherMonth = monthOffsetOf(draft.date) !== ui.bOffset;
      buzz(14); closeSheet(); render();
      const undoAdd = () => { commit((st) => { const arr = isSave ? st.savings : st.incomes; const i = arr.findIndex((x) => x.id === newId); if (i !== -1) arr.splice(i, 1); }); render(); };
      const what = isSave ? (amount > 0 ? `В копилку +${money(abs)}` : `Из копилки −${money(abs)}`) : `Доход +${money(abs)}`;
      const showIt = () => { ui.bOffset = monthOffsetOf(draft.date); render(); };
      if (otherMonth) toast(`${isEdit ? 'Сохранено' : what} — смотри в ${monthPrep(draft.date)}`, 'Показать', showIt);
      else if (isEdit) toast('Сохранено');
      else toast(what, 'Отменить', undoAdd);
    });

    const del = $('#delBtn', root);
    if (del) del.addEventListener('click', () => {
      const pick = (st) => (isSave ? st.savings : st.incomes);
      const removed = commit((st) => { const arr = pick(st); const i = arr.findIndex((x) => x.id === existing.id); return i === -1 ? null : arr.splice(i, 1)[0]; });
      closeSheet(); render(); buzz(14);
      if (removed) toast('Удалено', 'Отменить', () => {
        commit((st) => { const arr = pick(st); if (!arr.some((x) => x.id === removed.id)) arr.push(removed); });
        render();
      });
    });
  }, footer);
}

/** Обязательный платёж: название, иконка, обычная сумма, сумма и оплата в выбранном месяце */
function billSheet(existing, preset) {
  const isEdit = !!existing;
  const r = budgetMonth();
  const meta = isEdit ? billMeta(r.ym, existing.id) : {};
  const draft = {
    name: isEdit ? existing.name : (preset ? preset.name : ''),
    icon: isEdit ? existing.icon : (preset ? preset.icon : 'receipt'),
    paid: !!meta.paid,
  };
  const toStr = (v) => (v ? String(v / 100).replace('.', ',') : '');
  const monthWord = MONTHS_PREP[r.from.getMonth()];   // «в ноябре»

  const html = `
    <div class="sheet__title"><span>${isEdit ? 'Платёж' : 'Новый платёж'}</span><button type="button" data-close>Закрыть</button></div>
    <div class="field">
      <div class="field__lbl">Название</div>
      <input class="input" id="billName" placeholder="Например: Аренда" maxlength="40" autocomplete="off">
    </div>
    <div class="field">
      <div class="field__lbl">Сколько обычно в месяц</div>
      <input class="input" id="billAmt" type="text" inputmode="decimal" placeholder="0" autocomplete="off">
    </div>
    ${isEdit ? `<div class="field">
      <div class="field__lbl">Сколько вышло в ${monthWord} <span style="text-transform:none;font-weight:400">— если отличается</span></div>
      <input class="input" id="billMonthAmt" type="text" inputmode="decimal" placeholder="как обычно" autocomplete="off">
    </div>` : ''}
    <div class="switchrow" style="border:0">
      <div><div class="switchrow__k">Оплачено в ${monthWord}</div></div>
      <button class="check${draft.paid ? ' is-on' : ''}" id="billPaid" aria-label="Оплачено">${icon('check', 15)}</button>
    </div>
    <div class="field">
      <div class="field__lbl">Иконка</div>
      <div class="grid-emoji" id="billEmoji">${BILL_ICONS.map((e) => `<button type="button" data-e="${e}" aria-label="${e}">${icon(e, 20)}</button>`).join('')}</div>
    </div>
    ${isEdit ? '<div class="sheet-actions"><button class="btn btn--danger" id="billDel">Больше не платить</button></div><div class="hint">Платёж исчезнет с этого месяца и дальше. Прошлые месяцы не изменятся.</div>' : ''}`;
  const footer = `<button class="btn" id="billSave">${isEdit ? 'Сохранить' : 'Добавить платёж'}</button>`;

  openSheet(html, (root) => {
    const nameIn = $('#billName', root), amtIn = $('#billAmt', root), monthIn = $('#billMonthAmt', root);
    nameIn.value = draft.name;
    amtIn.value = isEdit ? toStr(existing.amount) : '';
    if (monthIn && Number.isFinite(meta.amount)) monthIn.value = toStr(meta.amount);
    const paint = () => {
      $$('#billEmoji button', root).forEach((b) => b.classList.toggle('is-on', b.dataset.e === draft.icon));
      $('#billPaid', root).classList.toggle('is-on', draft.paid);
    };
    paint();
    setTimeout(() => (draft.name ? amtIn : nameIn).focus(), 260);
    $('#billEmoji', root).addEventListener('click', (e) => {
      const b = e.target.closest('[data-e]'); if (!b) return; draft.icon = b.dataset.e; buzz(6); paint();
    });
    $('#billPaid', root).addEventListener('click', () => { draft.paid = !draft.paid; buzz(6); paint(); });

    $('#billSave', root).addEventListener('click', () => {
      const name = nameIn.value.trim();
      const amount = Math.max(0, parseAmount(amtIn.value));
      if (!name) { nameIn.focus(); return; }
      if (!amount) { amtIn.focus(); amtIn.animate([{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }], { duration: 200 }); return; }
      const monthAmt = monthIn && monthIn.value.trim() ? Math.max(0, parseAmount(monthIn.value)) : undefined;
      commit((st) => {
        let bill = isEdit && st.bills.find((b) => b.id === existing.id);
        if (bill) Object.assign(bill, { name, amount, icon: draft.icon });
        else { bill = { id: isEdit ? existing.id : uid(), name, icon: draft.icon, amount, from: isEdit ? existing.from : r.ym, to: null }; st.bills.push(bill); }
        setBillMeta(r.ym, bill.id, { amount: monthAmt !== undefined && monthAmt !== amount ? monthAmt : undefined, paid: draft.paid || undefined });
      });
      buzz(14); closeSheet(); render(); toast(isEdit ? 'Сохранено' : 'Платёж добавлен');
    });

    const del = $('#billDel', root);
    if (del) del.addEventListener('click', () => {
      if (!confirm(`Убрать «${existing.name}» начиная с этого месяца? Прошлые месяцы останутся как были.`)) return;
      const prev = ymOf(new Date(r.from.getFullYear(), r.from.getMonth() - 1, 1));
      commit((st) => {
        const bill = st.bills.find((b) => b.id === existing.id);
        if (!bill) return;
        if (prev < bill.from) {
          st.bills = st.bills.filter((b) => b.id !== bill.id);
          Object.values(st.billMonths).forEach((m) => { delete m[bill.id]; });
        } else bill.to = prev;
      });
      closeSheet(); render(); toast('Платёж убран');
    });
  }, footer);
}

/* ==================================================================== */
/*                            НАСТРОЙКИ                                 */
/* ==================================================================== */
function settingsSheet() {
  const s = state.settings;
  const html = `
    <div class="sheet__title"><span>Настройки</span><button type="button" data-close>Закрыть</button></div>

    <div class="field">
      <div class="field__lbl">Валюта</div>
      <select class="input" id="setCur">${CURRENCIES.map((c) =>
        `<option value="${c.code}"${c.code === s.currency ? ' selected' : ''}>${c.sym} — ${c.code}</option>`).join('')}</select>
    </div>

    <div class="field">
      <div class="field__lbl">Неделя начинается с</div>
      <select class="input" id="setWeek">
        <option value="1"${s.weekStart === 1 ? ' selected' : ''}>Понедельника</option>
        <option value="0"${s.weekStart === 0 ? ' selected' : ''}>Воскресенья</option>
      </select>
    </div>

    <div class="field">
      <div class="field__lbl">Тема</div>
      <select class="input" id="setTheme">
        <option value="system"${s.theme === 'system' ? ' selected' : ''}>Как в системе</option>
        <option value="light"${s.theme === 'light' ? ' selected' : ''}>Светлая</option>
        <option value="dark"${s.theme === 'dark' ? ' selected' : ''}>Тёмная</option>
      </select>
    </div>

    <div class="field">
      <div class="field__lbl">Лимит на месяц</div>
      <input class="input" id="setBM" type="text" inputmode="decimal" placeholder="0 — без лимита" value="${s.budgetMonth ? (s.budgetMonth / 100) : ''}">
    </div>
    <div class="field">
      <div class="field__lbl">Лимит на неделю</div>
      <input class="input" id="setBW" type="text" inputmode="decimal" placeholder="0 — без лимита" value="${s.budgetWeek ? (s.budgetWeek / 100) : ''}">
    </div>

    <div class="section"><div class="section__title">Данные</div></div>
    <div class="sheet-actions" style="padding-top:4px">
      <button class="btn btn--ghost" id="expJson">Выгрузить резервную копию (JSON)</button>
      <button class="btn btn--ghost" id="expCsv">Выгрузить таблицу (CSV)</button>
      <button class="btn btn--ghost" id="impJson">Загрузить копию из файла</button>
      <button class="btn btn--danger" id="wipe">Стереть все данные</button>
      <input type="file" id="fileIn" accept="application/json,.json" hidden>
    </div>
    <div class="hint">Всё хранится только на этом устройстве, в памяти браузера — никаких серверов и аккаунтов.
    Меняешь телефон или чистишь браузер — сначала выгрузи копию, потом загрузи её на новом устройстве.
    Версия приложения: <b>${APP_VERSION}</b>.
    Сейчас: <b>${state.expenses.length}</b> ${plural(state.expenses.length, 'трата', 'траты', 'трат')},
    <b>${state.categories.length}</b> ${plural(state.categories.length, 'категория', 'категории', 'категорий')}.</div>`;

  openSheet(html, (body) => {
    $('#setSave', body).addEventListener('click', () => {
      const next = {
        currency: $('#setCur', body).value,
        weekStart: Number($('#setWeek', body).value),
        theme: $('#setTheme', body).value,
        budgetMonth: Math.max(0, parseAmount($('#setBM', body).value)),
        budgetWeek: Math.max(0, parseAmount($('#setBW', body).value)),
      };
      commit((st) => { Object.assign(st.settings, next); });
      closeSheet(); render(); toast('Настройки сохранены');
    });

    $('#expJson', body).addEventListener('click', () => {
      downloadFile(`money-backup-${iso(new Date())}.json`, JSON.stringify(state, null, 2), 'application/json');
    });
    $('#expCsv', body).addEventListener('click', () => {
      const rows = [['Дата', 'Тип', 'Категория', 'Сумма', 'Валюта', 'Оплата', 'Заметка']];
      const all = [
        ...state.expenses.map((e) => { const c = catById(e.categoryId); return [e.date, 'Трата', c ? c.name : 'Без категории', e.amount, e.note, payOf(e) ? payOf(e).label : '']; }),
        ...state.incomes.map((e) => [e.date, 'Доход', '', e.amount, e.note]),
        ...state.savings.map((e) => [e.date, e.amount > 0 ? 'Отложено' : 'Снято из копилки', '', Math.abs(e.amount), e.note]),
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      all.forEach(([d, t, c, a, n, m]) => rows.push([d, t, c, (a / 100).toFixed(2), state.settings.currency, m || '', n || '']));
      const csv = '﻿' + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n');
      downloadFile(`money-${iso(new Date())}.csv`, csv, 'text/csv');
    });

    $('#impJson', body).addEventListener('click', () => $('#fileIn', body).click());
    $('#fileIn', body).addEventListener('change', (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result));
          if (!data || !Array.isArray(data.expenses)) throw new Error('плохой формат');
          if (!confirm(`Заменить текущие данные на копию (${data.expenses.length} трат)?`)) return;
          localStorage.setItem(LS_KEY, JSON.stringify(data));
          state = load(); save(); closeSheet(); render(); toast('Копия загружена');
        } catch (err) { alert('Не получилось прочитать файл: ' + err.message); }
      };
      reader.readAsText(file);
    });

    $('#wipe', body).addEventListener('click', () => {
      if (!confirm('Удалить все траты, доходы, платежи, копилку и вернуть категории по умолчанию? Отменить будет нельзя.')) return;
      if (!confirm('Точно? Лучше сначала выгрузить копию.')) return;
      state = defaultState(); save(); closeSheet(); render(); toast('Всё очищено');
    });
  }, '<button class="btn" id="setSave">Сохранить настройки</button>');
}

function downloadFile(name, content, type) {
  const blob = new Blob([content], { type: type + ';charset=utf-8' });
  const file = new File([blob], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: name }).catch(() => fallbackDownload(blob, name));
  } else fallbackDownload(blob, name);
}
function fallbackDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ==================================================================== */
/*                               ТОСТ                                   */
/* ==================================================================== */
let toastTimer = null;
function toast(text, actionLabel, action) {
  const el = $('#toast');
  const btn = $('#toastAction');
  $('#toastText').textContent = text;
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || '';
  btn.onclick = () => { el.hidden = true; if (action) action(); };
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, actionLabel ? 5200 : 2200);
}

/* ==================================================================== */
/*                               ТЕМА                                   */
/* ==================================================================== */
function applyTheme() {
  const t = state.settings.theme;
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

/* ==================================================================== */
/*                              СОБЫТИЯ                                 */
/* ==================================================================== */
$('#periodSeg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-period]'); if (!b) return;
  ui.period = b.dataset.period; ui.offset = 0; buzz(6); render();
});
$('#tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]'); if (!b) return;
  ui.view = b.dataset.view; buzz(6);
  $('#scroll').scrollTop = 0;
  render();
});
['#prevPeriod', '#prevPeriod2'].forEach((s) => $(s).addEventListener('click', () => { ui.offset -= 1; buzz(6); render(); }));
['#nextPeriod', '#nextPeriod2'].forEach((s) => $(s).addEventListener('click', () => { ui.offset = Math.min(0, ui.offset + 1); buzz(6); render(); }));
$('#fab').addEventListener('click', () => { syncFromStorage(); buzz(10); if (ui.view === 'budget') addChooserSheet(); else expenseSheet(null); });
$('#bPrev').addEventListener('click', () => { ui.bOffset -= 1; buzz(6); render(); });
$('#bNext').addEventListener('click', () => { ui.bOffset += 1; buzz(6); render(); });
$('#btnSettings').addEventListener('click', () => settingsSheet());
$('#sheetBackdrop').addEventListener('click', closeSheet);

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) return closeSheet();
  // тап по строке/кнопке на экране (не внутри формы) — сначала свежие данные
  if ($('#sheetRoot').hidden && syncFromStorage()) return;

  const edit = e.target.closest('[data-edit]');
  if (edit) {
    const exp = state.expenses.find((x) => x.id === edit.dataset.edit);
    if (exp) { buzz(8); if (!$('#sheetRoot').hidden) closeSheet(); setTimeout(() => expenseSheet(exp), $('#sheetRoot').hidden ? 0 : 190); }
    return;
  }
  const catEdit = e.target.closest('[data-cat-edit]');
  if (catEdit) { const c = catById(catEdit.dataset.catEdit); if (c) { buzz(8); categorySheet(c); } return; }

  const catDetail = e.target.closest('[data-cat-detail]');
  if (catDetail) { buzz(8); categoryDetailSheet(catDetail.dataset.catDetail); return; }

  if (e.target.closest('#addCatBtn')) { buzz(8); categorySheet(null); return; }

  if (e.target.closest('[data-older-savings]')) { ui.olderSavings = !ui.olderSavings; buzz(6); render(); return; }

  const go = e.target.closest('[data-goto-month]');
  if (go) { ui.bOffset += Number(go.dataset.gotoMonth); buzz(8); $('#scroll').scrollTop = 0; render(); return; }

  const add = e.target.closest('[data-add]');
  if (add) { buzz(8); if (add.dataset.add === 'bill') billSheet(null); else entrySheet(add.dataset.add, null); return; }
  const preset = e.target.closest('[data-bill-preset]');
  if (preset) { buzz(8); billSheet(null, BILL_PRESETS[Number(preset.dataset.billPreset)]); return; }
  const paid = e.target.closest('[data-bill-paid]');
  if (paid) {
    const ym = budgetMonth().ym, id = paid.dataset.billPaid;
    commit(() => setBillMeta(ym, id, { paid: !billMeta(ym, id).paid || undefined }));
    buzz(12); render(); return;
  }
  const billEdit = e.target.closest('[data-bill-edit]');
  if (billEdit) { const b = state.bills.find((x) => x.id === billEdit.dataset.billEdit); if (b) { buzz(8); billSheet(b); } return; }
  const entry = e.target.closest('[data-entry]');
  if (entry) {
    const [kind, id] = entry.dataset.entry.split(':');
    const item = (kind === 'saving' ? state.savings : state.incomes).find((x) => x.id === id);
    if (item) { buzz(8); entrySheet(kind, item); }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#sheetRoot').hidden) closeSheet();
});

// свайп влево/вправо по периодам на экране списка
(function swipePeriods() {
  let x0 = null, y0 = null;
  const el = $('#scroll');
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 === null || ui.view === 'cats' || (ui.period === 'all' && ui.view !== 'budget')) { x0 = null; return; }
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 45) return;
    if (ui.view === 'budget') { ui.bOffset += dx > 0 ? -1 : 1; buzz(8); render(); return; }
    if (dx > 0) { ui.offset -= 1; buzz(8); render(); }
    else if (ui.offset < 0) { ui.offset += 1; buzz(8); render(); }
  }, { passive: true });
})();

// вернулись в приложение — вдруг наступил новый день/месяц
// и заодно — вдруг пока нас не было, данные поменяли в другой вкладке или окне
document.addEventListener('visibilitychange', () => { if (!document.hidden && !syncFromStorage()) render(); });
window.addEventListener('pageshow', () => syncFromStorage());
window.addEventListener('focus', () => syncFromStorage());
window.addEventListener('storage', (e) => {
  if (e.key !== LS_KEY && e.key !== null) return;
  if (syncFromStorage()) toast('Данные обновились из другого окна');
});

/* ==================================================================== */
/*                              СТАРТ                                   */
/* ==================================================================== */
render();

/* Новая версия приложения: сервис-воркер скачивает её сам, а мы перезагружаем страницу,
   как только это безопасно (не открыта форма), — иначе в памяти продолжал бы работать старый код. */
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloadPending = false;
  const reloadIfIdle = () => {
    if (!reloadPending) return;
    if (!$('#sheetRoot').hidden) return setTimeout(reloadIfIdle, 1500);
    reloadPending = false;
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;           // первая установка — перезагружать незачем
    reloadPending = true; reloadIfIdle();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
  });
}
