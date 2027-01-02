import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { QUESTIONS } from '../server/questions.js';
import { SIZE, NEIGHBORS, winningGroup } from '../server/board.js';

const { OPEN } = QUESTIONS.cs;
const started = () => { const g = new Game(() => 0.1); g.start(); return g; };
const right = (g) => (g.current.yesno ? g.current.question.yes : g.current.question.answer);

test('pole má 28 políček a symetrické sousedy', () => {
  assert.equal(SIZE, 28);
  NEIGHBORS.forEach((list, i) => list.forEach((n) => assert.ok(NEIGHBORS[n].includes(i))));
  assert.equal(NEIGHBORS[12].length, 6);
});

test('vyhrává spojení tří stran', () => {
  const b = Array(SIZE).fill(null);
  [0, 1, 3, 6, 10, 15].forEach((i) => { b[i] = 0; });
  assert.equal(winningGroup(b, 0), null);
  b[21] = 0; // levý dolní roh: celá levá strana se dotýká i vrcholu (pravá) a spodku
  assert.ok(winningGroup(b, 0));
  assert.equal(winningGroup(b, 1), null);
});

test('zaplněné pole má vždy právě jednoho vítěze', () => {
  for (let i = 0; i < 3000; i++) {
    const b = Array.from({ length: SIZE }, () => (Math.random() < 0.5 ? 0 : 1));
    assert.equal(Boolean(winningGroup(b, 0)) + Boolean(winningGroup(b, 1)), 1);
  }
});

test('správná odpověď získá pole a táhne soupeř', () => {
  const g = started(); const p = g.turn;
  assert.equal(g.pick(1 - p, 0), false);
  assert.ok(g.pick(p, 5));
  assert.equal(g.view(p).question.answer, undefined);
  assert.ok(g.answer(p, right(g)));
  assert.equal(g.board[5], p);
  assert.ok(g.next());
  assert.equal(g.turn, 1 - p);
  assert.equal(g.pick(1 - p, 5), false);
});

test('po chybě odpovídá soupeř, po druhé chybě pole zešedne a hraje se ANO/NE', () => {
  const g = started(); const p = g.turn;
  g.pick(p, 5); g.answer(p, 'nesmysl');
  assert.equal(g.phase, 'steal');
  assert.equal(g.answer(p, right(g)), false);
  g.answer(1 - p, null);
  assert.equal(g.board[5], 'gray');
  g.next(); g.pick(1 - p, 5);
  assert.ok(g.current.yesno);
  g.answer(1 - p, !right(g));
  assert.equal(g.board[5], p);
});

test('soupeř může uznat odpověď', () => {
  const g = started(); const p = g.turn;
  g.pick(p, 5); g.answer(p, 'skoro správně'); g.answer(1 - p, null);
  assert.equal(g.view(1 - p).question.attempts[0].text, 'skoro správně');
  assert.equal(g.grant(p), false);
  assert.ok(g.view(1 - p).question.canGrant);
  assert.ok(g.grant(1 - p));
  assert.equal(g.board[5], p);
  assert.equal(g.grant(1 - p), false);
});

test('chybnou odpověď vidí i soupeř a diváci', () => {
  const g = started(); const p = g.turn;
  g.pick(p, 5); g.answer(p, 'omyl');
  for (const who of [p, 1 - p, null]) assert.equal(g.view(who).question.attempts[0].text, 'omyl');
});

test('celé hry doběhnou a otázky se neopakují, dokud nedojdou', () => {
  const g = new Game(); const seen = new Set(); let count = 0;
  while (count < OPEN.length) {
    if (g.phase === 'lobby' || g.phase === 'over') g.start();
    const free = g.board.map((o, i) => (o === null || o === 'gray' ? i : -1)).filter((i) => i >= 0);
    assert.ok(free.length);
    g.pick(g.turn, free[Math.floor(Math.random() * free.length)]);
    if (!g.current.yesno) { assert.ok(!seen.has(g.current.question.id)); seen.add(g.current.question.id); count++; }
    while (g.phase === 'answer' || g.phase === 'steal') g.answer(g.current.answering, Math.random() < 0.6 ? right(g) : null);
    g.next();
  }
  assert.equal(seen.size, OPEN.length);
  assert.ok(g.wins[0] + g.wins[1] > 5);
});

test('nastavení obtížnosti a času', () => {
  const g = new Game();
  for (const time of [7, 0, 20, 60]) g.configure({ difficulty: 'lehka', time });
  assert.deepEqual(g.settings, { difficulty: 'lehka', time: 45 });
  g.start(); g.pick(g.turn, 0);
  assert.equal(g.current.question.level, 1);
  assert.equal(g.configure({ time: 30 }), false);
});

test('namluvená odpověď: stačí jedna z možností, jak jí zařízení rozumělo', () => {
  const g = started(); const p = g.turn;
  g.pick(p, 5); const good = right(g);
  assert.ok(g.answer(p, 'přeslech', ['jiný přeslech', good]));
  assert.equal(g.board[5], p); assert.equal(g.view(1 - p).question.attempts[0].text, good);
});
