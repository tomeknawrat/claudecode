import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { Game } from '../server/game.js';

const client = () => ({ send(d) { this.state = JSON.parse(d); }, close() {}, state: null, room: null });
const right = (g) => (g.current.yesno ? g.current.question.yes : g.current.question.answer);
const open = (mode, n, extra = {}) => {
  const room = Room.create({ mode, ...extra });
  const all = Array.from({ length: n }, client);
  all.forEach((c, i) => room.join(c, { name: `H${i + 1}` }));
  return { room, all };
};
// Dohraje zápas přes zprávy klientů; vyhraje hráč na místě `slot`.
function playOut(room, match, slot) {
  const { game } = match;
  const sock = (i) => room.players[match.seats[i]].socket;
  for (let n = 0; n < 200 && game.phase !== 'over'; n++) {
    const good = match.seats.indexOf(slot);
    room.handle(sock(game.turn), { type: 'pick', cell: game.board.findIndex((o) => o !== 0 && o !== 1) });
    while (game.current && game.phase !== 'result') {
      const p = game.current.answering;
      const value = game.current.yesno ? (p === good ? right(game) : !right(game)) : p === good ? right(game) : null;
      room.handle(sock(p), { type: 'answer', question: game.current.question.id, value });
    }
    room.handle(sock(0), { type: 'next' });
  }
  assert.equal(match.seats[game.winner], slot);
}

test('trénink: hraje jediný hráč, chyba pole začerní a dá se opakovat', () => {
  const { room, all: [a] } = open('solo', 1, { settings: { difficulty: 'lehka', time: 30 } });
  const { game } = room.matches[0];
  assert.equal(a.state.phase, 'pick'); assert.equal(a.state.players.length, 1); assert.equal(a.state.players[0].name, 'Já'); assert.equal(a.state.settings.time, 30);
  room.handle(a, { type: 'pick', cell: 0 });
  room.handle(a, { type: 'answer', question: game.current.question.id, value: 'nesmysl' });
  assert.equal(a.state.phase, 'result'); assert.equal(a.state.board[0], 'gray'); assert.deepEqual(a.state.question.grantable, [0]);
  room.handle(a, { type: 'next' });
  room.handle(a, { type: 'pick', cell: 0 });
  room.handle(a, { type: 'answer', question: game.current.question.id, value: !right(game) });
  assert.equal(a.state.board[0], 'gray'); assert.equal(a.state.turn, 0);
  room.handle(a, { type: 'next' });
  playOut(room, room.matches[0], 0);
  assert.equal(a.state.phase, 'over'); assert.ok(a.state.right < a.state.asked);
  const other = client(); room.join(other, { name: 'X' });
  assert.equal(other.state.me, null);
});

test('dva na jednom zařízení: jedno spojení hraje za oba', () => {
  const { room, all: [a] } = open('local', 1, { name2: 'Jana' });
  const { game } = room.matches[0];
  assert.deepEqual(a.state.players, [{ name: 'H1', online: true }, { name: 'Jana', online: true }]);
  const first = game.turn;
  room.handle(a, { type: 'pick', cell: 3 });
  room.handle(a, { type: 'answer', question: game.current.question.id, value: 'omyl' });
  assert.equal(a.state.phase, 'steal');
  room.handle(a, { type: 'answer', question: game.current.question.id, value: right(game) });
  assert.equal(a.state.board[3], 1 - first);
  room.handle(a, { type: 'grant', player: 1 - first });
  assert.equal(a.state.board[3], 1 - first);
  room.handle(a, { type: 'grant', player: first });
  assert.equal(a.state.board[3], first);
  room.handle(a, { type: 'next' });
  assert.equal(a.state.turn, 1 - first);
});

test('turnaj: dvě semifinále, finále, zápas o 3. místo a nový turnaj', () => {
  const { room, all } = open('cup', 4);
  assert.equal(all[0].state.players.length, 4); assert.equal(all[3].state.phase, 'lobby');
  room.handle(all[1], { type: 'start' }); assert.equal(room.round, 0); // spouští jen zakladatel
  room.handle(all[0], { type: 'settings', time: 30 });
  room.handle(all[0], { type: 'start' });
  assert.equal(room.round, 4);
  const [m1, m2] = room.matches;
  assert.deepEqual([...m1.seats, ...m2.seats].sort(), [0, 1, 2, 3]);
  assert.equal(m1.game.settings.time, 30);
  const [w1, l1] = m1.seats; const [w2, l2] = m2.seats;
  const names = (...slots) => slots.map((i) => `H${i + 1}`);
  playOut(room, m1, w1);
  room.handle(all[w1], { type: 'advance' }); assert.equal(room.round, 4); // druhé semifinále ještě běží
  assert.ok(all[w1].state.cup.canLook); assert.ok(!all[w2].state.cup.canLook);
  assert.equal(all[w1].state.cup.third, null); assert.equal(all[l1].state.cup.third, 'can'); assert.equal(all[l2].state.cup.third, null);
  room.handle(all[l1], { type: 'look', match: 1 });
  assert.equal(all[l1].state.cup.match, 1); assert.equal(all[l1].state.me, null);
  const before = m2.game.phase; room.handle(all[l1], { type: 'pick', cell: 0 }); assert.equal(m2.game.phase, before); // divák nehraje
  room.handle(all[l1], { type: 'third' }); room.handle(all[w1], { type: 'third' }); assert.equal(all[l1].state.cup.third, 'wait');
  playOut(room, m2, w2);
  assert.ok(all[w2].state.cup.canAdvance);
  room.handle(all[w2], { type: 'advance' });
  assert.equal(room.round, 2); assert.equal(room.matches.length, 1); // druhý poražený o 3. místo zatím nestojí
  assert.deepEqual(room.matches[0].seats, [w1, w2]);
  assert.equal(all[l2].state.me, null); assert.ok(all[l2].state.seated); assert.equal(all[l2].state.cup.third, 'can');
  room.handle(all[l2], { type: 'third' });
  assert.deepEqual(room.matches[1].seats, [l1, l2]); assert.equal(all[l1].state.cup.match, 1); assert.notEqual(all[l1].state.me, null);
  playOut(room, room.matches[0], w2);
  assert.deepEqual(all[w1].state.cup.podium, [names(w2), names(w1), []]); assert.ok(!all[w1].state.cup.canAgain);
  room.handle(all[w1], { type: 'again' }); assert.equal(room.round, 2); // o 3. místo se ještě hraje
  playOut(room, room.matches[1], l1);
  assert.deepEqual(all[w1].state.cup.podium, [names(w2), names(w1), names(l1), names(l2)]);
  room.handle(all[l1], { type: 'again' });
  assert.equal(room.round, 0); assert.equal(all[2].state.players.length, 4);
  room.handle(all[0], { type: 'start' }); assert.equal(room.round, 4); assert.equal(room.third.size, 0);
});

test('turnaj od osmifinále a od čtvrtfinále: postupují vítězové, bez zápasu o 3. místo se o něj dělí', () => {
  for (const size of [16, 8]) {
    const { room, all } = open('cup', size, { size });
    assert.equal(all[0].state.players.length, size);
    room.handle(all[0], { type: 'start' });
    let players = all.map((_, i) => i); let losers;
    for (let round = size; round > 1; round /= 2) {
      assert.equal(room.round, round); assert.equal(room.matches.length, round / 2);
      assert.deepEqual(room.matches.flatMap((m) => m.seats).sort((x, y) => x - y), [...players].sort((x, y) => x - y));
      const matches = [...room.matches]; const winners = matches.map((m) => m.seats[1]);
      losers = round > 2 ? matches.map((m) => m.seats[0]) : losers;
      matches.forEach((m, i) => playOut(room, m, winners[i]));
      players = winners;
      if (round > 4) assert.equal(all[losers[0]].state.cup.third, null);
      if (round > 2) { assert.ok(!all[losers.find((x) => x !== 0)].state.cup.canAdvance); room.handle(all[winners[0]], { type: 'advance' }); }
    }
    assert.deepEqual(all[3].state.cup.podium.map((x) => x.length), [1, 1, 2]);
    assert.deepEqual(all[3].state.cup.podium[2], losers.map((i) => `H${i + 1}`)); assert.ok(all[3].state.cup.canAgain);
    room.destroy();
  }
  assert.equal(Room.create({ mode: 'cup', size: 5 }).players.length, 4); assert.equal(Room.create({ mode: 'duel', size: 16 }).players.length, 2);
});

test('turnaj: nepřítomný hráč prohraje kontumačně, jen když opravdu chybí', () => {
  const { room, all } = open('cup', 4);
  room.handle(all[0], { type: 'start' });
  const [m1, m2] = room.matches; const [a, b] = m1.seats;
  room.handle(all[a], { type: 'claim' }); assert.notEqual(m1.game.phase, 'over');
  room.leave(all[b], true);
  assert.ok(all[a].state.cup.canClaim); assert.ok(!all[m2.seats[0]].state.cup.canClaim);
  room.handle(all[a], { type: 'claim' });
  assert.equal(room.winnerSlot(m1), a);
});

test('dříve viděné otázky přijdou na řadu až po nových a v jedné místnosti se neopakují', () => {
  const g = new Game(() => 0); g.configure({ difficulty: 'lehka' });
  const first = g.drawOpen(); const h = new Game(() => 0, { seen: new Set([first.id]) }); h.configure({ difficulty: 'lehka' });
  assert.notEqual(h.drawOpen().id, first.id);
});

test('dětská hra: jen dětské otázky, čas 60 s nebo bez limitu, obtížnost se nemění', () => {
  const { room, all: [a] } = open('solo', 1, { kids: true, settings: { time: 30, difficulty: 'tezka' } });
  assert.deepEqual(a.state.settings, { difficulty: 'lehka', time: 0 }); assert.equal(a.state.kids, true);
  room.handle(a, { type: 'settings', time: 60, difficulty: 'tezka' });
  assert.deepEqual(a.state.settings, { difficulty: 'lehka', time: 60 });
  const { game } = room.matches[0];
  for (let i = 0; i < 300; i++) { const q = game.drawOpen(); assert.ok(q.kids && q.level === 1); }
  room.handle(a, { type: 'pick', cell: 0 });
  room.handle(a, { type: 'answer', question: game.current.question.id, value: null });
  room.handle(a, { type: 'next' }); room.handle(a, { type: 'pick', cell: 0 });
  assert.ok(game.current.yesno && game.current.question.kids);
  room.handle(a, { type: 'answer', question: game.current.question.id, value: null });
});

test('odpočet začne, až všechna předčítající zařízení dočtou', () => {
  const { room, all: [a, b] } = open('duel', 2, {});
  const match = room.matches[0];
  room.handle(a, { type: 'start' });
  room.handle(b, { type: 'reading', on: true });
  const pick = () => { const who = [a, b][match.game.turn]; room.handle(who, { type: 'pick', cell: match.game.board.indexOf(null) }); return who; };
  const key = () => `${match.game.current.question.id}/${match.game.phase}`;
  const who = pick();
  assert.equal(a.state.remaining, null);
  room.handle(b, { type: 'ready', key: 'jiná/answer' }); assert.equal(a.state.remaining, null);
  room.handle(b, { type: 'ready', key: key() }); assert.ok(a.state.remaining > 40_000);
  room.handle(who, { type: 'answer', question: match.game.current.question.id, value: 'omyl' });
  assert.equal(a.state.phase, 'steal'); assert.equal(a.state.remaining, null);
  room.handle(b, { type: 'reading', on: false }); assert.ok(a.state.remaining > 40_000); // vypnuté čtení nezdržuje
  room.stop();
});

test('místnost v cizím jazyce: otázky, jména i odpovědi v něm, neznámý jazyk je čeština', () => {
  for (const [lang, me, yesno] of [['no', 'Jeg', /^(JA|NEI)$/], ['en', 'Me', /^(YES|NO)$/], ['pl', 'Ja', /^(TAK|NIE)$/], ['sk', 'Ja', /^(ÁNO|NIE)$/]]) {
    const { room, all: [a] } = open('solo', 1, { lang, kids: true });
    const { game } = room.matches[0];
    assert.equal(a.state.lang, lang); assert.equal(a.state.players[0].name, me);
    room.handle(a, { type: 'pick', cell: 0 });
    assert.equal(game.current.question.lang, lang); assert.equal(a.state.question.voice, false);
    room.handle(a, { type: 'answer', question: game.current.question.id, value: null });
    room.handle(a, { type: 'next' });
    room.handle(a, { type: 'pick', cell: 0 });
    assert.equal(game.current.question.lang, lang);
    room.handle(a, { type: 'answer', question: game.current.question.id, value: right(game) });
    assert.match(a.state.question.answer, yesno);
    room.destroy();
  }
  const local = Room.create({ mode: 'local', lang: 'no' }); assert.equal(local.players[1].name, 'Spiller 2'); local.destroy();
  for (const lang of ['de', '__proto__', undefined]) { const r = Room.create({ lang }); assert.equal(r.lang, 'cs'); r.destroy(); }
});
