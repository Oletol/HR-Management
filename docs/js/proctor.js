// Контроль во время контрольной.
// Считает, сколько раз студент выходил со страницы платформы (в другую вкладку, окно или приложение, свернул браузер),
// сколько времени провёл вне её и сколько раз пытался сделать снимок экрана или распечатать страницу.
// Браузер не умеет «узнавать» о снимке экрана напрямую, поэтому фиксируются сочетания клавиш
// (PrintScreen, Win+Shift+S, Cmd+Shift+3/4/5/6), печать и подозрительная потеря фокуса сразу после такого сочетания.
// Снимок телефона (кнопки на корпусе) веб-страница увидеть не может: это ограничение браузеров, а не платформы.
//
// Модуль не зависит от Firebase: страница передаёт ему окно, документ и функцию onChange (она сохраняет данные).

export const MAX_LOG = 80;
export const emptyMonitor = () => ({ leaves: 0, awaySec: 0, screenshots: 0, plays: {}, log: [] });

// данные из базы → безопасный объект (числа, не отрицательные, журнал не длиннее MAX_LOG)
export function normMonitor(m) {
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
  const plays = {};
  for (const [k, v] of Object.entries(m?.plays || {})) plays[k] = n(v);
  return {
    leaves: n(m?.leaves), awaySec: n(m?.awaySec), screenshots: n(m?.screenshots), plays,
    log: Array.isArray(m?.log) ? m.log.filter((e) => e && typeof e === "object").slice(-MAX_LOG) : [],
  };
}

// сочетание клавиш для снимка экрана: возвращает название или null
export function shotCombo(e, isMac = false) {
  const code = e.code || "", key = e.key || "";
  if (key === "PrintScreen" || code === "PrintScreen" || key === "Snapshot") return "PrintScreen";
  if (isMac) {
    if (e.metaKey && e.shiftKey && /^Digit[3456]$/.test(code)) return "Cmd+Shift+" + code.slice(5);
    return null;
  }
  if (e.metaKey && e.shiftKey && (code === "KeyS" || key.toLowerCase() === "s")) return "Win+Shift+S";
  return null;
}

export const LEAVE_WHY = {
  tab: "switched tab or minimised the browser",
  window: "moved to another window or application",
  closed: "closed or reloaded the page",
};

export function createProctor({ win, doc, now = () => Date.now(), elapsed = () => 0, onChange = () => {}, onShot = () => {},
  isMac = false, blurDelay = 500, chordWindow = 2000 } = {}) {
  let mon = emptyMonitor(), active = false, away = false, awayAt = 0, blurT = null, chordAt = 0, pauseUntil = 0;
  const lastShot = {};

  const log = (e) => { mon.log.push(e); if (mon.log.length > MAX_LOG) mon.log.splice(0, mon.log.length - MAX_LOG); };
  const paused = () => now() < pauseUntil;

  function leave(why) {
    if (!active || away || paused()) return;
    away = true; awayAt = now();
    mon.leaves += 1;
    log({ k: "leave", s: elapsed(), w: why });
    // Win/Cmd+Shift pressed just before the focus was lost: most likely a screenshot tool took the focus
    if (now() - chordAt < chordWindow) shot("suspected: shortcut, then the page lost focus", true);
    onChange();
  }
  function back() {
    if (!active || !away) return;
    away = false;
    const d = Math.max(0, Math.round((now() - awayAt) / 1000));
    mon.awaySec += d;
    log({ k: "back", s: elapsed(), d });
    onChange();
  }
  function shot(how, silent = false) {
    if (!active) return;
    const t = now();
    if (lastShot[how] && t - lastShot[how] < 800) return;     // keydown and keyup of one press count once
    lastShot[how] = t;
    mon.screenshots += 1;
    log({ k: "shot", s: elapsed(), w: how });
    if (!silent) onChange();
    try { onShot(how); } catch {}
  }

  const onVis = () => { if (!active) return; if (doc.hidden) leave("tab"); else if (doc.hasFocus()) back(); };
  const onBlur = () => {
    if (!active) return;
    clearTimeout(blurT);
    // a short delay: a menu or a drop-down list can take the focus for a moment without the student leaving
    blurT = setTimeout(() => { if (!doc.hasFocus()) leave("window"); }, blurDelay);
  };
  const onFocus = () => { clearTimeout(blurT); if (active && !doc.hidden) back(); };
  const onHide = () => { if (active) leave("closed"); };
  const onKey = (e) => {
    if (!active) return;
    if (e.type === "keydown" && e.shiftKey && e.metaKey) chordAt = now();
    const how = shotCombo(e, isMac);
    if (how) shot(how);
  };
  const onPrint = () => shot("print");

  doc.addEventListener("visibilitychange", onVis);
  win.addEventListener("blur", onBlur);
  win.addEventListener("focus", onFocus);
  win.addEventListener("pagehide", onHide);
  win.addEventListener("beforeprint", onPrint);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("keyup", onKey, true);

  return {
    // start counting; `data` is what the database already holds for this attempt, passed through normMonitor
    // (the same object is updated in place and returned, so the page can save it as it is)
    start(data) { mon = data || emptyMonitor(); active = true; away = false; clearTimeout(blurT); return mon; },
    stop() { clearTimeout(blurT); if (away) back(); active = false; },
    // alert() / confirm() windows move the focus: they are not counted
    pause(ms = 800) { pauseUntil = now() + ms; away = false; clearTimeout(blurT); },
    get active() { return active; },
    get data() { return mon; },
    plays: (id) => mon.plays?.[id] || 0,
    addPlay(id) { mon.plays ??= {}; mon.plays[id] = (mon.plays[id] || 0) + 1; onChange(); return mon.plays[id]; },
    undoPlay(id) { if (mon.plays?.[id] > 0) { mon.plays[id] -= 1; onChange(); } },
    // for tests
    _leave: leave, _back: back, _shot: shot,
  };
}
