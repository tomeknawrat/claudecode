// Porovnávání psaných odpovědí: nevadí diakritika, velikost písmen ani drobný překlep.
import { QUESTIONS } from './questions.js';

export function normalize(text) {
  return String(text).toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '').replace(/aa/g, 'a')
    .replace(/(\d)[\s.](?=\d{3}\b)/g, '$1').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

const tolerance = (len) => (len <= 4 ? 0 : len <= 8 ? 1 : 2);

// Rozpoznávání řeči píše čísla číslicemi: „3“ i „3krát“ znamená totéž co slovo.
const CS_NUMBERS = ['nula', 'jeden', 'jedna', 'dva', 'dve', 'tri', 'ctyri', 'pet', 'sest', 'sedm', 'osm', 'devet', 'deset', 'jedenact',
  'dvanact', 'trinact', 'ctrnact', 'patnact', 'sestnact', 'sedmnact', 'osmnact', 'devatenact', 'dvacet', 'tricet', 'ctyricet',
  'padesat', 'sedesat', 'sedmdesat', 'osmdesat', 'devadesat', 'sto', 'tisic', 'treti', 'ctvrty', 'paty', 'sesty', 'sedmy', 'osmy',
  'desaty', 'dvanacty', 'trinacty', 'ctrnacty', 'patnacty', 'jednou', 'dvakrat', 'trikrat', 'ctyrikrat', 'petkrat', 'sestkrat',
  'sedmkrat', 'osmkrat', 'desetkrat'];
const CS_DIGITS = { 1: ['jeden', 'jedna', 'jedno'], 2: ['dva', 'dve', 'dvema'], 3: ['tri', 'treti'], 4: ['ctyri', 'ctvrty'], 5: ['pet', 'paty'], 6: ['sest', 'sesty'], 7: ['sedm', 'sedmy'], 8: ['osm', 'osmy'], 9: ['devet'], 10: ['deset'], 12: ['dvanact'], 1000: ['tisic'] };
const CS_TIMES = { 1: 'jednou', 2: 'dvakrat', 3: 'trikrat', 4: 'ctyrikrat', 5: 'petkrat', 7: 'sedmkrat', 10: 'desetkrat' };

// Ostatní jazyky do 99: slova bez diakritiky, desítky a jednotky spojuje `join`, `extra` přidá další tvary.
function numbers(ones, tens, join, extra) {
  const digits = Object.fromEntries(ones.split(' ').map((w, i) => [i, [w]]));
  const forms = (i) => [...(extra[i] ?? []), ...digits[i]];
  tens.split(' ').forEach((w, t) => { for (let i = 0; i < 10; i++) digits[(t + 2) * 10 + i] = i ? [...new Set(forms(i))].map((o) => w + join + o) : [w]; });
  for (const [n, words] of Object.entries(extra)) digits[n] = [...new Set([...(digits[n] ?? []), ...words])];
  return digits;
}
const multiples = (digits, make, extra) => ({ ...Object.fromEntries(Object.entries(digits).map(([n, words]) => [n, words.flatMap(make)])), ...extra });

const NO_DIGITS = numbers('null en to tre fire fem seks sju atte ni ti elleve tolv tretten fjorten femten seksten sytten atten nitten',
  'tjue tretti forti femti seksti sytti atti nitti', '', { 1: ['en', 'ett', 'ei', 'forste'], 2: ['andre'], 3: ['tredje'], 7: ['syv'], 100: ['hundre', 'ett hundre', 'et hundre'], 1000: ['tusen', 'ett tusen', 'et tusen'] });
const EN_DIGITS = numbers('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen',
  'twenty thirty forty fifty sixty seventy eighty ninety', ' ', { 1: ['first'], 2: ['second'], 3: ['third'], 100: ['hundred', 'one hundred'], 1000: ['thousand', 'one thousand'] });
const PL_DIGITS = numbers('zero jeden dwa trzy cztery piec szesc siedem osiem dziewiec dziesiec jedenascie dwanascie trzynascie czternascie pietnascie szesnascie siedemnascie osiemnascie dziewietnascie',
  'dwadziescia trzydziesci czterdziesci piecdziesiat szescdziesiat siedemdziesiat osiemdziesiat dziewiecdziesiat', ' ',
  { 1: ['jedna', 'jedno', 'raz'], 2: ['dwie', 'dwoch', 'dwaj'], 3: ['trzech', 'trzej', 'trzeci'], 4: ['czterech', 'czterej', 'czwarty'], 5: ['pieciu', 'piaty'], 6: ['szesciu', 'szosty'], 7: ['siedmiu', 'siodmy'], 8: ['osmiu', 'osmy'], 9: ['dziewieciu'], 10: ['dziesieciu'], 11: ['jedenastu'], 12: ['dwunastu'], 100: ['sto', 'stu'], 1000: ['tysiac'] });
const SK_DIGITS = numbers('nula jeden dva tri styri pat sest sedem osem devat desat jedenast dvanast trinast strnast patnast sestnast sedemnast osemnast devatnast',
  'dvadsat tridsat styridsat patdesiat sestdesiat sedemdesiat osemdesiat devatdesiat', '',
  { 1: ['jedna', 'jedno', 'raz'], 2: ['dve', 'dvaja', 'dvoch'], 3: ['traja', 'troch', 'treti'], 4: ['styria', 'styroch', 'stvrty'], 5: ['piati', 'piaty'], 6: ['siesty'], 7: ['siedmy'], 8: ['osmy'], 100: ['sto'], 1000: ['tisic'] });

// Překlep nesmí z jedné správné odpovědi udělat jinou (Jákob × Jakub, Anna × Hana, šestnáct × sedmnáct).
const WORDS = {
  cs: { times: /^(\d+) ?(krat|x)?$/, digits: CS_DIGITS, multiples: CS_TIMES, known: CS_NUMBERS },
  no: { times: /^(\d+) ?(ganger|gang|x)?$/, digits: NO_DIGITS, multiples: multiples(NO_DIGITS, (w) => `${w} ganger`, { 1: ['en gang'] }), known: ['tyve', 'fjerde', 'femte', 'sjette', 'sjuende', 'syvende', 'attende', 'niende', 'tiende'] },
  en: { times: /^(\d+) ?(times|time|x)?$/, digits: EN_DIGITS, multiples: multiples(EN_DIGITS, (w) => `${w} times`, { 1: ['once', 'one time'], 2: ['twice', 'two times'] }), known: ['fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'], article: /^(?:the|an?) (?=.)/ },
  pl: { times: /^(\d+) ?(razy|raz|x)?$/, digits: PL_DIGITS, multiples: multiples(PL_DIGITS, (w) => `${w} razy`, { 1: ['raz', 'jeden raz'], 2: ['dwa razy', 'dwukrotnie'], 3: ['trzy razy', 'trzykrotnie'] }), known: [] },
  sk: { times: /^(\d+) ?(krat|razy|raz|x)?$/, digits: SK_DIGITS, multiples: multiples(SK_DIGITS, (w) => [`${w}krat`, `${w} razy`], { 1: ['raz', 'jedenkrat'] }), known: [] },
};
for (const [lang, words] of Object.entries(WORDS)) {
  words.answers = new Set(QUESTIONS[lang].OPEN.map((q) => normalize(q.answer)));
  words.known = new Set([...words.known, ...Object.values(words.digits).flat(), ...QUESTIONS[lang].OPEN.flatMap((q) => q.accept.map(normalize))]);
}

function spelled(given, { times, digits, multiples }) {
  const [, n, multiple] = times.exec(given) ?? [];
  return n === undefined ? [] : [(multiple ? multiples : digits)[n] ?? []].flat();
}

const sorted = (s) => s.split(' ').sort().join(' ');

// „do Ninive“ i „v Betlémě“ je správně: předložka se vynechá a u ohebných jazyků nevadí ani pádová koncovka.
const PREPOSITIONS = {
  cs: /^(?:do|v|ve|z|ze|na|u|od|s|se|k|ke|ku|po|pod|nad|o|proti|pro|za) (?=.)/, sk: /^(?:do|v|vo|z|zo|na|u|od|s|so|k|ku|po|pod|nad|o|proti|pre|za) (?=.)/,
  pl: /^(?:do|w|we|z|ze|na|u|od|k|ku|po|pod|nad|o|przeciw|za) (?=.)/, en: /^(?:in|into|to|from|on|at|of|by|with|near) (?=.)/, no: /^(?:i|til|fra|pa|ved|av|med|hos|mot) (?=.)/,
};
const ENDINGS = { cs: /(?:em|ou|eho|emu|ych|ym|ech|ach|ich|ami|[aeiouy])$/, sk: /(?:om|ou|eho|emu|ych|ym|och|ach|ami|[aeiouy])$/, pl: /(?:em|iem|ie|ego|emu|ych|ym|ach|ami|[aeiouy])$/ };
const longEnough = (w, word) => w === word || w.length >= 3;
// Základ správného slova bez koncové samohlásky; „Damašek“ a „Damašku“ se liší i pohyblivým e.
const bases = (word) => [word, word.replace(/[aeiouy]$/, ''), word.replace(/e(?=[^aeiouy]$)/, '')].filter((w) => longEnough(w, word));
function inflected(accepted, given, ending) {
  if (!ending || /\d/.test(given)) return false;
  const words = given.split(' ').map((w) => [w, w.replace(ending, ''), w.replace(/[aeiouy]$/, '')].filter((x) => longEnough(x, w) || x.length === 2));
  return accepted.some((a) => {
    const base = a.split(' ');
    return base.length === words.length && base.every((w, i) => bases(w).some((x) => words[i].includes(x)));
  });
}

export function isCorrect(question, text) {
  if (matches(question, text)) return true;
  const lang = question.lang ?? 'cs';
  const given = normalize(text);
  const bare = given.replace(PREPOSITIONS[lang], '');
  if (bare === given || WORDS[lang].answers.has(given)) return false;
  return matches(question, bare) || (!WORDS[lang].answers.has(bare) && inflected(question.accept.map(normalize), bare, ENDINGS[lang]));
}

function matches(question, text) {
  const words = WORDS[question.lang ?? 'cs'];
  const KNOWN = words.known;
  const clean = (s) => normalize(s).replace(words.article ?? '', ''); // „the Jordan“ = „Jordan“
  const given = clean(text);
  if (!given) return false;
  const accepted = question.accept.map(clean);
  if (accepted.some((a) => a === given || sorted(a) === sorted(given))) return true;
  if (spelled(given, words).some((w) => accepted.includes(w))) return true;
  if (/\d/.test(given) || KNOWN.has(given)) return false;
  return accepted.some((a) => {
    if (/\d/.test(a)) return false;
    const wordsA = a.split(' ');
    const wordsG = given.split(' ');
    if (wordsA.length === wordsG.length) {
      // U víceslovných odpovědí musí sedět každé slovo zvlášť.
      return wordsA.every((w, i) => w === wordsG[i] || (!KNOWN.has(wordsG[i]) && distance(w, wordsG[i]) <= tolerance(w.length)));
    }
    // Jinak rozdělená slova, např. „Ebedmelek“ místo „Ebed-melek“.
    return distance(a.replaceAll(' ', ''), given.replaceAll(' ', '')) <= (a.length > 8 ? 1 : 0);
  });
}

// Předložky a spojky zůstávají malé: Kázání na hoře → K, n, H. V angličtině i členy, pokud jimi odpověď nezačíná.
const SMALL = Object.fromEntries(Object.entries({
  cs: 'a i k ke ku na nad nade o od ode po pod pode pro před přede přes při s u v ve z za ze do bez mezi aby ale nebo než že',
  en: 'a an the of on in at to for from by with and or but into over under',
  no: 'i på av til fra for med om ved mot under over og eller men som',
  pl: 'a i o u w we z ze za na nad do od po pod dla przed przez przy bez lub albo ale że',
  sk: 'a i k ku na nad nado o od odo po pod pre pred pri s so u v vo z za zo do bez medzi cez aby ale alebo než že',
}).map(([lang, words]) => [lang, new Set(words.split(' '))]));
export function initials(answer, lang = 'cs') {
  // Spojovník, pomlčka nebo tečka mezi slovy zůstává i mezi písmeny: Ebed-melek → E, -M.
  const parts = [...answer.matchAll(/([^\s\-–—./&]+)/g)];
  const words = parts.map(([w]) => w);
  return words.map((w, i) => {
    const gap = i ? answer.slice(parts[i - 1].index + words[i - 1].length, parts[i].index) : '';
    const sign = gap === '. ' ? '' : gap.replace(/\s/g, '');
    const first = ['cs', 'sk'].includes(lang) && /^ch/i.test(w) ? 2 : 1;
    if (words.length > 1 && SMALL[lang].has(w.toLowerCase()) && !(i === 0 && lang === 'en' && /^(?:the|an?)$/i.test(w))) return sign + w[0].toLowerCase();
    return sign + w[0].toUpperCase() + w.slice(1, first).toLowerCase();
  });
}
