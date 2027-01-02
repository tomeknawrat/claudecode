// Porovnávání psaných odpovědí: nevadí diakritika, velikost písmen ani drobný překlep.
import { OPEN } from './questions.js';

export function normalize(text) {
  return String(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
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

// Překlep nesmí z jedné správné odpovědi udělat jinou (Jákob × Jakub, Anna × Hana, šestnáct × sedmnáct).
const KNOWN = new Set(OPEN.flatMap((q) => q.accept.map(normalize)));
const NUMBERS = ['nula', 'jeden', 'jedna', 'dva', 'dve', 'tri', 'ctyri', 'pet', 'sest', 'sedm', 'osm', 'devet', 'deset', 'jedenact',
  'dvanact', 'trinact', 'ctrnact', 'patnact', 'sestnact', 'sedmnact', 'osmnact', 'devatenact', 'dvacet', 'tricet', 'ctyricet',
  'padesat', 'sedesat', 'sedmdesat', 'osmdesat', 'devadesat', 'sto', 'tisic', 'treti', 'ctvrty', 'paty', 'sesty', 'sedmy', 'osmy',
  'desaty', 'dvanacty', 'trinacty', 'ctrnacty', 'patnacty', 'jednou', 'dvakrat', 'trikrat', 'ctyrikrat', 'petkrat', 'sestkrat',
  'sedmkrat', 'osmkrat', 'desetkrat'];
for (const n of NUMBERS) KNOWN.add(n);

const sorted = (s) => s.split(' ').sort().join(' ');

export function isCorrect(question, text) {
  const given = normalize(text);
  if (!given) return false;
  const accepted = question.accept.map(normalize);
  if (accepted.some((a) => a === given || sorted(a) === sorted(given))) return true;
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
export function initials(answer) {
  return answer.split(/[\s\-.]+/).filter(Boolean)
    .map((w) => (/^ch/i.test(w) ? w.slice(0, 2) : w[0]));
}
