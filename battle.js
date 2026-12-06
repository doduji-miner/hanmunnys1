// ⚔️ 한자 배틀 (2~3인) — 공개 중계 서버(MQTT)로 메시지를 주고받고, 방장이 게임을 진행해요.
(() => {
  "use strict";
  const H = window.HANMUN;
  const $ = s => document.querySelector(s);
  const esc = H.esc;
  const shuffle = H.shuffle;

  const AVATARS = ["🐯", "🐱", "🐉", "🐼", "🦊", "🐢", "🦅", "🐲", "🦁"];
  const SKILLS = [
    { id: "power", key: "1", icon: "💥", name: "강타", cost: 2, desc: "다음 공격 2배" },
    { id: "ink", key: "2", icon: "🖌️", name: "먹물", cost: 2, desc: "상대 화면 4초 가리기" },
    { id: "shield", key: "3", icon: "🛡️", name: "방패", cost: 3, desc: "다음 공격 1번 막기" },
    { id: "heal", key: "4", icon: "🍵", name: "회복", cost: 3, desc: "HP 20 회복" },
  ];
  const MAX_ENERGY = 6;
  const MAX_PLAYERS = 3;
  const PREFIX = "hanmun-btl-";
  const HOST = "h";

  const store = {
    get(k, d) { try { const v = localStorage.getItem("hanmun_" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("hanmun_" + k, JSON.stringify(v)); } catch {} }
  };

  // ───────── 정답 판정 ─────────
  const JONG_L = 8; // 종성 ㄹ
  function stem(w) {
    if (w.length > 1 && w.endsWith("다")) w = w.slice(0, -1);
    if (w.length > 1 && w.endsWith("을")) w = w.slice(0, -1);
    const c = w.charCodeAt(w.length - 1) - 0xac00;
    if (c >= 0 && c < 11172 && c % 28 === JONG_L) w = w.slice(0, -1) + String.fromCharCode(0xac00 + c - JONG_L);
    return w;
  }
  // 비교용 기본형: '~하다/~할/~하'를 떼고, ㅂ·ㄷ 불규칙(이로울↔이롭다, 물을↔묻다)도 맞춰 줌
  function canon(w) {
    w = stem(w);
    const code = ch => ch.charCodeAt(0) - 0xac00;
    // ㅂ 불규칙: 이로우 → 이롭, 부끄러우 → 부끄럽
    if (w.length > 1 && (w.endsWith("우") || w.endsWith("워"))) {
      const c = code(w[w.length - 2]);
      if (c >= 0 && c < 11172 && c % 28 === 0) w = w.slice(0, -2) + String.fromCharCode(0xac00 + c + 17);
    }
    // ㄷ 불규칙: 묻 → 무 (물을 → 무 와 맞춤)
    const l = code(w[w.length - 1]);
    if (l >= 0 && l < 11172 && l % 28 === 7) w = w.slice(0, -1) + String.fromCharCode(0xac00 + l - 7);
    // '~하' 떼기: 대적하 → 대적, 생각하 → 생각
    if (w.length > 1 && w.endsWith("하")) w = w.slice(0, -1);
    return w;
  }
  function parseHun(hun) {
    const huns = [], eums = [];
    hun.split("/").forEach(alt => {
      const t = alt.trim().split(/\s+/);
      const e = t.pop(), h = t.join("");
      e.replace(/[()]/g, " ").split(" ").filter(Boolean).forEach(x => eums.push(x));
      const m = h.match(/^(.*?)\((.*?)\)(.*)$/);
      if (m) huns.push(m[1] + m[3], m[2] + m[3]); else huns.push(h);
    });
    return { huns: huns.filter(Boolean), eums };
  }
  const norm = s => s.replace(/[\s.,:!?'"“”‘’·]/g, "");
  // 훈과 음을 짝지어 판정 (다른 뜻이면 그 뜻의 음과 짝이 맞아야 함)
  function checkAnswer(round, input, mode) {
    if (!norm(input)) return false;
    if (round.kind === "char") {
      const s = norm(input.replace(/\(.*?\)/g, ""));
      const all = [round.hun, ...(ALT_HUN[round.h] || [])];
      return all.some(one => {
        const { huns, eums } = parseHun(one);
        if (mode === "eum") return eums.includes(s) || (s.length > 1 && eums.includes(s.slice(-1)));
        if (s.length < 2) return false;
        const e = s.slice(-1), h = s.slice(0, -1);
        return eums.includes(e) && huns.some(x => x === h || stem(x) === stem(h) || canon(x) === canon(h));
      });
    }
    const s = norm(input);
    const it = ITEMS.find(i => i.id === round.itemId);
    return [it.reading, H.readOf(it), "자왈" + it.reading, "자왈" + H.readOf(it)].map(norm)
      .flatMap(x => [x, x.replace(/^자왈/, "")]).includes(s);
  }
  window.HANMUN_CHECK = { checkAnswer, parseHun, stem, canon }; // 테스트용

  // ───────── 소리 ─────────
  let muted = store.get("btlMute", false), actx = null;
  function beep(freqs, dur = 0.12, type = "sine", vol = 0.15) {
    if (muted) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      freqs.forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * dur;
        o.type = type; o.frequency.value = f;
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
      });
    } catch {}
  }
  const SFX = {
    hit: () => beep([180, 110], 0.09, "square", 0.12),
    hurt: () => beep([140, 70], 0.12, "sawtooth", 0.12),
    ok: () => beep([660, 990], 0.08),
    wrong: () => beep([200], 0.18, "square", 0.08),
    skill: () => beep([400, 600, 800], 0.06, "triangle"),
    tick: () => beep([880], 0.05, "sine", 0.08),
    ko: () => beep([300, 200, 120], 0.15, "sawtooth", 0.1),
    win: () => beep([523, 659, 784, 1046], 0.14, "triangle"),
    lose: () => beep([392, 330, 262], 0.2, "triangle"),
  };

  // ───────── 연결 (MQTT 중계 서버) ─────────
  // 두 기기를 직접 잇는 방식은 휴대폰 데이터망에서 막히는 경우가 많아서,
  // 무료 공개 중계 서버(MQTT)를 거쳐 메시지를 주고받아요. 서버 두 곳에 동시에 연결해서 한쪽이 막혀도 동작해요.
  const BROKERS = (() => {
    const m = location.hash.match(/broker=([^&]+)/); // 테스트용: #broker=ws://localhost:8888
    return m ? [decodeURIComponent(m[1])] : ["wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
  })();
  const TOPIC = "hanmun-study-btl-v2/";
  let myId = null, isHost = false, roomCode = null;
  let clients = [], seen = new Set(), seq = 0;
  let hbTimer = null, joinTimer = null, joinTries = 0;
  const lastSeen = {}; let lastHost = 0, myRtt = null;

  const upTopic = () => TOPIC + roomCode + "/u";   // 참가자 → 방장
  const downTopic = () => TOPIC + roomCode + "/d"; // 방장 → 참가자
  function lobbyMsg(t, bad) { const m = $("#bLobbyMsg"); m.textContent = t; m.className = "lobby-msg" + (bad ? " bad" : ""); }

  function publish(topic, data, to) {
    const payload = JSON.stringify({ mid: myId + "-" + (seq++), from: myId, to, data });
    clients.forEach(c => { if (c.connected) c.publish(topic, payload, { qos: 0 }); });
  }
  const hostSend = (obj, to) => publish(downTopic(), obj, to);
  const guestSend = obj => publish(upTopic(), obj);

  function onRaw(topic, buf) {
    let m; try { m = JSON.parse(buf.toString()); } catch { return; }
    if (!m || !m.mid || seen.has(m.mid)) return; // 두 서버에서 같은 메시지가 오면 한 번만
    seen.add(m.mid); if (seen.size > 3000) seen = new Set([...seen].slice(-1000));
    if (m.from === myId) return;
    if (isHost) {
      if (topic !== upTopic()) return;
      lastSeen[m.from] = Date.now();
      hostHandle(m.from, m.data);
    } else {
      if (topic !== downTopic() || m.from !== HOST || (m.to && m.to !== myId)) return;
      lastHost = Date.now();
      onHostData(m.data);
    }
  }

  // 서버 연결: 하나라도 연결되면 onReady, 전부 실패하면 onFail
  function connectNet(onReady, onFail) {
    if (!window.mqtt) { onFail("연결 도구를 불러오지 못했어요. 새로고침해 보세요."); return; }
    const sub = isHost ? upTopic() : downTopic();
    const will = isHost
      ? { topic: downTopic(), payload: JSON.stringify({ mid: "will-" + myId + roomCode, from: HOST, data: { t: "closed" } }), qos: 0 }
      : { topic: upTopic(), payload: JSON.stringify({ mid: "will-" + myId, from: myId, data: { t: "bye" } }), qos: 0 };
    let ready = false, failed = 0;
    clients = BROKERS.map((url, i) => {
      const c = mqtt.connect(url, {
        clientId: "hm_" + myId + "_" + i + "_" + Math.random().toString(36).slice(2, 6),
        clean: true, keepalive: 15, reconnectPeriod: 2000, connectTimeout: 7000, will,
      });
      c.on("connect", () => {
        c.subscribe(sub, { qos: 0 }, () => { if (!ready) { ready = true; onReady(); } });
      });
      c.on("message", onRaw);
      c.on("error", () => {});
      let counted = false;
      c.on("close", () => { if (!ready && !counted) { counted = true; if (++failed >= BROKERS.length) onFail("중계 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요."); } });
      return c;
    });
    setTimeout(() => { if (!ready && clients.length) onFail("중계 서버 연결이 너무 오래 걸려요. 인터넷 연결을 확인해 주세요."); }, 12000);
  }

  // 연결 확인: 3초마다 신호를 보내고, 12초 넘게 소식이 없으면 나간 것으로 처리
  function startHeartbeat() {
    clearInterval(hbTimer);
    hbTimer = setInterval(() => {
      if (!G && !joinTimer) return;
      if (isHost) {
        hostSend({ t: "ping" });
        const now = Date.now();
        if (G) ids().forEach(id => { if (id !== HOST && !G.players[id].left && now - (lastSeen[id] || now) > 12000) playerLeft(id); });
      } else if (G) {
        guestSend({ t: "ping", ts: Date.now(), rtt: myRtt }); // 방장이 pong으로 돌려주면 왕복 시간(핑) 계산
        if (Date.now() - lastHost > 12000) hostGone();
      }
    }, 3000);
  }

  function createRoom() {
    if (!saveProfile()) return;
    if (clients.length) return;
    isHost = true; myId = HOST;
    roomCode = String(1000 + Math.floor(Math.random() * 9000));
    lobbyMsg("방을 만드는 중…");
    connectNet(() => { openRoom(roomCode); startHeartbeat(); lobbyMsg(""); },
      msg => { if (!G) { lobbyMsg(msg, true); cleanup(false); } });
  }

  function joinRoom() {
    if (!saveProfile()) return;
    if (clients.length) return;
    const code = $("#bCode").value.trim();
    if (!/^\d{4}$/.test(code)) return lobbyMsg("코드 4자리를 입력해 주세요.", true);
    isHost = false; myId = "p" + Math.random().toString(36).slice(2, 8); roomCode = code;
    lobbyMsg("연결하는 중…");
    connectNet(() => {
      lobbyMsg("방을 찾는 중…");
      startHeartbeat();
      joinTries = 0;
      const hello = () => {
        if (G || !myId) { clearInterval(joinTimer); joinTimer = null; return; }
        if (++joinTries > 6) {
          clearInterval(joinTimer); joinTimer = null;
          lobbyMsg("방을 찾지 못했어요. 코드가 맞는지, 방장이 대기실에 있는지 확인해 주세요.", true);
          cleanup(false); return;
        }
        guestSend({ t: "hello", p: me() });
      };
      hello(); joinTimer = setInterval(hello, 1500);
    }, msg => { if (!G) { lobbyMsg(msg, true); cleanup(false); } });
  }

  function cleanup(toLobby = true) {
    clearTimeout(hostTimer); clearTimeout(nextTimer); clearTimeout(judgeTimer); pending = { rid: null, list: [] };
    clearInterval(hbTimer); clearInterval(joinTimer); joinTimer = null;
    if (!isHost && myId && G) guestSend({ t: "bye" });
    if (isHost && G) hostSend({ t: "closed" });
    const cs = clients; clients = [];
    setTimeout(() => cs.forEach(c => { try { c.end(true); } catch {} }), 300);
    G = null; myId = null; isHost = false; roomCode = null; lastRoundId = null; myTarget = null;
    if (toLobby) showView("lobby");
  }
  function hostGone() {
    if (!G) return;
    cleanup(); lobbyMsg("방장과 연결이 끊겨서 방이 닫혔어요.", true);
  }

  // ───────── 프로필 ─────────
  let avatar = store.get("btlAvatar", AVATARS[0]);
  if (!AVATARS.includes(avatar)) avatar = AVATARS[0];
  $("#bName").value = store.get("btlName", "");
  function renderAvatars() {
    $("#bAvatars").innerHTML = AVATARS.map(a => `<button class="av ${a === avatar ? "on" : ""}" data-a="${a}">${a}</button>`).join("");
  }
  $("#bAvatars").addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (b) { avatar = b.dataset.a; store.set("btlAvatar", avatar); renderAvatars(); } });
  function saveProfile() {
    const n = $("#bName").value.trim();
    if (!n) { lobbyMsg("닉네임을 입력해 주세요.", true); $("#bName").focus(); return false; }
    store.set("btlName", n); return true;
  }
  const me = () => ({ name: $("#bName").value.trim().slice(0, 8), avatar });

  // ───────── 게임 상태 (방장이 관리) ─────────
  let G = null;
  let hostTimer = null, nextTimer = null, judgeTimer = null, charDeck = [], idiomDeck = [];
  // 핑 보정: 첫 정답이 도착하면 잠깐(JUDGE_WINDOW) 더 기다렸다가, 각자 잰 '푼 시간'이 가장 짧은 사람을 승자로
  const JUDGE_WINDOW = 600;
  let pending = { rid: null, list: [] };
  function judge(r) {
    clearTimeout(judgeTimer); judgeTimer = null;
    if (!G || G.round !== r || r.resolved || pending.rid !== r.id || !pending.list.length) return;
    const list = pending.list.filter(x => G.players[x.from] && !G.players[x.from].dead).sort((a, b) => a.ms - b.ms);
    pending = { rid: null, list: [] };
    if (!list.length) return;
    const best = list[0], second = list[1];
    resolveHit(best.from, best.ms, best.target, second ? { runner: second.from, margin: second.ms - best.ms } : null);
  }

  const ids = () => G.order.filter(id => G.players[id]);
  const alive = () => ids().filter(id => !G.players[id].dead);
  const present = () => ids().filter(id => !G.players[id].left);
  const canJoin = () => G && G.phase === "room" && ids().length < MAX_PLAYERS;

  function newPlayer(id, p, maxHp) {
    return { id, name: p.name, avatar: p.avatar, hp: maxHp, maxHp, energy: 0, combo: 0, shield: false, power: false,
      dead: false, left: false, place: null, stats: { correct: 0, wrong: 0, totalMs: 0, maxCombo: 0, dmg: 0, ko: 0 } };
  }
  function openRoom(code) {
    G = {
      code, phase: "room",
      settings: { mode: "full", hp: 150, idiom: true },
      players: { [HOST]: newPlayer(HOST, me(), 150) }, order: [HOST],
      round: null, log: [], rematch: {}, winner: null, ranking: [],
    };
    showView("room"); renderRoom();
  }
  function broadcast() { if (isHost) { hostSend({ t: "state", s: G }); render(); } }
  function emit(fx) { if (isHost) { hostSend({ t: "fx", fx }); playFx(fx); } }
  function act(m) { if (isHost) hostHandle(HOST, m); else guestSend(m); } // 내 행동을 방장에게

  function hostHandle(from, m) {
    if (!G || !m) return;
    const p = G.players[from];
    switch (m.t) {
      case "ping":
        if (m.ts) hostSend({ t: "pong", ts: m.ts }, from);
        if (p && typeof m.rtt === "number" && p.rtt !== m.rtt) { p.rtt = Math.round(m.rtt); if (G.phase === "room" || G.phase === "end") broadcast(); }
        break;
      case "hello":
        if (G.players[from]) { broadcast(); return; } // 다시 보낸 인사에도 응답
        if (!canJoin()) { hostSend({ t: "full", why: G.phase !== "room" ? "playing" : "full" }, from); return; }
        G.players[from] = newPlayer(from, { name: String(m.p.name || "?").slice(0, 8), avatar: m.p.avatar }, G.settings.hp);
        G.order.push(from);
        broadcast(); SFX.ok(); break;
      case "bye": playerLeft(from); break;
      case "answer": {
        const r = G.round;
        if (G.phase !== "play" || !r || r.id !== m.rid || r.resolved || !p || p.dead) return;
        if (pending.rid !== r.id) { pending = { rid: r.id, list: [] }; clearTimeout(judgeTimer); judgeTimer = setTimeout(() => judge(r), JUDGE_WINDOW); }
        if (!pending.list.some(x => x.from === from)) pending.list.push({ from, ms: Math.max(200, Math.min(+m.ms || 99999, r.dur)), target: m.target });
        break;
      }
      case "miss":
        if (G.phase !== "play" || !p || p.dead) return;
        p.stats.wrong++; p.combo = 0; broadcast(); break;
      case "skill": useSkillHost(from, m.s, m.target); break;
      case "typing": if (p && !p.dead) emit({ kind: "typing", who: from }); break;
      case "rematch":
        if (G.phase !== "end" || !p) return;
        G.rematch[from] = true; broadcast();
        if (present().length >= 2 && present().every(id => G.rematch[id])) startGame();
        break;
      case "quit":
        if (G.phase !== "play" || !p || p.dead) return;
        knockOut(from, null); broadcast(); emit({ kind: "ko", who: from, forfeit: true }); checkEnd();
        break;
    }
  }

  function playerLeft(id) {
    if (!G || !G.players[id]) return;
    if (G.phase === "room") {
      delete G.players[id]; G.order = G.order.filter(x => x !== id);
      broadcast(); return;
    }
    const p = G.players[id];
    p.left = true;
    if (G.phase === "play" || G.phase === "countdown") {
      if (!p.dead) { knockOut(id, null); emit({ kind: "ko", who: id, left: true }); }
      broadcast(); checkEnd();
    } else {
      broadcast();
      if (G.phase === "end" && present().length >= 2 && present().every(x => G.rematch[x])) startGame();
    }
  }

  function startGame() {
    clearTimeout(hostTimer); clearTimeout(nextTimer); clearTimeout(judgeTimer); pending = { rid: null, list: [] };
    const hp = G.settings.hp;
    // 나간 사람은 빼고 새로 시작
    G.order = present();
    const old = G.players; G.players = {};
    G.order.forEach(id => { G.players[id] = newPlayer(id, old[id], hp); });
    if (G.order.length < 2) { G.phase = "room"; broadcast(); return; }
    G.log = []; G.rematch = {}; G.round = null; G.winner = null; G.ranking = [];
    charDeck = []; idiomDeck = [];
    G.phase = "countdown"; broadcast(); emit({ kind: "countdown" });
    nextTimer = setTimeout(() => { G.phase = "play"; nextRound(); }, 3300);
  }

  function nextRound() {
    if (!G || G.phase !== "play") return;
    const items = H.filtered();
    const chars = H.charList();
    const useIdiom = G.settings.idiom && items.length && Math.random() < 0.22 && G.round && G.round.kind === "char";
    let round;
    if (useIdiom) {
      if (!idiomDeck.length) idiomDeck = shuffle(items);
      const it = idiomDeck.pop();
      const len = it.hanja.replace(/\s/g, "").length;
      round = { kind: "idiom", itemId: it.id, text: H.show(it), answer: H.readOf(it), len, dur: len > 5 ? 32000 : 20000 };
    } else {
      if (!charDeck.length) charDeck = shuffle(chars);
      const c = charDeck.pop();
      round = { kind: "char", h: c.h, hun: c.hun, answer: c.hun, used: c.items.map(i => i.hanja.split(" ")[0]).slice(0, 3), dur: 15000 };
    }
    round.id = (G.round ? G.round.id : 0) + 1;
    round.resolved = false;
    G.round = round;
    broadcast();
    hostTimer = setTimeout(() => {
      if (!G || G.round !== round || round.resolved) return;
      if (pending.rid === round.id && pending.list.length) { judge(round); return; } // 막판에 들어온 정답 처리
      round.resolved = true; round.winner = null;
      ids().forEach(id => G.players[id].combo = 0);
      G.log.unshift({ q: round.kind === "char" ? round.h : round.text, a: round.answer, who: null });
      broadcast(); emit({ kind: "timeout", rid: round.id });
      nextTimer = setTimeout(nextRound, 2200);
    }, round.dur + 800); // 다른 사람 화면에 문제가 늦게 뜨는 만큼 여유
  }

  // 공격 대상: 고른 사람이 살아 있으면 그 사람, 아니면 체력이 가장 많은 상대
  function pickTarget(from, want) {
    const opp = alive().filter(id => id !== from);
    if (!opp.length) return null;
    if (want && opp.includes(want)) return want;
    const max = Math.max(...opp.map(id => G.players[id].hp));
    const top = opp.filter(id => G.players[id].hp === max);
    return top[Math.floor(Math.random() * top.length)];
  }

  function knockOut(id, by) {
    const p = G.players[id];
    if (p.dead) return;
    p.place = alive().length; // 지금 살아 있는 사람 수 = 이 사람 등수
    p.dead = true; p.hp = 0;
    if (by && G.players[by]) G.players[by].stats.ko++;
    G.ranking.unshift(id);
  }
  function checkEnd() {
    if (G.phase !== "play" && G.phase !== "countdown") return false;
    const a = alive();
    if (a.length <= 1) {
      clearTimeout(hostTimer); clearTimeout(nextTimer); clearTimeout(judgeTimer); pending = { rid: null, list: [] };
      nextTimer = setTimeout(() => endGame(a[0] || null), 1400);
      return true;
    }
    return false;
  }

  function resolveHit(from, ms, want, close) {
    const r = G.round, p = G.players[from];
    const tid = pickTarget(from, want), o = G.players[tid];
    if (!o) return;
    r.resolved = true; r.winner = from;
    clearTimeout(hostTimer);
    ids().forEach(id => { if (id !== from) G.players[id].combo = 0; });
    p.combo++;
    p.stats.correct++; p.stats.totalMs += ms; p.stats.maxCombo = Math.max(p.stats.maxCombo, p.combo);
    const base = r.kind === "char" ? 10 : Math.min(30, 16 + 2 * Math.max(0, r.len - 4));
    const speed = Math.max(0, Math.round(8 - ms / 1000 * 1.2));
    const mult = Math.min(1.6, 1 + 0.15 * (p.combo - 1));
    let dmg = Math.round((base + speed) * mult);
    const powered = p.power; if (powered) { dmg *= 2; p.power = false; }
    const crit = Math.random() < 0.12; if (crit) dmg = Math.round(dmg * 1.5);
    let blocked = false;
    if (o.shield) { blocked = true; o.shield = false; dmg = 0; }
    o.hp = Math.max(0, o.hp - dmg);
    p.stats.dmg += dmg;
    p.energy = Math.min(MAX_ENERGY, p.energy + (r.kind === "idiom" ? 2 : 1));
    const ko = o.hp <= 0;
    if (ko) knockOut(tid, from);
    G.log.unshift({ q: r.kind === "char" ? r.h : r.text, a: r.answer, who: from, target: tid, dmg, blocked, crit });
    broadcast();
    emit({ kind: "hit", by: from, target: tid, dmg, crit, blocked, powered, combo: p.combo, ms, rid: r.id,
      runner: close && close.runner, margin: close && close.margin });
    if (ko) emit({ kind: "ko", who: tid, by: from });
    if (!checkEnd()) nextTimer = setTimeout(nextRound, ko ? 2300 : 1700);
  }

  function useSkillHost(from, sid, want) {
    if (!G || G.phase !== "play") return;
    const p = G.players[from], s = SKILLS.find(x => x.id === sid);
    if (!p || p.dead || !s || p.energy < s.cost) return;
    if (sid === "power" && p.power) return;
    if (sid === "shield" && p.shield) return;
    if (sid === "heal" && p.hp >= p.maxHp) return;
    const target = sid === "ink" ? pickTarget(from, want) : null;
    if (sid === "ink" && !target) return;
    p.energy -= s.cost;
    if (sid === "power") p.power = true;
    if (sid === "shield") p.shield = true;
    if (sid === "heal") p.hp = Math.min(p.maxHp, p.hp + 20);
    broadcast();
    emit({ kind: "skill", by: from, s: sid, target });
  }

  function endGame(winner) {
    clearTimeout(hostTimer); clearTimeout(nextTimer); clearTimeout(judgeTimer); pending = { rid: null, list: [] };
    if (!G) return;
    G.phase = "end"; G.winner = winner; G.rematch = {};
    if (winner && G.players[winner]) G.players[winner].place = 1;
    broadcast(); emit({ kind: "end" });
  }

  // ───────── 참가자가 받는 메시지 ─────────
  function onHostData(d) {
    if (!d || !d.t || d.t === "ping") return;
    if (d.t === "pong") { if (d.ts) myRtt = Date.now() - d.ts; return; }
    if (d.t === "full") {
      lobbyMsg(d.why === "playing" ? "이미 게임이 진행 중인 방이에요." : `방이 꽉 찼어요. (최대 ${MAX_PLAYERS}명)`, true);
      myId = null; cleanup(false); return;
    }
    if (d.t === "closed") { cleanup(); lobbyMsg("방장이 방을 닫았어요.", true); return; }
    if (d.t === "state") {
      const first = !G;
      G = d.s;
      if (first) lobbyMsg("");
      if (!G.players[myId]) { cleanup(); lobbyMsg("방에서 나왔어요.", true); return; }
      render(); return;
    }
    if (d.t === "fx") playFx(d.fx);
  }

  // ───────── 화면 ─────────
  function showView(v) {
    ["lobby", "room", "game", "end"].forEach(x => $("#b" + x[0].toUpperCase() + x.slice(1)).classList.toggle("hidden", x !== v));
    // 게임 중에는 한 화면에 고정 (페이지가 스크롤되지 않게)
    document.body.classList.toggle("bplaying", v === "game");
  }
  // 옆 창(기록·버튼·키 안내) 접기/펴기
  let sideClosed = store.get("btlSideClosed", window.innerWidth < 900);
  function applySide() {
    $("#bGame").classList.toggle("side-closed", sideClosed);
    $("#bSideToggle").textContent = sideClosed ? "◀" : "▶";
  }
  function toggleSide() { sideClosed = !sideClosed; store.set("btlSideClosed", sideClosed); applySide(); inp.focus({ preventScroll: true }); }
  function rangeText() {
    const st = H.state;
    return `${[...st.lessons].sort().map(n => n + "과").join("·")} / ${[...st.srcs].join("+")}`;
  }
  function renderRoom() {
    if (!G) return;
    $("#bRoomCode").textContent = G.code;
    const list = ids();
    let html = "";
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const p = G.players[list[i]];
      if (i > 0) html += `<div class="vs small">VS</div>`;
      html += p
        ? `<div class="rp ${p.id === myId ? "mine" : ""}"><span class="rav">${esc(p.avatar)}</span><b>${esc(p.name)}</b><small>${p.id === HOST ? "방장" : "도전자"}${p.id === myId ? " (나)" : ""}</small></div>`
        : `<div class="rp empty"><span class="rav">⏳</span><b>빈자리</b><small>${i === 2 ? "3인전은 한 명 더!" : `코드 <b>${esc(G.code)}</b>`}</small></div>`;
    }
    $("#bRoomPlayers").innerHTML = html;
    const s = G.settings, dis = isHost ? "" : "disabled";
    $("#bSettings").innerHTML = `
      <label>문제 방식
        <select data-set="mode" ${dis}>
          <option value="full" ${s.mode === "full" ? "selected" : ""}>훈음 모두 쓰기 (예: 배울 학)</option>
          <option value="eum" ${s.mode === "eum" ? "selected" : ""}>음만 쓰기 (쉬움, 예: 학)</option>
        </select></label>
      <label>체력
        <select data-set="hp" ${dis}>
          ${[80, 100, 150, 200].map(v => `<option value="${v}" ${s.hp === v ? "selected" : ""}>${v}</option>`).join("")}
        </select></label>
      <label class="switch"><input type="checkbox" data-set="idiom" ${s.idiom ? "checked" : ""} ${dis}> 🏯 성어 라운드</label>
      <div class="muted" style="width:100%">출제 범위: ${isHost ? esc(rangeText()) + " <small>(위쪽 단원 버튼으로 바꿀 수 있어요)</small>" : "방장이 정해요"}</div>`;
    $("#bStart").classList.toggle("hidden", !isHost);
    $("#bStart").disabled = list.length < 2;
    $("#bStart").textContent = list.length >= 3 ? "3인전 시작! (Enter)" : "게임 시작! (Enter)";
    $("#bRoomMsg").textContent = isHost
      ? (list.length < 2 ? "친구가 들어오면 시작할 수 있어요. (최대 3명)" : list.length < 3 ? "지금 시작하면 1:1, 한 명 더 오면 3인전이에요." : "3명 모두 모였어요!")
      : "방장이 시작하기를 기다리는 중…";
  }
  $("#bSettings").addEventListener("change", e => {
    const k = e.target.dataset.set; if (!k || !isHost) return;
    G.settings[k] = k === "idiom" ? e.target.checked : k === "hp" ? +e.target.value : e.target.value;
    if (k === "hp") ids().forEach(id => { G.players[id].hp = G.players[id].maxHp = G.settings.hp; });
    broadcast();
  });

  let lastRoundId = null, roundStart = 0, locked = false, answeredRound = null, rafId = null, hintShown = 0;
  let myTarget = null; // null = 자동(체력 가장 많은 상대)

  // 지금 공격하면 맞을 상대 (화면 표시용)
  function shownTarget() {
    if (!G || !G.players[myId]) return null;
    const opp = alive().filter(id => id !== myId);
    if (myTarget && opp.includes(myTarget)) return myTarget;
    if (!opp.length) return null;
    const max = Math.max(...opp.map(id => G.players[id].hp));
    return opp.find(id => G.players[id].hp === max);
  }
  function cycleTarget() {
    if (!G || !G.players[myId]) return;
    const opp = alive().filter(id => id !== myId);
    if (opp.length < 2) return;
    const cycle = [null, ...opp];
    myTarget = cycle[(cycle.indexOf(myTarget) + 1) % cycle.length];
    renderFighters();
  }

  function pingTag(p) {
    if (p.id === HOST) return `<span class="ping">👑</span>`;
    if (typeof p.rtt !== "number") return "";
    const c = p.rtt < 150 ? "good" : p.rtt < 350 ? "mid" : "bad";
    return `<span class="ping ${c}" title="핑(왕복 시간)">📶${p.rtt}</span>`;
  }
  function fighterBody(p) {
    const mine = p.id === myId;
    const pct = Math.max(0, p.hp / p.maxHp * 100);
    const col = pct > 50 ? "var(--green)" : pct > 25 ? "var(--gold)" : "var(--red)";
    const iAmAlive = G.players[myId] && !G.players[myId].dead;
    const tgt = !mine && !p.dead && shownTarget() === p.id && G.phase === "play" && iAmAlive;
    const nOpp = alive().filter(id => id !== myId).length;
    return `<div class="fav">${esc(p.avatar)}</div>
      <div class="finfo">
        <div class="fname">${esc(p.name)} ${mine ? "<small>(나)</small>" : ""}<span class="typing">✍️</span>${pingTag(p)}</div>
        <div class="hpbar"><div style="width:${pct}%;background:${col}"></div><span>${p.dead ? (p.left ? "나감" : "탈락") : `${p.hp} / ${p.maxHp}`}</span></div>
        <div class="fmeta">
          <span class="energy">${Array.from({ length: MAX_ENERGY }, (_, i) => `<i class="${i < p.energy ? "on" : ""}"></i>`).join("")}</span>
          ${p.combo >= 2 ? `<span class="badge-c">🔥${p.combo}</span>` : ""}
          ${p.shield ? `<span class="badge-s">🛡️</span>` : ""}
          ${p.power ? `<span class="badge-p">💥</span>` : ""}
        </div>
      </div>
      ${tgt && nOpp > 1 ? `<div class="target-mark">🎯 ${myTarget ? "조준" : "자동"}</div>` : ""}
      ${p.dead ? `<div class="dead-mark">💀</div>` : ""}`;
  }
  // 패널 요소는 유지하고 안쪽만 바꿔서 피해 숫자 효과가 끊기지 않게 함
  function renderFighters() {
    if (!G || !G.players[myId]) return;
    const box = $("#bFighters");
    const list = [myId, ...ids().filter(id => id !== myId)];
    box.className = "fighters n" + list.length;
    [...box.children].forEach(el => { if (!list.includes(el.dataset.pid)) el.remove(); });
    const st = shownTarget(), nOpp = alive().filter(id => id !== myId).length;
    list.forEach((id, i) => {
      let el = box.querySelector(`[data-pid="${id}"]`);
      if (!el) { el = document.createElement("div"); el.dataset.pid = id; el.innerHTML = `<div class="fbody"></div>`; }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
      const p = G.players[id];
      el.className = "fighter" + (id === myId ? " me" : " op") + (p.dead ? " dead" : "") + (st === id && nOpp > 1 && G.phase === "play" ? " targeted" : "");
      el.querySelector(".fbody").innerHTML = fighterBody(p);
    });
  }
  const panel = id => $(`#bFighters [data-pid="${id}"]`);
  $("#bFighters").addEventListener("click", e => {
    const el = e.target.closest("[data-pid]");
    if (!el || !G || el.dataset.pid === myId || !G.players[el.dataset.pid] || G.players[el.dataset.pid].dead) return;
    myTarget = el.dataset.pid; renderFighters(); inp.focus({ preventScroll: true });
  });

  function render() {
    if (!G) return;
    if (G.phase === "room") { showView("room"); renderRoom(); return; }
    if (G.phase === "end") { showView("end"); renderEnd(); return; }
    showView("game");
    const my = G.players[myId];
    if (!my) return;
    renderFighters();
    renderSkills(my);
    const r = G.round;
    if (G.phase === "countdown") lastRoundId = null;
    if (G.phase === "countdown" || !r) {
      $("#bQ").innerHTML = ""; $("#bHint").textContent = ""; $("#bRoundTag").textContent = "";
      setInput(false);
    } else {
      if (r.id !== lastRoundId) newRoundLocal(r);
      if (my.dead) { setInput(false); inp.placeholder = "탈락! 관전 중… 👀"; }
      if (r.resolved) {
        setInput(false);
        const alt = r.kind === "char" && ALT_HUN[r.h] ? ` <small class="alt">다른 뜻: ${esc(ALT_HUN[r.h].join(", "))}</small>` : "";
        $("#bHint").innerHTML = `정답: <b>${esc(r.answer)}</b>${alt}`;
        $("#bHint").className = "bhint reveal";
      }
    }
    const nm = id => G.players[id] ? `${esc(G.players[id].avatar)} ${esc(G.players[id].name)}` : "?";
    $("#bLog").innerHTML = G.log.slice(0, 8).map(l => `<div class="${l.who === myId ? "mine" : l.target === myId ? "theirs" : ""}">
      <span class="lq">${esc(l.q)}</span> <b>${esc(l.a)}</b>
      <span class="lw">${l.who ? `${nm(l.who)} → ${nm(l.target)} ${l.blocked ? "🛡️막힘" : "-" + l.dmg}${l.crit ? " 치명타!" : ""}` : "⏰ 시간 초과"}</span></div>`).join("");
  }

  function newRoundLocal(r) {
    lastRoundId = r.id; roundStart = performance.now(); locked = false; answeredRound = null; hintShown = 0;
    const dead = G.players[myId] && G.players[myId].dead;
    setInput(!dead); inp.value = ""; inp.classList.remove("bad", "good");
    inp.placeholder = dead ? "탈락! 관전 중… 👀" : r.kind === "idiom" ? "독음 입력 후 Enter (예: 교학상장)" : G.settings.mode === "eum" ? "음 입력 후 Enter (예: 학)" : "훈음 입력 후 Enter (예: 배울 학)";
    $("#bHint").textContent = ""; $("#bHint").className = "bhint";
    if (r.kind === "char") {
      $("#bRoundTag").innerHTML = `라운드 ${r.id} · ${G.settings.mode === "eum" ? "음 쓰기" : "훈음 쓰기"}`;
      $("#bQ").innerHTML = `<div class="bchar pop">${esc(r.h)}</div>`;
    } else {
      $("#bRoundTag").innerHTML = `라운드 ${r.id} · <b class="gold">🏯 성어 라운드! 독음 쓰기</b>`;
      $("#bQ").innerHTML = `<div class="bidiom pop ${r.len > 5 ? "long" : ""}">${esc(r.text)}</div>`;
      flashBanner("🏯 성어 라운드!", "gold");
    }
    cancelAnimationFrame(rafId);
    const tick = () => {
      if (!G || !G.round || G.round.id !== r.id) return;
      const el = performance.now() - roundStart, left = Math.max(0, 1 - el / r.dur);
      $("#bTimer").style.width = (left * 100) + "%";
      $("#bTimer").style.background = left < 0.25 ? "var(--red)" : left < 0.5 ? "var(--gold)" : "var(--green)";
      if (!G.round.resolved) {
        if (hintShown < 1 && el > r.dur * 0.45) { hintShown = 1; showHint(r, 1); }
        if (hintShown < 2 && el > r.dur * 0.72) { hintShown = 2; showHint(r, 2); }
      }
      if (left > 0 && !G.round.resolved) rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }
  function showHint(r, lv) {
    let t;
    if (r.kind === "char") {
      const { huns, eums } = parseHun(r.hun);
      if (G.settings.mode === "eum") t = lv === 1 ? `힌트: 뜻은 '${huns[0]}'` : `힌트: 쓰인 곳 ${r.used.join(", ")}`;
      else t = lv === 1 ? `힌트: 쓰인 곳 ${r.used.join(", ")}` : `힌트: 음은 '${eums[0]}'`;
    } else {
      const a = r.answer.replace(/\s/g, "");
      t = lv === 1 ? `힌트: '${a.slice(0, 1)}…'로 시작` : `힌트: '${a.slice(0, 2)}…'`;
    }
    $("#bHint").textContent = "💡 " + t;
  }

  function renderSkills(my) {
    $("#bSkills").innerHTML = SKILLS.map(s => {
      const can = !my.dead && my.energy >= s.cost && G.phase === "play" && !(s.id === "power" && my.power) && !(s.id === "shield" && my.shield) && !(s.id === "heal" && my.hp >= my.maxHp);
      return `<button tabindex="-1" class="skill ${can ? "ready" : ""}" data-s="${s.id}" ${can ? "" : "disabled"} title="${s.desc}">
        <span class="sk-key">${s.key}</span><span class="sk-ic">${s.icon}</span><b>${s.name}</b><small>⚡${s.cost} · ${s.desc}</small></button>`;
    }).join("");
    const nOpp = alive().filter(id => id !== myId).length;
    $("#bTargetTip").classList.toggle("hidden", nOpp < 2 || my.dead);
  }
  $("#bSkills").addEventListener("click", e => { const b = e.target.closest("[data-s]"); if (b && !b.disabled) useSkill(b.dataset.s); });
  // 모바일: 기술 버튼·상대 패널을 눌러도 입력칸 포커스(키보드)가 유지되게
  $("#bSkills").addEventListener("mousedown", e => e.preventDefault());
  $("#bSkills").addEventListener("touchstart", e => {
    const b = e.target.closest("[data-s]"); if (!b) return;
    e.preventDefault(); if (!b.disabled) useSkill(b.dataset.s);
  }, { passive: false });
  $("#bFighters").addEventListener("mousedown", e => e.preventDefault());
  $("#bFighters").addEventListener("touchstart", e => {
    const el = e.target.closest("[data-pid]"); if (!el) return;
    e.preventDefault(); el.click();
  }, { passive: false });

  // 모바일 키보드가 올라오면 '보이는 화면' 크기에 맞춰 배틀 화면을 줄임
  function fitViewport() {
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight, top = vv ? vv.offsetTop : 0;
    const g = $("#bGame");
    g.style.setProperty("--vvh", h + "px");
    g.style.setProperty("--vvt", top + "px");
    g.classList.toggle("kb", h < 560);   // 키보드가 올라와서 화면이 낮아진 상태
    g.classList.toggle("tiny", h < 420);
  }
  if (window.visualViewport) { visualViewport.addEventListener("resize", fitViewport); visualViewport.addEventListener("scroll", fitViewport); }
  window.addEventListener("resize", fitViewport);
  fitViewport();
  function useSkill(sid) {
    if (!G || G.phase !== "play") return;
    const my = G.players[myId], s = SKILLS.find(x => x.id === sid);
    if (!my || my.dead) return;
    if (my.energy < s.cost) { SFX.wrong(); return; }
    act({ t: "skill", s: sid, target: myTarget });
    inp.focus({ preventScroll: true });
  }

  // ───────── 입력 ─────────
  let enterPending = false, lastTyping = 0;
  const inp = $("#bAns");
  // 입력칸은 막아도 포커스·키보드는 유지 (모바일에서 키보드가 닫히지 않게). 탈락했을 때만 진짜로 잠금
  function setInput(on) {
    inp.classList.toggle("off", !on);
    inp.readOnly = !!(G && G.players[myId] && G.players[myId].dead);
    if (!$("#bGame").classList.contains("hidden")) inp.focus({ preventScroll: true });
  }
  function trySubmit() {
    if (enterPending) return;
    enterPending = true;
    setTimeout(() => { enterPending = false; submit(); }, 20); // 한글 조합 마무리 기다리기
  }
  // 모바일 키보드의 '보내기/완료' 버튼과 ⚔️ 버튼은 form 제출로 들어옴
  $("#bForm").addEventListener("submit", e => { e.preventDefault(); trySubmit(); });
  $("#bSend").addEventListener("mousedown", e => e.preventDefault()); // 눌러도 입력칸 포커스 유지
  $("#bSend").addEventListener("touchstart", e => { e.preventDefault(); trySubmit(); }, { passive: false });
  inp.addEventListener("keydown", e => {
    if (e.key === "0") { e.preventDefault(); toggleSide(); return; }
    // 입력이 막혀 있을 때 스페이스 등이 아무 일도 안 하게
    if (inp.classList.contains("off") && (e.key === " " || e.code === "Space" || e.key === "Enter")) { e.preventDefault(); return; }
    if (/^[1-4]$/.test(e.key)) { e.preventDefault(); useSkill(SKILLS[+e.key - 1].id); return; }
    if (e.key === "Tab") { e.preventDefault(); cycleTarget(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    trySubmit();
  });
  inp.addEventListener("input", () => {
    const now = Date.now();
    if (G && G.phase === "play" && now - lastTyping > 500) { lastTyping = now; act({ t: "typing" }); }
  });
  function submit() {
    if (!G || G.phase !== "play" || !G.round || G.round.resolved || locked || answeredRound === G.round.id || inp.classList.contains("off")) return;
    const my = G.players[myId];
    if (!my || my.dead) return;
    const v = inp.value;
    if (!norm(v)) return;
    if (checkAnswer(G.round, v, G.settings.mode)) {
      answeredRound = G.round.id;
      inp.classList.add("good"); setInput(false);
      act({ t: "answer", rid: G.round.id, ms: Math.round(performance.now() - roundStart), target: myTarget });
    } else {
      SFX.wrong();
      locked = true; inp.classList.add("bad");
      $("#bStage").classList.remove("shake"); void $("#bStage").offsetWidth; $("#bStage").classList.add("shake");
      act({ t: "miss" });
      setTimeout(() => {
        locked = false; inp.classList.remove("bad");
        if (G && G.round && !G.round.resolved && answeredRound !== G.round.id && !(G.players[myId] || {}).dead) inp.select();
      }, 800);
    }
  }

  // ───────── 효과 ─────────
  function flashBanner(text, cls = "") {
    const b = $("#bBanner");
    b.className = "bbanner"; b.textContent = text; void b.offsetWidth; b.className = "bbanner show " + cls;
  }
  function floatDmg(target, text, cls) {
    if (!target) return;
    const el = document.createElement("div");
    el.className = "dmg " + cls; el.textContent = text;
    target.appendChild(el); setTimeout(() => el.remove(), 1200);
  }
  function shakeEl(el) { if (!el) return; el.classList.remove("hurt"); void el.offsetWidth; el.classList.add("hurt"); }
  const nameOf = id => G && G.players[id] ? G.players[id].name : "?";

  function playFx(fx) {
    if (!G) return;
    const byMe = fx.by === myId, toMe = fx.target === myId;
    switch (fx.kind) {
      case "countdown": {
        showView("game"); render();
        inp.focus({ preventScroll: true });
        myTarget = null;
        let n = 3; const c = $("#bCount");
        const step = () => {
          c.className = "bcount show"; c.textContent = n > 0 ? n : "시작!";
          n > 0 ? SFX.tick() : SFX.ok();
          if (n-- > 0) setTimeout(step, 800); else setTimeout(() => c.className = "bcount", 700);
        };
        step(); break;
      }
      case "hit": {
        const tEl = panel(fx.target);
        if (fx.blocked) {
          floatDmg(tEl, "🛡️ 막음!", "block"); SFX.skill();
          flashBanner(byMe ? `${nameOf(fx.target)}의 방패에 막혔어요!` : toMe ? "🛡️ 방패로 막았어요!" : `🛡️ ${nameOf(fx.target)}가 막았어요`, "blue");
          break;
        }
        floatDmg(tEl, `-${fx.dmg}${fx.crit ? "!" : ""}`, fx.crit ? "crit" : "");
        shakeEl(tEl);
        const parts = [];
        if (fx.crit) parts.push("💢 치명타!");
        if (fx.powered) parts.push("💥 강타!");
        if (fx.combo >= 2) parts.push(`🔥 ${fx.combo}콤보`);
        const sec = (fx.ms / 1000).toFixed(1) + "초";
        const close = fx.runner && fx.margin < 1000 ? ` ⚡${(fx.margin / 1000).toFixed(2)}초 차!` : "";
        if (fx.runner === myId) setTimeout(() => flashBanner(`⚡ ${(fx.margin / 1000).toFixed(2)}초 차이로 아깝게 졌어요!`, "gold"), 1100);
        if (byMe) { flashBanner(`⚔️ ${nameOf(fx.target)} 공격! ${sec}${close} ${parts.join(" ")}`, "green"); SFX.ok(); SFX.hit(); }
        else if (toMe) {
          flashBanner(`💦 ${nameOf(fx.by)}에게 공격당했어요! ${parts.join(" ")}`, "red"); SFX.hurt();
          document.body.classList.remove("redflash"); void document.body.offsetWidth; document.body.classList.add("redflash");
        } else { flashBanner(`${nameOf(fx.by)} → ${nameOf(fx.target)} -${fx.dmg}`, ""); SFX.hit(); }
        break;
      }
      case "ko": {
        SFX.ko();
        const t = fx.who === myId
          ? (fx.forfeit ? "🏳️ 기권했어요. 관전 모드로 바뀌어요." : "💀 탈락! 남은 사람들을 관전해요.")
          : fx.left ? `🚪 ${nameOf(fx.who)}가 나갔어요` : fx.forfeit ? `🏳️ ${nameOf(fx.who)} 기권!` : `💀 ${nameOf(fx.who)} 탈락!`;
        setTimeout(() => flashBanner(t, fx.who === myId ? "red" : "gold"), fx.forfeit || fx.left ? 0 : 900);
        if (myTarget === fx.who) myTarget = null;
        break;
      }
      case "timeout": flashBanner("⏰ 시간 초과!", ""); SFX.wrong(); break;
      case "skill": {
        const s = SKILLS.find(x => x.id === fx.s);
        SFX.skill();
        if (fx.s === "ink") {
          if (toMe) {
            const ink = $("#bInk"); ink.className = "ink"; void ink.offsetWidth; ink.className = "ink show";
            ink.innerHTML = Array.from({ length: 7 }, () => `<i style="left:${Math.random() * 80}%;top:${Math.random() * 70}%;width:${60 + Math.random() * 90}px;height:${60 + Math.random() * 90}px"></i>`).join("");
            setTimeout(() => ink.className = "ink", 4000);
            flashBanner(`🖌️ ${nameOf(fx.by)}의 먹물 공격!`, "red");
          } else if (byMe) flashBanner(`🖌️ ${nameOf(fx.target)}에게 먹물을 뿌렸어요!`, "green");
          else floatDmg(panel(fx.target), "🖌️ 먹물", "skillf");
        } else {
          floatDmg(panel(fx.by), `${s.icon} ${s.name}`, "skillf");
          if (!byMe) flashBanner(`${nameOf(fx.by)}: ${s.icon} ${s.name}!`, "");
        }
        break;
      }
      case "typing": {
        if (fx.who === myId) break;
        const t = panel(fx.who) && panel(fx.who).querySelector(".typing"); if (!t) break;
        t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), 900);
        break;
      }
      case "end": (G.winner === myId ? SFX.win : SFX.lose)(); break;
    }
  }

  function renderEnd() {
    const my = G.players[myId];
    if (!my) return;
    const won = G.winner === myId;
    const n = ids().length;
    const sorted = ids().slice().sort((a, b) => (G.players[a].place || 9) - (G.players[b].place || 9));
    const medal = pl => ["", "🥇", "🥈", "🥉"][pl] || "";
    const stat = p => {
      const avg = p.stats.correct ? (p.stats.totalMs / p.stats.correct / 1000).toFixed(1) + "초" : "-";
      return `<div class="es ${p.id === myId ? "mine" : ""}"><div class="place">${medal(p.place)} ${p.place ? p.place + "등" : ""}</div>
        <div class="fav">${esc(p.avatar)}</div><b>${esc(p.name)}${p.id === myId ? " (나)" : ""}</b>${p.left ? ` <small class="muted">나감</small>` : ""}
        <ul><li>맞힘 <b>${p.stats.correct}</b> · 틀림 <b>${p.stats.wrong}</b></li><li>평균 속도 <b>${avg}</b></li><li>최대 콤보 <b>${p.stats.maxCombo}</b></li><li>준 피해 <b>${p.stats.dmg}</b>${n > 2 ? ` · 탈락시킴 <b>${p.stats.ko}</b>` : ""}</li></ul></div>`;
    };
    const head = won ? "🏆 승리!" : n > 2 && my.place === 2 ? "🥈 2등!" : "😵 패배…";
    const sub = won ? "멋져요! 한자 실력이 빛났어요." : "다음엔 이길 수 있어요! 아래 문제를 복습해 봐요.";
    const waiting = present().filter(id => !G.rematch[id]).map(id => G.players[id].name);
    const iWant = G.rematch[myId];
    const othersWant = present().some(id => id !== myId && G.rematch[id]);
    $("#bEnd").innerHTML = `
      <div class="end-banner ${won ? "win" : "lose"}">${head}</div>
      <p style="text-align:center" class="muted">${sub}</p>
      <div class="end-stats n${n}">${sorted.map(id => stat(G.players[id])).join("")}</div>
      <h3>이번 판에 나온 문제</h3>
      <div class="blog end">${G.log.slice().reverse().map(l => `<div class="${l.who === myId ? "mine" : l.target === myId ? "theirs" : ""}"><span class="lq">${esc(l.q)}</span> <b>${esc(l.a)}</b>
        <span class="lw">${l.who ? (l.who === myId ? "내가 맞힘" : esc(nameOf(l.who)) + " 맞힘") : "아무도 못 맞힘"}</span></div>`).join("") || "<p class='muted'>없음</p>"}</div>
      <div class="qfoot">
        <button class="ghost red" id="bEndLeave">나가기 (Esc)</button>
        <button class="primary" id="bRematch" ${iWant || present().length < 2 ? "disabled" : ""}>${present().length < 2 ? "상대가 모두 나갔어요"
          : iWant ? `기다리는 중… (${waiting.map(esc).join(", ")})` : othersWant ? "🔥 재대결 신청이 왔어요! 다시 하기 (Enter)" : "다시 하기 (Enter)"}</button>
      </div>`;
    $("#bEndLeave").onclick = () => { cleanup(); lobbyMsg(""); };
    $("#bRematch").onclick = () => act({ t: "rematch" });
  }

  // ───────── 키보드 조작 ─────────
  const visible = id => !$(id).classList.contains("hidden") && $("#tab-battle").classList.contains("active");
  document.addEventListener("keydown", e => {
    if (!$("#tab-battle").classList.contains("active")) return;
    if (visible("#bGame") && e.target !== inp && (e.key === " " || e.code === "Space")) { e.preventDefault(); inp.focus({ preventScroll: true }); return; }
    if (e.isComposing) return;
    if (visible("#bGame")) {
      if (e.key === "Escape") { e.preventDefault(); $("#bQuit").click(); return; }
      if (e.target === inp) return; // 입력창 안의 키는 위에서 처리
      if (e.key === "0") { e.preventDefault(); toggleSide(); return; }
      if (/^[1-4]$/.test(e.key)) { e.preventDefault(); useSkill(SKILLS[+e.key - 1].id); return; }
      if (e.key === "Tab") { e.preventDefault(); cycleTarget(); inp.focus({ preventScroll: true }); return; }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      // 버튼에 포커스가 남아 스페이스로 눌리거나 화면이 내려가는 것 막기
      if (e.key === " " || e.key === "Enter" || e.key.startsWith("Arrow") || e.key.startsWith("Page") || e.key === "Home" || e.key === "End") e.preventDefault();
      inp.focus({ preventScroll: true }); // 글자 키는 그대로 입력창으로 들어감
      return;
    }
    if (visible("#bRoom") && e.target.tagName !== "SELECT") {
      if (e.key === "Enter" && isHost && !$("#bStart").disabled) { e.preventDefault(); $("#bStart").click(); }
      if (e.key === "Escape") { e.preventDefault(); $("#bLeave").click(); }
      return;
    }
    if (visible("#bEnd")) {
      if (e.key === "Enter") { e.preventDefault(); const b = $("#bRematch"); if (b && !b.disabled) b.click(); }
      if (e.key === "Escape") { e.preventDefault(); $("#bEndLeave") && $("#bEndLeave").click(); }
    }
  });
  // 로비: 닉네임 칸에서 ↑↓로 캐릭터 고르기, Enter로 방 만들기(코드가 있으면 참가)
  $("#bName").addEventListener("keydown", e => {
    if (e.isComposing) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const i = AVATARS.indexOf(avatar), n = (i + (e.key === "ArrowDown" ? 1 : -1) + AVATARS.length) % AVATARS.length;
      avatar = AVATARS[n]; store.set("btlAvatar", avatar); renderAvatars();
    }
    if (e.key === "Enter") { e.preventDefault(); /^\d{4}$/.test($("#bCode").value.trim()) ? joinRoom() : createRoom(); }
  });
  ["#bMute", "#bQuit"].forEach(id => $(id).tabIndex = -1);
  $("#bSideToggle").onclick = toggleSide;
  applySide();

  // ───────── 버튼 ─────────
  $("#bCreate").onclick = createRoom;
  $("#bJoin").onclick = joinRoom;
  $("#bCode").addEventListener("keydown", e => { if (e.key === "Enter") joinRoom(); });
  $("#bStart").onclick = () => { if (isHost && G && ids().length >= 2) startGame(); };
  $("#bLeave").onclick = () => { cleanup(); lobbyMsg(""); };
  $("#bQuit").onclick = () => {
    if (!G || G.phase !== "play" || (G.players[myId] || {}).dead) return;
    if (confirm("기권할까요?")) act({ t: "quit" });
    inp.focus({ preventScroll: true });
  };
  const setMute = () => { $("#bMute").textContent = muted ? "🔇 소리 꺼짐" : "🔊 소리"; };
  $("#bMute").onclick = () => { muted = !muted; store.set("btlMute", muted); setMute(); inp.focus({ preventScroll: true }); };
  setMute();
  // 방장이 단원 범위를 바꾸면 대기실 표시 갱신
  document.querySelector(".filters").addEventListener("click", () => setTimeout(() => { if (G && G.phase === "room") renderRoom(); }, 0));
  window.addEventListener("beforeunload", () => {
    try { if (isHost && G) hostSend({ t: "closed" }); else if (myId && G) guestSend({ t: "bye" }); } catch {}
  });

  renderAvatars();
})();
