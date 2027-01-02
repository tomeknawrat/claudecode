// Pravidla hry. Modul nic neví o síti: room.js mu předává akce hráčů a stará se o časomíru.
import { OPEN, YESNO } from './questions.js';
import { isCorrect, initials } from './answers.js';
import { SIZE, winningGroup } from './board.js';

export const TIMES = [0, 20, 30, 45, 60];
export const DIFFICULTIES = ['lehka', 'mix', 'tezka'];
const TIERS = { lehka: [[1], [2], [3]], mix: [[1, 2, 3]], tezka: [[3], [2], [1]] };

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.settings = { difficulty: 'mix', time: 45 };
    this.used = new Set();
    this.wins = [0, 0];
    this.phase = 'lobby'; // lobby → pick → answer → (steal) → result → pick … → over
    this.turn = 0;
    this.reset();
  }

  reset() {
    this.board = Array(SIZE).fill(null); // null | 0 | 1 | 'gray'
    this.current = null;
    this.winner = null;
    this.winCells = [];
  }

  configure({ difficulty, time }) {
    if (this.phase !== 'lobby' && this.phase !== 'over') return false;
    if (DIFFICULTIES.includes(difficulty)) this.settings.difficulty = difficulty;
    if (TIMES.includes(time)) this.settings.time = time;
    return true;
  }

  start() {
    if (this.phase === 'lobby') this.turn = this.random() < 0.5 ? 0 : 1;
    else if (this.phase === 'over') this.turn = 1 - this.winner; // odvetu začíná poražený
    else return false;
    this.reset();
    this.phase = 'pick';
    return true;
  }

  draw(groups) {
    for (let round = 0; round < 2; round++) {
      for (const group of groups) {
        const free = group.filter((q) => !this.used.has(q.id));
        if (free.length) {
          const q = free[Math.floor(this.random() * free.length)];
          this.used.add(q.id);
          return q;
        }
      }
      // Všechno už padlo: teprve teď se otázky smějí opakovat.
      for (const q of groups.flat()) this.used.delete(q.id);
    }
    throw new Error('Chybí otázky');
  }

  drawOpen() {
    return this.draw(TIERS[this.settings.difficulty].map((levels) => OPEN.filter((q) => levels.includes(q.level))));
  }

  pick(player, cell) {
    if (this.phase !== 'pick' || player !== this.turn || !Number.isInteger(cell) || cell < 0 || cell >= SIZE) return false;
    const owner = this.board[cell];
    if (owner === 0 || owner === 1) return false;
    const yesno = owner === 'gray';
    this.current = { cell, yesno, question: yesno ? this.draw([YESNO]) : this.drawOpen(), answering: player, attempts: [], outcome: null };
    this.phase = 'answer';
    return true;
  }

  // value: text u otevřené otázky, true/false u ANO/NE, null = nevím nebo vypršel čas
  answer(player, value) {
    const cur = this.current;
    if ((this.phase !== 'answer' && this.phase !== 'steal') || player !== cur.answering) return false;
    if (cur.yesno) {
      if (value !== null && typeof value !== 'boolean') return false;
      const ok = value === cur.question.yes;
      cur.attempts.push({ player, text: value === null ? null : value ? 'ANO' : 'NE', ok });
      this.finish(ok ? player : 1 - player);
      return true;
    }
    if (value !== null && typeof value !== 'string') return false;
    const text = value === null ? null : value.trim().slice(0, 80) || null;
    const ok = text !== null && isCorrect(cur.question, text);
    cur.attempts.push({ player, text, ok });
    if (ok) this.finish(player);
    else if (this.phase === 'answer') {
      this.phase = 'steal';
      cur.answering = 1 - player;
    } else this.finish('gray');
    return true;
  }

  finish(owner) {
    this.board[this.current.cell] = owner;
    this.current.outcome = owner;
    this.phase = 'result';
  }

  // Chybnou odpověď vidí jen její autor. Když chce, aby ji soupeř uznal, musí mu ji ukázat.
  canAppeal(player) {
    const cur = this.current;
    return this.phase === 'result' && !cur.yesno && cur.outcome !== player
      && cur.attempts.some((a) => a.player === player && !a.ok && a.text && !a.shown);
  }

  appeal(player) {
    if (!this.canAppeal(player)) return false;
    this.current.attempts.find((a) => a.player === player).shown = true;
    return true;
  }

  canGrant(player) {
    const cur = this.current;
    return this.phase === 'result' && cur.outcome !== 1 - player
      && cur.attempts.some((a) => a.player === 1 - player && !a.ok && a.shown);
  }

  grant(player) {
    if (!this.canGrant(player)) return false;
    const attempt = this.current.attempts.find((a) => a.player === 1 - player);
    attempt.ok = true;
    attempt.granted = true;
    this.finish(1 - player);
    return true;
  }

  next() {
    if (this.phase !== 'result') return false;
    const owner = this.current.outcome;
    const group = owner === 'gray' ? null : winningGroup(this.board, owner);
    this.current = null;
    if (group) {
      this.winner = owner;
      this.winCells = group;
      this.wins[owner]++;
      this.phase = 'over';
    } else {
      this.turn = 1 - this.turn;
      this.phase = 'pick';
    }
    return true;
  }

  // Stav pro klienta. Správná odpověď se posílá až po vyhodnocení.
  view(player) {
    const cur = this.current;
    let question = null;
    if (cur) {
      const q = cur.question;
      const done = this.phase === 'result';
      question = {
        id: q.id, cell: cur.cell, yesno: cur.yesno, text: q.text, answering: cur.answering,
        attempts: cur.attempts.map((a) => (a.ok || a.shown || a.player === player || a.text === null ? a : { player: a.player, ok: false, hidden: true })),
        topic: q.topicName ?? null, level: q.level ?? null, initials: cur.yesno ? null : initials(q.answer),
        ...(done && {
          outcome: cur.outcome, answer: cur.yesno ? (q.yes ? 'ANO' : 'NE') : q.answer, note: q.note ?? '', sources: q.sources,
          canGrant: player !== null && this.canGrant(player), canAppeal: player !== null && this.canAppeal(player),
        }),
      };
    }
    return { phase: this.phase, turn: this.turn, board: this.board, winner: this.winner, winCells: this.winCells, wins: this.wins, settings: this.settings, question };
  }
}
