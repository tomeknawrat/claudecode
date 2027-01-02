// Herní místnost: připojení hráčů a diváků, časomíra a rozesílání stavu.
// Režimy: solo (trénink), local (dva na jednom zařízení), duel (dva po síti), cup (čtyři hráči, dvě semifinále a finále).
import { randomUUID, randomInt } from 'node:crypto';
import { Game } from './game.js';
import { QUESTIONS } from './questions.js';

const LETTERS = 'ABCDEFGHJKLMNPRSTUVXYZ'; // bez snadno zaměnitelných znaků
const READING = 20_000; // nejdéle tak dlouho se s odpočtem čeká na dočtení otázky
const GRACE = 1200; // klient při vypršení času odešle rozepsanou odpověď
const TAKEOVER = 60_000; // po této době může odpojeného hráče nahradit někdo jiný
const MAX_ROOMS = 1000;
const MAX_CLIENTS = 30;
const SEATS = { solo: 1, local: 2, duel: 2, cup: 4 };

const NAMES = { cs: { me: 'Já', player: 'Hráč' }, no: { me: 'Jeg', player: 'Spiller' }, en: { me: 'Me', player: 'Player' }, pl: { me: 'Ja', player: 'Gracz' }, sk: { me: 'Ja', player: 'Hráč' } };

export const rooms = new Map();

const cleanName = (name, fallback) => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 16) : '') || fallback;

export class Room {
  static create(options = {}) {
    if (rooms.size >= MAX_ROOMS) return null;
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
    const room = new Room(code, options);
    rooms.set(code, room);
    return room;
  }

  constructor(code, { mode, kids, lang, name2, settings } = {}) {
    this.code = code;
    this.mode = Object.hasOwn(SEATS, mode) ? mode : 'duel';
    this.kids = kids === true;
    this.lang = Object.hasOwn(QUESTIONS, lang) ? lang : 'cs';
    this.players = Array(SEATS[this.mode]).fill(null); // { name, token, socket, leftAt }
    this.watchers = new Set();
    this.touched = Date.now();
    this.used = new Set();
    this.seen = new Set();
    this.settings = this.kids ? { difficulty: 'lehka', time: 0 } : { difficulty: 'mix', time: 45 };
    this.stage = this.mode === 'cup' ? 'lobby' : null; // turnaj: lobby → semi → final
    this.semis = [];
    this.matches = [this.match(this.mode === 'solo' ? [0] : [0, 1])];
    if (this.single) {
      this.matches[0].game.configure(settings ?? {});
      this.matches[0].game.start();
      if (this.mode === 'local') this.players[1] = { name: cleanName(name2, `${NAMES[this.lang].player} 2`), token: randomUUID(), socket: null, leftAt: 0 };
    }
  }

  get single() { return this.mode === 'solo' || this.mode === 'local'; }

  match(seats) {
    const game = new Game(Math.random, { lang: this.lang, kids: this.kids, solo: this.mode === 'solo', open: this.single, settings: this.settings, used: this.used, seen: this.seen });
    return { game, seats, timer: null, deadline: null, waiting: null };
  }

  join(socket, { name, token, seen, watch, tab }) {
    if (this.sockets().length >= MAX_CLIENTS) return 'Místnost je plná.';
    let slot = typeof token === 'string' ? this.players.findIndex((p) => p?.token === token) : -1;
    if (slot >= 0 && this.players[slot].socket && !tab) slot = -1; // druhá karta téhož prohlížeče je nový hráč
    if (slot < 0 && !watch && !(this.single && this.players[0])) {
      slot = this.players.findIndex((p, i) => !p || (!p.socket && Date.now() - p.leftAt > TAKEOVER && !this.isOut(i)));
      if (slot >= 0) this.players[slot] = { token: randomUUID(), name: '', socket: null, leftAt: 0 };
    }
    if (slot >= 0) {
      const player = this.players[slot];
      if (player.socket && player.socket !== socket) {
        player.socket.room = null;
        player.socket.close(4001, 'Otevřeno jinde');
      }
      player.socket = socket;
      player.name = this.mode === 'solo' ? NAMES[this.lang].me : cleanName(name, player.name || `${NAMES[this.lang].player} ${slot + 1}`);
      if (Array.isArray(seen)) for (const id of seen.slice(-1000)) if (typeof id === 'string' && id.length < 10) this.seen.add(id);
    } else this.watchers.add(socket);
    socket.room = this;
    this.broadcast();
    return null;
  }

  leave(socket, forGood = false) {
    const slot = this.slotOf(socket);
    this.watchers.delete(socket);
    socket.room = null;
    socket.look = undefined;
    this.checkReading();
    if (slot >= 0) {
      const player = this.players[slot];
      player.socket = null;
      player.leftAt = forGood ? 0 : Date.now();
      if (forGood) player.token = randomUUID();
      if (forGood && this.matches[0].game.phase === 'lobby') this.players[slot] = null;
      // Po minutě nepřítomnosti se v turnaji nabídne kontumace.
      if (this.mode === 'cup' && !forGood) setTimeout(() => { if (!player.socket) this.broadcast(); }, TAKEOVER + 100).unref?.();
    }
    this.broadcast();
  }

  slotOf(socket) { return this.players.findIndex((p) => p?.socket === socket); }
  sockets() { return [...this.players.map((p) => p?.socket).filter(Boolean), ...this.watchers]; }
  hostSlot() { return this.players.findIndex((p) => p?.socket); }
  gone(slot) { const p = this.players[slot]; return !p?.socket && Date.now() - (p?.leftAt ?? 0) > TAKEOVER; }

  /* ---------- Turnaj ---------- */
  winnerSlot(match) { return match.game.phase === 'over' ? match.seats[match.game.winner] : null; }
  isOut(slot) { // vyřazený hráč, jehož místo už nemá smysl obsazovat
    if (this.mode !== 'cup' || this.stage === 'lobby') return false;
    return !this.matches.some((m) => m.seats.includes(slot) && (m.game.phase !== 'over' || this.winnerSlot(m) === slot));
  }

  begin(stage, pairs) {
    this.stop();
    this.stage = stage;
    this.matches = pairs.map((seats) => this.match(seats));
    if (stage === 'semi') this.semis = this.matches;
    if (stage !== 'lobby') for (const m of this.matches) m.game.start();
    for (const socket of this.sockets()) socket.look = undefined;
    return true;
  }

  startCup() {
    if (this.stage !== 'lobby' || !this.players.every((p) => p?.socket)) return false;
    const order = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = randomInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    return this.begin('semi', [order.slice(0, 2), order.slice(2)]);
  }

  finalReady() { return this.stage === 'semi' && this.matches.every((m) => m.game.phase === 'over'); }

  // Kdo smí uzavřít zápas bez dohrání: soupeř nepřítomného, a když chybí oba, kdokoli z hráčů.
  claimant(match, slot) {
    if (this.mode !== 'cup' || this.stage === 'lobby' || match.game.phase === 'over' || slot < 0) return null;
    const away = match.seats.map((s) => this.gone(s));
    if (away[0] && away[1]) return randomInt(2);
    const mine = match.seats.indexOf(slot);
    return mine >= 0 && away[1 - mine] ? mine : null;
  }

  matchFor(socket, slot) {
    const own = this.matches.find((m) => m.seats.includes(slot));
    if (own && own.game.phase !== 'over') return own;
    return this.matches[socket.look] ?? own ?? this.matches[0];
  }

  handle(socket, msg) {
    if (msg.type === 'reading' || msg.type === 'ready') {
      if (msg.type === 'reading') socket.reading = msg.on === true;
      else socket.ready = String(msg.key);
      if (this.checkReading()) this.broadcast();
      return;
    }
    const slot = this.slotOf(socket);
    if (msg.type === 'look' && Number.isInteger(msg.match)) { socket.look = msg.match; return this.broadcast(); }
    if (slot < 0) return;
    const match = this.matchFor(socket, slot);
    const { game } = match;
    const isHost = slot === this.hostSlot();
    let me = match.seats.indexOf(slot);
    if (this.mode === 'local') me = game.current?.answering ?? game.turn;
    let changed = false;
    if (msg.type === 'settings') changed = isHost && game.configure(msg) && (this.mode !== 'cup' || this.stage === 'lobby');
    else if (msg.type === 'start') {
      if (this.mode === 'cup') changed = isHost && this.startCup();
      else changed = (isHost || game.phase === 'over') && (this.single || this.players.every((p) => p?.socket)) && game.start();
    } else if (msg.type === 'final') {
      changed = this.finalReady() && (isHost || this.matches.some((m) => this.winnerSlot(m) === slot))
        && this.begin('final', [this.matches.map((m) => this.winnerSlot(m))]);
    } else if (msg.type === 'again') {
      changed = this.stage === 'final' && game.phase === 'over' && this.begin('lobby', [[0, 1]]);
      if (changed) this.players = this.players.map((p, i) => (this.gone(i) ? null : p));
    } else if (msg.type === 'claim') {
      const winner = this.claimant(match, slot);
      if (winner !== null) { game.win(winner); changed = true; }
    } else if (me < 0) return;
    else if (msg.type === 'pick') changed = game.pick(me, msg.cell);
    else if (msg.type === 'answer' && msg.question === game.current?.question.id) changed = game.answer(me, msg.value ?? null, msg.heard);
    else if (msg.type === 'grant') changed = game.grant(me, this.single ? msg.player : undefined);
    else if (msg.type === 'next') changed = game.next();
    if (changed) {
      if (this.matches.includes(match)) this.schedule(match);
      this.broadcast();
    }
  }

  schedule(match) {
    clearTimeout(match.timer);
    match.deadline = null;
    match.waiting = null;
    const { game } = match;
    if (!game.settings.time || (game.phase !== 'answer' && game.phase !== 'steal')) return;
    // Dokud některé zařízení otázku předčítá, čas neběží.
    match.waiting = `${game.current.question.id}/${game.phase}`;
    for (const s of this.sockets()) if (s.ready === match.waiting) s.ready = null; // tatáž otázka z minulé hry
    if (this.stillReading(match)) {
      match.timer = setTimeout(() => { this.countdown(match); this.broadcast(); }, READING);
      match.timer.unref?.();
    } else this.countdown(match);
  }

  stillReading(match) {
    return this.sockets().some((s) => s.reading && s.ready !== match.waiting && this.matchFor(s, this.slotOf(s)) === match);
  }

  // Zařízení dočetlo, přestalo číst nebo odešlo.
  checkReading() {
    let started = false;
    for (const match of this.matches) if (match.waiting && !this.stillReading(match)) { this.countdown(match); started = true; }
    return started;
  }

  countdown(match) {
    clearTimeout(match.timer);
    match.waiting = null;
    const { game } = match;
    const ms = game.settings.time * 1000;
    match.deadline = Date.now() + ms;
    match.timer = setTimeout(() => {
      game.answer(game.current.answering, null);
      this.schedule(match);
      this.broadcast();
    }, ms + GRACE);
    match.timer.unref?.();
  }

  cupView(match, slot) {
    const row = (m) => ({ names: m.seats.map((s) => this.players[s]?.name ?? '—'), winner: m.game.winner });
    return {
      stage: this.stage, match: this.matches.indexOf(match), semis: this.stage === 'lobby' ? [] : this.semis.map(row),
      final: this.stage === 'final' ? row(this.matches[0]) : null,
      canFinal: this.finalReady() && slot >= 0 && (slot === this.hostSlot() || this.matches.some((m) => this.winnerSlot(m) === slot)),
      finalReady: this.finalReady(), canClaim: this.claimant(match, slot) !== null,
      canLook: this.stage === 'semi' && !(match.seats.includes(slot) && match.game.phase !== 'over'),
    };
  }

  broadcast() {
    this.touched = Date.now();
    const person = (p) => p && { name: p.name, online: Boolean(p.socket) || (this.mode === 'local' && Boolean(this.players[0]?.socket)) };
    const host = this.hostSlot();
    for (const socket of this.sockets()) {
      const slot = this.slotOf(socket);
      const match = this.matchFor(socket, slot);
      const lobby = this.stage === 'lobby';
      const inMatch = match.seats.indexOf(slot);
      const me = lobby ? (slot < 0 ? null : slot) : inMatch < 0 ? null : inMatch;
      socket.send(JSON.stringify({
        type: 'state', mode: this.mode, kids: this.kids, lang: this.lang, code: this.code, me, seated: slot >= 0, token: slot < 0 ? null : this.players[slot].token,
        players: lobby ? this.players.map(person) : match.seats.map((s) => person(this.players[s])),
        host: slot >= 0 && slot === host, watchers: this.watchers.size,
        remaining: match.deadline ? Math.max(0, match.deadline - Date.now()) : null,
        ...(this.mode === 'cup' && { cup: this.cupView(match, slot) }), ...match.game.view(me),
      }));
    }
  }

  stop() { for (const m of this.matches) clearTimeout(m.timer); }

  destroy() {
    this.stop();
    rooms.delete(this.code);
  }
}

export function sweep(now = Date.now()) {
  for (const room of rooms.values()) if (!room.sockets().length && now - room.touched > 30 * 60_000) room.destroy();
}
