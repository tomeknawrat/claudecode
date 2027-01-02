import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTIONS, VOICED, ANSWERS_VOICED, hash } from '../server/questions.js';
import { isCorrect, initials, normalize } from '../server/answers.js';

const { OPEN, YESNO } = QUESTIONS.cs;
const norsk = (answer) => QUESTIONS.no.OPEN.find((q) => q.answer === answer);
const find = (answer) => OPEN.find((q) => q.answer === answer);

for (const [lang, { OPEN, YESNO, TOPICS }] of Object.entries(QUESTIONS)) {
  test(`${lang}: je aspoň 500 otázek a žádná se neopakuje`, () => {
    assert.ok(OPEN.length >= 500, `jen ${OPEN.length}`);
    assert.ok(YESNO.length >= 100);
    const all = [...OPEN, ...YESNO];
    assert.equal(new Set(all.map((q) => normalize(q.text))).size, all.length);
    assert.equal(new Set(all.map((q) => q.id)).size, all.length);
  });

  test(`${lang}: každé téma má otázky všech obtížností`, () => {
    for (const t of TOPICS) for (const level of [1, 2, 3]) assert.ok(OPEN.some((q) => q.topic === t.id && q.level === level), `${t.name} ${level}`);
  });

  test(`${lang}: správná odpověď i varianty se uznají`, () => {
    for (const q of OPEN) for (const a of q.accept) assert.ok(isCorrect(q, a.toUpperCase()), `${q.text}: ${a}`);
  });

  test(`${lang}: odpověď na jednu otázku se neuzná u otázky s jinou odpovědí`, () => {
    for (const q of OPEN) {
      const ok = new Set(q.accept.map(normalize));
      for (const other of OPEN) {
        const given = normalize(other.answer);
        if (ok.has(given) || ok.has(given.split(' ').sort().join(' ')) || [...ok].some((a) => a.split(' ').sort().join(' ') === given.split(' ').sort().join(' '))) continue;
        assert.ok(!isCorrect(q, other.answer), `${q.text} (${q.answer}) uznalo ${other.answer}`);
      }
    }
  });
}

test('toleruje diakritiku a překlepy, ne jiné jméno', () => {
  assert.ok(isCorrect(find('Nebukadnecar'), 'nebukadnecr'));
  assert.ok(isCorrect(find('Mojžíš'), 'mojzis'));
  assert.ok(isCorrect(find('Velekněz'), 'veleknez'));
  assert.ok(isCorrect(find('Sto čtyřicet čtyři tisíc'), '144 000'));
  assert.ok(!isCorrect(find('Elijáš'), 'Eliša'));
  assert.ok(!isCorrect(find('Jákob'), 'Jakubov syn'));
  assert.ok(!isCorrect(find('Saul'), 'Šavle'));
  assert.ok(!isCorrect(find('Dvanáct'), 'dvacet'));
  assert.ok(!isCorrect(find('Dvanáct'), '13'));
  assert.ok(!isCorrect(find('Patnáct'), 'šestnáct'));
  assert.ok(!isCorrect(find('Set'), ''));
});

test('iniciály', () => {
  assert.deepEqual(initials('Chilkijáš'), ['Ch']);
  assert.deepEqual(initials('Jan Křtitel'), ['J', 'K']);
  assert.deepEqual(initials('Ebed-melek'), ['E', 'm']);
  assert.deepEqual(initials('Kázání na hoře'), ['K', 'n', 'h']);
});

test('nahrávky patří k existujícím otázkám', () => {
  const ids = new Set([...OPEN, ...YESNO].map((q) => q.id));
  for (const id of VOICED) assert.ok(ids.has(id), `hlas/${id}.mp3 nemá otázku`);
});

test('číslo napsané číslicí', () => {
  const q = (answer) => ({ accept: [answer] });
  for (const [a, g] of [['Tři', '3'], ['Třikrát', '3krát'], ['Třikrát', '3 x'], ['Tisíc', '1000'], ['Dvě', '2']]) assert.ok(isCorrect(q(a), g), `${a} ${g}`);
  assert.equal(isCorrect(q('Tři'), '4'), false); assert.equal(isCorrect(q('Třikrát'), '3'), false);
});

test('každá namluvená odpověď patří k nějaké otázce', () => {
  const known = new Set(OPEN.map((q) => hash(q.answer)));
  for (const id of ANSWERS_VOICED) assert.ok(known.has(id), `odpovedi/${id}.mp3 nemá otázku`);
});

test('obě jazykové verze mají stejné otázky', () => {
  const shape = ({ OPEN, YESNO }) => [...OPEN.map((q) => `${q.topic} ${q.level} ${Boolean(q.kids)}`), ...YESNO.map((q) => `${q.yes} ${Boolean(q.kids)}`)];
  assert.deepEqual(shape(QUESTIONS.no), shape(QUESTIONS.cs));
  for (const q of [...QUESTIONS.no.OPEN, ...QUESTIONS.no.YESNO]) {
    assert.ok(!/[ěščřžýíůťďň]/i.test(q.text + (q.answer ?? '') + (q.note ?? '') + (q.accept ?? '') + q.sources.map((x) => x.label)), q.text);
    for (const x of q.sources) assert.match(x.url, /^https:\/\/(wol\.jw\.org\/no\/wol\/[bd]\/r3\/lp-n\/|www\.jw\.org\/no\/)/);
  }
});

test('norské odpovědi: æ, ø, å, překlepy a čísla', () => {
  const q = (answer) => ({ lang: 'no', accept: [answer] });
  for (const [a, g] of [['Brød', 'brod'], ['Blåse', 'blase'], ['Blåse', 'blaase'], ['Ærlighet', 'aerlighet'], ['Førti', '40'], ['Sekstiseks', '66'], ['Sju', '7'], ['Syv', '7'], ['Tre ganger', '3 ganger'], ['Tre ganger', '3x'], ['Tusen', '1000'], ['Menighetstjener', 'menighetstjenar']]) assert.ok(isCorrect(q(a), g), `${a} ${g}`);
  for (const [a, g] of [['Seksten', 'sytten'], ['Tre ganger', 'to ganger'], ['Førti', '50'], ['Førti', 'femti']]) assert.equal(isCorrect(q(a), g), false, `${a} ${g}`);
  assert.ok(isCorrect(norsk('Moses'), 'mosés'));
  assert.deepEqual(initials('Christian', 'no'), ['C']);
});
