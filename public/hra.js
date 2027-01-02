import { TEXTS } from './texty.js';

const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Úložiště nemusí být dostupné (anonymní režim), hra musí běžet i bez něj.
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`biblebee.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`biblebee.${key}`, JSON.stringify(value)); } catch { /* nevadí */ } },
};

// Ve hře platí jazyk místnosti, jinak pozvánka (?lang=no), uložená volba a jazyk prohlížeče.
const known = (code) => (Object.hasOwn(TEXTS, code ?? '') ? code : null);
const params = new URLSearchParams(location.search);
const native = navigator.language.slice(0, 2).toLowerCase();
let chosen = known(params.get('lang')) ?? known(store.get('lang', null)) ?? known(/^n[bn]$/.test(native) ? 'no' : native) ?? 'cs';
let lang = null;
let t = TEXTS.cs;
function speakLanguage() {
  const now = known(state?.lang) ?? chosen;
  if (now === lang) return;
  lang = now; t = TEXTS[lang];
  document.documentElement.lang = lang === 'no' ? 'nb' : lang;
  document.title = t.title;
  $('#offline').textContent = t.offline;
  $('#rules-title').textContent = t.rulesTitle;
  $('#rules ol').innerHTML = t.rules.map((rule) => `<li>${esc(rule)}</li>`).join('');
  $('#rules .btn').textContent = t.close;
}
const gamePath = (code, l) => `?hra=${code}&lang=${l}`;

let state = null; // poslední stav ze serveru
let deadline = null;
// { code, token, watch, tab }. Každá karta má vlastní relaci, uložená v zařízení slouží k návratu po zavření.
const tabStore = { get() { try { return JSON.parse(sessionStorage.getItem('biblebee')); } catch { return null; } }, set(v) { try { sessionStorage.setItem('biblebee', JSON.stringify(v)); } catch { /* nevadí */ } } };
const saveSession = () => { tabStore.set(session); store.set('session', session); };
let session = tabStore.get() ?? store.get('session', null);
if (session) session.tab = Boolean(tabStore.get());
let error = '';
let page = new URLSearchParams(location.search).get('hra') ? 'more' : 'home'; // home → solo / kids / watch / more → kind → local / invite → cup
let prefs = store.get('settings', { difficulty: store.get('prefs', {}).difficulty ?? 'mix', time: 30 }); // „prefs“ mělo jiný výchozí čas
let kidsPrefs = store.get('kidsSettings', { time: 60 });
let folded = false; // sbalené výsledky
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
    readySent = null;
    $('#offline').hidden = true;
    if (session) send({ type: 'join', ...session, name: store.get('name', ''), seen: store.get('seen', []) });
    while (queue.length) send(queue.shift());
  };
  socket.onmessage = (e) => receive(JSON.parse(e.data));
  socket.onclose = (e) => {
    if (e.code === 4001) { session = null; state = null; tabStore.set(null); error = t.elsewhere; render(); }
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
    error = t.errors[msg.code] ?? msg.message;
    return render();
  }
  const before = state;
  state = msg;
  speakLanguage();
  error = '';
  deadline = msg.remaining === null ? null : performance.now() + msg.remaining;
  if (!before) send({ type: 'reading', on: sound });
  session = { code: msg.code, token: msg.token, watch: !msg.seated, tab: true };
  saveSession();
  if (msg.host || msg.mode === 'solo' || msg.mode === 'local') {
    if (msg.kids) { kidsPrefs = { time: msg.settings.time }; store.set('kidsSettings', kidsPrefs); } else { prefs = msg.settings; store.set('settings', prefs); }
  }
  const path = gamePath(msg.code, msg.lang);
  if (location.search !== path) history.replaceState(history.state, '', path);
  if (msg.question && msg.question.id !== before?.question?.id) {
    store.set('seen', [...store.get('seen', []).filter((id) => id !== msg.question.id), msg.question.id].slice(-900));
  }
  if (msg.phase !== 'over') folded = false;
  effects(before, msg);
  render();
}

/* ---------- Zvuky ---------- */
let audio;
function tone(notes) {
  if (!sound || rec) return; // do mikrofonu se nepípá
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
// Znělky hraje <audio>: na rozdíl od tónů je slyšet i na ztlumeném iPhonu.
const tune = new Audio();
const ticking = new Audio(); // minuta tikání, která končí zrychlením; hraje se od místa podle zbývajícího času
let tuneReady = false;
function playTune(file, fallback) {
  if (!sound) return;
  tune.src = `/zvuky/${file}.mp3`;
  tune.play().catch((err) => { if (fallback && err.name !== 'AbortError') tone(fallback); });
}
function effects(a, b) {
  // Přepnutí na jiný zápas není událost ve hře, jen umlkne ten předchozí.
  if (a?.cup && b.cup && a.code === b.code && a.cup.round === b.cup.round && a.cup.match !== b.cup.match) { hush(); tune.pause(); $('#live').textContent = headline(b); return; }
  // V turnaji zní znělka jen na začátku prvního kola.
  const fresh = b.cup ? a?.phase === 'lobby' && b.phase !== 'lobby' : b.phase === 'pick' && a?.phase !== 'pick' && a?.phase !== 'result' && b.board.every((c) => c === null);
  if (fresh) playTune(t.sounds.intro);
  else if (a?.phase !== b.phase && b.phase !== 'over') tune.pause();
  if (!a) return;
  const tries = b.question?.attempts ?? [];
  const last = tries.at(-1);
  const judged = a.question && a.question.id === b.question?.id && tries.length > a.question.attempts.length;
  if (sound && judged && sayVerdict(last)) { $('#live').textContent = headline(b); return; }
  if (a.phase !== b.phase) {
    if (b.phase === 'answer') tone([[440, 0, .15], [587, .1, .2]]);
    if (b.phase === 'steal') tone([[220, 0, .3]]);
    if (b.phase === 'result') tone(b.question.outcome === 'gray' ? [[220, 0, .25], [165, .18, .4]] : [[523, 0, .15], [659, .1, .15], [784, .2, .35]]);
    if (b.phase === 'over' && !fresh) playTune('vyhra', [[523, 0, .2], [659, .15, .2], [784, .3, .2], [1047, .45, .7]]);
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
  const label = q.initials ? t.initials(q.initials.join(', ')) : t.cellYesno(q.cell + 1);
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
    const label = `${t.cell(i + 1)}${taken ? t.has(s.players?.[owner]?.name ?? '') : owner === 'gray' ? t.black : ''}`;
    cells += `<g class="${cls}" transform="translate(${303 + (c - r / 2) * 84} ${50 + r * 73})" data-cell="${i}" aria-label="${esc(label)}"${can ? ' role="button" tabindex="0"' : ''}><path d="${HEX}"/><text>${i + 1}</text></g>`;
  }
  return `<svg class="board" viewBox="6 0 594 538" role="group" aria-label="${t.board}">${FILLS}${cells}</svg>`;
}

/* ---------- Texty ---------- */
// Na jednom zařízení hrají z téhož okna oba hráči.
const plays = (s, p) => s.me !== null && (s.mode === 'local' || p === s.me);
const name = (s, p) => s.players[p]?.name ?? t.opponent;
function headline(s) {
  const q = s.question;
  const mine = (p) => s.mode !== 'local' && plays(s, p);
  const of = (p, yours, theirs) => (mine(p) ? yours : theirs(name(s, p)));
  if (s.phase === 'pick') return of(s.turn, s.mode === 'solo' ? t.pickSolo : t.pickMine, t.pickOf);
  if (s.phase === 'answer') return of(q.answering, t.answerMine, t.answerOf);
  if (s.phase === 'steal') return of(q.answering, t.stealMine, t.stealOf);
  if (s.phase === 'result') {
    if (q.outcome === 'gray') {
      if (s.mode !== 'solo') return t.gray;
      return (q.yesno ? t.grayAgain : t.graySolo)[q.attempts.at(-1).text === null ? 'pass' : 'wrong'];
    }
    return of(q.outcome, t.cellMine, t.cellOf);
  }
  if (s.phase === 'over') {
    if (s.mode === 'solo') return t.done;
    if (s.cup?.round > 2) return of(s.winner, t.advanced[`r${s.cup.round / 2}`], (who) => t.advancedOf(who, `r${s.cup.round / 2}`));
    if (s.cup?.match === 1) return of(s.winner, t.thirdWon, t.thirdWonOf);
    if (s.cup) return of(s.winner, t.cupWon, t.cupWonOf);
    return of(s.winner, t.won, t.wonOf);
  }
  return '';
}

/* ---------- Čtení nahlas ---------- */
// Nahrávky z /hlas/ hrají samy, dokud je zapnutý zvuk; otázka bez nahrávky se nečte.
const track = new Audio(); // jediný prvek: iPhone ho odemkne prvním klepnutím
let readId = null; // naposledy přečtená otázka
let unlocked = false;
let readRun = 0; // pořadí čtení, ať konec starého nespustí poslech
let busy = false; // právě se čte
const readDone = (run) => { if (run === readRun && busy) { busy = verdict = false; tellReady(); autoListen(); } };
let readySent = null;
// Server spustí odpočet, až všechna předčítající zařízení dočtou.
function tellReady() {
  if (!['answer', 'steal'].includes(state?.phase)) { readySent = null; return; }
  const key = `${state.question.id}/${state.phase}`;
  if (!sound || busy || readySent === key) return;
  readySent = key;
  send({ type: 'ready', key });
}
let blocked = null; // otázka, kterou prohlížeč před prvním klepnutím nepustil
let verdict = false; // zní hláška o správnosti
function hush() { readRun++; busy = false; verdict = false; track.pause(); }
function unlockVoice() {
  unlocked = true;
  if (blocked !== null && blocked === state?.question?.id) { readId = null; return readQuestion(); } // dočte zamlčenou otázku
  track.src = '/hlas/ticho.mp3';
  track.play().catch(() => {});
}
// Hláška moderátora a po ní namluvená správná odpověď; když ji neuhodl nikdo, uvede ji slovy „Správná odpověď:“.
// Dokud může odpovědět soupeř, odpověď se neprozradí. U ano/ne se čte jen vysvětlení.
function sayVerdict({ ok, text }) {
  const { yesno, answerVoice } = state.question; // answerVoice posílá server až s výsledkem
  const files = text === null ? [] : [`/zvuky/${ok ? t.sounds.right : t.sounds.wrong}.mp3`];
  if (answerVoice) {
    if (!ok && !yesno && t.sounds.answer) files.push(`/zvuky/${t.sounds.answer}.mp3`);
    files.push(`/odpovedi/${answerVoice}.mp3`);
  }
  if (!files.length) return false;
  hush();
  busy = verdict = true;
  const run = readRun;
  const play = () => {
    if (run !== readRun) return;
    if (!files.length) return readDone(run);
    track.src = files.shift();
    track.play().catch(() => readDone(run));
  };
  track.onended = play;
  play();
  return true;
}
function readQuestion() {
  if (!sound) return;
  const asked = state?.phase === 'answer' || state?.phase === 'steal' ? state.question : null;
  if (!asked) { if (readId !== null && !verdict) hush(); readId = null; return; }
  if (asked.id === readId) return;
  readId = asked.id;
  hush();
  if (!asked.voice) return;
  busy = true;
  const run = readRun;
  track.onended = () => readDone(run);
  track.src = `/hlas/${asked.id}.mp3`;
  track.play().catch((err) => {
    if (err.name === 'NotAllowedError') { blocked = asked.id; unlocked = false; }
    readDone(run); // přerušení další otázkou už má jiné pořadí
  });
}

/* ---------- Odpověď hlasem ---------- */
// Řeč rozpoznává prohlížeč. Po zapnutí se mikrofon otevře sám, jakmile je hráč na řadě a nahrávka dohrála,
// a poslouchá, dokud neodpoví: když ho prohlížeč po chvíli ticha vypne, hned se pustí znovu.
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
let talking = store.get('talking', false);
let rec = null; // { key, engine, ready, text, fails }
let turnKey = null;
let note = '';
let heard = null; // { text, others } čekající na odeslání
let sendTimer = null;
const myTurn = () => (state && (state.phase === 'answer' || state.phase === 'steal') && plays(state, state.question.answering) ? `${state.question.id}/${state.question.answering}` : null);
function paintMic() {
  const button = $('.mic');
  if (!button) return;
  button.setAttribute('aria-pressed', String(Boolean(rec)));
  $('span', button).textContent = rec ? (rec.ready ? t.listening : t.micStarting) : t.speak;
  $('.note').textContent = note;
}
function dropHeard() { clearTimeout(sendTimer); heard = null; }
function stopListening() { const s = rec; rec = null; s?.engine?.abort(); }
function voiceTurn() {
  const key = myTurn();
  if (key !== turnKey) {
    turnKey = key; note = '';
    dropHeard(); stopListening();
    if (key && !busy) autoListen();
  }
  tellReady();
  paintMic();
}
function autoListen() { if (talking && Recognition && myTurn() && !rec && !heard) listen(); }
function listen() {
  hush(); tellReady(); tune.pause(); ticking.pause(); dropHeard(); stopListening();
  audio?.suspend(); // iPhone jinak mikrofonu zvuk nepustí
  note = '';
  rec = { key: myTurn(), engine: null, ready: false, text: '', fails: 0 };
  startEngine(rec);
  paintMic();
}
function startEngine(s) {
  if (rec !== s) return;
  const r = s.engine = new Recognition();
  const began = performance.now();
  let fatal = '';
  const current = () => rec === s && s.engine === r && s.key === myTurn();
  r.lang = t.speech.lang; r.interimResults = true; r.maxAlternatives = 5; r.continuous = true;
  r.onstart = r.onaudiostart = () => { if (current() && !s.ready) { s.ready = true; paintMic(); } };
  r.onresult = (e) => {
    if (!current()) return;
    const results = [...e.results];
    // Android v dalším výsledku opakuje i předchozí slova, ostatní jen přidávají.
    const text = results.map((x) => x[0].transcript.trim()).filter(Boolean)
      .reduce((all, part) => (part.toLowerCase().startsWith(all.toLowerCase()) ? part : `${all} ${part}`), '');
    if (!text) return;
    understood(text, results.length === 1 ? [...results[0]].map((a) => a.transcript) : [], text !== s.text);
    s.text = text;
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed') fatal = t.micDenied;
    else if (e.error === 'service-not-allowed' || e.error === 'language-not-supported') fatal = t.keyboard;
    else if (e.error === 'audio-capture') fatal = t.micFailed;
    else if (e.error === 'network') fatal = t.micNetwork;
  };
  r.onend = () => {
    if (!current()) return;
    if (performance.now() - began < 500) s.fails++; else s.fails = 0;
    if (!fatal && s.fails > 3) fatal = t.micFailed;
    if (fatal) { rec = null; note = fatal; return paintMic(); }
    if (heard) return; // odpověď je v poli a za okamžik odejde
    s.ready = false; s.text = '';
    setTimeout(startEngine, 100 + s.fails * 200, s);
    paintMic();
  };
  try { r.start(); } catch { rec = null; note = t.keyboard; }
}
const clean = (text) => text.replace(/[.,!?]+$/, '').replace(t.speech.filler, '').trim();
// Co je slyšet, se hned píše do pole; odešle se to, až se text chvíli nemění.
function understood(raw, others, changed) {
  const text = clean(raw);
  if (!text) return;
  const input = $('#reply input');
  if (input) input.value = text;
  let wait = 1500;
  let act = submitAnswer;
  note = t.willSend;
  if (t.speech.pass.test(text)) { wait = 800; act = () => answer(null); }
  else if (state.question.yesno) {
    const words = text.toLowerCase().split(/[\s,.]+/);
    const yes = words.some((w) => t.speech.yes.includes(w));
    const no = words.some((w) => t.speech.no.includes(w));
    wait = 800; // „ne“ může být začátek „nevím“
    note = t.hear(text);
    act = yes !== no ? () => answer(yes) : () => { listen(); note = t.heardOdd(text); paintMic(); };
  }
  heard = { text, others: others.map(clean) };
  if (changed) {
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => { if (act !== submitAnswer) dropHeard(); stopListening(); act(); paintMic(); }, wait);
  }
  paintMic();
}
function submitAnswer() {
  stopListening();
  const text = $('#reply input')?.value.trim();
  const others = heard?.text === text ? heard.others : undefined;
  dropHeard();
  if (text) send({ type: 'answer', question: state.question.id, value: text, heard: others });
}

/* ---------- Obrazovky ---------- */
const nameField = () => `<label class="field"><span>${t.yourName}</span><input type="text" name="name" maxlength="16" value="${esc(store.get('name', ''))}" autocapitalize="words" enterkeyhint="done"></label>`;
function startView() {
  const err = error ? `<p class="error" role="alert">${esc(error)}</p>` : '';
  const back = page === 'home' ? `<button class="wide" type="button" data-do="rules" aria-haspopup="dialog">${t.rulesTitle}</button>` : `<button type="button" data-do="back" aria-label="${t.back}">${ICON.back}</button>`;
  const bar = `<div class="tools bar">${back}<select class="lang" aria-label="${t.language}">${Object.keys(TEXTS).map((l) => `<option value="${l}" ${l === lang ? 'selected' : ''}>${l.toUpperCase()}</option>`).join('')}</select></div>`;
  const wrap = (body, foot = '') => `<div class="start">${bar}<div class="middle">${body}</div>${foot}</div>`;
  if (page === 'home') {
    return wrap(`<h1 class="logo"><b>Bible</b> Bee</h1>${err}
      <div class="menu"><button class="big-btn" type="button" data-go="solo">${t.training}</button><button class="big-btn" type="button" data-go="more">${t.together}</button><button class="big-btn kids" type="button" data-go="kids">${t.kids}</button><button class="big-btn dark" type="button" data-go="watch">${t.watch}</button></div>`, `<footer class="foot">${t.disclaimer}</footer>`);
  }
  const tag = kids ? `<p class="tag">${t.kids}</p>` : '';
  if (page === 'kids') {
    return wrap(`<h1 class="logo small"><b>Bible</b> Bee</h1>${tag}${err}
      <div class="menu"><button class="big-btn" type="button" data-go="solo">${t.training}</button><button class="big-btn" type="button" data-go="more">${t.together}</button></div>`);
  }
  const codeField = (code = '') => `<label class="field"><span>${t.gameCode}</span><input type="text" name="code" maxlength="4" value="${esc(code)}" autocapitalize="characters" spellcheck="false" enterkeyhint="go"></label>`;
  if (page === 'watch') {
    return wrap(`<h1 class="say">${t.watch}</h1><form id="home" class="card join" autocomplete="off">${err}${codeField()}
      <button class="btn" type="submit">${t.watch}</button></form>`);
  }
  if (page === 'solo') {
    return wrap(`${tag}<h1 class="say">${t.training}</h1>${err}<div class="card">
      ${settingsView({ host: true, kids, settings: kids ? kidsPrefs : prefs })}
      <button class="btn" type="button" data-do="solo">${t.start}</button></div>`);
  }
  if (page === 'kind') {
    return wrap(`${tag}<h1 class="say">${t.how}</h1>${err}<div class="menu">
      <button class="big-btn" type="button" data-go="local">${t.oneDevice}</button>
      <button class="big-btn" type="button" data-go="invite">${t.invite}</button></div>`);
  }
  if (page === 'invite') {
    return wrap(`${tag}<h1 class="say">${t.what}</h1>${err}<div class="menu">
      <button class="big-btn" type="button" data-do="create" data-mode="duel">${t.duo}<small>${t.ownDevice}</small></button>
      <button class="big-btn" type="button" data-go="cup">${t.many}<small>${t.cup}</small></button></div>`);
  }
  if (page === 'cup') {
    return wrap(`${tag}<h1 class="say">${t.cup}</h1>${err}<div class="menu">
      ${[16, 8, 4].map((n) => `<button class="big-btn" type="button" data-do="create" data-mode="cup" data-size="${n}">${t.rounds[`r${n}`]}<small>${t.cupHint(n)}</small></button>`).join('')}</div>`);
  }
  if (page === 'local') {
    return wrap(`${tag}<h1 class="say">${t.oneDevice}</h1>${err}<form id="local" class="card" autocomplete="off">
      <label class="field"><span>${t.first}</span><input type="text" name="name" maxlength="16" value="${esc(store.get('name', ''))}" placeholder="${t.playerN(1)}" autocapitalize="words" enterkeyhint="next"></label>
      <label class="field"><span>${t.second}</span><input type="text" name="name2" maxlength="16" value="${esc(store.get('name2', ''))}" placeholder="${t.playerN(2)}" autocapitalize="words" enterkeyhint="go"></label>
      ${settingsView({ host: true, kids, settings: kids ? kidsPrefs : prefs })}
      <button class="btn" type="submit">${t.start}</button></form>`);
  }
  const invited = new URLSearchParams(location.search).get('hra')?.toUpperCase().slice(0, 4) ?? '';
  return wrap(`<h1 class="logo small"><b>Bible</b> Bee</h1>${tag}<form id="home" class="card" autocomplete="off">${err}${nameField()}
      ${invited ? '' : `<button class="btn" type="button" data-go="kind">${t.newGame}</button>`}
      <div class="join ${invited ? '' : 'or'}">
        ${codeField(invited)}
        <button class="btn" type="submit">${t.join}</button>
        ${invited ? `<button class="btn plain" type="button" data-do="watch">${t.watch}</button>` : ''}</div>
      ${invited ? `<button class="link" type="button" data-go="kind">${t.newGameInstead}</button>` : ''}</form>`);
}

function settingsView(s) {
  const dis = s.host ? '' : 'disabled';
  const chip = (key, value, label, on) => `<button class="chip" type="button" data-set="${key}" data-value="${value}" aria-pressed="${on}" ${dis}>${label}</button>`;
  return `${s.kids ? '' : `<fieldset><legend>${t.difficulty}</legend><div class="chips">${Object.entries(t.levels).map(([v, l]) => chip('difficulty', v, l, s.settings.difficulty === v)).join('')}</div></fieldset>`}
    <fieldset><legend>${t.time}</legend><div class="chips">${(s.kids ? [60, 0] : [30, 45]).map((v) => chip('time', v, v ? `${v} s` : t.noLimit, s.settings.time === v)).join('')}</div></fieldset>`;
}
function lobbyView(s) {
  const link = `${location.origin}/${gamePath(s.code, s.lang)}`;
  const cup = s.mode === 'cup';
  const full = s.players.every((p) => p?.online);
  const ready = cup ? s.players.filter((p) => p?.online).length >= s.cup.min : full;
  const status = s.me === null ? t.lobbyWatch : cup && !full ? t.lobbyCup(s.cup.min) : !ready ? t.lobbySecond : s.host ? '' : t.lobbyHost;
  return `<div class="lobby"><section>${s.kids ? `<p class="tag">${t.kids}</p>` : ''}
      <p class="muted">${t.gameCode}</p><p class="code">${s.code}</p>
      <div class="invite"><img class="qr" src="/qr.svg?t=${encodeURIComponent(link)}" alt="${t.qr}" width="176" height="176">
        <div><p>${t.scan(cup)}</p><button class="btn plain" type="button" data-do="share">${t.share}</button></div></div>
    </section><section class="settings">
      <div><h2 class="say">${cup ? t.cupPlayers(s.players.length) : t.players}</h2>${cup ? `<p class="muted">${t.drawn}</p>` : ''}<ul class="roster ${s.players.length > 4 ? 'many' : ''}">${s.players.map((_, p) => `<li class="${s.players[p] ? '' : 'empty'}">${cup ? `<span class="num">${p + 1}</span>` : mark(p)}${s.players[p] ? esc(s.players[p].name) + (p === s.me ? t.you : '') + (s.players[p].online ? '' : t.away) : t.free}</li>`).join('')}</ul></div>
      ${settingsView(s)}
      ${status ? `<p class="muted">${status}</p>` : ''}
      <div class="row">${s.host && s.me !== null ? `<button class="btn" type="button" data-do="start" ${ready ? '' : 'disabled'}>${cup ? t.drawStart : t.start}</button>` : ''}<button class="btn plain" type="button" data-do="leave">${t.leave}</button></div>
    </section></div>`;
}

function triesView(s) {
  const list = s.question.attempts.map((a) => `<li>${mark(a.player)}<span>${esc(s.players[a.player]?.name)}: ${a.text === null ? `<span class="muted">${t.noAnswer}</span>` : a.ok ? `<b>${esc(a.text)}</b>${a.granted ? ` <span class="muted">${t.granted}</span>` : ''}` : `<s>${esc(a.text)}</s>`}</span></li>`);
  return list.length ? `<ul class="tries">${list.join('')}</ul>` : '';
}
const roundName = (c, i) => (c.round > 2 ? t.matchN(i + 1, `r${c.round}`) : i ? t.thirdMatch : t.rounds.r2);
// Zápasy právě hraného kola; kdo nehraje, může se na rozehrané podívat.
function matchList(s) {
  const c = s.cup;
  const list = c.matches.map((m, i) => `<li><span>${c.matches.length > 1 ? `<span class="muted">${roundName(c, i)}</span> ` : ''}${m.names.map((n, k) => (m.winner === k ? `<b>${esc(n)}</b>` : esc(n))).join(' – ')}${m.names.length < 2 ? ` – <span class="muted">${t.bye}</span>` : ''}</span>${m.winner !== null ? '' : c.canLook && i !== c.match ? `<button class="btn plain" type="button" data-look="${i}" aria-label="${esc(`${t.look}: ${m.names.join(' – ')}`)}">${t.look}</button>` : `<span class="muted">${t.playing}</span>`}</li>`);
  return `<ul class="bracket">${list.join('')}</ul>`;
}
// Přepínač zápasů kola: kdo zrovna nehraje, může se kdykoli podívat na kterýkoli, i na dohraný.
function switcher(s) {
  const c = s.cup;
  const list = c?.canLook ? c.matches.map((m, i) => [m, i]).filter(([m]) => m.names.length > 1) : [];
  if (!list.some(([, i]) => i !== c.match)) return '';
  return `<div class="switch" role="group" aria-label="${t.otherMatches}">${list.map(([m, i]) => `<button type="button" data-look="${i}" aria-pressed="${i === c.match}"><small>${roundName(c, i)}${m.winner === null ? ` · ${t.playing}` : ''}</small>${m.names.map((n, k) => (m.winner === k ? `<b>${esc(n)}</b>` : esc(n))).join(' – ')}</button>`).join('')}</div>`;
}
const rankingView = (rows) => `<ol class="ranking">${rows.map((x) => `<li><b class="num">${x.place}.</b>${x.playing ? `<span class="muted">${t.thirdMatch}: ${t.playing}</span>${state.cup.canLook && state.cup.match !== 1 ? `<button class="btn plain" type="button" data-look="1">${t.look}</button>` : ''}` : `<span>${esc(x.name)}</span><span class="muted">${x.right}/${x.asked}</span>`}</li>`).join('')}</ol><p class="muted">${t.rankNote}</p>`;
function cupButtons(s) {
  const c = s.cup;
  if (!c) return '';
  return `${c.third === 'can' ? `<button class="btn" type="button" data-do="third">${t.playThird}</button>` : ''}${c.canClaim ? `<button class="btn plain" type="button" data-do="claim">${t.claim}</button>` : ''}`;
}
const advance = (c) => `<button class="btn" type="button" data-do="advance">${t.advance[`r${c.round / 2}`]}</button>`;
function panelView(s) {
  const q = s.question;
  const say = `<p class="say">${esc(headline(s))}</p>`;
  const row = (html) => (html ? `<div class="row">${html}</div>` : '');
  const change = `<details class="rules"><summary>${t.change}</summary><div class="settings">${settingsView(s)}</div></details>`;
  const leave = `<button class="btn plain" type="button" data-do="leave">${t.leave}</button>`;
  if (s.phase === 'pick') {
    const gone = s.players.findIndex((p) => !p?.online);
    const hint = s.mode === 'solo' ? ''
      : gone >= 0 ? `<p class="muted">${esc(t.gone(s.players[gone]?.name ?? t.player, s.code))}</p>`
      : s.cup ? `<p class="muted">${roundName(s.cup, s.cup.match)}: ${s.players.map((p) => esc(p?.name)).join(' – ')}</p>`
      : '';
    return `${say}${hint}${s.cup?.third === 'wait' ? `<p class="muted">${t.thirdWait}</p>` : ''}${row(cupButtons(s))}`;
  }
  if (s.phase === 'over') {
    const title = `<div class="title"><p class="answer">${esc(headline(s))}</p><button type="button" data-do="fold" aria-expanded="${!folded}" aria-label="${folded ? t.unfold : t.fold}">${ICON.fold}</button></div>`;
    if (folded) return `${title}${row(`${s.cup?.canAdvance ? advance(s.cup) : ''}${cupButtons(s)}`)}`;
    if (s.cup) {
      const c = s.cup;
      const next = `r${c.round / 2}`;
      const wait = c.round === 2 || c.canAdvance ? '' : c.roundDone ? t.waitAdvance[next] : t.waitRound;
      return `${title}${c.ranking ? rankingView(c.ranking) : matchList(s)}${[wait, c.third === 'wait' ? t.thirdWait : ''].filter(Boolean).map((x) => `<p class="muted">${x}</p>`).join('')}${row(`${c.canAdvance ? advance(c) : ''}${c.canAgain ? `<button class="btn" type="button" data-do="again">${t.newCup}</button>` : ''}${cupButtons(s)}${leave}`)}`;
    }
    if (s.mode === 'solo') return `${title}<p>${t.score(s.right, s.asked)}</p>${s.me === null ? '' : `${change}${row(`<button class="btn" type="button" data-do="start">${t.again}</button>${leave}`)}`}`;
    return `${title}<p>${t.matches(...s.wins)}</p>${s.me === null ? '' : `${change}${row(`<button class="btn" type="button" data-do="start">${t.rematch}</button>${leave}`)}`}`;
  }
  const body = `<h2 class="question">${esc(q.text)}</h2>`;
  if (s.phase === 'result') {
    return `${body}<p class="answer"><span>${t.answerIs}</span> ${esc(q.answer)}</p>${q.note ? `<p>${esc(q.note)}</p>` : ''}${triesView(s)}${say}
      <p class="muted">${t.source}: ${q.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>`).join(', ')}</p>
      ${s.me === null ? '' : `<div class="row"><button class="btn" type="button" data-do="next" ${s.waived ? 'disabled' : ''}>${s.waived ? t.waitGrant : t.next}</button>${q.grantable.map((p) => `<button class="btn plain" type="button" data-do="grant" data-player="${p}">${esc(s.mode === 'solo' ? t.grantMine : t.grantOf(name(s, p)))}</button>`).join('')}${q.canGrant ? `<button class="btn plain" type="button" data-do="grant">${t.grant}</button>` : ''}</div>`}`;
  }
  const mine = plays(s, q.answering);
  const mic = `<button class="btn mic" type="button" data-do="mic" aria-pressed="false">${ICON.mic}<span>${t.speak}</span></button><p class="note" role="status"></p>`;
  const input = !mine ? '' : q.yesno
    ? `<div class="yesno"><button class="btn" type="button" data-yes="1">${t.yes}</button><button class="btn" type="button" data-yes="0">${t.no}</button></div>${mic}`
    : `<form id="reply"><div class="reply"><input type="text" name="text" maxlength="80" aria-label="${t.yourAnswer}" placeholder="${t.write}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="send"><button class="send" aria-label="${t.send}">${ICON.ok}</button></div><div class="row">${mic}<button class="btn" type="button" data-do="pass">${t.dontKnow}</button></div></form>`;
  return `${body}${triesView(s)}${mine && s.mode !== 'local' && s.phase === 'answer' ? '' : say}${input}`;
}

const ICON = {
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zM6 11a6 6 0 0012 0M12 17v4"/></svg>',
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4.500 4.500L19 7"/></svg>',
  on: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9zM16.500 8.500a5 5 0 010 7M19 6a8.500 8.500 0 010 12"/></svg>',
  off: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12H4M10 6l-6 6 6 6"/></svg>',
  fold: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9l7 7 7-7"/></svg>',
  exit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></svg>',
};
function gameView(s) {
  const active = s.question && s.phase !== 'result' ? s.question.answering : s.phase === 'pick' ? s.turn : -1;
  const player = (p) => `<div class="player p${p} ${p ? 'right' : ''} ${active === p && s.mode !== 'solo' ? 'on' : ''} ${s.players[p]?.online || p >= s.players.length ? '' : 'off'}"><span class="name">${esc(s.players[p]?.name ?? (s.cup ? t.bye : t.free))}</span>${s.mode === 'solo' || s.cup ? '' : `<span class="wins" aria-label="${t.wins}">${s.wins[p]}</span>`}</div>`;
  const asking = ['answer', 'steal', 'result'].includes(s.phase);
  return `<div class="game ${s.phase === 'over' ? 'over' : ''}"><header class="top ${s.mode === 'solo' ? 'solo' : ''}">${player(0)}
      <div class="tools"><button type="button" data-do="sound" aria-label="${sound ? t.soundOff : t.soundOn}">${sound ? ICON.on : ICON.off}</button><button type="button" data-do="leave" aria-label="${t.leaveGame}">${ICON.exit}</button></div>${s.mode === 'solo' ? '' : player(1)}</header>
    <div class="stage">${boardSvg(s)}${asking ? bigHex(s) : ''}<section class="panel">${switcher(s)}${panelView(s)}</section></div></div>`;
}

let shown = '';
let shownPage = '';
let screen = '';
let popped = null;
function render() {
  speakLanguage();
  const view = !state ? startView() : state.phase === 'lobby' ? lobbyView(state) : gameView(state);
  if (view === shown) return;
  const draft = $('#reply input')?.value;
  const typed = page === shownPage ? [...app.querySelectorAll('#home input, #local input')].map((i) => [i.name, i.value]) : [];
  const draftOf = $('#reply')?.dataset.q;
  const open = $('details[open]');
  const focus = document.activeElement?.dataset;
  const strip = $('.switch')?.scrollLeft;
  const key = focus?.set ? `[data-set="${focus.set}"][data-value="${focus.value}"]` : focus?.look ? `[data-look="${focus.look}"]` : focus?.do === 'fold' ? '[data-do="fold"]' : focus?.cell ? `[data-cell="${focus.cell}"]` : null;
  app.innerHTML = view;
  shown = view;
  shownPage = page;
  if (strip) { const now = $('.switch'); if (now) now.scrollLeft = strip; }
  const fields = $('#home, #local')?.elements;
  if (fields) for (const [key, value] of typed) fields[key].value = value;
  const now = `${page}/${state?.code}/${state?.phase}/${state?.question?.id}/${state?.cup?.match}`;
  if (now !== screen) window.scrollTo(0, 0);
  else if (open) $('details')?.setAttribute('open', '');
  screen = now;
  if (state?.question && state.question.id !== popped) $('.big')?.classList.add('pop');
  popped = state?.question?.id ?? null;
  const form = $('#reply');
  if (form) {
    form.dataset.q = `${state.question.id}/${state.question.answering}`;
    if (draftOf === form.dataset.q) form.elements.text.value = draft;
    if (!(talking && Recognition)) form.elements.text.focus({ preventScroll: true }); // při odpovídání hlasem nevyskakuje klávesnice
  } else if (key) $(key)?.focus({ preventScroll: true });
  readQuestion();
  voiceTurn();
  tick();
}

/* ---------- Časomíra ---------- */
let expired = null;
function tickSound(left) {
  if (!sound || rec || heard || left <= 0) return ticking.pause(); // do mikrofonu netiká
  if (!ticking.src.endsWith('tikani.mp3')) ticking.src = '/zvuky/tikani.mp3';
  const at = Math.max(0, 60 - left);
  if (ticking.readyState > 0 && Math.abs(ticking.currentTime - at) > .7) ticking.currentTime = at;
  if (ticking.paused) ticking.play().catch(() => {});
}
function tick() {
  const clock = $('.clock');
  if (!clock || deadline === null) {
    if (clock) $('.secs', clock).textContent = state.settings.time; // čeká se na dočtení
    ticking.pause();
    return;
  }
  const left = Math.max(0, deadline - performance.now());
  tickSound(left / 1000);
  $('.ring', clock).style.strokeDashoffset = 1 - Math.min(1, left / (state.settings.time * 1000));
  $('.secs', clock).textContent = Math.ceil(left / 1000);
  clock.classList.toggle('low', left < 10_000);
  const turn = `${state.question.id}/${state.phase}`;
  if (left === 0 && expired !== turn && plays(state, state.question.answering)) {
    expired = turn;
    if ($('#reply input')?.value.trim()) submitAnswer(); else answer(null); // rozepsaná odpověď se ještě počítá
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
const answer = (value) => { stopListening(); send({ type: 'answer', question: state.question.id, value }); };
const saveNames = () => {
  for (const key of ['name', 'name2']) { const field = $('#home, #local')?.elements[key]; if (field) store.set(key, field.value.trim()); }
};
const create = (mode, extra) => send({ type: 'create', mode, lang: chosen, name: store.get('name', ''), seen: store.get('seen', []), kids, settings: kids ? kidsPrefs : prefs, ...extra });
function enter(watch) {
  saveNames();
  const code = $('#home').elements.code.value.trim().toUpperCase();
  if (code.length !== 4) { error = t.errors.code; render(); $('#home').elements.code.focus(); return; }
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
  fold: () => { folded = !folded; render(); },
  rules: () => $('#rules', document).showModal(),
  solo: () => create('solo'),
  create: (button) => create(button.dataset.mode, { size: Number(button.dataset.size) }),
  watch: () => enter(true),
  back: () => {
    if (history.state?.inner) return history.back();
    page = 'home'; kids = false; history.replaceState(null, '', '/'); return render();
  },
  advance: () => send({ type: 'advance' }),
  third: () => send({ type: 'third' }),
  again: () => send({ type: 'again' }),
  claim: () => send({ type: 'claim' }),
  start: () => send({ type: 'start' }),
  next: () => send({ type: 'next' }),
  grant: (button) => send({ type: 'grant', player: Number(button.dataset.player) }),
  pass: () => answer(null),
  mic: () => {
    unlocked = true;
    if (!Recognition) { note = t.keyboard; paintMic(); $('#reply input')?.focus(); return; }
    if (rec) { talking = false; stopListening(); note = ''; paintMic(); }
    else { talking = true; listen(); }
    store.set('talking', talking);
  },
  // Ztlumí hned všechno: znělku, tikání, hlášky i čtení. Po zapnutí dočte otázku, která nezazněla celá.
  sound: () => {
    sound = !sound; store.set('sound', sound);
    if (sound) { unlocked = true; if (rec) readId = state.question.id; } // do mikrofonu se nečte
    else { if (busy && !verdict) readId = null; hush(); tune.pause(); ticking.pause(); audio?.suspend(); }
    send({ type: 'reading', on: sound });
    render();
    if (!sound && !rec) autoListen();
  },
  leave: () => {
    if (state.me !== null && (!['lobby', 'over'].includes(state.phase) || (state.cup?.round > 2 && state.winner === state.me)) && !confirm(t.leaveSure)) return;
    send({ type: 'leave' });
    session = null; state = null; saveSession();
    page = 'home'; kids = false;
    history.replaceState(null, '', '/');
    render();
  },
  share: async (button) => {
    const url = `${location.origin}/${gamePath(state.code, state.lang)}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Bible Bee', text: t.shareText(state.code), url });
      else { await navigator.clipboard.writeText(url); button.textContent = t.copied; }
    } catch (err) { if (err.name !== 'AbortError') prompt(t.link, url); }
  },
};
function activate(target) {
  const el = target.closest('[data-do],[data-go],[data-look],[data-set],[data-yes],.hex.can');
  if (!el) return;
  // iPhone dovolí mluvit až po prvním klepnutí.
  if (sound && !unlocked) unlockVoice();
  if (sound && !tuneReady) { tuneReady = true; for (const el of [tune, ticking]) { el.src = '/hlas/ticho.mp3'; el.play().catch(() => {}); } }
  const { do: action, go: to, look, set, value, yes, cell } = el.dataset;
  if (to) return go(to);
  if (look) return send({ type: 'look', match: Number(look) });
  if (action) ACTIONS[action](el);
  else if (yes) answer(yes === '1');
  else if (set && !state && kids) { kidsPrefs = { time: Number(value) }; store.set('kidsSettings', kidsPrefs); render(); }
  else if (set && !state) { prefs = { ...prefs, [set]: set === 'time' ? Number(value) : value }; store.set('settings', prefs); render(); }
  else if (set) send({ type: 'settings', [set]: set === 'time' ? Number(value) : value });
  else if (cell) send({ type: 'pick', cell: Number(cell) });
}
app.addEventListener('change', (e) => {
  if (!e.target.matches('.lang')) return;
  saveNames();
  chosen = e.target.value; store.set('lang', chosen); error = '';
  render();
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) $('.lang').focus(); // jen myš a klávesnice: na iPhonu by se nabídka znovu rozbalila
});
app.addEventListener('click', (e) => activate(e.target));
app.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.hex.can')) { e.preventDefault(); activate(e.target); }
});
// Kdo sáhne do pole, opravuje sám: nic se neodešle bez něj.
for (const type of ['input', 'pointerdown']) app.addEventListener(type, (e) => {
  if (!e.target.closest('#reply input')) return;
  dropHeard(); stopListening(); note = ''; paintMic();
});
$('#rules', document).addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }); // klepnutí mimo okno
app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'home') enter(page === 'watch');
  else if (e.target.id === 'local') { saveNames(); create('local', { name2: store.get('name2', '') }); }
  else if (e.target.id === 'reply') {
    submitAnswer();
  }
});

// Odkaz na jinou hru má přednost před rozehranou.
const invited = new URLSearchParams(location.search).get('hra')?.toUpperCase();
if (session && invited && invited !== session.code) session = null;
if (session && !session.token && !session.watch) session = null;
if (!session) render();
connect();
