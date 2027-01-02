// Načte otázky z textových souborů ve složce otazky/.
//
// Otevřené otázky:  obtížnost|otázka|odpověď|zdroj|další uznávané odpovědi;oddělené;středníkem
// ANO/NE (ano-ne.txt): A nebo N|otázka|zdroj|upřesnění
//
// Zdroj: kniha:kapitola:verš (např. 1:3:20), d:číslo dokumentu na wol.jw.org,
//        f:název stránky v Častých otázkách na jw.org, u:cesta na jw.org
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../otazky/', import.meta.url);

export const TOPICS = [
  { id: 'pocatky', file: '1-pocatky.txt', name: 'Počátky a patriarchové' },
  { id: 'mojzis', file: '2-mojzis.txt', name: 'Mojžíš a Zaslíbená země' },
  { id: 'kralove', file: '3-kralove.txt', name: 'Králové a království' },
  { id: 'proroci', file: '4-proroci.txt', name: 'Proroci a vyhnanství' },
  { id: 'jezis', file: '5-jezis.txt', name: 'Ježíšův život' },
  { id: 'krestane', file: '6-krestane.txt', name: 'První křesťané' },
  { id: 'svet', file: '7-svet.txt', name: 'Biblický svět a pojmy' },
  { id: 'svedkove', file: '8-svedkove.txt', name: 'Svědkové Jehovovi' },
];

const BOOKS = ['1. Mojžíšova', '2. Mojžíšova', '3. Mojžíšova', '4. Mojžíšova', '5. Mojžíšova', 'Jozue', 'Soudci', 'Rut',
  '1. Samuelova', '2. Samuelova', '1. Královská', '2. Královská', '1. Paralipomenon', '2. Paralipomenon', 'Ezra', 'Nehemjáš',
  'Ester', 'Job', 'Žalm', 'Přísloví', 'Kazatel', 'Šalomounova píseň', 'Izajáš', 'Jeremjáš', 'Nářky', 'Ezekiel', 'Daniel',
  'Ozeáš', 'Joel', 'Amos', 'Obadjáš', 'Jonáš', 'Micheáš', 'Nahum', 'Habakuk', 'Sefanjáš', 'Ageus', 'Zecharjáš', 'Malachiáš',
  'Matouš', 'Marek', 'Lukáš', 'Jan', 'Skutky', 'Římanům', '1. Korinťanům', '2. Korinťanům', 'Galaťanům', 'Efezanům',
  'Filipanům', 'Kolosanům', '1. Tesaloničanům', '2. Tesaloničanům', '1. Timoteovi', '2. Timoteovi', 'Titovi', 'Filemonovi',
  'Hebrejcům', 'Jakub', '1. Petra', '2. Petra', '1. Jana', '2. Jana', '3. Jana', 'Juda', 'Zjevení'];

const DOCS = {
  1101993004: 'Hlasatelé Božího Království',
  1101993005: 'Hlasatelé Božího Království',
  1101993012: 'Hlasatelé Božího Království',
  1101993015: 'Hlasatelé Božího Království',
  1101993019: 'Hlasatelé Božího Království',
  1101993025: 'Hlasatelé Božího Království',
  1101993028: 'Hlasatelé Božího Království',
  1101993029: 'Hlasatelé Božího Království',
  1101993030: 'Hlasatelé Božího Království',
  1101993032: 'Hlasatelé Božího Království',
  1102012148: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012152: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012153: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012155: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012158: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012159: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012161: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012163: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012164: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012166: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012167: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012168: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012169: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102014245: 'Boží království panuje!',
  1102014247: 'Boží království panuje!',
  1102014248: 'Boží království panuje!',
  1102014254: 'Boží království panuje!',
  1102014256: 'Boží království panuje!',
  1102014258: 'Boží království panuje!',
  1102014262: 'Boží království panuje!',
  1102014938: 'Organizovaně sloužíme Jehovovi',
  1102014952: 'Organizovaně sloužíme Jehovovi',
  1001061171: 'Přehled biblických knih', 1001061175: 'Slovníček biblických pojmů', 1001061203: 'Bible, příloha A3',
  1001061204: 'Bible, příloha A4', 1001061226: 'Bible, příloha B6', 1001061229: 'Bible, příloha B9',
  1001061236: 'Bible, příloha B14', 1001061237: 'Bible, příloha B15',
  1101993006: 'Hlasatelé Božího Království',
  1101993007: 'Hlasatelé Božího Království',
  1101993008: 'Hlasatelé Božího Království',
  1101993009: 'Hlasatelé Božího Království',
  1101993010: 'Hlasatelé Božího Království',
  1101993016: 'Hlasatelé Božího Království',
  1101993018: 'Hlasatelé Božího Království',
  1101993020: 'Hlasatelé Božího Království',
  1101993021: 'Hlasatelé Božího Království',
  1101993023: 'Hlasatelé Božího Království',
  1101993024: 'Hlasatelé Božího Království',
  1101993031: 'Hlasatelé Božího Království',
  1101993035: 'Hlasatelé Božího Království',
  1101993036: 'Hlasatelé Božího Království',
  1102012143: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012151: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012154: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012157: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012160: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012162: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102012165: 'Kdo dnes jedná podle Jehovovy vůle?',
  1102014241: 'Boží království panuje!',
  1102014243: 'Boží království panuje!',
  1102014244: 'Boží království panuje!',
  1102014246: 'Boží království panuje!',
  1102014249: 'Boží království panuje!',
  1102014250: 'Boží království panuje!',
  1102014251: 'Boží království panuje!',
  1102014252: 'Boží království panuje!',
  1102014253: 'Boží království panuje!',
  1102014255: 'Boží království panuje!',
  1102014935: 'Organizovaně sloužíme Jehovovi',
  1102014937: 'Organizovaně sloužíme Jehovovi',
  1102014939: 'Organizovaně sloužíme Jehovovi',
  1102014948: 'Organizovaně sloužíme Jehovovi',
};

// Stálé ID podle textu otázky, aby si prohlížeče pamatovaly viděné otázky i po úpravě souborů.
function hash(text) {
  let h = 0x811c9dc5;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

export function parseSource(ref) {
  if (ref.startsWith('d:')) {
    const id = ref.slice(2);
    if (!DOCS[id]) throw new Error(`Neznámý dokument: ${ref}`);
    return [{ label: DOCS[id], url: `https://wol.jw.org/cs/wol/d/r29/lp-b/${id}` }];
  }
  if (ref.startsWith('f:')) {
    return [{ label: 'jw.org – Časté otázky', url: `https://www.jw.org/cs/svedkove-jehovovi/caste-otazky/${ref.slice(2)}/` }];
  }
  if (ref.startsWith('u:')) return [{ label: 'jw.org', url: `https://www.jw.org${ref.slice(2)}` }];
  return ref.split(';').map((part) => {
    const m = /^(\d+):(\d+):(\d+)(?:-(\d+))?$/.exec(part);
    if (!m || !BOOKS[m[1] - 1]) throw new Error(`Neplatný odkaz: ${ref}`);
    const [, b, c, v, to] = m;
    const range = to ? `${v}–${to}` : v;
    return { label: `${BOOKS[b - 1]} ${c}:${range}`, url: `https://wol.jw.org/cs/wol/b/r29/lp-b/nwt/${b}/${c}#study=discover&v=${b}:${c}:${v}` };
  });
}

const lines = (file) => readFileSync(new URL(file, DIR), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

export const OPEN = TOPICS.flatMap((topic) => lines(topic.file).map((line) => {
  const [level, text, answer, ref, alts = ''] = line.split('|');
  if (!/^[123]$/.test(level) || !text || !answer || !ref) throw new Error(`${topic.file}: chybný řádek „${line}“`);
  return {
    id: hash(text), topic: topic.id, topicName: topic.name, level: Number(level), text, answer,
    accept: [answer, ...alts.split(';').map((a) => a.trim()).filter(Boolean)], sources: parseSource(ref),
  };
}));

export const YESNO = lines('ano-ne.txt').map((line) => {
  const [value, text, ref, note = ''] = line.split('|');
  if (!/^[AN]$/.test(value) || !text || !ref) throw new Error(`ano-ne.txt: chybný řádek „${line}“`);
  return { id: hash(text), text, yes: value === 'A', note, sources: parseSource(ref) };
});

// Dětská hra: výběr z lehkých otázek.
const byText = new Map([...OPEN, ...YESNO].map((q) => [q.text, q]));
for (const text of lines('deti.txt')) {
  if (!byText.has(text)) throw new Error(`deti.txt: neznámá otázka „${text}“`);
  byText.get(text).kids = true;
}
export const KIDS_OPEN = OPEN.filter((q) => q.kids);
export const KIDS_YESNO = YESNO.filter((q) => q.kids);

// Namluvené otázky: public/hlas/<id>.mp3. Id závisí na znění, takže přepsaná otázka nahrávku ztratí.
const VOICE_DIR = new URL('../public/hlas/', import.meta.url);
export const VOICED = new Set(readdirSync(VOICE_DIR).filter((f) => f.endsWith('.mp3') && f !== 'ticho.mp3').map((f) => f.slice(0, -4)));

// Namluvené odpovědi: public/odpovedi/<hash odpovědi>.mp3, stejná odpověď má jednu nahrávku.
export const ANSWERS_VOICED = new Set(readdirSync(new URL('../public/odpovedi/', import.meta.url)).map((f) => f.slice(0, -4)));
export const answerVoice = (answer) => { const id = hash(answer); return ANSWERS_VOICED.has(id) ? id : null; };
export { hash };
