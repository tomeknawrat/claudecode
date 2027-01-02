// Pravidla hry. Modul nic neví o síti: room.js mu předává akce hráčů a stará se o časomíru.
import { QUESTIONS, VOICED, answerVoice } from './questions.js';
import { isCorrect, initials } from './answers.js';
import { SIZE, winningGroup } from './board.js';

export const TIMES = [30, 45];
export const KIDS_TIMES = [0, 60];
export const DIFFICULTIES = ['lehka', 'mix', 'tezka'];
const YES_NO = { cs: ['NE', 'ANO'], no: ['NEI', 'JA'], en: ['NO', 'YES'], pl: ['NIE', 'TAK'], sk: ['NIE', 'ÁNO'] };
const TIERS = { lehka: [[1], [2], [3]], mix: [[1, 2, 3]], tezka: [[3], [2], [1]] };

export class Game {
  // lang: jazyk otázek
  // kids: jen dětský výběr otázek, obtížnost se nevolí
  // solo: trénink jednoho hráče; open: oba hrají na jednom zařízení, odpovědi se neskrývají
  constructor(random = Math.random, { lang = 'cs', kids = false, solo = false, open = solo, settings, used, seen } = {}) {
    this.random = random;
    this.lang = lang;
    this.kids = kids;
    this.solo = solo;
    this.open = open;
    this.settings = settings ?? (kids ? { difficulty: 'lehka', time: 60 } : { difficulty: 'mix', time: 30 });
    this.used = used ?? new Set(); // padlo v této místnosti
    this.seen = seen ?? new Set(); // hráči už znají z dřívějška, použije se, až dojdou nové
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
    this.asked = 0;
    this.right = 0;
    this.tally = [{ right: 0, asked: 0 }, { right: 0, asked: 0 }]; // úspěšnost hráčů pro pořadí v turnaji
  }

  configure({ difficulty, time }) {
    if (this.phase !== 'lobby' && this.phase !== 'over' && !(this.solo && this.phase === 'pick')) return false;
    if (!this.kids && DIFFICULTIES.includes(difficulty)) this.settings.difficulty = difficulty;
    if ((this.kids ? KIDS_TIMES : TIMES).includes(time)) this.settings.time = time;
    return true;
  }

  start() {
    if (this.solo && (this.phase === 'lobby' || this.phase === 'over')) this.turn = 0;
    else if (this.phase === 'lobby') this.turn = this.random() < 0.5 ? 0 : 1;
    else if (this.phase === 'over') this.turn = 1 - this.winner; // odvetu začíná poražený
    else return false;
    this.reset();
    this.phase = 'pick';
    return true;
  }

  draw(groups) {
    for (let round = 0; round < 3; round++) {
      for (const group of groups) {
        const free = group.filter((q) => !this.used.has(q.id) && (round > 0 || !this.seen.has(q.id)));
        if (free.length) {
          const q = free[Math.floor(this.random() * free.length)];
          this.used.add(q.id);
          return q;
        }
      }
      // Všechno už padlo: teprve teď se otázky smějí opakovat.
      if (round === 1) for (const q of groups.flat()) this.used.delete(q.id);
    }
    throw new Error('Chybí otázky');
  }

  drawOpen() {
    const { OPEN, KIDS_OPEN } = QUESTIONS[this.lang];
    if (this.kids) return this.draw([KIDS_OPEN]);
    return this.draw(TIERS[this.settings.difficulty].map((levels) => OPEN.filter((q) => levels.includes(q.level))));
  }

  pick(player, cell) {
    if (this.phase !== 'pick' || player !== this.turn || !Number.isInteger(cell) || cell < 0 || cell >= SIZE) return false;
    const owner = this.board[cell];
    if (owner === 0 || owner === 1) return false;
    const yesno = owner === 'gray';
    const { YESNO, KIDS_YESNO } = QUESTIONS[this.lang];
    this.current = { cell, yesno, question: yesno ? this.draw([this.kids ? KIDS_YESNO : YESNO]) : this.drawOpen(), answering: player, attempts: [], outcome: null };
    this.phase = 'answer';
    this.asked++;
    return true;
  }

  // value: text u otevřené otázky, true/false u ANO/NE, null = nevím nebo vypršel čas
  // heard: další možnosti, jak zařízení rozumělo namluvené odpovědi; stačí, když sedí jedna
  answer(player, value, heard) {
    const cur = this.current;
    if ((this.phase !== 'answer' && this.phase !== 'steal') || player !== cur.answering) return false;
    if (cur.yesno) {
      if (value !== null && typeof value !== 'boolean') return false;
      const ok = value === cur.question.yes;
      cur.attempts.push({ player, text: value === null ? null : YES_NO[this.lang][+value], ok });
      if (ok) this.right++;
      this.finish(ok ? player : this.solo ? 'gray' : 1 - player);
      return true;
    }
    if (value !== null && typeof value !== 'string') return false;
    let text = value === null ? null : value.trim().slice(0, 80) || null;
    const options = text === null ? [] : [text, ...(Array.isArray(heard) ? heard.slice(0, 5).map((h) => String(h).trim().slice(0, 80)) : [])];
    const match = options.find((o) => isCorrect(cur.question, o));
    const ok = match !== undefined;
    if (ok) text = match;
    cur.attempts.push({ player, text, ok });
    if (ok) {
      this.right++;
      this.finish(player);
    } else if (this.phase === 'answer' && !this.solo) {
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

  canGrant(player) {
    const cur = this.current;
    if (this.open) return false; // u jednoho zařízení se uznává přes grantable
    return this.phase === 'result' && !cur.yesno && cur.outcome !== 1 - player
      && cur.attempts.some((a) => a.player === 1 - player && !a.ok && a.text);
  }

  // Na jednom zařízení se dá uznat odpověď kohokoli, jehož pokus počítač neuznal.
  grantable() {
    const cur = this.current;
    if (!this.open || this.phase !== 'result' || cur.yesno) return [];
    return cur.attempts.filter((a) => !a.ok && a.text && cur.outcome !== a.player).map((a) => a.player);
  }

  grant(by, to = 1 - by) {
    if (this.open ? !this.grantable().includes(to) : to !== 1 - by || !this.canGrant(by)) return false;
    const attempt = this.current.attempts.find((a) => a.player === to);
    attempt.ok = true;
    attempt.granted = true;
    this.right++;
    this.finish(to);
    return true;
  }

  next() {
    if (this.phase !== 'result') return false;
    const owner = this.current.outcome;
    // Cizí otázka, kterou hráč neuhodl, se mu do úspěšnosti nepočítá.
    this.current.attempts.forEach(({ player, ok }, i) => { if (ok || i === 0) this.tally[player].asked++; if (ok) this.tally[player].right++; });
    const group = owner === 'gray' ? null : winningGroup(this.board, owner);
    this.current = null;
    if (group) {
      this.winCells = group;
      this.win(owner);
    } else {
      if (!this.solo) this.turn = 1 - this.turn;
      this.phase = 'pick';
    }
    return true;
  }

  win(player) {
    this.current = null;
    this.winner = player;
    this.wins[player]++;
    this.phase = 'over';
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
        attempts: cur.attempts,
        voice: VOICED.has(q.id), topic: q.topicName ?? null, level: q.level ?? null, initials: cur.yesno ? null : initials(q.answer, this.lang),
        ...(done && {
          outcome: cur.outcome, answer: cur.yesno ? YES_NO[this.lang][+q.yes] : q.answer, note: q.note ?? '', sources: q.sources,
          answerVoice: answerVoice(q),
          grantable: this.grantable(), canGrant: player !== null && this.canGrant(player),
        }),
      };
    }
    return { phase: this.phase, turn: this.turn, board: this.board, winner: this.winner, winCells: this.winCells, wins: this.wins, settings: this.settings, asked: this.asked, right: this.right, question };
  }
}
