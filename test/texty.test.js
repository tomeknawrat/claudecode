import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { TEXTS } from '../public/texty.js';
import { QUESTIONS } from '../server/questions.js';

test('texty: všechny jazyky mají stejné klíče a žádný nechybí', () => {
  assert.deepEqual(Object.keys(TEXTS), Object.keys(QUESTIONS));
  const shape = (o) => Object.entries(o).filter(([k]) => k !== 'rules').map(([k, v]) => (v?.constructor === Object ? `${k}{${shape(v)}}` : `${k}:${typeof v}`)).join();
  for (const lang of Object.keys(TEXTS)) { assert.equal(shape(TEXTS[lang]), shape(TEXTS.cs), lang); if (lang !== 'cs') assert.equal(TEXTS[lang].rules.length, TEXTS.no.rules.length, lang); }
  const client = readFileSync(new URL('../public/hra.js', import.meta.url), 'utf8');
  for (const [, key] of client.matchAll(/(?<![\w$.])t\.([a-zA-Z]+)/g)) assert.ok(key in TEXTS.cs, `t.${key}`);
  for (const key of Object.keys(TEXTS.cs)) assert.match(client, new RegExp(`\\bt\\.${key}\\b`), `${key} se nepoužívá`);
});

test('zvuky všech jazyků existují', () => {
  for (const { sounds } of Object.values(TEXTS)) for (const file of Object.values(sounds).filter(Boolean)) assert.ok(existsSync(new URL(`../public/zvuky/${file}.mp3`, import.meta.url)), file);
});

test('norské rozpoznávání řeči', () => {
  const { filler, pass } = TEXTS.no.speech;
  for (const [said, left] of [['det var Noah', 'Noah'], ['han het Moses', 'Moses'], ['jeg tror det er Eva', 'Eva'], ['Deborah', 'Deborah'], ['Herodes', 'Herodes']]) assert.equal(said.replace(filler, ''), left);
  for (const said of ['vet ikke', 'jeg vet ikke', 'pass']) assert.ok(pass.test(said));
});

test('anglické, polské a slovenské rozpoznávání řeči', () => {
  const left = { en: [['it was Noah', 'Noah'], ["it's Moses", 'Moses'], ['I think it is Eve', 'Eve'], ['Isaac', 'Isaac'], ['Hebrews', 'Hebrews']], pl: [['to był Noe', 'Noe'], ['był to Mojżesz', 'Mojżesz'], ['to Ewa', 'Ewa'], ['Tomasz', 'Tomasz']], sk: [['bol to Noe', 'Noe'], ['to bola Eva', 'Eva'], ['volal sa Mojžiš', 'Mojžiš'], ['Tomáš', 'Tomáš']] };
  for (const [lang, list] of Object.entries(left)) for (const [said, rest] of list) assert.equal(said.replace(TEXTS[lang].speech.filler, ''), rest);
  for (const [lang, said] of [['en', 'I don’t know'], ['en', "i don't know"], ['pl', 'nie wiem'], ['sk', 'neviem']]) assert.ok(TEXTS[lang].speech.pass.test(said));
});
