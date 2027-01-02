// Načte otázky z textových souborů ve složce otazky/ (česky) a otazky/<jazyk>/ (en, no, pl, sk).
//
// Otevřené otázky:  obtížnost|otázka|odpověď|zdroj|další uznávané odpovědi;oddělené;středníkem
// ANO/NE (ano-ne.txt): A nebo N|otázka|zdroj|upřesnění
//
// Zdroj: kniha:kapitola:verš (např. 1:3:20), d:číslo dokumentu na wol.jw.org,
//        f:název stránky v Častých otázkách na jw.org, u:cesta na jw.org
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../otazky/', import.meta.url);

const FILES = { pocatky: '1-pocatky.txt', mojzis: '2-mojzis.txt', kralove: '3-kralove.txt', proroci: '4-proroci.txt', jezis: '5-jezis.txt', krestane: '6-krestane.txt', svet: '7-svet.txt', svedkove: '8-svedkove.txt' };

const LANGS = {
  cs: {
    dir: '', wol: 'https://wol.jw.org/cs/wol/%/r29/lp-b', faq: 'https://www.jw.org/cs/svedkove-jehovovi/caste-otazky/', faqName: 'Časté otázky',
    topics: ['Počátky a patriarchové', 'Mojžíš a Zaslíbená země', 'Králové a království', 'Proroci a vyhnanství', 'Ježíšův život', 'První křesťané', 'Biblický svět a pojmy', 'Svědkové Jehovovi'],
    books: ['1. Mojžíšova', '2. Mojžíšova', '3. Mojžíšova', '4. Mojžíšova', '5. Mojžíšova', 'Jozue', 'Soudci', 'Rut',
      '1. Samuelova', '2. Samuelova', '1. Královská', '2. Královská', '1. Paralipomenon', '2. Paralipomenon', 'Ezra', 'Nehemjáš',
      'Ester', 'Job', 'Žalm', 'Přísloví', 'Kazatel', 'Šalomounova píseň', 'Izajáš', 'Jeremjáš', 'Nářky', 'Ezekiel', 'Daniel',
      'Ozeáš', 'Joel', 'Amos', 'Obadjáš', 'Jonáš', 'Micheáš', 'Nahum', 'Habakuk', 'Sefanjáš', 'Ageus', 'Zecharjáš', 'Malachiáš',
      'Matouš', 'Marek', 'Lukáš', 'Jan', 'Skutky', 'Římanům', '1. Korinťanům', '2. Korinťanům', 'Galaťanům', 'Efezanům',
      'Filipanům', 'Kolosanům', '1. Tesaloničanům', '2. Tesaloničanům', '1. Timoteovi', '2. Timoteovi', 'Titovi', 'Filemonovi',
      'Hebrejcům', 'Jakub', '1. Petra', '2. Petra', '1. Jana', '2. Jana', '3. Jana', 'Juda', 'Zjevení'],
    docs: { 1101993: 'Hlasatelé Božího Království', 1102012: 'Kdo dnes jedná podle Jehovovy vůle?', 11020142: 'Boží království panuje!', 11020149: 'Organizovaně sloužíme Jehovovi',
      1001061171: 'Přehled biblických knih', 1001061175: 'Slovníček biblických pojmů', 10010612: 'Bible, příloha' },
  },
  en: {
    dir: 'en/', wol: 'https://wol.jw.org/en/wol/%/r1/lp-e', faq: 'https://www.jw.org/en/jehovahs-witnesses/faq/', faqName: 'Frequently Asked Questions',
    topics: ['The Beginning and the Patriarchs', 'Moses and the Promised Land', 'Kings and Kingdoms', 'The Prophets and the Exile', 'The Life of Jesus', 'The First Christians', 'The Bible World and Its Terms', 'Jehovah’s Witnesses'],
    books: ['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth', '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles',
      'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalm', 'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos',
      'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi', 'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians',
      'Galatians', 'Ephesians', 'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', '1 Peter', '2 Peter',
      '1 John', '2 John', '3 John', 'Jude', 'Revelation'],
    docs: { 1101993: 'Jehovah’s Witnesses—Proclaimers of God’s Kingdom', 1102012: 'Who Are Doing Jehovah’s Will Today?', 11020142: 'God’s Kingdom Rules!', 11020149: 'Organized to Do Jehovah’s Will',
      1001061171: 'Table of the Books of the Bible', 1001061175: 'Glossary of Bible Terms', 10010612: 'Bible, Appendix' },
  },
  no: {
    dir: 'no/', wol: 'https://wol.jw.org/no/wol/%/r3/lp-n', faq: 'https://www.jw.org/no/jehovas-vitner/faq/', faqName: 'Ofte stilte spørsmål',
    topics: ['Begynnelsen og patriarkene', 'Moses og det lovte land', 'Konger og kongeriker', 'Profetene og landflyktigheten', 'Jesu liv', 'De første kristne', 'Bibelens verden og begreper', 'Jehovas vitner'],
    books: ['1. Mosebok', '2. Mosebok', '3. Mosebok', '4. Mosebok', '5. Mosebok', 'Josva', 'Dommerne', 'Rut', '1. Samuelsbok', '2. Samuelsbok',
      '1. Kongebok', '2. Kongebok', '1. Krønikebok', '2. Krønikebok', 'Esra', 'Nehemja', 'Ester', 'Job', 'Salme', 'Ordspråkene', 'Forkynneren',
      'Høysangen', 'Jesaja', 'Jeremia', 'Klagesangene', 'Esekiel', 'Daniel', 'Hosea', 'Joel', 'Amos', 'Obadja', 'Jona', 'Mika', 'Nahum', 'Habakkuk',
      'Sefanja', 'Haggai', 'Sakarja', 'Malaki', 'Matteus', 'Markus', 'Lukas', 'Johannes', 'Apostlenes gjerninger', 'Romerne', '1. Korinter', '2. Korinter',
      'Galaterne', 'Efeserne', 'Filipperne', 'Kolosserne', '1. Tessaloniker', '2. Tessaloniker', '1. Timoteus', '2. Timoteus', 'Titus', 'Filemon',
      'Hebreerne', 'Jakob', '1. Peter', '2. Peter', '1. Johannes', '2. Johannes', '3. Johannes', 'Judas', 'Åpenbaringen'],
    docs: { 1101993: 'Jehovas vitner – forkynnere av Guds rike', 1102012: 'Hvem gjør Jehovas vilje i dag?', 11020142: 'Guds rike hersker!', 11020149: 'Organisert for å gjøre Jehovas vilje',
      1001061171: 'Oversikt over Bibelens bøker', 1001061175: 'Ordforklaringer', 10010612: 'Bibelen, tillegg' },
  },
  pl: {
    dir: 'pl/', wol: 'https://wol.jw.org/pl/wol/%/r12/lp-p', faq: 'https://www.jw.org/pl/%C5%9Bwiadkowie-jehowy/faq/', faqName: 'Często zadawane pytania',
    topics: ['Początki i patriarchowie', 'Mojżesz i Ziemia Obiecana', 'Królowie i królestwa', 'Prorocy i wygnanie', 'Życie Jezusa', 'Pierwsi chrześcijanie', 'Świat Biblii i pojęcia', 'Świadkowie Jehowy'],
    books: ['Rodzaju', 'Wyjścia', 'Kapłańska', 'Liczb', 'Powtórzonego Prawa', 'Jozuego', 'Sędziów', 'Rut', '1 Samuela', '2 Samuela', '1 Królów', '2 Królów', '1 Kronik', '2 Kronik',
      'Ezdrasza', 'Nehemiasza', 'Estery', 'Hioba', 'Psalm', 'Przysłów', 'Kaznodziei', 'Pieśń nad Pieśniami', 'Izajasza', 'Jeremiasza', 'Lamentacje', 'Ezechiela', 'Daniela', 'Ozeasza', 'Joela', 'Amosa',
      'Abdiasza', 'Jonasza', 'Micheasza', 'Nahuma', 'Habakuka', 'Sofoniasza', 'Aggeusza', 'Zachariasza', 'Malachiasza', 'Mateusza', 'Marka', 'Łukasza', 'Jana', 'Dzieje', 'Rzymian', '1 Koryntian', '2 Koryntian',
      'Galatów', 'Efezjan', 'Filipian', 'Kolosan', '1 Tesaloniczan', '2 Tesaloniczan', '1 Tymoteusza', '2 Tymoteusza', 'Tytusa', 'Filemona', 'Hebrajczyków', 'Jakuba', '1 Piotra', '2 Piotra',
      '1 Jana', '2 Jana', '3 Jana', 'Judy', 'Objawienie'],
    docs: { 1101993: 'Świadkowie Jehowy — głosiciele Królestwa Bożego', 1102012: 'Kto dzisiaj spełnia wolę Jehowy?', 11020142: 'Królestwo Boże panuje!', 11020149: 'Zorganizowani do spełniania woli Jehowy',
      1001061171: 'Zestawienie ksiąg biblijnych', 1001061175: 'Słowniczek pojęć biblijnych', 10010612: 'Biblia, dodatek' },
  },
  sk: {
    dir: 'sk/', wol: 'https://wol.jw.org/sk/wol/%/r38/lp-v', faq: 'https://www.jw.org/sk/jehovovi-svedkovia/caste-otazky/', faqName: 'Časté otázky',
    topics: ['Počiatky a patriarchovia', 'Mojžiš a Zasľúbená krajina', 'Králi a kráľovstvá', 'Proroci a vyhnanstvo', 'Ježišov život', 'Prví kresťania', 'Biblický svet a pojmy', 'Jehovovi svedkovia'],
    books: ['1. Mojžišova', '2. Mojžišova', '3. Mojžišova', '4. Mojžišova', '5. Mojžišova', 'Jozua', 'Sudcovia', 'Rút', '1. Samuelova', '2. Samuelova', '1. Kráľov', '2. Kráľov', '1. Kroník', '2. Kroník',
      'Ezdráš', 'Nehemiáš', 'Ester', 'Jób', 'Žalm', 'Príslovia', 'Kazateľ', 'Šalamúnova pieseň', 'Izaiáš', 'Jeremiáš', 'Plač Jeremiáša', 'Ezechiel', 'Daniel', 'Ozeáš', 'Joel', 'Amos',
      'Abdiáš', 'Jonáš', 'Micheáš', 'Náhum', 'Habakuk', 'Sofoniáš', 'Aggeus', 'Zachariáš', 'Malachiáš', 'Matúš', 'Marek', 'Lukáš', 'Ján', 'Skutky', 'Rimanom', '1. Korinťanom', '2. Korinťanom',
      'Galaťanom', 'Efezanom', 'Filipanom', 'Kolosanom', '1. Tesaloničanom', '2. Tesaloničanom', '1. Timotejovi', '2. Timotejovi', 'Títovi', 'Filemonovi', 'Hebrejom', 'Jakub', '1. Petra', '2. Petra',
      '1. Jána', '2. Jána', '3. Jána', 'Júda', 'Zjavenie'],
    docs: { 1101993: 'Jehovovi svedkovia — Hlásatelia Božieho Kráľovstva', 1102012: 'Kto dnes koná Jehovovu vôľu?', 11020142: 'Božie Kráľovstvo panuje!', 11020149: 'Organizovaní, aby sme konali Jehovovu vôľu',
      1001061171: 'Tabuľka biblických kníh', 1001061175: 'Slovník pojmov', 10010612: 'Biblia, dodatok' },
  },
};

// Stálé ID podle textu otázky, aby si prohlížeče pamatovaly viděné otázky i po úpravě souborů.
function hash(text) {
  let h = 0x811c9dc5;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

export function parseSource(ref, lang = 'cs') {
  const { wol, faq, faqName, books, docs } = LANGS[lang];
  if (ref.startsWith('d:')) {
    const id = ref.slice(2);
    const key = Object.keys(docs).find((k) => id.startsWith(k));
    if (!/^\d{10}$/.test(id) || !key) throw new Error(`Neznámý dokument: ${ref}`);
    return [{ label: docs[key], url: `${wol.replace('%', 'd')}/${id}` }];
  }
  if (ref.startsWith('f:')) return [{ label: `jw.org – ${faqName}`, url: `${faq}${ref.slice(2)}/` }];
  if (ref.startsWith('u:')) return [{ label: 'jw.org', url: `https://www.jw.org${ref.slice(2)}` }];
  return ref.split(';').map((part) => {
    const m = /^(\d+):(\d+):(\d+)(?:-(\d+))?$/.exec(part);
    if (!m || !books[m[1] - 1]) throw new Error(`Neplatný odkaz: ${ref}`);
    const [, b, c, v, to] = m;
    const range = to ? `${v}–${to}` : v;
    return { label: `${books[b - 1]} ${c}:${range}`, url: `${wol.replace('%', 'b')}/nwt/${b}/${c}#study=discover&v=${b}:${c}:${v}` };
  });
}

function load(lang) {
  const { dir, topics } = LANGS[lang];
  const lines = (file) => readFileSync(new URL(dir + file, DIR), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const TOPICS = Object.entries(FILES).map(([id, file], i) => ({ id, file, name: topics[i] }));

  const OPEN = TOPICS.flatMap((topic) => lines(topic.file).map((line) => {
    const [level, text, answer, ref, alts = ''] = line.split('|');
    if (!/^[123]$/.test(level) || !text || !answer || !ref) throw new Error(`${dir}${topic.file}: chybný řádek „${line}“`);
    return {
      id: hash(text), lang, topic: topic.id, topicName: topic.name, level: Number(level), text, answer,
      accept: [answer, ...alts.split(';').map((a) => a.trim()).filter(Boolean)], sources: parseSource(ref, lang),
    };
  }));

  const YESNO = lines('ano-ne.txt').map((line) => {
    const [value, text, ref, note = ''] = line.split('|');
    if (!/^[AN]$/.test(value) || !text || !ref) throw new Error(`${dir}ano-ne.txt: chybný řádek „${line}“`);
    return { id: hash(text), lang, text, yes: value === 'A', note, sources: parseSource(ref, lang) };
  });

  // Dětská hra: výběr z lehkých otázek.
  const byText = new Map([...OPEN, ...YESNO].map((q) => [q.text, q]));
  for (const text of lines('deti.txt')) {
    if (!byText.has(text)) throw new Error(`${dir}deti.txt: neznámá otázka „${text}“`);
    byText.get(text).kids = true;
  }
  return { TOPICS, OPEN, YESNO, KIDS_OPEN: OPEN.filter((q) => q.kids), KIDS_YESNO: YESNO.filter((q) => q.kids) };
}

export const QUESTIONS = Object.fromEntries(Object.keys(LANGS).map((lang) => [lang, load(lang)]));

// Namluvené otázky (jen česky): public/hlas/<id>.mp3. Id závisí na znění, takže přepsaná otázka nahrávku ztratí.
const VOICE_DIR = new URL('../public/hlas/', import.meta.url);
export const VOICED = new Set(readdirSync(VOICE_DIR).filter((f) => f.endsWith('.mp3') && f !== 'ticho.mp3').map((f) => f.slice(0, -4)));

// Namluvené odpovědi: public/odpovedi/<hash odpovědi>.mp3, stejná odpověď má jednu nahrávku.
export const ANSWERS_VOICED = new Set(readdirSync(new URL('../public/odpovedi/', import.meta.url)).map((f) => f.slice(0, -4)));
// U ano/ne se čte i upřesnění: „Ne. Kain se narodil první.“
export const spokenAnswer = (q) => q.answer ?? `${q.yes ? 'Ano.' : 'Ne.'}${q.note ? ` ${q.note}` : ''}`;
export const answerVoice = (q) => { const id = hash(spokenAnswer(q)); return q.lang === 'cs' && ANSWERS_VOICED.has(id) ? id : null; };
export { hash };
