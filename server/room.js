// Herní místnost: připojení hráčů a diváků, časomíra a rozesílání stavu.
// Režimy: solo (trénink), local (dva na jednom zařízení), duel (dva po síti), cup (turnaj až pro 4, 8 nebo 16 hráčů).
import { randomUUID, randomInt } from 'node:crypto';
import { Game } from './game.js';
import { QUESTIONS } from './questions.js';

const LETTERS = 'ABCDEFGHJKLMNPRSTUVXYZ'; // bez snadno zaměnitelných znaků
const READING = 20_000; // nejdéle tak dlouho se s odpočtem čeká na dočtení otázky
const GRACE = 1200; // klient při vypršení času odešle rozepsanou odpověď
const TAKEOVER = 60_000; // po této době může odpojeného hráče nahradit někdo jiný
const WAIVER = 10_000; // nejdéle tak dlouho se čeká, jestli soupeř chybnou odpověď uzná
const UNPLAYED = 10 * 60_000; // opuštěná místnost, kde se ještě nehrálo
const ABANDONED = 30 * 60_000;
export const MAX_ROOMS = 1000;
const MAX_CLIENTS = 30;
const SEATS = { solo: 1, local: 2, duel: 2, cup: 4 };
const CUPS = [4, 8, 16];
const cupMin = (size) => size / 2 + 1; // aspoň jedna dvojice: osmifinále od 9, čtvrtfinále od 5, semifinále od 3 hráčů

const NAMES = { cs: { me: 'Já', player: 'Hráč' }, no: { me: 'Jeg', player: 'Spiller' }, en: { me: 'Me', player: 'Player' }, pl: { me: 'Ja', player: 'Gracz' }, sk: { me: 'Ja', player: 'Hráč' } };

export const rooms = new Map();

const cleanName = (name, fallback) => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 16) : '') || fallback;

export class Room {
  static create(options = {}) {
    if (rooms.size >= MAX_ROOMS && !evict()) return null;
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
    const room = new Room(code, options);
    rooms.set(code, room);
    return room;
  }

  constructor(code, { mode, size, kids, lang, name2, settings } = {}) {
    this.code = code;
    this.mode = typeof mode === 'string' && Object.hasOwn(SEATS, mode) ? mode : 'duel';
    this.kids = kids === true;
    this.lang = typeof lang === 'string' && Object.hasOwn(QUESTIONS, lang) ? lang : 'cs';
    this.players = Array(this.mode === 'cup' && CUPS.includes(size) ? size : SEATS[this.mode]).fill(null); // { name, token, socket, leftAt }
    this.watchers = new Set();
    this.touched = Date.now();
    this.used = new Set();
    this.seen = new Set();
    this.settings = this.kids ? { difficulty: 'lehka', time: 60 } : { difficulty: 'mix', time: 30 };
    this.round = this.mode === 'cup' ? 0 : null; // turnaj: 0 = čekárna, pak počet hráčů v kole: 16 → 8 → 4 → 2
    this.played = []; // všechny zápasy turnaje
    this.losers = []; // poražení semifinalisté
    this.third = new Set(); // kdo z nich chce hrát o 3. místo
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
    return { game, seats, timer: null, deadline: null, waiting: null, waived: new Set() };
  }

  join(socket, { name, token, seen, watch, tab }) {
    if (this.sockets().length >= MAX_CLIENTS) return 'Místnost je plná.';
    let slot = typeof token === 'string' ? this.players.findIndex((p) => p?.token === token) : -1;
    if (slot >= 0 && this.players[slot].socket && !tab) slot = -1; // druhá karta téhož prohlížeče je nový hráč
    if (slot < 0 && !watch && !(this.single && this.players[0])) {
      slot = this.players.findIndex((p, i) => (p ? !p.socket && Date.now() - p.leftAt > TAKEOVER && !this.isOut(i) : !this.round));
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
    } else {
      this.watchers.add(socket);
      socket.wish = watch ? null : { name }; // kdo přišel hrát pozdě, dostane místo v příštím turnaji
    }
    socket.room = this;
    this.startThird();
    this.broadcast();
    return null;
  }

  // replaced: hráč hned zakládá jinou hru
  leave(socket, forGood = false, replaced = false) {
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
    // Do téhle hry se už nikdo nevrátí, nemá smysl ji držet.
    if (!this.sockets().length && ((replaced && !this.started) || (forGood && this.single))) return this.destroy();
    return this.broadcast();
  }

  get started() { return Boolean(this.round) || this.matches.some(({ game }) => game.asked > 0 || game.wins.some(Boolean)); }

  slotOf(socket) { return this.players.findIndex((p) => p?.socket === socket); }
  sockets() { return [...this.players.map((p) => p?.socket).filter(Boolean), ...this.watchers]; }
  hostSlot() { return this.players.findIndex((p) => p?.socket); }
  gone(slot) { const p = this.players[slot]; return !p?.socket && Date.now() - (p?.leftAt ?? 0) > TAKEOVER; }

  /* ---------- Turnaj ---------- */
  winnerSlot(match) { return match.game.phase === 'over' ? match.seats[match.game.winner] : null; }
  isOut(slot) { // vyřazený hráč, jehož místo už nemá smysl obsazovat
    if (this.mode !== 'cup' || !this.round) return false;
    return !this.matches.some((m) => m.seats.includes(slot) && (m.game.phase !== 'over' || this.winnerSlot(m) === slot));
  }

  // Dvojice hráčů; kdo je v „dvojici“ sám, postupuje bez boje.
  begin(round, pairs) {
    this.stop();
    this.round = round;
    this.matches = pairs.map((seats) => this.match(seats));
    if (round) for (const m of this.matches) if (m.seats.length > 1) m.game.start(); else m.game.win(0);
    if (round !== 2) { this.losers = []; this.third.clear(); }
    this.played = round ? [...this.played, ...this.matches] : [];
    for (const socket of this.sockets()) socket.look = undefined;
    return true;
  }

  startCup() {
    const order = this.players.flatMap((p, i) => (p?.socket ? [i] : []));
    if (this.round || order.length < cupMin(this.players.length)) return false;
    this.players = this.players.map((p) => (p?.socket ? p : null));
    for (let i = order.length - 1; i > 0; i--) { const j = randomInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    const round = this.players.length;
    return this.begin(round, Array.from({ length: round / 2 }, (_, i) => [order[i], order[i + round / 2]].filter((slot) => slot !== undefined)));
  }

  roundDone() { return this.round > 2 && this.matches.every((m) => m.game.phase === 'over'); }
  canAdvance(slot) { return slot >= 0 && this.roundDone() && (slot === this.hostSlot() || this.matches.some((m) => this.winnerSlot(m) === slot)); }

  advance() {
    const winners = this.matches.map((m) => this.winnerSlot(m));
    if (this.round === 4) this.losers = this.matches.flatMap((m, i) => m.seats.filter((s) => s !== winners[i]));
    this.begin(this.round / 2, Array.from({ length: winners.length / 2 }, (_, i) => winners.slice(2 * i, 2 * i + 2)));
    this.startThird();
    return true;
  }

  // Zápas o 3. místo běží vedle finále, jakmile o něj stojí oba poražení semifinalisté.
  thirdState(slot) {
    const match = this.round === 4 && this.matches.every((m) => m.seats.length > 1) && this.matches.find((m) => m.seats.includes(slot));
    const lost = this.round === 2 ? this.losers.length > 1 && this.losers.includes(slot) && !this.matches[1] : match && match.game.phase === 'over' && this.winnerSlot(match) !== slot;
    return lost ? (this.third.has(slot) ? 'wait' : 'can') : null;
  }

  startThird() {
    if (this.round !== 2 || this.matches[1] || this.losers.length < 2 || !this.losers.every((s) => this.third.has(s) && this.players[s]?.socket)) return;
    const match = this.match(this.losers);
    this.matches.push(match);
    this.played.push(match);
    match.game.start();
    for (const s of this.losers) this.players[s].socket.look = undefined;
  }

  cupDone() { return this.round === 2 && this.matches.every((m) => m.game.phase === 'over'); }

  // Kdo smí uzavřít zápas bez dohrání: soupeř nepřítomného, a když chybí oba, kdokoli z hráčů.
  claimant(match, slot) {
    if (this.mode !== 'cup' || !this.round || match.game.phase === 'over' || slot < 0) return null;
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
      else socket.ready = typeof msg.key === 'string' ? msg.key : null;
      if (this.checkReading()) this.broadcast();
      return;
    }
    const slot = this.slotOf(socket);
    if (msg.type === 'look') {
      if (this.matches[msg.match]) { socket.look = msg.match; this.checkReading(); this.broadcast(); }
      return;
    }
    if (slot < 0) return;
    const match = this.matchFor(socket, slot);
    const { game } = match;
    const isHost = slot === this.hostSlot();
    let me = match.seats.indexOf(slot);
    if (this.mode === 'local') me = game.current?.answering ?? game.turn;
    let changed = false;
    if (msg.type === 'settings') changed = isHost && game.configure(msg) && (this.mode !== 'cup' || !this.round);
    else if (msg.type === 'start') {
      if (this.mode === 'cup') changed = isHost && this.startCup();
      else changed = (isHost || game.phase === 'over') && (this.single || this.players.every((p) => p?.socket)) && game.start();
    } else if (msg.type === 'advance') changed = this.canAdvance(slot) && this.advance();
    else if (msg.type === 'third') {
      changed = this.thirdState(slot) === 'can';
      if (changed) { this.third.add(slot); this.startThird(); }
    } else if (msg.type === 'again') {
      changed = this.cupDone() && this.begin(0, [[0, 1]]);
      if (changed) {
        this.players = this.players.map((p, i) => (this.gone(i) ? null : p));
        for (const late of [...this.watchers]) if (late.wish) { this.watchers.delete(late); this.join(late, late.wish); }
      }
    } else if (msg.type === 'claim') {
      const winner = this.claimant(match, slot);
      if (winner !== null) { game.win(winner); changed = true; }
    } else if (me < 0) return;
    else if (msg.type === 'pick') changed = game.pick(me, msg.cell);
    else if (msg.type === 'answer' && msg.question === game.current?.question.id) changed = game.answer(me, msg.value ?? null, msg.heard);
    else if (msg.type === 'grant') changed = game.grant(me, this.single ? msg.player : undefined);
    else if (msg.type === 'next') {
      if (this.holdForGrant(match, me)) return this.broadcast();
      changed = game.next();
    }
    if (changed) {
      if (this.matches.includes(match)) this.schedule(match);
      this.broadcast();
    }
  }

  // Kdo chyboval, nesmí soupeři vzít možnost odpověď uznat: počká, až pokračuje i on, nejdéle WAIVER.
  holdForGrant(match, me) {
    const { game, waived, seats } = match;
    const other = 1 - me;
    if (this.single || game.phase !== 'result' || waived.has(other) || !this.players[seats[other]]?.socket || !game.canGrant(other)) return false;
    if (!waived.has(me)) {
      waived.add(me);
      clearTimeout(match.timer);
      match.timer = setTimeout(() => { if (game.next()) { this.schedule(match); this.broadcast(); } }, WAIVER);
      match.timer.unref?.();
    }
    return true;
  }

  schedule(match) {
    clearTimeout(match.timer);
    match.waived.clear();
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
    const name = (s) => this.players[s]?.name ?? '—';
    return {
      size: this.players.length, min: cupMin(this.players.length), round: this.round, match: this.matches.indexOf(match),
      matches: this.round ? this.matches.map((m) => ({ names: m.seats.map(name), winner: m.game.winner })) : [],
      canAdvance: this.canAdvance(slot), roundDone: this.roundDone(), canAgain: slot >= 0 && this.cupDone(), canClaim: this.claimant(match, slot) !== null,
      canLook: !(match.seats.includes(slot) && match.game.phase !== 'over'), third: this.thirdState(slot), ranking: this.ranking(name),
    };
  }

  // Pořadí všech hráčů po finále. Kdo vypadl ve stejném kole, toho řadí úspěšnost odpovědí; při úplné shodě se o místo dělí.
  ranking(name) {
    const [final, third] = this.round === 2 ? this.matches : [];
    if (final?.game.phase !== 'over') return null;
    const score = (slot) => this.played.reduce((sum, { seats, game }) => {
      const { right, asked } = game.tally[seats.indexOf(slot)] ?? { right: 0, asked: 0 };
      return { right: sum.right + right, asked: sum.asked + asked };
    }, { right: 0, asked: 0 });
    const rows = [];
    const add = (slot, same) => rows.push({ place: same ? rows.at(-1).place : rows.length + 1, name: name(slot), ...score(slot) });
    const pair = ({ seats, game }) => { add(seats[game.winner]); add(seats[1 - game.winner]); };
    const group = (slots) => {
      const key = (slot) => { const { right, asked } = score(slot); return [asked ? right / asked : 0, right]; };
      const order = slots.map((slot) => [slot, key(slot)]).sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1]);
      order.forEach(([slot, k], i) => add(slot, i > 0 && String(order[i - 1][1]) === String(k)));
    };
    pair(final);
    if (!third) group(this.losers);
    else if (third.game.phase === 'over') pair(third);
    else rows.push({ place: 3, playing: true }, null); // o 3. a 4. místě se teprve rozhoduje
    const done = new Set([...final.seats, ...this.losers]);
    const rounds = this.played.filter((m) => m.seats.length > 1 && !m.seats.every((slot) => done.has(slot)));
    const lost = rounds.map((m) => m.seats[1 - m.game.winner]).filter((slot) => !done.has(slot));
    // Vypadli-li v různých kolech, výš je ten, kdo odehrál víc kol.
    const depth = (slot) => this.played.filter((m) => m.seats.includes(slot)).length;
    for (const d of [...new Set(lost.map(depth))].sort((a, b) => b - a)) group(lost.filter((slot) => depth(slot) === d));
    return rows.filter(Boolean);
  }

  broadcast() {
    this.touched = Date.now();
    const person = (p) => p && { name: p.name, online: Boolean(p.socket) || (this.mode === 'local' && Boolean(this.players[0]?.socket)) };
    const host = this.hostSlot();
    for (const socket of this.sockets()) {
      const slot = this.slotOf(socket);
      const match = this.matchFor(socket, slot);
      const lobby = this.round === 0;
      const inMatch = match.seats.indexOf(slot);
      const me = lobby ? (slot < 0 ? null : slot) : inMatch < 0 ? null : inMatch;
      socket.send(JSON.stringify({
        type: 'state', mode: this.mode, kids: this.kids, lang: this.lang, code: this.code, me, seated: slot >= 0, token: slot < 0 ? null : this.players[slot].token,
        players: lobby ? this.players.map(person) : match.seats.map((s) => person(this.players[s])),
        waived: !lobby && me !== null && match.waived.has(me),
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
  for (const room of rooms.values()) if (!room.sockets().length && now - room.touched > (room.started ? ABANDONED : UNPLAYED)) room.destroy();
}

// Plný server: uvolní místo po nejdéle opuštěné místnosti, nejdřív po té, kde se nehrálo.
function evict() {
  const empty = [...rooms.values()].filter((r) => !r.sockets().length).sort((a, b) => a.started - b.started || a.touched - b.touched);
  empty[0]?.destroy();
  return empty.length > 0;
}
