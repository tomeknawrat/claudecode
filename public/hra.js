const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Úložiště nemusí být dostupné (anonymní režim), hra musí běžet i bez něj.
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`biblebee.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`biblebee.${key}`, JSON.stringify(value)); } catch { /* nevadí */ } },
};

let state = null; // poslední stav ze serveru
let deadline = null;
// { code, token, watch, tab }. Každá karta má vlastní relaci, uložená v zařízení slouží k návratu po zavření.
const tabStore = { get() { try { return JSON.parse(sessionStorage.getItem('biblebee')); } catch { return null; } }, set(v) { try { sessionStorage.setItem('biblebee', JSON.stringify(v)); } catch { /* nevadí */ } } };
const saveSession = () => { tabStore.set(session); store.set('session', session); };
let session = tabStore.get() ?? store.get('session', null);
if (session) session.tab = Boolean(tabStore.get());
let error = '';
let sound = store.get('sound', true);

/* ---------- Spojení ---------- */
let socket = null;
let retry = 0;
const queue = [];

function connect() {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket.onopen = () => {
    retry = 0;
    $('#offline').hidden = true;
    if (session) send({ type: 'join', ...session, name: store.get('name', ''), seen: store.get('seen', []) });
    while (queue.length) send(queue.shift());
  };
  socket.onmessage = (e) => receive(JSON.parse(e.data));
  socket.onclose = (e) => {
    if (e.code === 4001) { session = null; state = null; tabStore.set(null); error = 'Hra pokračuje v jiném okně nebo na jiném zařízení.'; render(); }
    if (state) $('#offline').hidden = false;
    setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
  };
}
function send(msg) {
  if (socket?.readyState === 1) socket.send(JSON.stringify(msg));
  else if (msg.type === 'create' || msg.type === 'join') queue.push(msg);
}
setInterval(() => { if (state) send({ type: 'ping' }); }, 30_000); // drží bezplatný server vzhůru

function receive(msg) {
  if (msg.type === 'error') {
    session = null; state = null; saveSession();
    error = msg.message;
    return render();
  }
  const before = state;
  state = msg;
  error = '';
  deadline = msg.remaining === null ? null : performance.now() + msg.remaining;
  session = { code: msg.code, token: msg.token, watch: msg.me === null, tab: true };
  saveSession();
  if (location.search !== `?hra=${msg.code}`) history.replaceState(null, '', `?hra=${msg.code}`);
  if (msg.question && msg.question.id !== before?.question?.id) {
    store.set('seen', [...store.get('seen', []).filter((id) => id !== msg.question.id), msg.question.id].slice(-900));
  }
  effects(before, msg);
  render();
}

/* ---------- Zvuky ---------- */
let audio;
function tone(notes) {
  if (!sound) return;
  try {
    audio ??= new AudioContext();
    audio.resume();
    notes.forEach(([freq, at, len]) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      const t = audio.currentTime + at;
      osc.type = 'triangle'; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
      osc.connect(gain).connect(audio.destination);
      osc.start(t); osc.stop(t + len);
    });
  } catch { /* zvuk není nutný */ }
}
function effects(a, b) {
  if (!a) return;
  if (a.phase !== b.phase) {
    if (b.phase === 'answer') tone([[440, 0, .15], [587, .1, .2]]);
    if (b.phase === 'steal') tone([[220, 0, .3]]);
    if (b.phase === 'result') tone(b.question.outcome === 'gray' ? [[220, 0, .25], [165, .18, .4]] : [[523, 0, .15], [659, .1, .15], [784, .2, .35]]);
    if (b.phase === 'over') tone([[523, 0, .2], [659, .15, .2], [784, .3, .2], [1047, .45, .7]]);
    $('#live').textContent = headline(b);
  }
}

/* ---------- Pole ---------- */
const HEX = (() => { // šestiúhelník se zaoblenými rohy
  const R = 46; const pts = [...Array(6)].map((_, i) => [R * Math.sin(i * Math.PI / 3), -R * Math.cos(i * Math.PI / 3)]);
  const mix = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t].map((n) => n.toFixed(1)).join(' ');
  return pts.map((p, i) => `${i ? 'L' : 'M'}${mix(p, pts[(i + 5) % 6], .16)}Q${p.map((n) => n.toFixed(1)).join(' ')} ${mix(p, pts[(i + 1) % 6], .16)}`).join('') + 'Z';
})();
const mark = (p) => `<svg class="mark" viewBox="-46 -48 92 96" aria-hidden="true"><path d="${HEX}" fill="var(--p${p})"/></svg>`;
const FILLS = `<defs>${[['free', '#fff', '#fff', '#cfd2d6'], ['p0', '#ffc02e', '#fbb01f', '#e58a2c'], ['p1', '#5fb4f5', '#3d97e6', '#2270bd'], ['dark', '#3b424e', '#2f3541', '#1f242d']]
  .map(([id, a, b, c]) => `<linearGradient id="f-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".6" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`).join('')}</defs>`;
// Velká plástev s počátečními písmeny; její okraj ukazuje zbývající čas.
function bigHex(s) {
  const q = s.question;
  const text = q.initials ? q.initials.join('\u2009') : String(q.cell + 1);
  const size = Math.min(36, 92 / Math.max(1, [...text.replaceAll('\u2009', '')].length));
  const done = s.phase === 'result';
  const timed = !done && s.settings.time;
  const cls = ['big', done ? (q.outcome === 'gray' ? 'gray' : `o${q.outcome}`) : `p${q.answering}`, timed && 'clock'].filter(Boolean).join(' ');
  const label = q.initials ? `Počáteční písmena: ${q.initials.join(', ')}` : `Pole ${q.cell + 1}, otázka ano/ne`;
  return `<svg class="${cls}" viewBox="-46 -52 92 104" role="img" aria-label="${esc(label)}"><path class="face" d="${HEX}"/>${timed ? `<path class="ring" d="${HEX}" pathLength="1"/><text class="secs" y="31"></text>` : ''}<text class="ini" style="font-size:${size.toFixed(1)}px">${esc(text)}</text></svg>`;
}

function boardSvg(s, decorative = false) {
  const mine = !decorative && s.phase === 'pick' && s.me === s.turn;
  let cells = '';
  for (let r = 0, i = 0; r < 7; r++) for (let c = 0; c <= r; c++, i++) {
    const owner = s.board[i];
    const can = mine && owner !== 0 && owner !== 1;
    const taken = owner === 0 || owner === 1;
    const cls = ['hex', taken && `o${owner}`, owner === 'gray' && 'gray', can && 'can', s.question?.cell === i && 'now', s.winCells?.includes(i) && 'win'].filter(Boolean).join(' ');
    const label = `Pole ${i + 1}${taken ? `, má ${s.players?.[owner]?.name ?? ''}` : owner === 'gray' ? ', černé, otázka ano/ne' : ''}`;
    cells += `<g class="${cls}" transform="translate(${303 + (c - r / 2) * 84} ${50 + r * 73})"${decorative ? '' : ` data-cell="${i}" aria-label="${esc(label)}"`}${can ? ' role="button" tabindex="0"' : ''}><path d="${HEX}"/><text>${i + 1}</text></g>`;
  }
  return `<svg class="${decorative ? 'art' : 'board'}" viewBox="6 0 594 538" ${decorative ? 'aria-hidden="true"' : 'role="group" aria-label="Hrací pole"'}>${FILLS}${cells}</svg>`;
}
const ART = (() => { const b = Array(28).fill(null); [10, 11, 7, 8, 5, 16, 22].forEach((i) => { b[i] = 0; }); [12, 13, 17, 3, 20, 25].forEach((i) => { b[i] = 1; }); b[18] = 'gray'; return b; })();

/* ---------- Texty ---------- */
const name = (s, p) => (p === s.me ? 'vy' : s.players[p]?.name ?? 'soupeř');
function headline(s) {
  const q = s.question;
  const my = s.me !== null;
  if (s.phase === 'pick') return s.turn === s.me ? 'Jste na tahu, vyberte pole' : `Pole vybírá ${name(s, s.turn)}`;
  if (s.phase === 'answer') return q.answering === s.me ? 'Odpovídáte vy' : `Odpovídá ${name(s, q.answering)}`;
  if (s.phase === 'steal') return q.answering === s.me ? 'Soupeř neuhodl, odpovídáte vy' : `Teď může odpovědět ${name(s, q.answering)}`;
  if (s.phase === 'result') {
    if (q.outcome === 'gray') return 'Neuhodl nikdo, pole zčernalo';
    return q.outcome === s.me ? 'Pole je vaše' : `Pole získává ${name(s, q.outcome)}`;
  }
  if (s.phase === 'over') return my ? (s.winner === s.me ? 'Vyhráli jste!' : `Vyhrává ${name(s, s.winner)}`) : `Vyhrává ${name(s, s.winner)}!`;
  return '';
}

/* ---------- Obrazovky ---------- */
function homeView() {
  const invited = new URLSearchParams(location.search).get('hra')?.toUpperCase().slice(0, 4) ?? '';
  return `<div class="home">
    <header><h1>Bible Bee</h1><p class="lead">Vědomostní duel pro dva. Odpovídejte, získávejte políčka a spojte všechny tři strany.</p>${boardSvg({ board: ART }, true)}</header>
    <form id="home" autocomplete="off">
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
      <label class="field"><span>Vaše jméno</span><input type="text" name="name" maxlength="16" value="${esc(store.get('name', ''))}" autocapitalize="words" enterkeyhint="done"></label>
      ${invited ? '' : '<button class="btn" type="button" data-do="create">Založit novou hru</button>'}
      <div class="${invited ? '' : 'or'}"><div class="join">
        <label class="field"><span>Kód hry</span><input type="text" name="code" maxlength="4" value="${esc(invited)}" autocapitalize="characters" spellcheck="false" enterkeyhint="go"></label>
        <button class="btn ${invited ? '' : 'plain'}" type="submit">Připojit se</button></div></div>
      <button class="link" type="button" data-do="watch">Jen sledovat hru s tímto kódem, třeba na televizi</button>
      ${invited ? '<button class="link" type="button" data-do="create">Založit raději novou hru</button>' : ''}
    </form>
    <details class="rules"><summary>Pravidla hry</summary><ol>
      <li>Hráč na tahu vybere pole a dostane otázku. Nápovědou jsou počáteční písmena odpovědi.</li>
      <li>Za správnou odpověď pole získá. Na diakritice, velikosti písmen ani drobném překlepu nezáleží.</li>
      <li>Když neodpoví správně nebo nestihne čas, může pole získat soupeř.</li>
      <li>Když neuhodne nikdo, pole zčerná. Kdo si ho později vybere, dostane otázku ano/ne. Při chybě pole připadne soupeři.</li>
      <li>V tazích se střídáte. Vyhrává, kdo první souvislou cestou spojí všechny tři strany. Rohové pole patří ke dvěma stranám.</li>
      <li>Nebyl počítač spravedlivý? Chybnou odpověď vidíte jen vy, ale můžete ji soupeři ukázat a požádat ho o uznání.</li></ol></details>
    <p class="foot">Toto není oficiální aplikace svědků Jehovových ani České televize.</p>
  </div>`;
}

const DIFF = { lehka: 'Lehká', mix: 'Smíšená', tezka: 'Těžká' };
function settingsView(s) {
  const dis = s.host ? '' : 'disabled';
  const chip = (key, value, label, on) => `<button class="chip" type="button" data-set="${key}" data-value="${value}" aria-pressed="${on}" ${dis}>${label}</button>`;
  return `<fieldset><legend>Obtížnost</legend><div class="chips">${Object.entries(DIFF).map(([v, l]) => chip('difficulty', v, l, s.settings.difficulty === v)).join('')}</div></fieldset>
    <fieldset><legend>Čas na odpověď</legend><div class="chips">${[20, 30, 45, 60, 0].map((v) => chip('time', v, v ? `${v} s` : 'Bez limitu', s.settings.time === v)).join('')}</div></fieldset>`;
}
function lobbyView(s) {
  const link = `${location.origin}/?hra=${s.code}`;
  const ready = s.players.every((p) => p?.online);
  const status = s.me === null ? 'Sledujete hru. Začne, až ji zakladatel spustí.' : !ready ? 'Čeká se na druhého hráče.' : s.host ? '' : 'Čeká se, až zakladatel hru spustí.';
  return `<div class="lobby"><section>
      <p class="muted">Kód hry</p><p class="code">${s.code}</p>
      <div class="invite"><img class="qr" src="/qr.svg?t=${encodeURIComponent(link)}" alt="QR kód s odkazem do hry" width="176" height="176">
        <div><p>Naskenujte kód druhým zařízením,<br>nebo pošlete odkaz.</p><button class="btn plain" type="button" data-do="share">Poslat odkaz</button></div></div>
    </section><section class="settings">
      <div><h2 class="say">Hráči</h2><ul class="roster">${[0, 1].map((p) => `<li class="${s.players[p] ? '' : 'empty'}">${mark(p)}${s.players[p] ? esc(s.players[p].name) + (p === s.me ? ' (vy)' : '') + (s.players[p].online ? '' : ' – odpojeno') : 'volné místo'}</li>`).join('')}</ul></div>
      ${settingsView(s)}
      ${status ? `<p class="muted">${status}</p>` : ''}
      <div class="row">${s.host && s.me !== null ? `<button class="btn" type="button" data-do="start" ${ready ? '' : 'disabled'}>Začít hru</button>` : ''}<button class="btn plain" type="button" data-do="leave">Odejít</button></div>
    </section></div>`;
}

function triesView(s) {
  const list = s.question.attempts.map((a) => `<li>${mark(a.player)}<span>${esc(s.players[a.player]?.name)}: ${a.hidden ? '<span class="muted">špatná odpověď</span>' : a.text === null ? '<span class="muted">bez odpovědi</span>' : a.ok ? `<b>${esc(a.text)}</b>${a.granted ? ' <span class="muted">(uznáno soupeřem)</span>' : ''}` : `<s>${esc(a.text)}</s>`}</span></li>`);
  return list.length ? `<ul class="tries">${list.join('')}</ul>` : '';
}
function panelView(s) {
  const q = s.question;
  const say = `<p class="say">${esc(headline(s))}</p>`;
  if (s.phase === 'pick') {
    const gone = s.players.findIndex((p) => !p?.online);
    return `${say}${gone >= 0 ? `<p class="muted">${esc(s.players[gone]?.name ?? 'Hráč')} se odpojil. Hra počká, vrátit se může odkazem nebo kódem ${s.code}.</p>` : s.me === s.turn ? '<p class="muted">Spojte všechny tři strany. Za černé pole je otázka ano/ne.</p>' : ''}`;
  }
  if (s.phase === 'over') {
    return `<p class="answer">${esc(headline(s))}</p><p>Všechny tři strany jsou spojené. Stav zápasů: ${s.wins[0]}:${s.wins[1]}</p>
      ${s.me === null ? '' : `<details class="rules"><summary>Změnit nastavení</summary><div class="settings">${settingsView(s)}</div></details><div class="row"><button class="btn" type="button" data-do="start">Odveta</button><button class="btn plain" type="button" data-do="leave">Odejít</button></div>`}`;
  }
  const body = `<h2 class="question">${esc(q.text)}</h2>`;
  if (s.phase === 'result') {
    return `${body}<p class="answer">${esc(q.answer)}</p>${q.note ? `<p>${esc(q.note)}</p>` : ''}${triesView(s)}${say}
      <p class="muted">Zdroj: ${q.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>`).join(', ')}</p>
      ${s.me === null ? '' : `<div class="row"><button class="btn" type="button" data-do="next">Pokračovat</button>${q.canGrant ? '<button class="btn plain" type="button" data-do="grant">Uznat odpověď soupeře</button>' : ''}${q.canAppeal ? '<button class="btn plain" type="button" data-do="appeal">Požádat soupeře o uznání</button>' : ''}</div>`}`;
  }
  const mine = q.answering === s.me;
  const input = !mine ? '' : q.yesno
    ? '<div class="yesno"><button class="btn" type="button" data-yes="1">Ano</button><button class="btn" type="button" data-yes="0">Ne</button></div>'
    : `<form id="reply"><div class="reply"><input type="text" name="text" maxlength="80" aria-label="Vaše odpověď" placeholder="Napište odpověď" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="send"><button class="send" aria-label="Odeslat odpověď">${ICON.ok}</button></div><button class="btn" type="button" data-do="pass">Nevím</button></form>`;
  return `${body}${mine ? '' : triesView(s)}${mine && s.phase === 'answer' ? '' : say}${input}`;
}

const ICON = {
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4.500 4.500L19 7"/></svg>',
  on: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9zM16.500 8.500a5 5 0 010 7M19 6a8.500 8.500 0 010 12"/></svg>',
  off: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5"/></svg>',
  exit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></svg>',
};
function gameView(s) {
  const active = s.question && s.phase !== 'result' ? s.question.answering : s.phase === 'pick' ? s.turn : -1;
  const player = (p) => `<div class="player p${p} ${p ? 'right' : ''} ${active === p ? 'on' : ''} ${s.players[p]?.online ? '' : 'off'}"><span class="name">${esc(s.players[p]?.name ?? 'volné místo')}</span><span class="wins" aria-label="výhry">${s.wins[p]}</span></div>`;
  const asking = ['answer', 'steal', 'result'].includes(s.phase);
  return `<div class="game ${s.phase === 'over' ? 'over' : ''}"><header class="top">${player(0)}
      <div class="tools"><button type="button" data-do="sound" aria-label="${sound ? 'Vypnout zvuk' : 'Zapnout zvuk'}">${sound ? ICON.on : ICON.off}</button><button type="button" data-do="leave" aria-label="Odejít ze hry">${ICON.exit}</button></div>${player(1)}</header>
    <div class="stage">${boardSvg(s)}${asking ? bigHex(s) : ''}<section class="panel">${panelView(s)}</section></div></div>`;
}

let shown = '';
let screen = '';
let popped = null;
function render() {
  const view = !state ? homeView() : state.phase === 'lobby' ? lobbyView(state) : gameView(state);
  if (view === shown) return;
  const draft = $('#reply input')?.value;
  const draftOf = $('#reply')?.dataset.q;
  const open = $('details[open]');
  const focus = document.activeElement?.dataset;
  const key = focus?.set ? `[data-set="${focus.set}"][data-value="${focus.value}"]` : focus?.cell ? `[data-cell="${focus.cell}"]` : null;
  app.innerHTML = view;
  shown = view;
  const now = `${state?.code}/${state?.phase}/${state?.question?.id}`;
  if (now !== screen) window.scrollTo(0, 0);
  else if (open) $('details')?.setAttribute('open', '');
  screen = now;
  if (state?.question && state.question.id !== popped) $('.big')?.classList.add('pop');
  popped = state?.question?.id ?? null;
  const form = $('#reply');
  if (form) {
    form.dataset.q = state.question.id;
    if (draftOf === form.dataset.q) form.elements.text.value = draft;
    form.elements.text.focus({ preventScroll: true });
  } else if (key) $(key)?.focus({ preventScroll: true });
  tick();
}

/* ---------- Časomíra ---------- */
let expired = null;
function tick() {
  const clock = $('.clock');
  if (!clock || deadline === null) return;
  const left = Math.max(0, deadline - performance.now());
  $('.ring', clock).style.strokeDashoffset = 1 - Math.min(1, left / (state.settings.time * 1000));
  $('.secs', clock).textContent = Math.ceil(left / 1000);
  clock.classList.toggle('low', left < 10_000);
  const turn = `${state.question.id}/${state.phase}`;
  if (left === 0 && expired !== turn && state.question.answering === state.me) {
    expired = turn;
    const text = $('#reply input')?.value.trim();
    answer(text || null); // rozepsaná odpověď se ještě počítá
  }
}
setInterval(tick, 200);

/* ---------- Výška okna bez klávesnice ---------- */
const vv = window.visualViewport;
function fit() {
  if (vv && Math.abs(vv.scale - 1) > .01) return; // přiblížení prsty rozvržení nemění
  const h = vv?.height ?? innerHeight;
  document.documentElement.style.setProperty('--h', `${h}px`);
  document.documentElement.classList.toggle('short', h < 460);
  if (document.activeElement?.closest?.('#reply') && app.scrollHeight <= h + 1) window.scrollTo(0, 0);
}
(vv ?? window).addEventListener('resize', fit);
fit();

/* ---------- Ovládání ---------- */
const answer = (value) => send({ type: 'answer', question: state.question.id, value });
function enter(type, extra = {}) {
  const form = $('#home').elements;
  store.set('name', form.name.value.trim());
  const code = form.code.value.trim().toUpperCase();
  if (type === 'join' && code.length !== 4) { error = 'Zadejte čtyřpísmenný kód hry.'; render(); $('#home').elements.code.focus(); return; }
  send({ type, code, name: form.name.value, seen: store.get('seen', []), ...extra });
}
const ACTIONS = {
  create: () => enter('create'),
  watch: () => enter('join', { watch: true }),
  start: () => send({ type: 'start' }),
  next: () => send({ type: 'next' }),
  appeal: () => send({ type: 'appeal' }),
  grant: () => send({ type: 'grant' }),
  pass: () => answer(null),
  sound: () => { sound = !sound; store.set('sound', sound); render(); },
  leave: () => {
    if (state.me !== null && !['lobby', 'over'].includes(state.phase) && !confirm('Opravdu chcete odejít z rozehrané hry?')) return;
    send({ type: 'leave' });
    session = null; state = null; saveSession();
    history.replaceState(null, '', '/');
    render();
  },
  share: async (button) => {
    const url = `${location.origin}/?hra=${state.code}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Bible Bee', text: `Pojďte si zahrát, kód hry je ${state.code}.`, url });
      else { await navigator.clipboard.writeText(url); button.textContent = 'Odkaz zkopírován'; }
    } catch (err) { if (err.name !== 'AbortError') prompt('Odkaz do hry:', url); }
  },
};
function activate(target) {
  const el = target.closest('[data-do],[data-set],[data-yes],.hex.can');
  if (!el) return;
  const { do: action, set, value, yes, cell } = el.dataset;
  if (action) ACTIONS[action](el);
  else if (yes) answer(yes === '1');
  else if (set) send({ type: 'settings', [set]: set === 'time' ? Number(value) : value });
  else if (cell) send({ type: 'pick', cell: Number(cell) });
}
app.addEventListener('click', (e) => activate(e.target));
app.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.hex.can')) { e.preventDefault(); activate(e.target); }
});
app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'home') enter('join');
  else if (e.target.id === 'reply') {
    const text = e.target.elements.text.value.trim();
    if (text) answer(text);
  }
});

// Odkaz na jinou hru má přednost před rozehranou.
const invited = new URLSearchParams(location.search).get('hra')?.toUpperCase();
if (session && invited && invited !== session.code) session = null;
if (session && !session.token && !session.watch) session = null;
if (!session) render();
connect();
