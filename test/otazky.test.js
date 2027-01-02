import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTIONS, VOICED, ANSWERS_VOICED, answerVoice, spokenAnswer, hash } from '../server/questions.js';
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
      const bare = (a) => (lang === 'en' ? normalize(a).replace(/^(an?|the) | ?s$/g, '') : normalize(a)); // člen ani množné číslo odpověď nemění
      const ok = new Set(q.accept.map(bare));
      for (const other of OPEN) {
        const given = bare(other.answer);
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
  assert.deepEqual(initials('Ebed-melek'), ['E', '-M']);
  assert.deepEqual(initials('Kázání na hoře'), ['K', 'n', 'H']);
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
  const known = new Set([...OPEN, ...YESNO].map(spokenAnswer).filter(Boolean).map(hash));
  for (const id of ANSWERS_VOICED) assert.ok(known.has(id), `odpovedi/${id}.mp3 nemá otázku`);
  for (const q of YESNO) assert.equal(Boolean(answerVoice(q)), Boolean(q.note), `vysvětlení bez nahrávky: ${q.text}`);
});

test('všechny jazykové verze mají stejné otázky a zdroje ve svém jazyce', () => {
  const shape = ({ OPEN, YESNO }) => [...OPEN.map((q) => `${q.topic} ${q.level} ${Boolean(q.kids)}`), ...YESNO.map((q) => `${q.yes} ${Boolean(q.kids)}`)];
  const foreign = { en: /[ěščřžýíůťďňąęłśźżćńåæø]/i, no: /[ěščřžýíůťďň]/i, pl: /[ěščřžýíáúůťďňôľĺ]/i, sk: /[ěřůąęłśźżćń]/i };
  const wol = { en: 'r1/lp-e', no: 'r3/lp-n', pl: 'r12/lp-p', sk: 'r38/lp-v' };
  for (const [lang, set] of Object.entries(QUESTIONS)) {
    if (lang === 'cs') continue;
    assert.deepEqual(shape(set), shape(QUESTIONS.cs), lang);
    for (const q of [...set.OPEN, ...set.YESNO]) {
      assert.ok(!foreign[lang].test(q.text + (q.answer ?? '') + (q.note ?? '') + (q.accept ?? '') + q.sources.map((x) => x.label)), `${lang}: ${q.text} ${q.answer}`);
      for (const x of q.sources) assert.match(x.url, new RegExp(`^https://(wol\\.jw\\.org/${lang}/wol/[bd]/${wol[lang]}/|www\\.jw\\.org/${lang}/)`));
    }
  }
});

test('anglické, polské a slovenské odpovědi: čísla, členy a diakritika', () => {
  const ok = (lang, list) => { for (const [a, g, right = true] of list) assert.equal(isCorrect({ lang, accept: [a] }, g), right, `${lang} ${a} ${g}`); };
  ok('en', [['Jordan', 'the Jordan'], ['The ark', 'ark'], ['Forty', '40'], ['Sixty-six', '66'], ['Sixty-six', 'sixty six'], ['Three times', '3x'], ['Three times', 'two times', false], ['Forty', 'fifty', false]]);
  ok('pl', [['Łukasz', 'lukasz'], ['Czterdzieści', '40'], ['Sześćdziesiąt sześć', '66'], ['Trzy razy', '3 razy'], ['Dwa', 'trzy', false]]);
  ok('sk', [['Štyridsať', '40'], ['Šesťdesiatšesť', '66'], ['Trikrát', '3x'], ['Jób', 'job'], ['Dva', 'tri', false]]);
  assert.deepEqual(initials('Chlieb', 'sk'), ['Ch']); assert.deepEqual(initials('Chleb', 'pl'), ['C']);
});

test('norské odpovědi: æ, ø, å, překlepy a čísla', () => {
  const q = (answer) => ({ lang: 'no', accept: [answer] });
  for (const [a, g] of [['Brød', 'brod'], ['Blåse', 'blase'], ['Blåse', 'blaase'], ['Ærlighet', 'aerlighet'], ['Førti', '40'], ['Sekstiseks', '66'], ['Sju', '7'], ['Syv', '7'], ['Tre ganger', '3 ganger'], ['Tre ganger', '3x'], ['Tusen', '1000'], ['Menighetstjener', 'menighetstjenar']]) assert.ok(isCorrect(q(a), g), `${a} ${g}`);
  for (const [a, g] of [['Seksten', 'sytten'], ['Tre ganger', 'to ganger'], ['Førti', '50'], ['Førti', 'femti']]) assert.equal(isCorrect(q(a), g), false, `${a} ${g}`);
  assert.ok(isCorrect(norsk('Moses'), 'mosés'));
  assert.deepEqual(initials('Christian', 'no'), ['C']); assert.deepEqual(initials('Og', 'no'), ['O']);
  assert.deepEqual(initials('Jw.org'), ['J', '.O']); assert.deepEqual(initials('St. Petersburg', 'en'), ['S', 'P']); assert.deepEqual(initials('Slovo – dar'), ['S', '–D']);
  assert.deepEqual(initials('Rudé moře'), ['R', 'M']); assert.deepEqual(initials('Ve vlaku'), ['v', 'V']); assert.deepEqual(initials('Ark of the covenant', 'en'), ['A', 'o', 't', 'C']); assert.deepEqual(initials('The Watchtower', 'en'), ['T', 'W']);
});

test('předložka a pád: „do Ninive“, „v Betlémě“', () => {
  const ok = (lang, list) => { for (const [a, g, right = true] of list) assert.equal(isCorrect({ lang, accept: [a] }, g), right, `${lang} ${a} ${g}`); };
  ok('cs', [['Ninive', 'do Ninive'], ['Betlém', 'v Betlémě'], ['Nazaret', 'v Nazaretu'], ['Jordán', 'v Jordánu'], ['Jericho', 'z Jericha'], ['Damašek', 'do Damašku'], ['Kána', 'v Káně'], ['Antiochie', 'v Antiochii'], ['Ur', 'z Uru'], ['Silas', 'se Silasem'],
    ['Ohnivá pec', 'do ohnivé pece'], ['Olivová hora', 'z Olivové hory'], ['Ada', 'do Adamu', false], ['Noe', 'do Noemu', false], ['Betlém', 'v Betelu', false], ['Gaza', 'v Gatu', false], ['Nazaret', 'v', false], ['Tři', 've čtyřech', false]]);
  ok('sk', [['Ninive', 'do Ninive'], ['Nazaret', 'v Nazarete'], ['Egypt', 'do Egypta'], ['Egypt', 'do Edomu', false]]);
  ok('pl', [['Niniwa', 'do Niniwy'], ['Nazaret', 'w Nazarecie', false], ['Egipt', 'do Egiptu']]);
  ok('en', [['Nineveh', 'to Nineveh'], ['Jordan', 'in the Jordan'], ['Nazareth', 'in Bethlehem', false]]);
  ok('no', [['Ninive', 'til Ninive'], ['Betlehem', 'i Betlehem'], ['Betlehem', 'i Nasaret', false]]);
});

test('česká odpověď není prozrazená v zadání', () => {
  for (const q of OPEN) {
    const text = ` ${normalize(q.text)} `;
    for (const a of q.accept.map(normalize)) assert.ok(a.length <= 3 || /^bodec/.test(a) || !text.includes(` ${a} `), `${q.text}: ${a}`);
  }
});

test('otázka nenapovídá kusem odpovědi: nekončí třemi tečkami', () => {
  for (const { OPEN } of Object.values(QUESTIONS)) assert.deepEqual(OPEN.filter((q) => /…|\.{3}/.test(q.text)).map((q) => q.text), []);
});

test('letopočet: iniciály i odpověď slovy', () => {
  const spoken = { cs: [['1976', 'TDSŠ', 'tisíc devět set sedmdesát šest'], ['1914', 'TDČ', 'devatenáct set čtrnáct'], ['2005', 'DTP', 'dva tisíce pět']], sk: [['1931', 'TDTJ', 'tisíc deväťsto tridsať jeden']],
    pl: [['1976', 'TDSS', 'tysiąc dziewięćset siedemdziesiąt sześć']], en: [['1976', 'NSS', 'nineteen seventy-six'], ['1920’s', 'NT', 'nineteen twenties'], ['2009', 'TTN', 'two thousand nine']], no: [['1976', 'NS', 'nitten syttiseks'], ['2013', 'TToT', 'to tusen og tretten']] };
  for (const [lang, rows] of Object.entries(spoken)) for (const [answer, letters, words] of rows) {
    assert.equal(initials(answer, lang).join(''), letters);
    const q = { lang, answer, accept: [answer] };
    assert.ok(isCorrect(q, words), words); assert.ok(isCorrect(q, answer)); assert.ok(!isCorrect(q, '1901')); assert.ok(!isCorrect(q, `${words}x`));
  }
  for (const [lang, { OPEN }] of Object.entries(QUESTIONS)) for (const q of OPEN) assert.ok(!initials(q.answer, lang).some((x) => /\d/.test(x)), q.answer);
});
