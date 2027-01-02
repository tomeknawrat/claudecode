import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, rooms, sweep, MAX_ROOMS } from '../server/room.js';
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
  const table = (c) => c.state.cup.ranking.map((x) => (x.playing ? `${x.place} ?` : `${x.place} ${x.name}`));
  assert.deepEqual(table(all[w1]), [`1 H${w2 + 1}`, `2 H${w1 + 1}`, '3 ?']); assert.ok(!all[w1].state.cup.canAgain);
  room.handle(all[w1], { type: 'again' }); assert.equal(room.round, 2); // o 3. místo se ještě hraje
  playOut(room, room.matches[1], l1);
  assert.deepEqual(table(all[w1]), [w2, w1, l1, l2].map((x, i) => `${i + 1} H${x + 1}`));
  room.handle(all[l1], { type: 'again' });
  assert.equal(room.round, 0); assert.equal(all[2].state.players.length, 4);
  room.handle(all[0], { type: 'start' }); assert.equal(room.round, 4); assert.equal(room.third.size, 0);
});

test('turnaj od osmifinále a od čtvrtfinále: postupují vítězové, pořadí mají všichni', () => {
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
    const { ranking, canAgain } = all[3].state.cup;
    assert.equal(ranking.length, size); assert.equal(new Set(ranking.map((x) => x.name)).size, size); assert.ok(canAgain);
    assert.equal(ranking[0].name, `H${players[0] + 1}`); assert.deepEqual(ranking.slice(2, 4).map((x) => x.name).sort(), losers.map((i) => `H${i + 1}`).sort());
    assert.ok(ranking.every((x, i) => x.place <= i + 1 && x.right <= x.asked)); assert.equal(ranking[4].place, 5);
    room.destroy();
  }
  assert.equal(Room.create({ mode: 'cup', size: 5 }).players.length, 4); assert.equal(Room.create({ mode: 'duel', size: 16 }).players.length, 2);
});

test('turnaj s volnými místy: kdo nemá soupeře, postoupí; opozdilec hraje až příště', () => {
  for (const [size, n, round] of [[16, 13, 16], [16, 9, 16], [8, 5, 8], [4, 3, 4]]) {
    const { room, all } = open('cup', n, { size });
    room.handle(all[0], { type: 'start' });
    assert.equal(room.round, round); assert.equal(room.matches.filter((m) => m.seats.length === 1).length, round - n);
    const late = client(); room.join(late, { name: 'Pozdě' }); assert.equal(late.state.seated, false);
    const lone = room.matches.find((m) => m.seats.length === 1); const me = all[lone.seats[0]];
    assert.equal(me.state.phase, 'over'); assert.equal(me.state.winner, 0); assert.equal(me.state.cup.matches[me.state.cup.match].names.length, 1);
    while (true) {
      const winners = room.matches.map((m) => m.seats[0]);
      [...room.matches].forEach((m, i) => { if (m.game.phase !== 'over') playOut(room, m, winners[i]); });
      if (room.round === 2) break;
      if (n === 3) assert.ok(all.every((c) => c.state.cup.third === null)); // jediný poražený má 3. místo jisté
      room.handle(all[winners[0]], { type: 'advance' });
    }
    assert.equal(all[0].state.cup.ranking.length, n); assert.equal(new Set(all[0].state.cup.ranking.map((x) => x.name)).size, n);
    room.handle(all[0], { type: 'again' }); assert.equal(room.round, 0);
    if (n < size) { assert.ok(late.state.seated); assert.equal(late.state.players[late.state.me].name, 'Pozdě'); }
    room.destroy();
  }
  for (const [size, n] of [[16, 8], [8, 4], [4, 2]]) {
    const { room, all } = open('cup', n, { size }); assert.equal(all[0].state.cup.min, n + 1);
    room.handle(all[0], { type: 'start' }); assert.equal(room.round, 0); room.destroy();
  }
});

test('turnaj: kdo nehraje, přepíná mezi zápasy kdykoli, i během otázky a na dohraný', () => {
  const { room, all } = open('cup', 4); const watcher = client(); room.join(watcher, { watch: true });
  room.handle(all[0], { type: 'start' });
  const look = (who, match) => { room.handle(who, { type: 'look', match }); return who.state.cup.match; };
  const [m1, m2] = room.matches;
  room.handle(all[m2.seats[m2.game.turn]], { type: 'pick', cell: 0 });
  assert.equal(look(watcher, 1), 1); assert.equal(watcher.state.phase, 'answer'); assert.equal(look(watcher, 0), 0);
  assert.equal(look(watcher, 7), 0); assert.equal(look(all[m1.seats[0]], 1), 0); // kdo hraje, zůstává u svého zápasu
  playOut(room, m2, m2.seats[0]);
  assert.equal(look(watcher, 1), 1); assert.equal(watcher.state.phase, 'over'); assert.equal(look(all[m2.seats[1]], 0), 0);
  room.destroy();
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
  assert.deepEqual(a.state.settings, { difficulty: 'lehka', time: 60 }); assert.equal(a.state.kids, true);
  room.handle(a, { type: 'settings', time: 0, difficulty: 'tezka' });
  assert.deepEqual(a.state.settings, { difficulty: 'lehka', time: 0 });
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
  room.handle(b, { type: 'ready', key: key() }); assert.ok(a.state.remaining > 25_000);
  room.handle(who, { type: 'answer', question: match.game.current.question.id, value: 'omyl' });
  assert.equal(a.state.phase, 'steal'); assert.equal(a.state.remaining, null);
  room.handle(b, { type: 'reading', on: false }); assert.ok(a.state.remaining > 25_000); // vypnuté čtení nezdržuje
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

// Duel, ve kterém první hráč odpověděl chybně a druhý neodpověděl.
function missed() {
  const { room, all } = open('duel', 2);
  room.handle(all[0], { type: 'start' });
  const [match] = room.matches;
  const a = room.players[match.game.turn].socket; const b = all.find((c) => c !== a);
  room.handle(a, { type: 'pick', cell: 0 });
  room.handle(a, { type: 'answer', question: match.game.current.question.id, value: 'nesmysl' });
  room.handle(b, { type: 'answer', question: match.game.current.question.id, value: null });
  return { room, match, a, b };
}

test('kdo chyboval, nevezme soupeři možnost odpověď uznat', () => {
  const { room, match, a, b } = missed();
  const me = a.state.me;
  room.handle(a, { type: 'next' });
  assert.equal(a.state.phase, 'result'); assert.equal(a.state.waived, true); assert.equal(b.state.waived, false); assert.equal(b.state.question.canGrant, true);
  room.handle(b, { type: 'grant' });
  assert.equal(b.state.board[0], me); assert.equal(a.state.waived, false);
  room.handle(a, { type: 'next' });
  assert.equal(match.game.phase, 'pick');
});

test('hra pokračuje, když soupeř uznat nechce, odejde nebo nereaguje', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = missed(); one.room.handle(one.a, { type: 'next' }); one.room.handle(one.b, { type: 'next' });
  assert.equal(one.match.game.phase, 'pick');
  const two = missed(); two.room.leave(two.b); two.room.handle(two.a, { type: 'next' });
  assert.equal(two.match.game.phase, 'pick');
  const three = missed(); three.room.handle(three.a, { type: 'next' }); t.mock.timers.tick(10_000);
  assert.equal(three.match.game.phase, 'pick'); assert.equal(three.a.state.phase, 'pick');
});

test('opuštěné místnosti nezaplní server', () => {
  for (const room of rooms.values()) room.destroy();
  const { room: live, all: [host] } = open('duel', 1);
  const played = missed().room; for (const s of played.sockets()) played.leave(s);
  while (rooms.size < MAX_ROOMS) Room.create({});
  const fresh = Room.create({});
  assert.ok(fresh); assert.equal(rooms.size, MAX_ROOMS); assert.ok(rooms.has(live.code)); assert.ok(rooms.has(played.code));
  sweep(Date.now() + 11 * 60_000);
  assert.deepEqual([...rooms.values()], [live, played]);
  sweep(Date.now() + 31 * 60_000);
  assert.deepEqual([...rooms.values()], [live]);
  live.leave(host, false, true);
  assert.equal(rooms.size, 0);
});
