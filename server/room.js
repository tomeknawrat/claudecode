// Herní místnost: připojení hráčů a diváků, časomíra a rozesílání stavu.
import { randomUUID, randomInt } from 'node:crypto';
import { Game } from './game.js';

const LETTERS = 'ABCDEFGHJKLMNPRSTUVXYZ'; // bez snadno zaměnitelných znaků
const GRACE = 1200; // klient při vypršení času odešle rozepsanou odpověď
const TAKEOVER = 60_000; // po této době může odpojeného hráče nahradit někdo jiný
const MAX_ROOMS = 1000;
const MAX_CLIENTS = 30;

export const rooms = new Map();

const cleanName = (name, fallback) => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 16) : '') || fallback;

export class Room {
  static create() {
    if (rooms.size >= MAX_ROOMS) return null;
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
    const room = new Room(code);
    rooms.set(code, room);
    return room;
  }

  constructor(code) {
    this.code = code;
    this.game = new Game();
    this.players = [null, null]; // { name, token, socket, leftAt }
    this.watchers = new Set();
    this.touched = Date.now();
    this.timer = null;
    this.deadline = null;
  }

  join(socket, { name, token, seen, watch, tab }) {
    if (this.sockets().length >= MAX_CLIENTS) return 'Místnost je plná.';
    let slot = typeof token === 'string' ? this.players.findIndex((p) => p?.token === token) : -1;
    if (slot >= 0 && this.players[slot].socket && !tab) slot = -1; // druhá karta téhož prohlížeče je nový hráč
    if (slot < 0 && !watch) {
      slot = this.players.findIndex((p) => !p || (!p.socket && Date.now() - p.leftAt > TAKEOVER));
      if (slot >= 0) this.players[slot] = { token: randomUUID(), name: '', socket: null, leftAt: 0 };
    }
    if (slot >= 0) {
      const player = this.players[slot];
      if (player.socket && player.socket !== socket) {
        player.socket.room = null;
        player.socket.close(4001, 'Otevřeno jinde');
      }
      player.socket = socket;
      player.name = cleanName(name, player.name || `Hráč ${slot + 1}`);
      if (Array.isArray(seen)) for (const id of seen.slice(-1000)) if (typeof id === 'string' && id.length < 10) this.game.used.add(id);
    } else this.watchers.add(socket);
    socket.room = this;
    this.broadcast();
    return null;
  }

  leave(socket, forGood = false) {
    const slot = this.slotOf(socket);
    this.watchers.delete(socket);
    socket.room = null;
    if (slot >= 0) {
      const player = this.players[slot];
      player.socket = null;
      player.leftAt = forGood ? 0 : Date.now();
      if (forGood) player.token = randomUUID();
      if (forGood && this.game.phase === 'lobby') this.players[slot] = null;
    }
    this.broadcast();
  }

  slotOf(socket) { return this.players.findIndex((p) => p?.socket === socket); }
  sockets() { return [...this.players.map((p) => p?.socket).filter(Boolean), ...this.watchers]; }

  handle(socket, msg) {
    const me = this.slotOf(socket);
    if (me < 0) return;
    const { game } = this;
    const isHost = me === 0 || !this.players[0]?.socket;
    let changed = false;
    if (msg.type === 'settings') changed = isHost && game.configure(msg);
    else if (msg.type === 'start') changed = (isHost || game.phase === 'over') && this.players.every((p) => p?.socket) && game.start();
    else if (msg.type === 'pick') changed = game.pick(me, msg.cell);
    else if (msg.type === 'answer' && msg.question === game.current?.question.id) changed = game.answer(me, msg.value ?? null);
    else if (msg.type === 'appeal') changed = game.appeal(me);
    else if (msg.type === 'grant') changed = game.grant(me);
    else if (msg.type === 'next') changed = game.next();
    if (changed) {
      this.schedule();
      this.broadcast();
    }
  }

  schedule() {
    clearTimeout(this.timer);
    this.deadline = null;
    const { game } = this;
    if (!game.settings.time || (game.phase !== 'answer' && game.phase !== 'steal')) return;
    const ms = game.settings.time * 1000;
    this.deadline = Date.now() + ms;
    this.timer = setTimeout(() => {
      game.answer(game.current.answering, null);
      this.schedule();
      this.broadcast();
    }, ms + GRACE);
    this.timer.unref?.();
  }

  broadcast() {
    this.touched = Date.now();
    const players = this.players.map((p) => p && { name: p.name, online: Boolean(p.socket) });
    for (const socket of this.sockets()) {
      const slot = this.slotOf(socket);
      const me = slot < 0 ? null : slot;
      socket.send(JSON.stringify({
        type: 'state', code: this.code, me, token: me === null ? null : this.players[me].token, players,
        host: me === 0 || (me === 1 && !this.players[0]?.socket), watchers: this.watchers.size,
        remaining: this.deadline ? Math.max(0, this.deadline - Date.now()) : null, ...this.game.view(me),
      }));
    }
  }

  destroy() {
    clearTimeout(this.timer);
    rooms.delete(this.code);
  }
}

export function sweep(now = Date.now()) {
  for (const room of rooms.values()) if (!room.sockets().length && now - room.touched > 30 * 60_000) room.destroy();
}
