// 배틀 전용 사이트의 공통 기능: 출제 범위(단원·자료) 고르기와 한자 목록
(() => {
  "use strict";
  const store = {
    get(k, d) { try { const v = localStorage.getItem("hanmun_" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("hanmun_" + k, JSON.stringify(v)); } catch {} }
  };
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pick = a => a[Math.random() * a.length | 0];
  const show = it => it.display || it.hanja;
  const readOf = it => it.readingFull || it.reading;

  const state = {
    lessons: new Set(store.get("lessons", Object.keys(LESSONS).map(Number))),
    srcs: new Set(store.get("srcs", ["교과서", "학습지"])),
  };
  const filtered = () => ITEMS.filter(i => state.lessons.has(i.lesson) && state.srcs.has(i.src));

  const HUN_OVERRIDE = { "不": "아닐 불(부)", "之": "어조사 지 / 그것 지", "人": "사람(남) 인" };
  function charList() {
    const m = new Map();
    filtered().forEach(it => it.chars.forEach(([h, hun]) => {
      if (!m.has(h)) m.set(h, { h, huns: new Set(), items: [] });
      const c = m.get(h); c.huns.add(hun);
      if (!c.items.includes(it)) c.items.push(it);
    }));
    return [...m.values()].map(c => ({ ...c, hun: HUN_OVERRIDE[c.h] || [...c.huns][0] }));
  }

  function renderChips() {
    const all = Object.keys(LESSONS).length;
    $("#lessonChips").innerHTML = `<button class="chip ${state.lessons.size === all ? "on" : ""}" data-l="all">전체</button>` +
      Object.entries(LESSONS).map(([n, t]) => `<button class="chip ${state.lessons.has(+n) ? "on" : ""}" data-l="${n}">${esc(t)}</button>`).join("");
    $("#srcChips").innerHTML = ["교과서", "학습지"].map(s =>
      `<button class="chip ${state.srcs.has(s) ? "on" : ""}" data-s="${s}">${s === "교과서" ? "📗 교과서 본문" : "📝 학습지 추가"}</button>`).join("");
  }
  $("#lessonChips").addEventListener("click", e => {
    const b = e.target.closest("[data-l]"); if (!b) return;
    const all = Object.keys(LESSONS).map(Number);
    if (b.dataset.l === "all") state.lessons = new Set(all);
    else {
      const n = +b.dataset.l;
      if (state.lessons.size === all.length) state.lessons = new Set([n]);
      else state.lessons.has(n) ? state.lessons.delete(n) : state.lessons.add(n);
      if (!state.lessons.size) state.lessons.add(n);
    }
    store.set("lessons", [...state.lessons]); renderChips();
  });
  $("#srcChips").addEventListener("click", e => {
    const b = e.target.closest("[data-s]"); if (!b) return;
    const s = b.dataset.s;
    state.srcs.has(s) ? state.srcs.delete(s) : state.srcs.add(s);
    if (!state.srcs.size) state.srcs.add(s);
    store.set("srcs", [...state.srcs]); renderChips();
  });
  renderChips();

  // 범위 상자는 로비·대기실에서만 보이게 (참가자는 방장 범위로 하니까 대기실에선 숨김)
  const rangeBox = $("#rangeBox");
  const syncRange = () => {
    const lobby = !$("#bLobby").classList.contains("hidden");
    const room = !$("#bRoom").classList.contains("hidden");
    const host = room && !$("#bStart").classList.contains("hidden");
    rangeBox.classList.toggle("hidden", !(lobby || host));
  };
  new MutationObserver(syncRange).observe(document.querySelector("#tab-battle"), { subtree: true, attributes: true, attributeFilter: ["class"] });
  document.addEventListener("DOMContentLoaded", syncRange);

  window.HANMUN = { filtered, charList, show, readOf, esc, shuffle, pick, state };
})();
