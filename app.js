'use strict';

const DB_NAME = 'habitflow-db';
const DB_VERSION = 2;
const HABIT_STORE = 'habits';
const META_STORE = 'meta';
const $ = id => document.getElementById(id);
const state = {
  records: [], habits: [], tasks: [], user: null, tab: 'habits',
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  historyMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1, 12),
  selectedDate: null, theme: localStorage.getItem('habitflow-theme') || 'dark', quantityHabitId: null, quantityPeriod: 180, quantityEditDate: null, quantityEditId: null, quantityEditOrigin: null
};
const pad = n => String(n).padStart(2, '0');
const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseKey = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (d, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12); x.setDate(x.getDate() + n); return x; };
const dayDiff = (a, b) => Math.round((parseKey(key(a)) - parseKey(key(b))) / 86400000);
const today = () => new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 12);
const fmtDate = d => new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'long', year: 'numeric' }).format(d);
const fmtMonth = d => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(d);
const fmtShort = d => new Intl.DateTimeFormat('de-DE', { weekday: 'short' }).format(d).replace('.', '');

const DAILY_QUOTES = [
  { text: 'You should be far more concerned with your current trajectory than with your current results.', author: 'James Clear' },
  { text: 'Every action you take is a vote for the type of person you wish to become.', author: 'James Clear' },
  { text: 'You do not rise to the level of your goals. You fall to the level of your systems.', author: 'James Clear' },
  { text: 'The most effective way to change your habits is to focus not on what you want to achieve, but on who you wish to become.', author: 'James Clear' },
  { text: 'Make it easy to do right. Make it hard to go wrong.', author: 'James Clear' },
  { text: 'Success is the product of daily habits—not once-in-a-lifetime transformations.', author: 'James Clear' },
  { text: 'Small disciplines repeated with consistency every day lead to great achievements gained slowly over time.', author: 'John C. Maxwell' },
  { text: 'It is not that we have a short time to live, but that we waste a lot of it.', author: 'Seneca' },
  { text: 'The happiness of your life depends upon the quality of your thoughts.', author: 'Marcus Aurelius' },
  { text: 'First say to yourself what you would be; and then do what you have to do.', author: 'Epictetus' },
  { text: 'Well done is better than well said.', author: 'Benjamin Franklin' },
  { text: 'Great things are done by a series of small things brought together.', author: 'Vincent van Gogh' },
  { text: 'A journey of a thousand miles begins with a single step.', author: 'Lao Tzu' },
  { text: 'You do not have to be perfect. You just have to keep showing up.', author: 'HabitFlow' },
  { text: 'When you miss a day, make sure you do not miss the next one.', author: 'James Clear' },
  { text: 'Focus on the next small step. Momentum will follow.', author: 'HabitFlow' },
  { text: 'Your habits shape your future one ordinary day at a time.', author: 'HabitFlow' }
];
function renderDailyQuote() {
  const now = new Date();
  const dayNumber = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  const quote = DAILY_QUOTES[dayNumber % DAILY_QUOTES.length];
  $('dailyQuoteText').textContent = '„' + quote.text + '“';
  $('dailyQuoteAuthor').textContent = quote.author;
}

const SyncCore = window.HabitFlowSyncCore;
const AuthCore = window.HabitFlowAuthCore;
let db, toastTimer, cloud, realtimeChannel, syncTimer, syncInProgress = false, syncRequested = false, supabaseLoadPromise, authBusy = false;
let syncState = 'local';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(HABIT_STORE)) d.createObjectStore(HABIT_STORE, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(META_STORE)) d.createObjectStore(META_STORE, { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function habitTx(mode = 'readonly') { return db.transaction(HABIT_STORE, mode).objectStore(HABIT_STORE); }
function metaTx(mode = 'readonly') { return db.transaction(META_STORE, mode).objectStore(META_STORE); }
function getAll() { return new Promise((resolve, reject) => { const r = habitTx().getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
function putRecord(h) { return new Promise((resolve, reject) => { const r = habitTx('readwrite').put(h); r.onsuccess = () => resolve(); r.onerror = () => reject(r.error); }); }
function putRecords(items) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(HABIT_STORE, 'readwrite'), s = t.objectStore(HABIT_STORE);
    items.forEach(h => s.put(h)); t.oncomplete = resolve; t.onerror = () => reject(t.error);
  });
}
function replaceRecords(items) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(HABIT_STORE, 'readwrite'), s = t.objectStore(HABIT_STORE);
    s.clear(); items.forEach(h => s.put(h)); t.oncomplete = resolve; t.onerror = () => reject(t.error);
  });
}
function getMeta(k) { return new Promise((resolve, reject) => { const r = metaTx().get(k); r.onsuccess = () => resolve(r.result?.value); r.onerror = () => reject(r.error); }); }
function setMeta(k, value) { return new Promise((resolve, reject) => { const r = metaTx('readwrite').put({ key: k, value }); r.onsuccess = () => resolve(); r.onerror = () => reject(r.error); }); }
function ownerOf(h) { return h.localOwner || null; }
function isVisibleToCurrentUser(h) { return state.user ? ownerOf(h) === state.user.id : !ownerOf(h); }
function normalizeRecord(raw, owner = ownerOf(raw)) {
  const now = new Date().toISOString();
  const updatedAt = raw.updatedAt || raw.updated_at || raw.createdAt || raw.created_at || now;
  const createdAt = raw.createdAt || raw.created_at || updatedAt;
  const recordType = (raw.recordType ?? raw.record_type) === 'task' ? 'task' : 'habit';
  const intervalDays = Number(raw.intervalDays ?? raw.interval_days ?? 1);
  const startDate = raw.startDate || raw.start_date || key(today());
  const rawFrequency = raw.frequencyType ?? raw.frequency_type;
  const frequencyType = ['daily', 'weekdays', 'weekly_count', 'interval'].includes(rawFrequency)
    ? rawFrequency
    : (intervalDays > 1 ? 'interval' : 'daily');
  const sourceCompletions = raw.completions && typeof raw.completions === 'object' ? raw.completions : {};
  const completions = {};
  for (const [date, value] of Object.entries(sourceCompletions)) {
    if (date !== '__task__' || recordType !== 'task') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    }
    const event = SyncCore.normalizeCompletion(value, updatedAt);
    if (event) completions[date] = event;
  }
  const dailyTargetValue = raw.dailyTarget ?? raw.daily_target;
  const dailyTarget = dailyTargetValue === null || dailyTargetValue === undefined || dailyTargetValue === '' ? null : Number(dailyTargetValue);
  const weekdaysInput = raw.weekdays;
  const weekdays = Array.isArray(weekdaysInput) ? [...new Set(weekdaysInput.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 7))].sort((a, b) => a - b) : [];
  const weeklyTargetValue = Number(raw.weeklyTarget ?? raw.weekly_target ?? 3);
  return {
    id: raw.id, recordType, name: String(raw.name || '').slice(0, 60),
    description: String(raw.description || '').trim().slice(0, 500),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate || raw.due_date || '') ? (raw.dueDate || raw.due_date) : '',
    intervalDays: Number.isInteger(intervalDays) && intervalDays > 0 ? intervalDays : 1,
    frequencyType, weekdays, weeklyTarget: Number.isInteger(weeklyTargetValue) && weeklyTargetValue >= 1 && weeklyTargetValue <= 7 ? weeklyTargetValue : 3,
    startDate,
    trackingType: (raw.trackingType ?? raw.tracking_type) === 'quantity' ? 'quantity' : 'checkbox',
    unit: String(raw.unit || '').slice(0, 24),
    dailyTarget: Number.isFinite(dailyTarget) && dailyTarget > 0 ? dailyTarget : null,
    clientSchema: Number(raw.clientSchema ?? raw.client_schema ?? 1),
    createdAt, updatedAt, completions,
    ...(raw.deletedAt || raw.deleted_at ? { deletedAt: raw.deletedAt || raw.deleted_at } : {}),
    ...(owner ? { localOwner: owner } : {})
  };
}
function isoWeekday(date) { return date.getDay() || 7; }
function weekStart(date) { return addDays(date, 1 - isoWeekday(date)); }
function weekStarts(h, end = today()) {
  const dates = [], start = weekStart(parseKey(h.startDate)), last = weekStart(parseKey(key(end)));
  for (let d = start; d <= last; d = addDays(d, 7)) dates.push(d);
  return dates;
}
function weeklyCount(h, week) {
  let count = 0;
  for (let i = 0; i < 7; i++) {
    const d = addDays(week, i);
    if (d >= parseKey(h.startDate) && d <= today() && completed(h, d)) count++;
  }
  return count;
}
function planned(h, date) {
  if (h.recordType === 'task') return false;
  const delta = dayDiff(date, parseKey(h.startDate));
  if (delta < 0) return false;
  if (h.frequencyType === 'weekdays') return h.weekdays.includes(isoWeekday(date));
  if (h.frequencyType === 'weekly_count') return true;
  if (h.frequencyType === 'interval') return delta % h.intervalDays === 0;
  return true;
}
function completed(h, date) {
  if (h.recordType === 'task') return SyncCore.isDone(h.completions?.__task__, h);
  return SyncCore.isDone(h.completions?.[key(date)], h);
}
function scheduledDates(h, end = today()) {
  const dates = []; let d = parseKey(h.startDate); const last = parseKey(key(end));
  while (d <= last) { if (planned(h, d)) dates.push(d); d = addDays(d, 1); }
  return dates;
}
function currentStreak(h) {
  if (h.frequencyType === 'weekly_count') {
    const weeks = weekStarts(h); if (!weeks.length) return 0;
    let i = weeks.length - 1;
    if (weeklyCount(h, weeks[i]) < h.weeklyTarget) i--;
    let count = 0;
    for (; i >= 0 && weeklyCount(h, weeks[i]) >= h.weeklyTarget; i--) count++;
    return count;
  }
  const dates = scheduledDates(h);
  let count = 0;
  for (let i = dates.length - 1; i >= 0; i--) {
    if (dates[i] > today()) continue;
    if (!completed(h, dates[i])) break;
    count++;
  }
  return count;
}
function longestStreak(h) {
  if (h.frequencyType === 'weekly_count') {
    let best = 0, run = 0;
    for (const week of weekStarts(h)) {
      if (weeklyCount(h, week) >= h.weeklyTarget) { run++; best = Math.max(best, run); }
      else run = 0;
    }
    return best;
  }
  let best = 0, run = 0;
  for (const d of scheduledDates(h)) { if (completed(h, d)) { run++; best = Math.max(best, run); } else run = 0; }
  return best;
}
function rate(h, from = null) {
  if (h.frequencyType === 'weekly_count') {
    const weeks = weekStarts(h).filter(week => !from || weekStart(from) <= week);
    const done = weeks.filter(week => weeklyCount(h, week) >= h.weeklyTarget).length;
    return { done, total: weeks.length, percent: weeks.length ? Math.round(done / weeks.length * 100) : 0 };
  }
  const dates = scheduledDates(h), selected = from ? dates.filter(d => d >= from) : dates;
  const done = selected.filter(d => completed(h, d)).length;
  return { done, total: selected.length, percent: selected.length ? Math.round(done / selected.length * 100) : 0 };
}
function frequencyLabel(h) {
  if (h.frequencyType === 'weekdays') return h.weekdays.map(day => ['Mo','Di','Mi','Do','Fr','Sa','So'][day - 1]).join(', ') || 'Wochentage auswählen';
  if (h.frequencyType === 'weekly_count') return h.weeklyTarget + '× pro Woche';
  if (h.frequencyType === 'interval') return h.intervalDays === 1 ? 'Jeden Tag' : 'Alle ' + h.intervalDays + ' Tage';
  return 'Jeden Tag';
}
function weekProgressLabel(h) { return weeklyCount(h, weekStart(today())) + '/' + h.weeklyTarget + ' diese Woche'; }
function measurementEntries(h, from = null, to = today()) {
  return Object.entries(h.completions || {}).flatMap(([date, event]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || event?.deleted || typeof event?.value !== 'number' || !Number.isFinite(event.value) || event.value < 0) return [];
    const day = parseKey(date);
    return planned(h, day) && day <= to && (!from || day >= from) ? [{ date, value: event.value, note: event.note || '', event }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
}
function formatQuantity(value) { return new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }).format(value); }
function quantityStats(h, from = null, to = today()) { return SyncCore.measurementStats(measurementEntries(h, from, to).map(entry => entry.event)); }
function dueToday(h) { return planned(h, today()); }
function escapeHTML(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function stableJSON(value) {
  if (Array.isArray(value)) return `[${value.map(stableJSON).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${stableJSON(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3200); }
function setAuthMessage(message = '', type = 'info') {
  const el = $('authMessage');
  if (!el) return;
  el.textContent = message;
  el.className = `auth-message ${type}`;
  el.hidden = !message;
}
function setTheme(theme) { state.theme = theme; document.documentElement.dataset.theme = theme; localStorage.setItem('habitflow-theme', theme); $('themeToggle').textContent = theme === 'dark' ? '☼' : '☾'; }
function setSyncStatus(status, message) {
  syncState = status;
  const indicator = $('saveIndicator');
  const labels = { setup: 'Cloud nicht eingerichtet', local: 'Lokal gespeichert', offline: 'Offline · lokal gespeichert', syncing: 'Synchronisiere …', synced: 'Synchronisiert', error: 'Sync fehlgeschlagen' };
  indicator.dataset.state = status;
  indicator.querySelector('span').textContent = message || labels[status] || labels.local;
  indicator.title = message || labels[status] || labels.local;
}
function setTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === tab + 'View'));
  if (tab === 'calendar') renderCalendar();
  if (tab === 'stats') renderStats();
  if (tab === 'tasks') renderTasks();
}
async function refresh() {
  state.records = (await getAll()).map(h => normalizeRecord(h)).filter(isVisibleToCurrentUser);
  const active = state.records.filter(h => !h.deletedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  state.habits = active.filter(h => h.recordType !== 'task');
  state.tasks = active.filter(h => h.recordType === 'task');
  render();
}
function scheduleSync(delay = 700) {
  if (!cloud || !state.user || !navigator.onLine) { if (state.user) setSyncStatus('offline'); return; }
  clearTimeout(syncTimer); syncTimer = setTimeout(() => syncNow().catch(() => {}), delay);
}
function render() {
  const t = today(), plannedList = state.habits.filter(dueToday), done = plannedList.filter(h => completed(h, t)).length;
  $('todayLabel').textContent = new Intl.DateTimeFormat('de-DE', { weekday: 'long' }).format(t).toUpperCase();
  $('todayDate').textContent = fmtDate(t); $('totalHabits').textContent = state.habits.length; $('doneToday').textContent = done;
  $('plannedToday').textContent = ' / ' + plannedList.length; 
  $('todayProgress').textContent = plannedList.length ? (done === plannedList.length ? 'Alles für heute geschafft!' : `${Math.round(done / plannedList.length * 100)} % deiner heutigen Ziele`) : 'Heute steht nichts auf dem Plan.';
  renderHabits(); renderTasks(); if (state.tab === 'calendar') renderCalendar(); if (state.tab === 'stats') renderStats(); renderAuthState();
}
function renderHabits() {
  const list = $('habitList');
  list.innerHTML = '';
  $('emptyHabits').hidden = state.habits.length > 0;
  const currentMonth = new Date(today().getFullYear(), today().getMonth(), 1, 12);
  const firstMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 5, 1, 12);
  const rangeStart = addDays(firstMonth, -((firstMonth.getDay() + 6) % 7));
  const lastDay = addDays(today(), 6 - ((today().getDay() + 6) % 7));
  const weeks = [];
  for (let week = rangeStart; week <= lastDay; week = addDays(week, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(week, i)));
  const weekdayNames = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const monthNames = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const todayKey = key(today());

  state.habits.forEach(h => {
    const card = document.createElement('article');
    card.className = 'habit-card';
    const streak = currentStreak(h);
    const isTodayPlanned = planned(h, today());
    const isTodayDone = completed(h, today());
    let previousMonth = -1;
    const monthCells = weeks.map(week => {
      const month = week[3].getMonth();
      const label = month !== previousMonth ? monthNames[month] : '';
      previousMonth = month;
      return '<span class="habit-grid-month">' + label + '</span>';
    }).join('');

    const dayRows = weekdayNames.map((weekday, row) => {
      const cells = weeks.map(week => {
        const d = week[row], dateKey = key(d);
        const isPlan = planned(h, d), isFuture = d > today(), isDone = completed(h, d);
        const entry = h.completions[dateKey];
        const hasValue = h.trackingType === 'quantity' && typeof entry?.value === 'number' && entry.value > 0 && !entry.deleted;
        let cls = 'habit-grid-day';
        if (!isPlan) cls += ' rest';
        else if (isFuture) cls += ' future';
        else if (isDone) cls += ' done';
        else if (hasValue) cls += ' partial';
        return '<span class="' + cls + '" aria-hidden="true">' + (isDone ? '✓' : '') + '</span>';
      }).join('');
      return '<span class="habit-grid-weekday">' + weekday + '</span>' + cells;
    }).join('');

    const kind = h.trackingType === 'quantity' ? 'Menge · ' + h.unit + (h.dailyTarget ? ' · Tagesziel ' + formatQuantity(h.dailyTarget) + ' ' + h.unit : '') : '';
    const weeklyLabel = h.frequencyType === 'weekly_count' ? ' · ' + weekProgressLabel(h) : '';
    const todayEntry = h.completions[todayKey];
    const todayValue = typeof todayEntry?.value === 'number' && !todayEntry.deleted ? todayEntry.value : 0;
    const quantityTarget = h.dailyTarget || 1;
    const quantityProgress = Math.min(100, Math.max(0, todayValue / quantityTarget * 100));
    const quantityControl = '<div class="quantity-card-control"><button type="button" class="quantity-progress-button' + (isTodayDone ? ' done' : '') + '" data-today-check="' + escapeHTML(h.id) + '" style="--progress:' + quantityProgress + '%" ' + (!isTodayPlanned ? 'disabled' : '') + ' aria-label="' + (isTodayDone ? 'Tagesziel erreicht' : 'Eine ' + escapeHTML(h.unit || 'Einheit') + ' hinzufügen') + '" title="' + (isTodayDone ? 'Tagesziel erreicht' : 'Fortschritt erhöhen') + '"><span>' + (isTodayDone ? '✓' : '+') + '</span></button><span class="quantity-card-count">' + formatQuantity(todayValue) + (h.dailyTarget ? ' / ' + formatQuantity(h.dailyTarget) : '') + ' ' + escapeHTML(h.unit) + '</span></div>';
    const checkButton = h.trackingType === 'quantity' ? quantityControl : '<button type="button" class="habit-check-button' + (isTodayDone ? ' done' : '') + '" data-today-check="' + escapeHTML(h.id) + '" ' + (!isTodayPlanned ? 'disabled' : '') + ' aria-pressed="' + isTodayDone + '" aria-label="' + (isTodayDone ? 'Heutigen Tag als nicht erledigt markieren' : 'Habit für heute abhaken') + '" title="' + (isTodayDone ? 'Für heute erledigt' : 'Für heute abhaken') + '">✓</button>';

    card.innerHTML = '<div class="habit-top"><div class="habit-name-wrap"><div class="habit-streak-badge" aria-label="Aktuelle Streak: ' + streak + '">' + streak + ' <span>🔥</span></div><div><div class="habit-name">' + escapeHTML(h.name) + '</div><div class="habit-frequency">' + frequencyLabel(h) + weeklyLabel + (kind ? ' · ' + escapeHTML(kind) : '') + '</div></div></div>' + checkButton + '</div><div class="habit-divider"></div><div class="habit-grid-scroll" role="img" aria-label="Sechsmonatige Übersicht für ' + escapeHTML(h.name) + '"><div class="habit-grid" style="--habit-weeks:' + weeks.length + '"><span class="habit-grid-corner"></span>' + monthCells + dayRows + '</div></div><div class="habit-bottom"><span class="habit-meta"></span><div class="habit-actions"><button class="tiny-button" data-edit="' + escapeHTML(h.id) + '">Bearbeiten</button></div></div>';
    list.appendChild(card);
  });

  list.querySelectorAll('.habit-card').forEach((card, index) => { card.dataset.habitId = state.habits[index].id; card.tabIndex = 0; card.setAttribute('role','button'); card.setAttribute('aria-label', state.habits[index].name + ' öffnen'); card.addEventListener('click', event => { if (!event.target.closest('button')) openQuantityChart(card.dataset.habitId); }); card.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('button')) { event.preventDefault(); openQuantityChart(card.dataset.habitId); } }); });
  list.querySelectorAll('[data-today-check]').forEach(button => button.addEventListener('click', () => {
    const h = state.habits.find(item => item.id === button.dataset.todayCheck);
    if (!h || !planned(h, today())) return;
    if (h.trackingType === 'quantity') {
      const entry = h.completions[todayKey];
      const current = typeof entry?.value === 'number' && !entry.deleted ? entry.value : 0;
      if (completed(h, today())) { openQuantityEditor(h.id, todayKey, 'home'); return; }
      saveQuantity(h.id, todayKey, current + 1, entry?.note || '').catch(() => toast('Der Wert konnte nicht gespeichert werden.'));
    } else {
      toggleCompletion(h.id, todayKey);
    }
  }));
  list.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openHabit(b.dataset.edit)));
  list.querySelectorAll('[data-delete]').forEach(b => b.addEventListener('click', () => deleteHabit(b.dataset.delete)));
}
function renderTasks() {
  const list = $('taskList');
  list.innerHTML = '';
  $('emptyTasks').hidden = state.tasks.length > 0;
  if (!state.tasks.length) return;
  const ordered = state.tasks.slice().sort((a, b) => {
    const ad = completed(a) ? 1 : 0, bd = completed(b) ? 1 : 0;
    if (ad !== bd) return ad - bd;
    return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31') || a.createdAt.localeCompare(b.createdAt);
  });
  for (const task of ordered) {
    const done = completed(task), overdue = !done && task.dueDate && task.dueDate < key(today());
    const card = document.createElement('article');
    card.className = 'task-card' + (done ? ' task-complete' : '') + (overdue ? ' task-overdue' : '');
    const check = document.createElement('button');
    check.type = 'button'; check.className = 'task-check'; check.dataset.toggleTask = task.id;
    check.setAttribute('aria-pressed', String(done));
    check.setAttribute('aria-label', (done ? 'Aufgabe wieder öffnen: ' : 'Aufgabe erledigen: ') + task.name);
    check.textContent = done ? '✓' : '○';
    const body = document.createElement('div'); body.className = 'task-body';
    const name = document.createElement('div'); name.className = 'task-name'; name.textContent = task.name;
    body.appendChild(name);
    if (task.description) { const note = document.createElement('p'); note.className = 'task-description'; note.textContent = task.description; body.appendChild(note); }
    const meta = document.createElement('small'); meta.className = 'task-meta';
    meta.textContent = task.dueDate ? (overdue ? 'Überfällig · fällig ' : 'Fällig ') + fmtDate(parseKey(task.dueDate)) : 'Kein Fälligkeitsdatum';
    body.appendChild(meta);
    const actions = document.createElement('div'); actions.className = 'task-actions';
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'tiny-button'; edit.dataset.edit = task.id; edit.textContent = 'Bearbeiten';
    const del = document.createElement('button'); del.type = 'button'; del.className = 'tiny-button'; del.dataset.delete = task.id; del.textContent = 'Löschen';
    actions.append(edit, del); card.append(check, body, actions); list.appendChild(card);
  }
  list.querySelectorAll('[data-toggle-task]').forEach(button => button.addEventListener('click', () => toggleTask(button.dataset.toggleTask)));
  list.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => openHabit(button.dataset.edit)));
  list.querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', () => deleteHabit(button.dataset.delete)));
}
async function toggleTask(id) {
  const task = state.tasks.find(item => item.id === id);
  if (!task) return;
  const updatedAt = new Date().toISOString();
  const completions = { ...task.completions, __task__: { done: !completed(task), updatedAt } };
  await persistHabit({ ...task, completions });
}

async function persistHabit(h) {
  const normalized = normalizeRecord({ ...h, updatedAt: new Date().toISOString() }, state.user?.id || ownerOf(h));
  await putRecord(normalized); await refresh(); scheduleSync();
  if ($('quantityDialog')?.open && state.quantityHabitId === normalized.id) renderHabitDetail();
}
async function toggleCompletion(id, dateKey) {
  const h = state.habits.find(x => x.id === id); if (!h) return;
  if (h.trackingType === 'quantity') return;
  const d = parseKey(dateKey); if (!planned(h, d) || d > today()) return;
  const wasDone = completed(h, d), updatedAt = new Date().toISOString();
  const completions = { ...h.completions, [dateKey]: { done: !wasDone, updatedAt } };
  await persistHabit({ ...h, completions });
}
async function saveQuantity(id, dateKey, valueText, noteText = '') {
  const h = state.habits.find(item => item.id === id);
  if (!h || h.trackingType !== 'quantity') return;
  const date = parseKey(dateKey);
  if (!planned(h, date) || date > today()) return;
  const raw = String(valueText ?? '').trim();
  const value = raw === '' ? null : Number(raw);
  if (value !== null && (!Number.isFinite(value) || value < 0)) { toast('Bitte gib eine Zahl ab 0 ein.'); return; }
  const note = String(noteText || '').trim().slice(0, 240), updatedAt = new Date().toISOString();
  const event = value === null && !note ? { deleted: true, updatedAt } : { value, note, updatedAt };
  await persistHabit({ ...h, completions: { ...h.completions, [dateKey]: event } });
}

function dayTotals(date) {
  const plannedHabits = state.habits.filter(h => planned(h, date));
  const done = plannedHabits.filter(h => completed(h, date)).length;
  return { planned: plannedHabits.length, done, open: plannedHabits.length - done };
}
function allHabitsDoneOn(date) {
  const due = state.habits.filter(h => planned(h, date));
  return due.length > 0 && due.every(h => completed(h, date));
}
function calendarStreak() {
  if (!state.habits.length) return 0;
  let date = today(), count = 0;
  // Today is still in progress: keep yesterday's streak until today's habits are all done.
  if (state.habits.some(h => planned(h, date)) && !allHabitsDoneOn(date)) date = addDays(date, -1);
  const earliest = state.habits.reduce((min, h) => h.startDate < min ? h.startDate : min, key(today()));
  for (; key(date) >= earliest; date = addDays(date, -1)) {
    const due = state.habits.some(h => planned(h, date));
    if (!due) continue;
    if (!allHabitsDoneOn(date)) break;
    count++;
  }
  return count;
}
function renderCalendar() {
  const streak = calendarStreak();
  $('calendarStreakValue').textContent = streak + (streak === 1 ? ' Tag' : ' Tage');
  $('calendarStreak').classList.toggle('is-active', streak > 0);
  $('calendarMonth').textContent = fmtMonth(state.month);
  const grid = $('calendarGrid'); grid.innerHTML = '';
  ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].forEach(w => { const el = document.createElement('div'); el.className = 'calendar-weekday'; el.textContent = w; grid.appendChild(el); });
  const first = new Date(state.month.getFullYear(), state.month.getMonth(), 1, 12), offset = (first.getDay() + 6) % 7;
  const daysIn = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 0).getDate();
  for (let i = 0; i < offset; i++) { const e = document.createElement('div'); e.className = 'calendar-day outside'; e.setAttribute('aria-hidden', 'true'); grid.appendChild(e); }
  let monthPlanned = 0, monthDone = 0;
  for (let n = 1; n <= daysIn; n++) {
    const d = new Date(state.month.getFullYear(), state.month.getMonth(), n, 12), totals = dayTotals(d);
    if (d <= today()) { monthPlanned += totals.planned; monthDone += totals.done; }
    const e = document.createElement('button');
    e.type = 'button'; e.className = 'calendar-day';
    if (d > today()) {
      e.classList.add('future');
      if (totals.planned) e.classList.add('planned-future'); else e.classList.add('rest');
    } else if (totals.planned) e.classList.add(totals.open ? (totals.done ? 'partial' : 'missed') : 'completed');
    else e.classList.add('rest');
    if (key(d) === key(today())) e.classList.add('today');
    if (key(d) === state.selectedDate) e.classList.add('selected');
    e.dataset.day = key(d); e.setAttribute('aria-pressed', String(key(d) === state.selectedDate));
    e.setAttribute('aria-label', `${fmtDate(d)}: ${totals.done} erledigt, ${totals.open} offen, ${totals.planned} geplant`);
    e.innerHTML = `<span class="calendar-number">${n}</span><span class="calendar-count">${totals.planned ? `${totals.done}/${totals.planned} erledigt` : '–'}</span><span class="calendar-planned">${totals.planned ? 'Habits' : 'frei'}</span>`;
    e.title = `${fmtDate(d)} · ${totals.done} erledigt · ${totals.open} offen · ${totals.planned} geplant`;
    grid.appendChild(e);
  }
  $('calendarSummary').textContent = `${monthDone} von ${monthPlanned} geplanten Habit-Terminen bis heute erledigt`;
  grid.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => { state.selectedDate = b.dataset.day; renderCalendar(); }));
  renderDayDetail();
}
function renderDayDetail() {
  const detail = $('dayDetail'); if (!state.selectedDate) state.selectedDate = key(today());
  const date = parseKey(state.selectedDate), due = state.habits.filter(h => planned(h, date));
  const totals = dayTotals(date);
  detail.innerHTML = `<div class="day-detail-heading"><div><p class="eyebrow">TAGESDETAIL</p><h3>${fmtDate(date)}</h3></div><span class="day-detail-count">${totals.done} erledigt · ${totals.open} offen · ${totals.planned} geplant</span></div>`;
  if (!due.length) { detail.insertAdjacentHTML('beforeend', '<p class="muted">Für diesen Tag ist kein Habit geplant.</p>'); return; }
  const list = document.createElement('div'); list.className = 'day-habit-list';
  for (const h of due) {
    const done = completed(h, date), isFuture = date > today(), row = document.createElement('div');
    row.className = `day-habit-row${done ? ' is-done' : ''}${h.trackingType === 'quantity' ? ' quantity-row' : ''}`;
    if (h.trackingType === 'quantity') {
      const entry = h.completions[key(date)], value = typeof entry?.value === 'number' && !entry.deleted ? String(entry.value) : '';
      const goalText = h.dailyTarget ? `${value ? formatQuantity(Number(value)) : '0'} / ${formatQuantity(h.dailyTarget)} ${h.unit}${done ? ' · Ziel erreicht' : ' · Ziel offen'}` : (entry?.done && value === '' ? 'Früher als Checkbox abgehakt; kein Mengenwert vorhanden.' : (value !== '' ? `${formatQuantity(Number(value))} ${h.unit}${done ? ' · erledigt' : ' · Teilwert'}` : 'Noch kein Wert eingetragen.'));
      row.innerHTML = `<span class="day-habit-status" aria-hidden="true">${done ? '✓' : (value !== '' ? '·' : '○')}</span><div class="day-habit-content"><div class="day-habit-name">${escapeHTML(h.name)} <span class="quantity-unit">(${escapeHTML(h.unit)})</span></div><small class="quantity-progress">${escapeHTML(goalText)}</small><button class="day-toggle quantity-save" type="button" data-edit-quantity="${escapeHTML(h.id)}" ${isFuture ? 'disabled' : ''}>Menge ändern</button></div>`;
    } else {
      row.innerHTML = `<span class="day-habit-status" aria-hidden="true">${done ? '✓' : '○'}</span><span class="day-habit-name">${escapeHTML(h.name)}</span><button class="day-toggle ${done ? 'done' : ''}" type="button" data-detail-habit="${escapeHTML(h.id)}" ${isFuture ? 'disabled' : ''} aria-pressed="${done}" aria-label="${done ? 'Erledigt markieren als offen' : 'Habit als erledigt markieren'}: ${escapeHTML(h.name)}">${done ? 'Erledigt' : 'Abhaken'}</button>`;
    }
    list.appendChild(row);
  }
  detail.appendChild(list);
  list.querySelectorAll('[data-detail-habit]').forEach(b => b.addEventListener('click', () => toggleCompletion(b.dataset.detailHabit, state.selectedDate)));
  list.querySelectorAll('[data-edit-quantity]').forEach(b => b.addEventListener('click', () => openQuantityEditor(b.dataset.editQuantity, state.selectedDate, 'calendar')));
}
function renderStats() {
  const habits = state.habits, all = habits.reduce((a, h) => { const r = rate(h); a.done += r.done; a.total += r.total; return a; }, { done: 0, total: 0 });
  const pct = all.total ? Math.round(all.done / all.total * 100) : 0;
  const longestHabit = habits.reduce((best, h) => !best || longestStreak(h) > longestStreak(best) ? h : best, null);
  const longest = longestHabit ? longestStreak(longestHabit) : 0;
  const longestUnit = longestHabit?.frequencyType === 'weekly_count' ? 'Wochen' : 'Tage';
  const longestName = longestHabit ? escapeHTML(longestHabit.name) : 'Noch kein Habit';
  $('statsOverview').innerHTML = `<div class="stat-tile"><span class="stat-label">Gesamte Erfüllungsquote</span><strong>${pct}%</strong></div><div class="stat-tile"><span class="stat-label">Erledigte Einheiten</span><strong>${all.done}</strong></div><div class="stat-tile stat-longest-streak"><span class="stat-label">🔥 Längste Streak</span><strong>${longest} ${longestUnit}</strong><span class="stat-streak-habit">${longestName}</span></div>`;
  const list = $('statsList'); list.innerHTML = '';
  if (!habits.length) { list.innerHTML = '<p class="muted">Noch keine Daten. Füge ein Habit hinzu.</p>'; return; }
  habits.forEach(h => {
    const r = rate(h), row = document.createElement('div');
    row.className = 'stats-row';
    row.innerHTML = `<div class="stats-habit">${escapeHTML(h.name)}<div class="muted small">${h.trackingType === 'quantity' ? 'Mengenverlauf · ' + escapeHTML(h.unit) : 'Aktuell: ' + currentStreak(h) + ' · Rekord: ' + longestStreak(h)}</div></div><div class="progress-track"><div class="progress-fill" style="width:${r.percent}%"></div></div><div class="stats-number">${r.percent}%</div><div class="stats-number">${r.done}/${r.total}</div>`;
    list.appendChild(row);
  });
}
function openQuantityEditor(id, dateKey, origin='detail') {
  const h=state.habits.find(item=>item.id===id);
  if(!h||h.trackingType!=='quantity'||!planned(h,parseKey(dateKey))||parseKey(dateKey)>today())return;
  state.quantityEditId=id;state.quantityEditDate=dateKey;state.quantityEditOrigin=origin;
  const entry=h.completions[dateKey],value=typeof entry?.value==='number'&&!entry.deleted?entry.value:0;
  $('quantityEditTitle').textContent=h.name;
  $('quantityEditDate').textContent=fmtDate(parseKey(dateKey));
  $('quantityEditUnit').textContent=h.unit||'Einheiten';
  $('quantityEditValue').value=String(value);
  $('quantityEditNote').value=entry?.note||'';
  if(!$('quantityEditDialog').open)$('quantityEditDialog').showModal();
}
async function commitQuantityEditor() {
  const id=state.quantityEditId,dateKey=state.quantityEditDate;
  if(!id||!dateKey)return;
  const value=$('quantityEditValue').value;
  if(value.trim()===''||!Number.isFinite(Number(value))||Number(value)<0){toast('Bitte gib eine gültige Zahl ab 0 ein.');return;}
  try {
    await saveQuantity(id,dateKey,value,$('quantityEditNote').value);
    $('quantityEditDialog').close();
    if(state.quantityEditOrigin==='detail'&&$('quantityDialog').open)renderHabitDetail();
    if(state.tab==='calendar')renderCalendar();
  } catch {toast('Der Wert konnte nicht gespeichert werden.');}
}
function openQuantityChart(id) {
  state.quantityHabitId=id; state.quantityPeriod=180; state.historyMonth=new Date(today().getFullYear(),today().getMonth(),1,12); renderHabitDetail();
  if (!$('quantityDialog').open) $('quantityDialog').showModal();
}
function renderHabitDetail() {
  const h=state.habits.find(item=>item.id===state.quantityHabitId); if(!h)return;
  const quantity=h.trackingType==='quantity', period=Math.max(30,Math.min(365,Number(state.quantityPeriod)||180));
  const end=today(),start=addDays(end,-(period-1));
  $('quantityDialogTitle').textContent=h.name;
  const habitRate=rate(h);
  $('habitDetailStats').innerHTML='<div><span>Gestartet am</span><strong>'+fmtDate(parseKey(h.startDate))+'</strong></div><div><span>Längste Streak</span><strong>'+longestStreak(h)+(h.frequencyType==='weekly_count'?' Wochen':' Tage')+'</strong></div><div><span>Erfüllungsquote</span><strong>'+habitRate.percent+'% ('+habitRate.done+'/'+habitRate.total+')</strong></div>';
  $('quantityPeriodLabel').textContent=quantity?'Zeitraum: '+period+' Tage · '+h.unit+'. Mit dem Regler lässt sich der Zeitraum verändern.':'Vergangene geplante Tage der letzten '+period+' Tage. Klicke einen Tag an, um ihn abzuhaken oder rückgängig zu machen.';
  $('quantityPeriods').hidden=!quantity; $('quantitySummary').hidden=!quantity; $('quantityChart').hidden=!quantity;
  if(quantity){$('quantityPeriodRange').value=String(period);$('quantityPeriodValue').textContent=period+' Tage';}
  const historyMonth=state.historyMonth||new Date(end.getFullYear(),end.getMonth(),1,12);
  const first=new Date(historyMonth.getFullYear(),historyMonth.getMonth(),1,12);
  const offset=(first.getDay()+6)%7,daysInMonth=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
  const cells=[];
  for(let i=0;i<offset;i++)cells.push('<span class="history-calendar-empty" aria-hidden="true"></span>');
  for(let n=1;n<=daysInMonth;n++){
    const d=new Date(first.getFullYear(),first.getMonth(),n,12),k=key(d),isPlan=planned(h,d),isFuture=d>end,done=completed(h,d),e=h.completions[k],raw=typeof e?.value==='number'&&!e.deleted?e.value:0,hasValue=raw>0,v=formatQuantity(raw),unitLabel=escapeHTML(h.unit||'Wiederholungen');
    const isToday=k===key(end);\n    const cls='history-day history-calendar-day'+(isPlan?(done?' done':quantity&&hasValue?' quantity-history-partial':' open'):' rest')+(isFuture?' future':'')+(isToday?' current-day':'')+(quantity?' quantity-history-day':'');
    const value=quantity&&hasValue?'<span class="history-quantity-separator"></span><strong class="history-quantity-value">'+v+'</strong><small class="history-quantity-unit">'+unitLabel+'</small>':'';
    const label=fmtDate(d)+(isPlan?(quantity&&hasValue?': '+v+' '+h.unit:': '+(done?'erledigt':'offen')):': nicht geplant');
    cells.push('<button type="button" class="'+cls+'" '+(isPlan&&!isFuture?'data-history-date="'+k+'"':'disabled')+' title="'+label+'" aria-label="'+label+'"><span class="history-date">'+n+'</span>'+(isToday?'<small class="history-today-label">TODAY</small>':'')+value+'</button>');
  }
  $('habitHistory').innerHTML='<div class="history-month-nav"><button type="button" class="secondary-button" data-history-prev aria-label="Vorheriger Monat">‹</button><strong>'+fmtMonth(first)+'</strong><button type="button" class="secondary-button" data-history-next '+(first.getFullYear()===end.getFullYear()&&first.getMonth()===end.getMonth()?'disabled':'')+' aria-label="Nächster Monat">›</button></div><div class="history-weekdays">'+['Mo','Di','Mi','Do','Fr','Sa','So'].map(day=>'<span>'+day+'</span>').join('')+'</div><div class="history-grid history-calendar-grid">'+cells.join('')+'</div><div class="history-legend"><span><i class="history-legend-dot editable"></i> Vergangener Tag – änderbar</span><span><i class="history-legend-dot locked"></i> Nicht geplant / Zukunft</span></div>';
  $('habitHistory').querySelector('[data-history-prev]').addEventListener('click',()=>{state.historyMonth=new Date(first.getFullYear(),first.getMonth()-1,1,12);renderHabitDetail();});
  $('habitHistory').querySelector('[data-history-next]').addEventListener('click',()=>{if(first.getFullYear()===end.getFullYear()&&first.getMonth()===end.getMonth())return;state.historyMonth=new Date(first.getFullYear(),first.getMonth()+1,1,12);renderHabitDetail();});
  $('habitHistory').querySelectorAll('[data-history-date]').forEach(btn=>btn.addEventListener('click',async()=>{const k=btn.dataset.historyDate;if(quantity){openQuantityEditor(h.id,k,'detail');}else await toggleCompletion(h.id,k);}));
  if(quantity)renderQuantityChart();
}
function renderQuantityChart(selectedIndex=null) {
  const h=state.habits.find(item=>item.id===state.quantityHabitId);if(!h)return;
  const period=Math.max(30,Math.min(365,Number(state.quantityPeriod)||180)),end=today(),start=addDays(end,-(period-1)),entries=measurementEntries(h,start,end),values=entries.map(e=>e.value);
  const average=values.length?values.reduce((a,b)=>a+b,0)/values.length:0;
  $('quantitySummary').innerHTML='<div><span>Einträge</span><strong>'+entries.length+' Tage</strong></div><div><span>Durchschnitt</span><strong>'+formatQuantity(average)+' '+escapeHTML(h.unit)+'</strong></div><div><span>Bestwert</span><strong>'+formatQuantity(Math.max(0,...values))+' '+escapeHTML(h.unit)+'</strong></div>';
  const W=640,H=250,L=58,R=616,T=28,B=208,pw=R-L,ph=B-T,max=Math.max(1,...values)*1.12,x=date=>L+dayDiff(parseKey(date),start)/(period-1)*pw,y=value=>B-value/max*ph;
  const grid=[0,max/2,max].map(v=>'<line x1="'+L+'" y1="'+y(v)+'" x2="'+R+'" y2="'+y(v)+'" class="chart-gridline"/><text x="'+(L-8)+'" y="'+(y(v)+4)+'" text-anchor="end" class="chart-label">'+formatQuantity(v)+'</text>').join('');
  const pts=entries.map(e=>x(e.date)+','+y(e.value)).join(' '),line=entries.length>1?'<polyline points="'+pts+'" class="chart-line"/>':'';
  const dots=entries.map((e,i)=>'<circle cx="'+x(e.date)+'" cy="'+y(e.value)+'" r="4" class="chart-point" data-chart-point="'+i+'"/>').join('');
  const active=selectedIndex===null?entries.length-1:selectedIndex;
  const labelFor=i=>{const e=entries[i];if(!e)return '';const bx=Math.max(L,Math.min(R-66,x(e.date)-33)),by=Math.max(3,y(e.value)-31);return '<g class="chart-value-label"><line x1="'+x(e.date)+'" y1="'+T+'" x2="'+x(e.date)+'" y2="'+(y(e.value)-10)+'" class="chart-guide"/><rect x="'+bx+'" y="'+by+'" width="66" height="23" rx="6" class="chart-value-bg"/><text x="'+(bx+33)+'" y="'+(by+16)+'" text-anchor="middle" class="chart-value-text">'+formatQuantity(e.value)+'</text></g>';};
  const selected=entries.length?(active===entries.length-1?labelFor(active):labelFor(entries.length-1)+labelFor(active)): '';
  const ticks=[start,addDays(start,Math.floor((period-1)/2)),end].map(d=>'<text x="'+x(key(d))+'" y="'+(B+23)+'" text-anchor="middle" class="chart-label">'+new Intl.DateTimeFormat('de-DE',{day:'2-digit',month:'2-digit'}).format(d)+'</text>').join('');
  $('quantityChart').innerHTML='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Interaktiver täglicher Verlauf von '+escapeHTML(h.name)+'"><text x="12" y="16" class="chart-label">'+escapeHTML(h.unit)+' pro Tag</text>'+grid+'<line x1="'+L+'" y1="'+T+'" x2="'+L+'" y2="'+B+'" class="chart-axis"/><line x1="'+L+'" y1="'+B+'" x2="'+R+'" y2="'+B+'" class="chart-axis"/>'+line+dots+selected+ticks+'</svg>'+(entries.length?'':'<p class="muted">Noch keine Mengenwerte eingetragen.</p>');
  const svg=$('quantityChart').querySelector('svg');
  if(svg&&entries.length)svg.addEventListener('click',event=>{const rect=svg.getBoundingClientRect(),viewX=(event.clientX-rect.left)/rect.width*W;let nearest=0,distance=Infinity;entries.forEach((entry,i)=>{const d=Math.abs(x(entry.date)-viewX);if(d<distance){distance=d;nearest=i;}});renderQuantityChart(nearest);});
}
function setEntryType() {
  const isTask = $('entryType').value === 'task';
  $('habitFields').hidden = isTask;
  $('taskFields').hidden = !isTask;
  $('habitDialogTitle').textContent = isTask ? ($('habitId').value ? 'Aufgabe bearbeiten' : 'Aufgabe erstellen') : ($('habitId').value ? 'Habit bearbeiten' : 'Habit erstellen');
  $('habitNameLabel').textContent = isTask ? 'Aufgabe' : 'Name des Habits';
  $('habitName').placeholder = isTask ? 'z. B. Sporttasche packen' : 'z. B. Zahnseide benutzen';
}
function setFrequencyFields() {
  const type = $('habitFrequency').value;
  $('weekdayFields').hidden = type !== 'weekdays';
  $('weeklyTargetFields').hidden = type !== 'weekly_count';
  $('intervalFields').hidden = type !== 'interval';
}
function openHabit(id = null, forcedType = null) {
  const h = id ? state.records.find(item => item.id === id) : null;
  $('habitForm').reset(); $('editDeleteRow').hidden = !h || h.recordType === 'task'; $('habitId').value = h ? h.id : '';
  $('entryType').value = forcedType || h?.recordType || 'habit';
  $('entryType').disabled = Boolean(h);
  $('habitName').value = h ? h.name : '';
  $('taskDescription').value = h?.description || '';
  $('taskDueDate').value = h?.dueDate || '';
  $('habitTrackingType').value = h?.trackingType || 'checkbox';
  $('habitUnit').value = h?.unit || '';
  $('habitDailyTarget').value = h?.dailyTarget ?? '';
  $('quantityHabitFields').hidden = $('habitTrackingType').value !== 'quantity';
  const frequency = $('habitFrequency');
  frequency.querySelectorAll('option[data-legacy]').forEach(option => option.remove());
  if (h?.frequencyType === 'interval') {
    const option = document.createElement('option'); option.value = 'interval'; option.dataset.legacy = 'true';
    option.textContent = 'Bisher: alle ' + h.intervalDays + ' Tage'; frequency.appendChild(option);
  }
  frequency.value = h?.frequencyType || 'daily';
  $('habitInterval').value = h?.intervalDays || 1;
  $('weeklyTarget').value = h?.weeklyTarget || 3;
  document.querySelectorAll('[name="habitWeekday"]').forEach(input => { input.checked = (h?.weekdays || []).includes(Number(input.value)); });
  if (h && !h.frequencyType && h.intervalDays > 1) {
    const option = document.createElement('option'); option.value = 'interval'; option.dataset.legacy = 'true';
    option.textContent = 'Bisher: alle ' + h.intervalDays + ' Tage'; frequency.appendChild(option); frequency.value = 'interval';
  }
  $('habitStart').value = h?.startDate || key(today());
  setEntryType(); setFrequencyFields();
  $('habitDialog').showModal(); $('habitName').focus();
}
async function saveHabit(e) {
  e.preventDefault();
  const id = $('habitId').value, name = $('habitName').value.trim(), existing = state.records.find(item => item.id === id), now = new Date().toISOString();
  if (!name) { $('habitName').focus(); toast('Bitte gib einen Namen ein.'); return; }
  if ($('entryType').value === 'task') {
    const task = existing ? { ...existing } : { id: crypto.randomUUID(), createdAt: now, updatedAt: now, completions: {}, ...(state.user ? { localOwner: state.user.id } : {}) };
    Object.assign(task, { recordType: 'task', name, description: $('taskDescription').value.trim().slice(0, 500), dueDate: $('taskDueDate').value || '', startDate: task.startDate || key(today()), intervalDays: 1, frequencyType: 'daily', weekdays: [], weeklyTarget: 1, trackingType: 'checkbox', unit: '', dailyTarget: null, clientSchema: 3, deletedAt: undefined });
    await persistHabit(task); $('habitDialog').close(); toast(existing ? 'Aufgabe aktualisiert' : 'Aufgabe erstellt'); return;
  }
  const startDate = $('habitStart').value, frequencyType = $('habitFrequency').value;
  const intervalDays = frequencyType === 'interval' ? Number($('habitInterval').value) : 1;
  const weekdays = frequencyType === 'weekdays' ? [...document.querySelectorAll('[name="habitWeekday"]:checked')].map(input => Number(input.value)).sort((a, b) => a - b) : [];
  const weeklyTarget = frequencyType === 'weekly_count' ? Number($('weeklyTarget').value) : 1;
  if (!startDate) { $('habitStart').focus(); toast('Bitte wähle den ersten Habit-Tag.'); return; }
  if (frequencyType === 'weekdays' && !weekdays.length) { toast('Wähle mindestens einen Wochentag.'); return; }
  if (frequencyType === 'weekly_count' && (!Number.isInteger(weeklyTarget) || weeklyTarget < 1 || weeklyTarget > 7)) { $('weeklyTarget').focus(); toast('Die Anzahl muss zwischen 1 und 7 Tagen liegen.'); return; }
  if (frequencyType === 'interval' && (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365)) { $('habitInterval').focus(); toast('Bitte überprüfe das bisherige Intervall.'); return; }
  const trackingType = $('habitTrackingType').value === 'quantity' ? 'quantity' : 'checkbox';
  const unit = trackingType === 'quantity' ? $('habitUnit').value.trim().slice(0, 24) : '';
  const targetText = $('habitDailyTarget').value.trim();
  const dailyTarget = trackingType === 'quantity' && targetText ? Number(targetText) : null;
  if (trackingType === 'quantity' && !unit) { $('habitUnit').focus(); toast('Bitte gib eine Einheit an, zum Beispiel Wiederholungen oder km.'); return; }
  if (dailyTarget !== null && (!Number.isFinite(dailyTarget) || dailyTarget <= 0)) { $('habitDailyTarget').focus(); toast('Das Tagesziel muss größer als 0 sein.'); return; }
  const habit = existing ? { ...existing } : { id: crypto.randomUUID(), createdAt: now, updatedAt: now, completions: {}, ...(state.user ? { localOwner: state.user.id } : {}) };
  Object.assign(habit, { recordType: 'habit', name, intervalDays, frequencyType, weekdays, weeklyTarget, startDate, trackingType, unit, dailyTarget, description: '', dueDate: '', clientSchema: 3, deletedAt: undefined });
  await persistHabit(habit); $('habitDialog').close(); toast(existing ? 'Habit aktualisiert' : 'Habit erstellt');
}

function showAppDialog({ title = 'Bestätigung', message, confirmText = 'Bestätigen', cancelText = 'Abbrechen', danger = false, input = false, placeholder = '' }) {
  const dialog = $('appConfirmDialog'), form = $('appConfirmForm'), field = $('appConfirmInput');
  $('appConfirmTitle').textContent = title;
  $('appConfirmMessage').textContent = message;
  $('appConfirmAccept').textContent = confirmText;
  $('appConfirmCancel').textContent = cancelText;
  $('appConfirmAccept').classList.toggle('danger-button', danger);
  $('appConfirmAccept').classList.toggle('primary-button', !danger);
  field.hidden = !input;
  field.value = '';
  field.placeholder = placeholder;
  dialog.showModal();
  if (input) field.focus();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve({
      confirmed: dialog.returnValue === 'confirm',
      value: field.value
    }), { once: true });
  });
}
async function appConfirm(message, options = {}) {
  const result = await showAppDialog({ message, ...options });
  return result.confirmed;
}
async function appPrompt(message, options = {}) {
  const result = await showAppDialog({ message, input: true, ...options });
  return result.confirmed ? result.value : null;
}

async function deleteHabit(id) {
  const h = state.records.find(x => x.id === id);
  if (!h || !(await appConfirm('Möchtest du „' + h.name + '“ wirklich löschen? Alle zugehörigen Einträge gehen dabei verloren.', { title: 'Habit löschen', confirmText: 'Löschen', danger: true }))) return;
  const now = new Date().toISOString();
  await persistHabit({ ...h, updatedAt: now, deletedAt: now });
  $('habitDialog').close();
  toast(h.recordType === 'task' ? 'Aufgabe gelöscht' : 'Habit gelöscht');
}
async function resetProfile(mode) {
  const now = new Date().toISOString(), start = key(today());
  const active = state.records.filter(record => !record.deletedAt);
  if (!active.length) { toast('Es gibt keine Profildaten zum Zurücksetzen.'); return; }
  if (mode === 'progress') {
    const habits = active.filter(record => record.recordType !== 'task');
    if (!habits.length) { toast('Es sind keine Habits vorhanden.'); return; }
    if (!(await appConfirm('Wirklich den Fortschritt aller ' + habits.length + ' Habits löschen? Alle Habits starten ab heute neu. Aufgaben bleiben erhalten.', { title: 'Fortschritt zurücksetzen', confirmText: 'Zurücksetzen', danger: true }))) return;
    const updated = active.map(record => record.recordType === 'task'
      ? record
      : { ...record, startDate: start, completions: Object.fromEntries(Object.keys(record.completions || {}).map(date => [date, { deleted: true, updatedAt: now }])), createdAt: now, updatedAt: now, deletedAt: undefined });
    await putRecords(updated);
    await refresh();
    scheduleSync(100);
    $('settingsDialog').close();
    toast('Fortschritt zurückgesetzt. Deine Habits starten heute neu.');
    return;
  }
  if (!(await appConfirm('ACHTUNG: Wirklich alle ' + active.length + ' Habits und Aufgaben samt Verlauf löschen? Dein Konto bleibt bestehen.', { title: 'Profil vollständig zurücksetzen', confirmText: 'Weiter', danger: true }))) return;
  if (await appPrompt('Gib ZURÜCKSETZEN ein, um dein Profil vollständig zu leeren:', { title: 'Löschen bestätigen', confirmText: 'Profil leeren', danger: true, placeholder: 'ZURÜCKSETZEN' }) !== 'ZURÜCKSETZEN') {
    toast('Zurücksetzen abgebrochen.');
    return;
  }
  const deleted = active.map(record => ({ ...record, updatedAt: now, deletedAt: now }));
  await putRecords(deleted);
  await refresh();
  scheduleSync(100);
  $('settingsDialog').close();
  toast('Profil zurückgesetzt. Du kannst neu anfangen.');
}
function exportBackup() {
  const backupHabits = state.records.filter(h => !h.deletedAt).map(({ localOwner, deletedAt, clientSchema, ...h }) => h);
  const payload = { app: 'HabitFlow', schemaVersion: 3, exportedAt: new Date().toISOString(), habits: backupHabits };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `habitflow-backup-${key(today())}.json`; a.click(); URL.revokeObjectURL(url); toast('Backup wurde erstellt');
}
async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'HabitFlow' || ![1, 2, 3].includes(data.schemaVersion) || !Array.isArray(data.habits)) throw Error('Ungültiges Backup-Format');
    const now = new Date().toISOString();
    const clean = data.habits.map(h => {
      if (typeof h.id !== 'string' || typeof h.name !== 'string' || !Number.isInteger(h.intervalDays) || h.intervalDays < 1 || h.intervalDays > 365 || !/^\d{4}-\d{2}-\d{2}$/.test(h.startDate) || !h.completions || typeof h.completions !== 'object') throw Error('Das Backup enthält ungültige Habit-Daten');
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(h.id) ? h.id : crypto.randomUUID();
      return normalizeRecord({ ...h, id: uuid, name: h.name.slice(0, 60), createdAt: h.createdAt || now, updatedAt: now }, state.user?.id || null);
    });
    if (!(await appConfirm(`Backup mit ${clean.length} Einträgen importieren? Deine aktuellen Habits und Aufgaben werden ersetzt. Bei angemeldetem Konto werden entfernte Einträge als Löschungen synchronisiert.`, { title: 'Backup importieren', confirmText: 'Importieren', danger: true }))) return;
    const allRecords = (await getAll()).map(h => normalizeRecord(h));
    const current = allRecords.filter(isVisibleToCurrentUser), importedIds = new Set(clean.map(h => h.id));
    const tombstones = current.filter(h => !importedIds.has(h.id)).map(h => ({ ...h, updatedAt: now, deletedAt: now }));
    const otherAccounts = allRecords.filter(h => !isVisibleToCurrentUser(h));
    await replaceRecords([...otherAccounts, ...tombstones, ...clean]); await refresh(); scheduleSync(); $('settingsDialog').close(); toast('Backup erfolgreich importiert');
  } catch (err) { toast(err.message || 'Import fehlgeschlagen'); }
}

function rowToHabit(row) {
  return normalizeRecord({ id: row.id, recordType: row.record_type, name: row.name, description: row.description, dueDate: row.due_date, frequencyType: row.frequency_type, weekdays: row.weekdays, weeklyTarget: row.weekly_target, intervalDays: row.interval_days, startDate: row.start_date, trackingType: row.tracking_type, unit: row.unit, dailyTarget: row.daily_target, clientSchema: row.client_schema, completions: row.completions, createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at }, row.user_id);
}
function habitToRow(h, userId = state.user.id) {
  return { id: h.id, user_id: userId, record_type: h.recordType || 'habit', name: h.name, description: h.description || '', due_date: h.dueDate || null, frequency_type: h.frequencyType || 'daily', weekdays: h.weekdays || [], weekly_target: h.weeklyTarget || 3, interval_days: h.intervalDays || 1, start_date: h.startDate, tracking_type: h.trackingType || 'checkbox', unit: h.unit || '', daily_target: h.dailyTarget ?? null, client_schema: 3, completions: h.completions, created_at: h.createdAt, updated_at: h.updatedAt, deleted_at: h.deletedAt || null };
}
function remoteEqual(local, remote, userId = state.user.id) {
  const a = habitToRow(local, userId), b = { ...remote };
  return a.id === b.id && a.user_id === b.user_id && a.record_type === b.record_type && a.name === b.name && a.description === b.description && a.due_date === b.due_date && a.frequency_type === b.frequency_type && stableJSON(a.weekdays) === stableJSON(b.weekdays) && a.weekly_target === b.weekly_target && a.interval_days === b.interval_days && a.start_date === b.start_date && a.tracking_type === b.tracking_type && a.unit === b.unit && a.daily_target === b.daily_target && a.client_schema === b.client_schema && a.updated_at === b.updated_at && a.deleted_at === b.deleted_at && stableJSON(a.completions) === stableJSON(b.completions);
}
async function syncNow() {
  if (!cloud || !state.user) return;
  if (syncInProgress) { syncRequested = true; return; }
  if (!navigator.onLine) { setSyncStatus('offline'); return; }
  const syncUser = state.user;
  syncInProgress = true; setSyncStatus('syncing');
  try {
    const { data: remoteRows, error } = await cloud.from('habits').select('*').eq('user_id', syncUser.id);
    if (error) throw error;
    if (state.user?.id !== syncUser.id) return;
    let allLocal = (await getAll()).map(h => normalizeRecord(h));
    const guestRecords = allLocal.filter(h => !ownerOf(h));
    const ownedRecords = allLocal.filter(h => ownerOf(h) === syncUser.id);
    const foreignRecords = allLocal.filter(h => ownerOf(h) && ownerOf(h) !== syncUser.id);
    const initKey = `sync-initialized:${syncUser.id}`;
    const initialized = await getMeta(initKey);
    let currentLocal = [...ownedRecords];
    let unclaimedGuest = [];
    if (guestRecords.length) {
      const decisionsKey = `guest-decisions:${syncUser.id}`;
      const decisions = await getMeta(decisionsKey) || {};
      const undecided = guestRecords.filter(h => !decisions[h.id]);
      if (undecided.length) {
        const importGuest = await appConfirm(`Es gibt ${undecided.filter(h => !h.deletedAt).length} lokale Habits ohne Konto-Zuordnung. Sollen sie mit ${syncUser.email || 'diesem Konto'} zusammengeführt werden? Lokale und Cloud-Habits werden addiert; gleiche IDs werden nach Änderungszeitpunkt abgeglichen.`, { title: 'Lokale Habits übernehmen', confirmText: 'Zusammenführen' });
        for (const h of undecided) decisions[h.id] = importGuest ? 'import' : 'keep-local';
        await setMeta(decisionsKey, decisions);
      }
      const imported = guestRecords.filter(h => decisions[h.id] === 'import').map(h => ({ ...h, localOwner: syncUser.id }));
      unclaimedGuest = guestRecords.filter(h => decisions[h.id] !== 'import');
      currentLocal = [...currentLocal, ...imported];
    }
    const remote = (remoteRows || []).map(rowToHabit);
    if (!initialized && !currentLocal.length && remote.length) {
      const downloaded = remote.map(h => ({ ...h, localOwner: syncUser.id }));
      if (state.user?.id !== syncUser.id) return;
      await putRecords([...foreignRecords, ...unclaimedGuest, ...downloaded]);
      await setMeta(initKey, true); await refresh();
      setSyncStatus('synced', 'Cloud-Daten geladen'); return;
    }
    const merged = SyncCore.mergeHabitLists(currentLocal, remote).map(h => normalizeRecord(h, syncUser.id));
    const remoteById = new Map(remoteRows.map(r => [r.id, r]));
    const toUpload = merged.filter(h => !remoteById.has(h.id) || !remoteEqual(h, remoteById.get(h.id), syncUser.id));
    if (state.user?.id !== syncUser.id) return;
    await putRecords([...foreignRecords, ...unclaimedGuest, ...merged]); await refresh();
    if (toUpload.length) {
      if (state.user?.id !== syncUser.id) return;
      const { error: upsertError } = await cloud.from('habits').upsert(toUpload.map(h => habitToRow(h, syncUser.id)), { onConflict: 'id' });
      if (upsertError) throw upsertError;
    }
    await setMeta(initKey, true);
    setSyncStatus('synced', toUpload.length ? `Synchronisiert · ${toUpload.length} Änderung(en)` : 'Synchronisiert');
  } catch (error) {
    console.error('HabitFlow sync error', error);
    setSyncStatus(navigator.onLine ? 'error' : 'offline');
    if (navigator.onLine) toast(`Synchronisierung fehlgeschlagen: ${error.message || 'Verbindung prüfen'}`);
  } finally {
    syncInProgress = false;
    if (syncRequested || (state.user && state.user.id !== syncUser.id)) { syncRequested = false; scheduleSync(100); }
  }
}
function subscribeRealtime() {
  if (!cloud || !state.user) return;
  if (realtimeChannel) cloud.removeChannel(realtimeChannel);
  realtimeChannel = cloud.channel(`habits-${state.user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'habits', filter: `user_id=eq.${state.user.id}` }, () => scheduleSync(350))
    .subscribe();
}
async function handleAuthChange(session) {
  state.user = session?.user || null; renderAuthState();
  if (state.user) { await refresh(); subscribeRealtime(); await syncNow(); }
  else { if (realtimeChannel && cloud) { await cloud.removeChannel(realtimeChannel); realtimeChannel = null; } await refresh(); setSyncStatus(cloud ? 'local' : 'setup'); }
}
function renderAuthState() {
  const config = window.HABITFLOW_SUPABASE_CONFIG || {};
  const hasConfig = !!(config.url && config.anonKey), authState = $('authState'), help = $('syncHelp');
  if (!hasConfig) {
    authState.textContent = 'Cloud nicht eingerichtet'; authState.dataset.state = 'setup'; help.textContent = 'Die Cloud wurde vom Betreiber noch nicht eingerichtet. Deine Habits bleiben auf diesem Gerät gespeichert.';
    $('authEmail').disabled = $('authPassword').disabled = $('signInButton').disabled = $('signUpButton').disabled = true; $('signOutButton').hidden = true;
    setSyncStatus('setup'); return;
  }
  if (!cloud) {
    authState.textContent = 'Cloud nicht verfügbar'; authState.dataset.state = 'offline'; help.textContent = navigator.onLine ? 'Der Cloud-Dienst konnte nicht geladen werden. Deine Habits bleiben lokal gespeichert. Prüfe die Verbindung und lade die App erneut.' : 'Du bist offline. Die Anmeldung und Synchronisierung sind wieder verfügbar, sobald du online bist.';
    $('authEmail').disabled = $('authPassword').disabled = $('signInButton').disabled = $('signUpButton').disabled = true; $('signOutButton').hidden = true; return;
  }
  $('authEmail').disabled = $('authPassword').disabled = !!state.user || authBusy;
  $('signInButton').disabled = $('signUpButton').disabled = !!state.user || authBusy;
  $('signOutButton').hidden = !state.user;
  if (authBusy) { authState.textContent = 'Bitte warten …'; authState.dataset.state = 'pending'; help.textContent = 'Deine Anfrage wird verarbeitet.'; }
  else if (state.user) { authState.textContent = `Angemeldet als ${state.user.email || 'HabitFlow-Konto'}`; authState.dataset.state = 'signed-in'; help.textContent = 'Dieses Gerät ist mit deinem Konto verbunden. Deine Änderungen werden bei bestehender Internetverbindung automatisch synchronisiert.'; }
  else { authState.textContent = 'Nicht angemeldet'; authState.dataset.state = 'signed-out'; help.textContent = 'Erstelle ein Konto oder melde dich an. Verwende auf allen Geräten dieselbe E-Mail-Adresse und dasselbe Passwort.'; }
}
async function signIn() {
  const emailInput = $('authEmail'), passwordInput = $('authPassword');
  const email = emailInput.value.trim(), password = passwordInput.value;
  if (!emailInput.checkValidity()) { emailInput.reportValidity(); setAuthMessage('Bitte gib eine gültige E-Mail-Adresse ein.', 'error'); return; }
  if (!password) { setAuthMessage('Bitte gib dein Passwort ein.', 'error'); passwordInput.focus(); return; }
  authBusy = true; renderAuthState(); setAuthMessage('Anmeldung läuft …', 'info');
  try {
    const { error } = await cloud.auth.signInWithPassword({ email, password });
    if (error) setAuthMessage(AuthCore.authErrorMessage(error, 'signin'), 'error');
    else { passwordInput.value = ''; setAuthMessage('Anmeldung erfolgreich. Deine Kontodaten werden geladen.', 'success'); }
  } catch (error) { setAuthMessage(AuthCore.authErrorMessage(error, 'signin'), 'error'); }
  finally { authBusy = false; renderAuthState(); }
}
async function signUp() {
  const emailInput = $('authEmail'), passwordInput = $('authPassword');
  const email = emailInput.value.trim(), password = passwordInput.value;
  if (!emailInput.checkValidity()) { emailInput.reportValidity(); setAuthMessage('Bitte gib eine gültige E-Mail-Adresse ein.', 'error'); return; }
  const passwordError = AuthCore.validateNewPassword(password);
  if (passwordError) { setAuthMessage(passwordError, 'error'); passwordInput.focus(); return; }
  authBusy = true; renderAuthState(); setAuthMessage('Konto wird erstellt …', 'info');
  try {
    const { data, error } = await cloud.auth.signUp({ email, password });
    if (error) setAuthMessage(AuthCore.authErrorMessage(error, 'signup'), 'error');
    else if (!data.session) {
      passwordInput.value = '';
      const result = AuthCore.signupResultMessage(data.session);
      setAuthMessage(result.text, result.type);
    } else { passwordInput.value = ''; const result = AuthCore.signupResultMessage(data.session); setAuthMessage(result.text, result.type); }
  } catch (error) { setAuthMessage(AuthCore.authErrorMessage(error, 'signup'), 'error'); }
  finally { authBusy = false; renderAuthState(); }
}
async function signOut() {
  if (!cloud) return;
  const { error } = await cloud.auth.signOut();
  if (error) setAuthMessage('Abmelden war gerade nicht möglich. Bitte versuche es erneut.', 'error');
  else setAuthMessage('Du bist abgemeldet. Die lokalen Kontodaten bleiben auf diesem Gerät gespeichert.', 'success');
}
async function initCloud() {
  const config = window.HABITFLOW_SUPABASE_CONFIG || {};
  if (!config.url || !config.anonKey) { cloud = null; setSyncStatus('setup'); renderAuthState(); return; }
  if (!window.supabase?.createClient) {
    if (!navigator.onLine) { setSyncStatus('offline', 'Supabase-Bibliothek offline nicht verfügbar · lokal gespeichert'); renderAuthState(); return; }
    if (!supabaseLoadPromise) supabaseLoadPromise = new Promise(resolve => {
      const script = document.createElement('script'); script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      script.onload = () => resolve(!!window.supabase?.createClient); script.onerror = () => resolve(false); document.head.appendChild(script);
    });
    if (!await supabaseLoadPromise) { supabaseLoadPromise = null; cloud = null; setSyncStatus('error', 'Supabase-Bibliothek konnte nicht geladen werden'); renderAuthState(); return; }
  }
  try { cloud = window.supabase.createClient(config.url, config.anonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }); }
  catch (error) { cloud = null; setSyncStatus('error', 'Supabase-Konfiguration prüfen'); renderAuthState(); console.error(error); return; }
  cloud.auth.onAuthStateChange((_event, session) => { queueMicrotask(() => handleAuthChange(session).catch(error => { console.error(error); setSyncStatus('error'); })); });
  cloud.auth.getSession().then(({ data, error }) => { if (error) throw error; return handleAuthChange(data.session); }).catch(error => { console.error(error); setSyncStatus('error'); });
  renderAuthState();
}
function bind() {
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('addHabitButton').addEventListener('click', () => openHabit()); $('emptyAddButton').addEventListener('click', () => openHabit()); $('addTaskButton').addEventListener('click', () => openHabit(null, 'task')); $('emptyTaskButton').addEventListener('click', () => openHabit(null, 'task'));
  $('habitForm').addEventListener('submit', saveHabit);
  $('deleteHabitButton').addEventListener('click', () => { const id=$('habitId').value; if(id) deleteHabit(id).catch(()=>toast('Habit konnte nicht gelöscht werden.')); }); $('themeToggle').addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));
  $('entryType').addEventListener('change', setEntryType); $('habitFrequency').addEventListener('change', setFrequencyFields);
  $('habitTrackingType').addEventListener('change', () => { $('quantityHabitFields').hidden = $('habitTrackingType').value !== 'quantity'; });
  $('settingsButton').addEventListener('click', () => $('settingsDialog').showModal());
  $('resetProgressButton').addEventListener('click', () => resetProfile('progress').catch(error => { console.error(error); toast('Zurücksetzen fehlgeschlagen.'); }));
  $('resetProfileButton').addEventListener('click', () => resetProfile('all').catch(error => { console.error(error); toast('Zurücksetzen fehlgeschlagen.'); }));
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => $(b.dataset.close).close()));
  $('prevMonth').addEventListener('click', () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1, 12); state.selectedDate = key(state.month); renderCalendar(); });
  $('nextMonth').addEventListener('click', () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1, 12); state.selectedDate = key(state.month); renderCalendar(); });
  $('exportButton').addEventListener('click', exportBackup); $('importButton').addEventListener('click', () => $('importFile').click());
  $('importFile').addEventListener('change', e => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; });
  $('signInButton').addEventListener('click', () => signIn().catch(() => setAuthMessage('Anmeldung nicht möglich. Prüfe deine Verbindung und versuche es erneut.', 'error')));
  $('signUpButton').addEventListener('click', () => signUp().catch(() => setAuthMessage('Konto konnte nicht erstellt werden. Prüfe deine Verbindung und versuche es erneut.', 'error')));
  $('signOutButton').addEventListener('click', () => signOut().catch(() => setAuthMessage('Abmelden nicht möglich. Bitte versuche es erneut.', 'error')));
  $('quantityEditMinus').addEventListener('click',()=>{$('quantityEditValue').value=String(Math.max(0,(Number($('quantityEditValue').value)||0)-1));});
  $('quantityEditPlus').addEventListener('click',()=>{$('quantityEditValue').value=String((Number($('quantityEditValue').value)||0)+1);});
  $('quantityEditForm').addEventListener('submit',event=>{event.preventDefault();commitQuantityEditor();});
  $('quantityPeriodRange').addEventListener('input', () => { state.quantityPeriod=Number($('quantityPeriodRange').value); $('quantityPeriodValue').textContent=state.quantityPeriod+' Tage'; renderHabitDetail(); });
  $('authForm').addEventListener('submit', e => { e.preventDefault(); signIn().catch(() => setAuthMessage('Anmeldung nicht möglich. Prüfe deine Verbindung und versuche es erneut.', 'error')); });
  window.addEventListener('online', () => { if (!cloud) initCloud(); else scheduleSync(200); }); window.addEventListener('offline', () => { if (state.user) setSyncStatus('offline'); });
  window.addEventListener('focus', () => scheduleSync(200)); document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(200); });
}
async function init() {
  if (!state.selectedDate) state.selectedDate = key(today());
  renderDailyQuote();
  setTheme(state.theme); bind();
  try {
    if (!('indexedDB' in window)) throw Error('Dieser Browser unterstützt IndexedDB nicht.');
    db = await openDB(); await refresh(); await initCloud();
  } catch (err) { setSyncStatus('error', 'Speicherfehler'); toast('Lokale Datenbank konnte nicht geöffnet werden: ' + err.message); }
}
if ('serviceWorker' in navigator && location.protocol !== 'file:') window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
init();

