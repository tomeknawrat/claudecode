// Porovnávání psaných odpovědí: nevadí diakritika, velikost písmen ani drobný překlep.
import { QUESTIONS } from './questions.js';

export function normalize(text) {
  return String(text).toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').normalize('NFD').replace(/\p{M}/gu, '').replace(/aa/g, 'a')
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

// Norsky do 99: „sekstiseks“, sedm a dvacet mají dvě podoby.
const NO_ONES = ['null', 'en', 'to', 'tre', 'fire', 'fem', 'seks', 'sju', 'atte', 'ni', 'ti', 'elleve', 'tolv', 'tretten', 'fjorten', 'femten', 'seksten', 'sytten', 'atten', 'nitten'];
const NO_TENS = { 20: 'tjue', 30: 'tretti', 40: 'forti', 50: 'femti', 60: 'seksti', 70: 'sytti', 80: 'atti', 90: 'nitti' };
const NO_DIGITS = { ...NO_ONES.map((w) => [w]), 1: ['en', 'ett', 'ei', 'forste'], 2: ['to', 'andre'], 3: ['tre', 'tredje'], 7: ['sju', 'syv'], 100: ['hundre', 'ett hundre', 'et hundre'], 1000: ['tusen', 'ett tusen', 'et tusen'] };
for (const [n, w] of Object.entries(NO_TENS)) for (let i = 0; i < 10; i++) NO_DIGITS[+n + i] = i ? NO_DIGITS[i].map((o) => w + o) : [w];
const NO_TIMES = Object.fromEntries(Object.entries(NO_DIGITS).map(([n, words]) => [n, words.map((w) => `${w} ganger`)]));
NO_TIMES[1] = ['en gang'];
const NO_NUMBERS = [...Object.values(NO_DIGITS).flat(), 'tyve', 'fjerde', 'femte', 'sjette', 'sjuende', 'syvende', 'attende', 'niende', 'tiende'];

// Překlep nesmí z jedné správné odpovědi udělat jinou (Jákob × Jakub, Anna × Hana, šestnáct × sedmnáct).
const WORDS = {
  cs: { times: /^(\d+) ?(krat|x)?$/, digits: CS_DIGITS, multiples: CS_TIMES, known: new Set(CS_NUMBERS) },
  no: { times: /^(\d+) ?(ganger|gang|x)?$/, digits: NO_DIGITS, multiples: NO_TIMES, known: new Set(NO_NUMBERS) },
};
for (const [lang, { known }] of Object.entries(WORDS)) for (const q of QUESTIONS[lang].OPEN) for (const a of q.accept) known.add(normalize(a));

function spelled(given, { times, digits, multiples }) {
  const [, n, multiple] = times.exec(given) ?? [];
  return n === undefined ? [] : [(multiple ? multiples : digits)[n] ?? []].flat();
}

const sorted = (s) => s.split(' ').sort().join(' ');

export function isCorrect(question, text) {
  const words = WORDS[question.lang ?? 'cs'];
  const KNOWN = words.known;
  const given = normalize(text);
  if (!given) return false;
  const accepted = question.accept.map(normalize);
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

// Velikost písmen zůstává jako v odpovědi: Kázání na hoře → K, n, h.
export function initials(answer, lang = 'cs') {
  return answer.split(/[\s\-.]+/).filter(Boolean)
    .map((w) => (lang === 'cs' && /^ch/i.test(w) ? w.slice(0, 2) : w[0]));
}
