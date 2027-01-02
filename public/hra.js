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
let page = new URLSearchParams(location.search).get('hra') ? 'more' : 'home'; // home → more → kind → local
let prefs = store.get('prefs', { difficulty: 'mix', time: 45 });
if (![30, 45].includes(prefs.time)) prefs.time = 45; // dříve uložené volby
let kidsPrefs = store.get('kidsPrefs', { time: 0 });
let kids = false; // zakládá se dětská hra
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
  session = { code: msg.code, token: msg.token, watch: !msg.seated, tab: true };
  saveSession();
  if (msg.host || msg.mode === 'solo' || msg.mode === 'local') {
    if (msg.kids) { kidsPrefs = { time: msg.settings.time }; store.set('kidsPrefs', kidsPrefs); } else { prefs = msg.settings; store.set('prefs', prefs); }
  }
  if (location.search !== `?hra=${msg.code}`) history.replaceState(history.state, '', `?hra=${msg.code}`);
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
  const text = q.initials ? q.initials.join('') : String(q.cell + 1);
  const size = Math.min(36, 92 / Math.max(1, [...text].length));
  const done = s.phase === 'result';
  const timed = !done && s.settings.time;
  const cls = ['big', done ? (q.outcome === 'gray' ? 'gray' : `o${q.outcome}`) : `p${q.answering}`, timed && 'clock'].filter(Boolean).join(' ');
  const label = q.initials ? `Počáteční písmena: ${q.initials.join(', ')}` : `Pole ${q.cell + 1}, otázka ano/ne`;
  return `<svg class="${cls}" viewBox="-46 -52 92 104" role="img" aria-label="${esc(label)}"><path class="face" d="${HEX}"/>${timed ? `<path class="ring" d="${HEX}" pathLength="1"/><text class="secs" y="31"></text>` : ''}<text class="ini" style="font-size:${size.toFixed(1)}px">${esc(text)}</text></svg>`;
}

function boardSvg(s) {
  const mine = s.phase === 'pick' && plays(s, s.turn);
  let cells = '';
  for (let r = 0, i = 0; r < 7; r++) for (let c = 0; c <= r; c++, i++) {
    const owner = s.board[i];
    const can = mine && owner !== 0 && owner !== 1;
    const taken = owner === 0 || owner === 1;
    const cls = ['hex', taken && `o${owner}`, owner === 'gray' && 'gray', can && 'can', s.question?.cell === i && 'now', s.winCells?.includes(i) && 'win'].filter(Boolean).join(' ');
    const label = `Pole ${i + 1}${taken ? `, má ${s.players?.[owner]?.name ?? ''}` : owner === 'gray' ? ', černé, otázka ano/ne' : ''}`;
    cells += `<g class="${cls}" transform="translate(${303 + (c - r / 2) * 84} ${50 + r * 73})" data-cell="${i}" aria-label="${esc(label)}"${can ? ' role="button" tabindex="0"' : ''}><path d="${HEX}"/><text>${i + 1}</text></g>`;
  }
  return `<svg class="board" viewBox="6 0 594 538" role="group" aria-label="Hrací pole">${FILLS}${cells}</svg>`;
}

/* ---------- Texty ---------- */
// Na jednom zařízení hrají z téhož okna oba hráči.
const plays = (s, p) => s.me !== null && (s.mode === 'local' || p === s.me);
const name = (s, p) => s.players[p]?.name ?? 'soupeř';
function headline(s) {
  const q = s.question;
  const mine = (p) => s.mode !== 'local' && plays(s, p);
  const grayed = q?.yesno ? 'zůstává černé' : 'zčernalo';
  if (s.phase === 'pick') return mine(s.turn) ? (s.mode === 'solo' ? 'Vyberte pole' : 'Jste na tahu, vyberte pole') : `Pole vybírá ${name(s, s.turn)}`;
  if (s.phase === 'answer') return mine(q.answering) ? 'Odpovídáte vy' : `Odpovídá ${name(s, q.answering)}`;
  if (s.phase === 'steal') return mine(q.answering) ? 'Soupeř neuhodl, odpovídáte vy' : `Teď může odpovědět ${name(s, q.answering)}`;
  if (s.phase === 'result') {
    if (q.outcome === 'gray') return s.mode === 'solo' ? `Tentokrát ne, pole ${grayed}` : 'Neuhodl nikdo, pole zčernalo';
    return mine(q.outcome) ? 'Pole je vaše' : `Pole získává ${name(s, q.outcome)}`;
  }
  if (s.phase === 'over') {
    if (s.mode === 'solo') return 'Hotovo, spojili jste tři strany!';
    if (s.cup?.stage === 'semi') return mine(s.winner) ? 'Postupujete do finále!' : `Do finále postupuje ${name(s, s.winner)}`;
    if (s.cup) return mine(s.winner) ? 'Vyhráli jste turnaj!' : `Vítězem turnaje je ${name(s, s.winner)}`;
    return mine(s.winner) ? 'Vyhráli jste!' : `Vyhrává ${name(s, s.winner)}`;
  }
  return '';
}

/* ---------- Čtení nahlas ---------- */
// Nahrávka z /hlas/, a kde chybí, český hlas zařízení. Volba platí jen pro tohle zařízení.
const synth = window.speechSynthesis;
const track = new Audio(); // jediný prvek: iPhone ho odemkne prvním klepnutím
let reading = store.get('reading', false);
let readId = null; // naposledy přečtená otázka
let unlocked = false;
let blocked = null; // otázka, kterou prohlížeč před prvním klepnutím nepustil
const czech = () => synth.getVoices().filter((v) => /^cs/i.test(v.lang));
const canSpeak = () => Boolean(synth) && (synth.getVoices().length === 0 || czech().length > 0);
function speak(text) {
  if (!canSpeak()) return;
  const u = new SpeechSynthesisUtterance(text.replaceAll('…', '.').replaceAll('n. l.', 'našeho letopočtu'));
  u.lang = 'cs-CZ';
  u.rate = .95;
  const voice = czech().find((v) => v.localService) ?? czech()[0];
  if (voice) u.voice = voice;
  synth.speak(u);
}
function hush() { track.pause(); synth?.cancel(); }
function unlockVoice() {
  unlocked = true;
  if (blocked !== null && blocked === state?.question?.id) { readId = null; return readQuestion(); } // dočte zamlčenou otázku
  track.src = '/hlas/ticho.mp3';
  track.play().catch(() => {});
  synth?.speak(new SpeechSynthesisUtterance(''));
}
function readQuestion() {
  if (!reading) return;
  const asked = state?.phase === 'answer' || state?.phase === 'steal' ? state.question : null;
  if (!asked) { if (readId !== null) hush(); readId = null; return; }
  if (asked.id === readId) return;
  readId = asked.id;
  hush();
  if (!asked.voice) return speak(asked.text);
  track.src = `/hlas/${asked.id}.mp3`;
  track.play().catch((err) => {
    if (err.name === 'NotAllowedError') { blocked = asked.id; unlocked = false; }
    // Přerušení další otázkou není chyba; při výpadku nahrávky zaskočí hlas zařízení.
    if (err.name !== 'AbortError' && err.name !== 'NotAllowedError' && readId === asked.id) speak(asked.text);
  });
}
synth?.addEventListener?.('voiceschanged', () => render());

/* ---------- Obrazovky ---------- */
const nameField = () => `<label class="field"><span>Vaše jméno</span><input type="text" name="name" maxlength="16" value="${esc(store.get('name', ''))}" autocapitalize="words" enterkeyhint="done"></label>`;
function startView() {
  const err = error ? `<p class="error" role="alert">${esc(error)}</p>` : '';
  const back = page === 'home' ? '<button class="wide" type="button" data-do="rules" aria-haspopup="dialog">Pravidla hry</button>' : `<button type="button" data-do="back" aria-label="Zpět">${ICON.back}</button>`;
  const bar = `<div class="tools bar">${back}<button type="button" data-do="sound" aria-label="${sound ? 'Vypnout zvuk' : 'Zapnout zvuk'}">${sound ? ICON.on : ICON.off}</button></div>`;
  const wrap = (body, foot = '') => `<div class="start">${bar}<div class="middle">${body}</div>${foot}</div>`;
  if (page === 'home') {
    return wrap(`<h1 class="logo"><b>Bible</b> Bee</h1>${err}
      <div class="menu"><button class="big-btn" type="button" data-do="solo">Jsem sám/sama</button><button class="big-btn" type="button" data-go="more">Je nás víc</button><button class="big-btn kids" type="button" data-go="kids">Hra pro děti</button></div>`, '<footer class="foot">Toto není oficiální aplikace svědků Jehovových ani České televize.</footer>');
  }
  const tag = kids ? '<p class="tag">Hra pro děti</p>' : '';
  if (page === 'kids') {
    return wrap(`<h1 class="logo small"><b>Bible</b> Bee</h1>${tag}${err}
      <div class="menu"><button class="big-btn" type="button" data-do="solo">Jsem sám/sama</button><button class="big-btn" type="button" data-go="more">Je nás víc</button></div>`);
  }
  if (page === 'kind') {
    return wrap(`${tag}<h1 class="say">Jak budete hrát?</h1>${err}<div class="menu">
      <button class="big-btn" type="button" data-go="local">Dva na jednom zařízení</button>
      <button class="big-btn" type="button" data-go="invite">Pozvat soupeře</button></div>`);
  }
  if (page === 'invite') {
    return wrap(`${tag}<h1 class="say">Co si zahrajete?</h1>${err}<div class="menu">
      <button class="big-btn" type="button" data-do="create" data-mode="cup">Semifinále<small>čtyři hráči, každý na svém zařízení</small></button>
      <button class="big-btn" type="button" data-do="create" data-mode="duel">Finále<small>dva hráči, každý na svém zařízení</small></button></div>`);
  }
  if (page === 'local') {
    return wrap(`${tag}<h1 class="say">Dva na jednom zařízení</h1>${err}<form id="local" class="card" autocomplete="off">
      <label class="field"><span>První hráč</span><input type="text" name="name" maxlength="16" value="${esc(store.get('name', ''))}" placeholder="Hráč 1" autocapitalize="words" enterkeyhint="next"></label>
      <label class="field"><span>Druhý hráč</span><input type="text" name="name2" maxlength="16" value="${esc(store.get('name2', ''))}" placeholder="Hráč 2" autocapitalize="words" enterkeyhint="go"></label>
      ${settingsView({ host: true, kids, settings: kids ? kidsPrefs : prefs })}
      <button class="btn" type="submit">Začít hru</button></form>`);
  }
  const invited = new URLSearchParams(location.search).get('hra')?.toUpperCase().slice(0, 4) ?? '';
  return wrap(`<h1 class="logo small"><b>Bible</b> Bee</h1>${tag}<form id="home" class="card" autocomplete="off">${err}${nameField()}
      ${invited ? '' : '<button class="btn" type="button" data-go="kind">Založit novou hru</button>'}
      <div class="join ${invited ? '' : 'or'}">
        <label class="field"><span>Kód hry</span><input type="text" name="code" maxlength="4" value="${esc(invited)}" autocapitalize="characters" spellcheck="false" enterkeyhint="go"></label>
        <button class="btn" type="submit">Připojit se do hry</button>
        <button class="btn plain" type="button" data-do="watch">Sledovat hru</button></div>
      ${invited ? '<button class="link" type="button" data-go="kind">Založit raději novou hru</button>' : ''}</form>`);
}

const DIFF = { lehka: 'Lehká', tezka: 'Těžká', mix: 'Mix' };
function settingsView(s) {
  const dis = s.host ? '' : 'disabled';
  const chip = (key, value, label, on) => `<button class="chip" type="button" data-set="${key}" data-value="${value}" aria-pressed="${on}" ${dis}>${label}</button>`;
  return `${s.kids ? '' : `<fieldset><legend>Obtížnost</legend><div class="chips">${Object.entries(DIFF).map(([v, l]) => chip('difficulty', v, l, s.settings.difficulty === v)).join('')}</div></fieldset>`}
    <fieldset><legend>Čas na odpověď</legend><div class="chips">${(s.kids ? [60, 0] : [30, 45]).map((v) => chip('time', v, v ? `${v} s` : 'Bez limitu', s.settings.time === v)).join('')}</div></fieldset>`;
}
function lobbyView(s) {
  const link = `${location.origin}/?hra=${s.code}`;
  const ready = s.players.every((p) => p?.online);
  const cup = s.mode === 'cup';
  const missing = s.players.filter((p) => !p?.online).length;
  const status = s.me === null ? 'Sledujete hru. Začne, až ji zakladatel spustí.' : !ready ? (cup ? `Čeká se na ${missing === 1 ? 'posledního hráče' : `další ${missing} hráče`}.` : 'Čeká se na druhého hráče.') : s.host ? '' : 'Čeká se, až zakladatel hru spustí.';
  return `<div class="lobby"><section>${s.kids ? '<p class="tag">Hra pro děti</p>' : ''}
      <p class="muted">Kód hry</p><p class="code">${s.code}</p>
      <div class="invite"><img class="qr" src="/qr.svg?t=${encodeURIComponent(link)}" alt="QR kód s odkazem do hry" width="176" height="176">
        <div><p>Naskenujte kód ${cup ? 'dalšími zařízeními' : 'druhým zařízením'},<br>nebo pošlete odkaz.</p><button class="btn plain" type="button" data-do="share">Poslat odkaz</button></div></div>
    </section><section class="settings">
      <div><h2 class="say">${cup ? 'Turnaj čtyř hráčů' : 'Hráči'}</h2>${cup ? '<p class="muted">Dvojice pro semifinále určí los.</p>' : ''}<ul class="roster">${s.players.map((_, p) => `<li class="${s.players[p] ? '' : 'empty'}">${cup ? `<span class="num">${p + 1}</span>` : mark(p)}${s.players[p] ? esc(s.players[p].name) + (p === s.me ? ' (vy)' : '') + (s.players[p].online ? '' : ' – odpojeno') : 'volné místo'}</li>`).join('')}</ul></div>
      ${settingsView(s)}
      ${status ? `<p class="muted">${status}</p>` : ''}
      <div class="row">${s.host && s.me !== null ? `<button class="btn" type="button" data-do="start" ${ready ? '' : 'disabled'}>${cup ? 'Losovat a začít' : 'Začít hru'}</button>` : ''}<button class="btn plain" type="button" data-do="leave">Odejít</button></div>
    </section></div>`;
}

function triesView(s) {
  const list = s.question.attempts.map((a) => `<li>${mark(a.player)}<span>${esc(s.players[a.player]?.name)}: ${a.hidden ? '<span class="muted">špatná odpověď</span>' : a.text === null ? '<span class="muted">bez odpovědi</span>' : a.ok ? `<b>${esc(a.text)}</b>${a.granted ? ' <span class="muted">(uznáno soupeřem)</span>' : ''}` : `<s>${esc(a.text)}</s>`}</span></li>`);
  return list.length ? `<ul class="tries">${list.join('')}</ul>` : '';
}
const SEMI = (i) => `${i + 1}. semifinále`;
function bracketView(s) {
  const row = (label, m, now) => `<li><span class="muted">${label}</span> <span>${m.names.map((n, i) => (m.winner === i ? `<b>${esc(n)}</b>` : esc(n))).join(' – ')}</span>${m.winner === null ? ` <span class="muted">${now}</span>` : ''}</li>`;
  const { semis, final } = s.cup;
  return `<ul class="bracket">${semis.map((m, i) => row(SEMI(i), m, 'hraje se')).join('')}${final ? row('Finále', final, 'hraje se') : ''}</ul>`;
}
function cupButtons(s) {
  const c = s.cup;
  if (!c) return '';
  return `${c.canClaim ? '<button class="btn plain" type="button" data-do="claim">Soupeř chybí, ukončit zápas</button>' : ''}${c.canLook ? `<button class="btn plain" type="button" data-look="${1 - c.match}">Sledovat ${SEMI(1 - c.match)}</button>` : ''}`;
}
function panelView(s) {
  const q = s.question;
  const say = `<p class="say">${esc(headline(s))}</p>`;
  const row = (html) => (html ? `<div class="row">${html}</div>` : '');
  const change = `<details class="rules"><summary>Změnit nastavení</summary><div class="settings">${settingsView(s)}</div></details>`;
  const leave = '<button class="btn plain" type="button" data-do="leave">Odejít</button>';
  if (s.phase === 'pick') {
    const gone = s.players.findIndex((p) => !p?.online);
    const hint = s.mode === 'solo' ? `<p class="muted">Spojte všechny tři strany.${s.asked ? ` Zatím správně ${s.right} z ${s.asked}.` : ''}</p>${s.me === null ? '' : change}`
      : gone >= 0 ? `<p class="muted">${esc(s.players[gone]?.name ?? 'Hráč')} se odpojil. Hra počká, vrátit se může odkazem nebo kódem ${s.code}.</p>`
      : s.cup ? `<p class="muted">${s.cup.stage === 'final' ? 'Finále' : SEMI(s.cup.match)}: ${s.players.map((p) => esc(p?.name)).join(' – ')}</p>`
      : plays(s, s.turn) ? '<p class="muted">Spojte všechny tři strany. Za černé pole je otázka ano/ne.</p>' : '';
    return `${say}${hint}${row(cupButtons(s))}`;
  }
  if (s.phase === 'over') {
    const title = `<p class="answer">${esc(headline(s))}</p>`;
    if (s.cup) {
      const c = s.cup;
      const wait = c.stage === 'semi' ? (c.canFinal ? '' : c.finalReady ? 'Čeká se, až finalisté začnou finále.' : 'Čeká se na konec druhého semifinále.') : '';
      return `${title}${bracketView(s)}${wait ? `<p class="muted">${wait}</p>` : ''}${row(`${c.canFinal ? '<button class="btn" type="button" data-do="final">Začít finále</button>' : ''}${c.stage === 'final' && s.seated ? '<button class="btn" type="button" data-do="again">Nový turnaj</button>' : ''}${cupButtons(s)}${leave}`)}`;
    }
    if (s.mode === 'solo') return `${title}<p>Správně ${s.right} z ${s.asked} otázek.</p>${s.me === null ? '' : `${change}${row(`<button class="btn" type="button" data-do="start">Hrát znovu</button>${leave}`)}`}`;
    return `${title}<p>Všechny tři strany jsou spojené. Stav zápasů: ${s.wins[0]}:${s.wins[1]}</p>${s.me === null ? '' : `${change}${row(`<button class="btn" type="button" data-do="start">Odveta</button>${leave}`)}`}`;
  }
  const read = s.phase === 'result' || !(q.voice || canSpeak()) ? '' : `<button class="read" type="button" data-do="read" aria-pressed="${reading}" aria-label="Číst otázky nahlas">${ICON.talk}Číst</button>`;
  const body = `<div class="ask"><h2 class="question">${esc(q.text)}</h2>${read}</div>`;
  if (s.phase === 'result') {
    return `${body}<p class="answer">${esc(q.answer)}</p>${q.note ? `<p>${esc(q.note)}</p>` : ''}${triesView(s)}${say}
      <p class="muted">Zdroj: ${q.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>`).join(', ')}</p>
      ${s.me === null ? '' : `<div class="row"><button class="btn" type="button" data-do="next">Pokračovat</button>${q.grantable.map((p) => `<button class="btn plain" type="button" data-do="grant" data-player="${p}">${s.mode === 'solo' ? 'Uznat mou odpověď' : `Uznat: ${esc(name(s, p))}`}</button>`).join('')}${q.canGrant ? '<button class="btn plain" type="button" data-do="grant">Uznat odpověď soupeře</button>' : ''}${q.canAppeal ? '<button class="btn plain" type="button" data-do="appeal">Požádat soupeře o uznání</button>' : ''}</div>`}`;
  }
  const mine = plays(s, q.answering);
  const input = !mine ? '' : q.yesno
    ? '<div class="yesno"><button class="btn" type="button" data-yes="1">Ano</button><button class="btn" type="button" data-yes="0">Ne</button></div>'
    : `<form id="reply"><div class="reply"><input type="text" name="text" maxlength="80" aria-label="Vaše odpověď" placeholder="Napište odpověď" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="send"><button class="send" aria-label="Odeslat odpověď">${ICON.ok}</button></div><button class="btn" type="button" data-do="pass">Nevím</button></form>`;
  return `${body}${mine && s.mode !== 'local' ? '' : triesView(s)}${mine && s.mode !== 'local' && s.phase === 'answer' ? '' : say}${input}`;
}

const ICON = {
  talk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11h-9l-4 4v-4H4zM8 9v3M12 8v5M16 9v3"/></svg>',
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4.500 4.500L19 7"/></svg>',
  on: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9zM16.500 8.500a5 5 0 010 7M19 6a8.500 8.500 0 010 12"/></svg>',
  off: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12H4M10 6l-6 6 6 6"/></svg>',
  exit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></svg>',
};
function gameView(s) {
  const active = s.question && s.phase !== 'result' ? s.question.answering : s.phase === 'pick' ? s.turn : -1;
  const player = (p) => `<div class="player p${p} ${p ? 'right' : ''} ${active === p ? 'on' : ''} ${s.players[p]?.online ? '' : 'off'}"><span class="name">${esc(s.players[p]?.name ?? 'volné místo')}</span>${s.mode === 'solo' || s.cup ? '' : `<span class="wins" aria-label="výhry">${s.wins[p]}</span>`}</div>`;
  const asking = ['answer', 'steal', 'result'].includes(s.phase);
  return `<div class="game ${s.phase === 'over' ? 'over' : ''}"><header class="top ${s.mode === 'solo' ? 'solo' : ''}">${player(0)}
      <div class="tools"><button type="button" data-do="sound" aria-label="${sound ? 'Vypnout zvuk' : 'Zapnout zvuk'}">${sound ? ICON.on : ICON.off}</button><button type="button" data-do="leave" aria-label="Odejít ze hry">${ICON.exit}</button></div>${s.mode === 'solo' ? '' : player(1)}</header>
    <div class="stage">${boardSvg(s)}${asking ? bigHex(s) : ''}<section class="panel">${panelView(s)}</section></div></div>`;
}

let shown = '';
let shownPage = '';
let screen = '';
let popped = null;
function render() {
  const view = !state ? startView() : state.phase === 'lobby' ? lobbyView(state) : gameView(state);
  if (view === shown) return;
  const draft = $('#reply input')?.value;
  const typed = page === shownPage ? [...app.querySelectorAll('#home input, #local input')].map((i) => [i.name, i.value]) : [];
  const draftOf = $('#reply')?.dataset.q;
  const open = $('details[open]');
  const focus = document.activeElement?.dataset;
  const key = focus?.set ? `[data-set="${focus.set}"][data-value="${focus.value}"]` : focus?.cell ? `[data-cell="${focus.cell}"]` : null;
  app.innerHTML = view;
  shown = view;
  shownPage = page;
  const fields = $('#home, #local')?.elements;
  if (fields) for (const [key, value] of typed) fields[key].value = value;
  const now = `${page}/${state?.code}/${state?.phase}/${state?.question?.id}`;
  if (now !== screen) window.scrollTo(0, 0);
  else if (open) $('details')?.setAttribute('open', '');
  screen = now;
  if (state?.question && state.question.id !== popped) $('.big')?.classList.add('pop');
  popped = state?.question?.id ?? null;
  const form = $('#reply');
  if (form) {
    form.dataset.q = `${state.question.id}/${state.question.answering}`;
    if (draftOf === form.dataset.q) form.elements.text.value = draft;
    form.elements.text.focus({ preventScroll: true });
  } else if (key) $(key)?.focus({ preventScroll: true });
  readQuestion();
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
  if (left === 0 && expired !== turn && plays(state, state.question.answering)) {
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
const saveNames = () => {
  for (const key of ['name', 'name2']) { const field = $('#home, #local')?.elements[key]; if (field) store.set(key, field.value.trim()); }
};
const create = (mode, extra) => send({ type: 'create', mode, name: store.get('name', ''), seen: store.get('seen', []), kids, settings: kids ? kidsPrefs : prefs, ...extra });
function enter(watch) {
  saveNames();
  const code = $('#home').elements.code.value.trim().toUpperCase();
  if (code.length !== 4) { error = 'Zadejte čtyřpísmenný kód hry.'; render(); $('#home').elements.code.focus(); return; }
  send({ type: 'join', code, name: store.get('name', ''), seen: store.get('seen', []), watch });
}
function go(to) {
  saveNames();
  page = to; error = '';
  if (to === 'kids') kids = true;
  history.pushState({ page, kids, inner: true }, '', '/');
  render();
}
addEventListener('popstate', () => {
  if (state) return;
  saveNames();
  page = history.state?.page ?? 'home'; kids = history.state?.kids ?? false; error = '';
  render();
});
const ACTIONS = {
  rules: () => $('#rules', document).showModal(),
  solo: () => create('solo'),
  create: (button) => create(button.dataset.mode),
  watch: () => enter(true),
  back: () => {
    if (history.state?.inner) return history.back();
    page = 'home'; kids = false; history.replaceState(null, '', '/'); return render();
  },
  final: () => send({ type: 'final' }),
  again: () => send({ type: 'again' }),
  claim: () => send({ type: 'claim' }),
  start: () => send({ type: 'start' }),
  next: () => send({ type: 'next' }),
  appeal: () => send({ type: 'appeal' }),
  grant: (button) => send({ type: 'grant', player: Number(button.dataset.player) }),
  pass: () => answer(null),
  read: () => {
    reading = !reading; store.set('reading', reading);
    readId = null; unlocked = true;
    if (reading) readQuestion(); else hush();
    render();
  },
  sound: () => { sound = !sound; store.set('sound', sound); render(); },
  leave: () => {
    if (state.me !== null && (!['lobby', 'over'].includes(state.phase) || (state.cup?.stage === 'semi' && state.winner === state.me)) && !confirm('Opravdu chcete odejít z rozehrané hry?')) return;
    send({ type: 'leave' });
    session = null; state = null; saveSession();
    page = 'home'; kids = false;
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
  const el = target.closest('[data-do],[data-go],[data-look],[data-set],[data-yes],.hex.can');
  if (!el) return;
  // iPhone dovolí mluvit až po prvním klepnutí.
  if (reading && !unlocked && target.closest('[data-do=read]') === null) unlockVoice();
  const { do: action, go: to, look, set, value, yes, cell } = el.dataset;
  if (to) return go(to);
  if (look) return send({ type: 'look', match: Number(look) });
  if (action) ACTIONS[action](el);
  else if (yes) answer(yes === '1');
  else if (set && !state && kids) { kidsPrefs = { time: Number(value) }; store.set('kidsPrefs', kidsPrefs); render(); }
  else if (set && !state) { prefs = { ...prefs, [set]: set === 'time' ? Number(value) : value }; store.set('prefs', prefs); render(); }
  else if (set) send({ type: 'settings', [set]: set === 'time' ? Number(value) : value });
  else if (cell) send({ type: 'pick', cell: Number(cell) });
}
app.addEventListener('click', (e) => activate(e.target));
app.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.hex.can')) { e.preventDefault(); activate(e.target); }
});
$('#rules', document).addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }); // klepnutí mimo okno
app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'home') enter(false);
  else if (e.target.id === 'local') { saveNames(); create('local', { name2: store.get('name2', '') }); }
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
