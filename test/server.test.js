import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

test('vadné zprávy server neshodí a zakládání má strop', async () => {
  const port = 20000 + (process.pid % 20000);
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server/index.js', import.meta.url))], { env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    await once(server.stdout, 'data');
    const socket = new WebSocket(`ws://localhost:${port}/ws`);
    await once(socket, 'open');
    const got = []; socket.on('message', (d) => got.push(JSON.parse(d)));
    const bad = { toString: 1, valueOf: 1 };
    for (const msg of [{ type: 'join', code: bad }, { type: 'create', mode: bad, lang: bad, name: bad, seen: [bad] }, { type: 'ready', key: bad }, { type: 'create', mode: 'solo' }, { type: 'pick', cell: 0 }, { type: 'answer', question: bad, value: bad, heard: [bad] }]) socket.send(JSON.stringify(msg));
    for (let i = 0; i < 12; i++) socket.send('{"type":"create"}');
    const end = Date.now() + 5000;
    while (got.at(-1)?.code !== 'full' && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    assert.equal(server.exitCode, null);
    assert.equal(got.at(-1).code, 'full');
    assert.equal(await (await fetch(`http://localhost:${port}/zdravi`)).text(), 'ok');
    socket.close();
  } finally { server.kill(); }
});
