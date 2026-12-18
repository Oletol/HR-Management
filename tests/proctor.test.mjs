// Тесты контроля во время контрольной (docs/js/proctor.js). Запуск: node --test tests/proctor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createProctor, shotCombo, normMonitor, emptyMonitor, MAX_LOG } from "../docs/js/proctor.js";

// a small stand-in for window and document
function env() {
  const mk = () => { const h = {}; return { h, addEventListener: (t, f) => (h[t] ??= []).push(f), fire(t, e = {}) { (h[t] || []).forEach((f) => f({ type: t, ...e })); } }; };
  const win = mk(), doc = mk();
  doc.hidden = false; doc.focused = true; doc.hasFocus = () => doc.focused;
  let t = 1_000_000; const clock = { now: () => t, tick: (ms) => (t += ms) };
  let changes = 0, shots = [];
  const p = createProctor({ win, doc, now: clock.now, elapsed: () => Math.round((clock.now() - 1_000_000) / 1000),
    onChange: () => changes++, onShot: (h) => shots.push(h), blurDelay: 5 });
  return { win, doc, clock, p, get changes() { return changes; }, shots };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("without start nothing is counted", () => {
  const e = env();
  e.doc.hidden = true; e.doc.fire("visibilitychange");
  e.doc.fire("keyup", { key: "PrintScreen", code: "PrintScreen" });
  assert.equal(e.p.data.leaves, 0); assert.equal(e.p.data.screenshots, 0);
});

test("switching the tab: one leave, the time away is added when the student returns", () => {
  const e = env(); e.p.start(emptyMonitor());
  e.doc.hidden = true; e.doc.focused = false; e.doc.fire("visibilitychange");
  e.win.fire("blur");                                  // the window also loses focus: still one leave
  e.clock.tick(42_000);
  e.doc.hidden = false; e.doc.focused = true; e.doc.fire("visibilitychange"); e.win.fire("focus");
  assert.equal(e.p.data.leaves, 1);
  assert.equal(e.p.data.awaySec, 42);
  assert.deepEqual(e.p.data.log.map((x) => x.k), ["leave", "back"]);
  assert.equal(e.p.data.log[0].w, "tab");
  assert.equal(e.p.data.log[1].d, 42);
});

test("another window: the focus is lost without the tab being hidden", async () => {
  const e = env(); e.p.start(emptyMonitor());
  e.doc.focused = false; e.win.fire("blur");
  await wait(20);
  assert.equal(e.p.data.leaves, 1); assert.equal(e.p.data.log[0].w, "window");
  e.clock.tick(10_000); e.doc.focused = true; e.win.fire("focus");
  assert.equal(e.p.data.awaySec, 10);
});

test("a short loss of focus (a drop-down list, a dialog) is not a leave", async () => {
  const e = env(); e.p.start(emptyMonitor());
  e.doc.focused = false; e.win.fire("blur");
  e.doc.focused = true; e.win.fire("focus");
  await wait(20);
  assert.equal(e.p.data.leaves, 0);
});

test("three leaves are three leaves", async () => {
  const e = env(); e.p.start(emptyMonitor());
  for (let i = 0; i < 3; i++) {
    e.doc.hidden = true; e.doc.fire("visibilitychange"); e.clock.tick(5000);
    e.doc.hidden = false; e.doc.fire("visibilitychange"); e.win.fire("focus");
  }
  assert.equal(e.p.data.leaves, 3); assert.equal(e.p.data.awaySec, 15);
});

test("pause: a confirm() window is not counted", async () => {
  const e = env(); e.p.start(emptyMonitor());
  e.p.pause(1500);
  e.doc.focused = false; e.win.fire("blur"); e.doc.hidden = true; e.doc.fire("visibilitychange");
  e.doc.hidden = false; e.doc.focused = true; e.win.fire("focus");
  await wait(20);
  assert.equal(e.p.data.leaves, 0);
});

test("PrintScreen is counted once for keydown + keyup, and the page is told", () => {
  const e = env(); e.p.start(emptyMonitor());
  e.doc.fire("keydown", { key: "PrintScreen", code: "PrintScreen" });
  e.doc.fire("keyup", { key: "PrintScreen", code: "PrintScreen" });
  assert.equal(e.p.data.screenshots, 1); assert.deepEqual(e.shots, ["PrintScreen"]);
  e.clock.tick(5000);
  e.doc.fire("keyup", { key: "PrintScreen", code: "PrintScreen" });
  assert.equal(e.p.data.screenshots, 2);
});

test("shortcuts: Win+Shift+S on Windows, Cmd+Shift+3/4/5 on macOS; Cmd+Shift+S on a Mac is not a screenshot", () => {
  assert.equal(shotCombo({ metaKey: true, shiftKey: true, key: "S", code: "KeyS" }, false), "Win+Shift+S");
  assert.equal(shotCombo({ metaKey: true, shiftKey: true, key: "#", code: "Digit3" }, true), "Cmd+Shift+3");
  assert.equal(shotCombo({ metaKey: true, shiftKey: true, key: "$", code: "Digit4" }, true), "Cmd+Shift+4");
  assert.equal(shotCombo({ metaKey: true, shiftKey: true, key: "%", code: "Digit5" }, true), "Cmd+Shift+5");
  assert.equal(shotCombo({ metaKey: true, shiftKey: true, key: "s", code: "KeyS" }, true), null);
  assert.equal(shotCombo({ ctrlKey: true, key: "c", code: "KeyC" }, false), null);
  assert.equal(shotCombo({ key: "a", code: "KeyA" }, false), null);
});

test("Cmd+Shift pressed and the focus lost right after: a suspected screenshot as well as a leave", async () => {
  const e = env(); e.p.start(emptyMonitor());
  e.doc.fire("keydown", { key: "Shift", code: "ShiftLeft", metaKey: true, shiftKey: true });
  e.clock.tick(300);
  e.doc.focused = false; e.win.fire("blur"); await wait(20);
  assert.equal(e.p.data.leaves, 1); assert.equal(e.p.data.screenshots, 1);
  assert.match(e.p.data.log.find((x) => x.k === "shot").w, /suspected/);
});

test("Cmd+Shift pressed long before the focus loss: only a leave", async () => {
  const e = env(); e.p.start(emptyMonitor());
  e.doc.fire("keydown", { key: "Shift", code: "ShiftLeft", metaKey: true, shiftKey: true });
  e.clock.tick(10_000);
  e.doc.focused = false; e.win.fire("blur"); await wait(20);
  assert.equal(e.p.data.leaves, 1); assert.equal(e.p.data.screenshots, 0);
});

test("printing is recorded", () => {
  const e = env(); e.p.start(emptyMonitor());
  e.win.fire("beforeprint");
  assert.equal(e.p.data.screenshots, 1); assert.equal(e.p.data.log[0].w, "print");
});

test("the counters continue from what the database holds (a reload does not reset them)", () => {
  const e = env();
  e.p.start(normMonitor({ leaves: 2, awaySec: 30, screenshots: 1, plays: { rec: 1 }, log: [{ k: "leave", s: 5, w: "tab" }] }));
  e.doc.hidden = true; e.doc.fire("visibilitychange");
  assert.equal(e.p.data.leaves, 3); assert.equal(e.p.data.screenshots, 1); assert.equal(e.p.plays("rec"), 1);
});

test("plays of a recording: counted, and given back if it could not start", () => {
  const e = env(); e.p.start(emptyMonitor());
  assert.equal(e.p.addPlay("rec"), 1); assert.equal(e.p.addPlay("rec"), 2); e.p.undoPlay("rec");
  assert.equal(e.p.plays("rec"), 1);
});

test("the log is limited, the counters are not", () => {
  const e = env(); e.p.start(emptyMonitor());
  for (let i = 0; i < MAX_LOG; i++) { e.clock.tick(5000); e.p._shot("k" + i); }
  assert.equal(e.p.data.log.length, MAX_LOG); assert.equal(e.p.data.screenshots, MAX_LOG);
  e.clock.tick(5000); e.p._shot("last");
  assert.equal(e.p.data.log.length, MAX_LOG); assert.equal(e.p.data.screenshots, MAX_LOG + 1);
  assert.equal(e.p.data.log.at(-1).w, "last");
});

test("normMonitor repairs broken data", () => {
  const m = normMonitor({ leaves: -3, awaySec: "x", screenshots: 2.9, plays: { a: "2", b: -1 }, log: "no" });
  assert.deepEqual(m, { leaves: 0, awaySec: 0, screenshots: 2, plays: { a: 2, b: 0 }, log: [] });
});

test("stop: a student who is away when the test ends gets the time added", () => {
  const e = env(); e.p.start(emptyMonitor());
  e.doc.hidden = true; e.doc.fire("visibilitychange"); e.clock.tick(7000);
  e.p.stop();
  assert.equal(e.p.data.awaySec, 7);
  e.doc.hidden = false; e.doc.fire("visibilitychange");
  e.doc.hidden = true; e.doc.fire("visibilitychange");
  assert.equal(e.p.data.leaves, 1);          // stopped: nothing more is counted
});
