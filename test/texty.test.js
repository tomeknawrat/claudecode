import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { TEXTS } from '../public/texty.js';
import { QUESTIONS } from '../server/questions.js';

test('texty: všechny jazyky mají stejné klíče a žádný nechybí', () => {
  assert.deepEqual(Object.keys(TEXTS), Object.keys(QUESTIONS));
  const shape = (o) => Object.entries(o).filter(([k]) => k !== 'rules').map(([k, v]) => (v?.constructor === Object ? `${k}{${shape(v)}}` : `${k}:${typeof v}`)).join();
  assert.equal(shape(TEXTS.no), shape(TEXTS.cs));
  const client = readFileSync(new URL('../public/hra.js', import.meta.url), 'utf8');
  for (const [, key] of client.matchAll(/(?<![\w$.])t\.([a-zA-Z]+)/g)) assert.ok(key in TEXTS.cs, `t.${key}`);
  for (const key of Object.keys(TEXTS.cs)) assert.match(client, new RegExp(`\\bt\\.${key}\\b`), `${key} se nepoužívá`);
});

test('zvuky všech jazyků existují', () => {
  for (const { sounds } of Object.values(TEXTS)) for (const file of Object.values(sounds)) assert.ok(existsSync(new URL(`../public/zvuky/${file}.mp3`, import.meta.url)), file);
});

test('norské rozpoznávání řeči', () => {
  const { filler, pass } = TEXTS.no.speech;
  for (const [said, left] of [['det var Noah', 'Noah'], ['han het Moses', 'Moses'], ['jeg tror det er Eva', 'Eva'], ['Deborah', 'Deborah'], ['Herodes', 'Herodes']]) assert.equal(said.replace(filler, ''), left);
  for (const said of ['vet ikke', 'jeg vet ikke', 'pass']) assert.ok(pass.test(said));
});
