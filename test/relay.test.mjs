import test from 'node:test';
import assert from 'node:assert/strict';

import { Room, cleanCode, newCode, cleanTitle, expectedPosition, MEMBER_GONE_MS, ENDED_ROOM_MS, ALPHABET } from '../src/room.js';
import worker, { RoomObject } from '../src/index.js';

const DUNE = { type: 'movie', tmdb: 693134, imdb: 'tt15239678', name: 'Dune: Part Two', year: 2024 };
const EPISODE = { type: 'episode', tmdb: 95396, season: 2, episode: 3, name: 'Severance' };

// ---- the rules of a room -------------------------------------------------------------------------

test('a code is six letters without I and O, and typing is forgiven', () => {
  for (let i = 0; i < 200; i++) {
    const code = newCode();
    assert.equal(code.length, 6);
    for (const letter of code) assert.ok(ALPHABET.includes(letter));
  }
  assert.equal(cleanCode('kmt qxr'), 'KMTQXR');
  assert.equal(cleanCode('KMT-QXR'), 'KMTQXR');
  assert.equal(cleanCode('KMTQX'), '');
  assert.equal(cleanCode('KMTQXI'), '');      // I is never in a code
  assert.equal(cleanCode(null), '');
});

test('a title is numbers and a name, never an address', () => {
  assert.deepEqual(cleanTitle(DUNE), { type: 'movie', tmdb: 693134, imdb: 'tt15239678', name: 'Dune: Part Two', year: 2024 });
  assert.equal(cleanTitle({ type: 'movie' }), null);
  assert.equal(cleanTitle({ type: 'episode', tmdb: 5 }), null);          // an episode needs its season and number
  const odd = cleanTitle({ type: 'movie', tmdb: 5, name: '<b>x</b>', url: 'http://example.invalid/a.mkv', imdb: 'http://x' });
  assert.equal(odd.name, 'bx/b');
  assert.equal(odd.imdb, '');
  assert.equal('url' in odd, false);
});

test('the host starts, a guest joins, names never clash', () => {
  const made = Room.create('KMTQXR', { name: 'Mia', title: DUNE }, 1000);
  const room = made.room;
  assert.equal(room.view(made.member, 1000).members.length, 1);
  const a = room.join({ name: 'Alex' }, 2000);
  const b = room.join({ name: 'alex' }, 2100);
  assert.equal(a.member.name, 'Alex');
  assert.equal(b.member.name, 'alex 2');
  assert.notEqual(a.token, b.token);
  const view = room.view(a.member, 2200);
  assert.deepEqual(view.you, { id: 'm2', name: 'Alex', host: false });
  assert.equal(JSON.stringify(view).includes(a.token), false);          // a token is never told to the others
  assert.equal(room.auth(a.token), a.member);
  assert.equal(room.auth('nope'), null);
});

test('everyone may pause when the host allows it; only the host otherwise', () => {
  const made = Room.create('KMTQXR', { name: 'Mia', title: DUNE, play: { state: 'playing', position: 10 } }, 0);
  const room = made.room;
  const alex = room.join({ name: 'Alex' }, 0).member;
  assert.ok(room.play(alex, { state: 'paused', position: 812.4, kind: 'pause' }, 5000).ok);
  let view = room.view(alex, 9000);
  assert.equal(view.play.by, 'Alex');
  assert.equal(expectedPosition(view), 812.4);                           // paused: it stands still
  assert.ok(room.settings(made.member, { open_control: false }, 9100).ok);
  assert.equal(room.play(alex, { state: 'playing', position: 812.4, kind: 'play' }, 9200).status, 403);
  assert.equal(room.settings(alex, { open_control: true }, 9300).status, 403);
  assert.ok(room.play(made.member, { state: 'playing', position: 812.4, kind: 'play' }, 10000).ok);
  view = room.view(alex, 12500);
  assert.equal(expectedPosition(view), 814.9);                           // playing: it runs with the relay's clock
});

test('only the host picks the title and keeps the clock', () => {
  const made = Room.create('KMTQXR', { name: 'Mia', title: EPISODE }, 0);
  const room = made.room;
  const alex = room.join({ name: 'Alex' }, 0).member;
  const next = { ...EPISODE, episode: 4 };
  assert.equal(room.play(alex, { state: 'playing', position: 0, kind: 'start', title: next }, 10).status, 403);
  assert.equal(room.play(alex, { state: 'playing', position: 5, kind: 'tick' }, 10).status, 403);
  assert.ok(room.play(alex, { state: 'playing', position: 5, kind: 'seek', title: EPISODE }, 10).ok);   // the same title: fine
  assert.ok(room.play(made.member, { state: 'playing', position: 0, kind: 'tick', title: next }, 20).ok);
  assert.equal(room.data.title.episode, 4);
  assert.equal(room.data.play.kind, 'start');                            // a new title is always a start
  assert.equal(room.play(made.member, { state: 'flying', position: 1 }, 30).status, 400);
  assert.equal(room.play(made.member, { state: 'playing', position: -1 }, 30).status, 400);
});

test('a box that goes away is dropped, the host place passes on, an empty room ends', () => {
  const made = Room.create('KMTQXR', { name: 'Mia', title: DUNE }, 0);
  const room = made.room;
  const alex = room.join({ name: 'Alex' }, 0).member;
  const sam = room.join({ name: 'Sam' }, 0).member;
  room.touch(alex, MEMBER_GONE_MS);
  room.touch(sam, MEMBER_GONE_MS);
  assert.equal(room.prune(MEMBER_GONE_MS + 1), true);                    // the host's box went silent
  assert.deepEqual(room.data.members.map((m) => [m.name, m.host]), [['Alex', true], ['Sam', false]]);
  assert.equal(room.auth(made.token), null);
  assert.ok(room.play(alex, { state: 'playing', position: 3, kind: 'tick' }, MEMBER_GONE_MS + 2).ok);
  room.leave(alex, MEMBER_GONE_MS + 3);
  assert.equal(room.data.members[0].host, true);                         // Sam
  room.leave(sam, MEMBER_GONE_MS + 4);
  assert.equal(room.data.status, 'ended');
  assert.equal(room.join({ name: 'Late' }, MEMBER_GONE_MS + 5).status, 410);
  assert.equal(room.expired(MEMBER_GONE_MS + 5), false);
  assert.equal(room.expired(MEMBER_GONE_MS + 5 + ENDED_ROOM_MS), true);
});

test('the host can end the party; a guest cannot', () => {
  const made = Room.create('KMTQXR', { name: 'Mia', title: DUNE }, 0);
  const alex = made.room.join({ name: 'Alex' }, 0).member;
  assert.equal(made.room.end(alex, 1).status, 403);
  assert.ok(made.room.end(made.member, 2).ok);
  assert.equal(made.room.view(alex, 3).status, 'ended');
});

// ---- the Worker and the Durable Object, with stand-ins for Cloudflare ------------------------------

function fakeEnv() {
  const objects = new Map();
  return {
    objects,
    ROOMS: {
      idFromName: (name) => name,
      get(name) {
        if (!objects.has(name)) {
          const stored = new Map();
          const ctx = {
            alarmAt: null,
            storage: {
              get: async (key) => (stored.has(key) ? structuredClone(stored.get(key)) : undefined),
              put: async (key, value) => { stored.set(key, structuredClone(value)); },
              deleteAll: async () => { stored.clear(); },
              setAlarm: async (when) => { ctx.alarmAt = when; },
            },
          };
          objects.set(name, new RoomObject(ctx, {}));
        }
        return objects.get(name);
      },
    },
  };
}

const BASE = 'https://relay.example';

async function call(env, method, path, body, token) {
  const headers = {};
  if (token) headers.authorization = 'Bearer ' + token;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const answer = await worker.fetch(new Request(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const text = await answer.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { /* a page */ }
  return { status: answer.status, data, text, headers: answer.headers };
}

test('a whole party through the Worker: start, join, pause reaches the one who waits, leave', async () => {
  const env = fakeEnv();
  const made = await call(env, 'POST', '/v1/rooms', { name: 'Mia', title: DUNE, play: { state: 'playing', position: 60 } });
  assert.equal(made.status, 201);
  const code = made.data.room.code;
  assert.equal(cleanCode(code), code);
  assert.equal(made.data.room.you.host, true);

  const joined = await call(env, 'POST', `/v1/rooms/${code.toLowerCase()}/join`, { name: 'Alex' });   // typed in small letters
  assert.equal(joined.status, 200);
  assert.equal(joined.data.room.members.length, 2);
  assert.deepEqual(joined.data.room.title, { ...DUNE });

  // Alex waits for a change; the host pauses; Alex's wait ends at once with the pause
  const started = Date.now();
  const waiting = call(env, 'GET', `/v1/rooms/${code}?rev=${joined.data.room.rev}&wait=20`, undefined, joined.token ?? joined.data.token);
  await new Promise((r) => setTimeout(r, 30));
  const paused = await call(env, 'POST', `/v1/rooms/${code}/play`, { state: 'paused', position: 75.5, kind: 'pause' }, made.data.token);
  assert.equal(paused.status, 200);
  const heard = await waiting;
  assert.ok(Date.now() - started < 2000, 'the wait ended with the change, not with its 20 seconds');
  assert.equal(heard.data.room.play.state, 'paused');
  assert.equal(heard.data.room.play.position, 75.5);
  assert.equal(heard.data.room.play.by, 'Mia');

  // nothing new: a wait of 0 answers at once with the same rev
  const same = await call(env, 'GET', `/v1/rooms/${code}?rev=${heard.data.room.rev}`, undefined, joined.data.token);
  assert.equal(same.data.room.rev, heard.data.room.rev);

  const left = await call(env, 'POST', `/v1/rooms/${code}/leave`, {}, joined.data.token);
  assert.equal(left.status, 200);
  assert.equal(left.data.room.you, null);
  assert.equal((await call(env, 'GET', `/v1/rooms/${code}`, undefined, joined.data.token)).status, 401);
});

test('the Worker says no where it should', async () => {
  const env = fakeEnv();
  assert.equal((await call(env, 'POST', '/v1/rooms/ABCDEF/join', { name: 'Alex' })).status, 404);     // no such room
  assert.equal((await call(env, 'GET', '/v1/rooms/ABCDEF')).status, 404);
  assert.equal((await call(env, 'POST', '/v1/rooms/ABCDEF/create', { name: 'x' })).status, 404);      // not from outside
  assert.equal((await call(env, 'GET', '/v1/rooms/nonsense')).status, 404);
  assert.equal((await call(env, 'GET', '/v2/else')).status, 404);
  const made = await call(env, 'POST', '/v1/rooms', { name: 'Mia', title: DUNE });
  const code = made.data.room.code;
  assert.equal((await call(env, 'GET', `/v1/rooms/${code}`)).status, 401);                             // no token
  assert.equal((await call(env, 'GET', `/v1/rooms/${code}`, undefined, 'guess')).status, 401);
  assert.equal((await call(env, 'POST', `/v1/rooms/${code}/play`, { state: 'paused' }, made.data.token)).status, 400);
  const big = await worker.fetch(new Request(BASE + '/v1/rooms', { method: 'POST', body: 'x'.repeat(5000) }), env);
  assert.equal(big.status, 413);
  const options = await worker.fetch(new Request(BASE + '/v1/rooms', { method: 'OPTIONS' }), env);
  assert.equal(options.status, 204);
});

test('an ended party tells the guest and is then removed', async () => {
  const env = fakeEnv();
  const made = await call(env, 'POST', '/v1/rooms', { name: 'Mia', title: DUNE });
  const code = made.data.room.code;
  const joined = await call(env, 'POST', `/v1/rooms/${code}/join`, { name: 'Alex' });
  const waiting = call(env, 'GET', `/v1/rooms/${code}?rev=${joined.data.room.rev}&wait=20`, undefined, joined.data.token);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await call(env, 'POST', `/v1/rooms/${code}/end`, {}, joined.data.token)).status, 403);
  assert.equal((await call(env, 'POST', `/v1/rooms/${code}/end`, {}, made.data.token)).status, 200);
  assert.equal((await waiting).data.room.status, 'ended');
  // the alarm after the keeping time removes it
  const object = env.objects.get(code);
  object.room.data.changed -= ENDED_ROOM_MS + 1;
  await object.alarm();
  assert.equal((await call(env, 'POST', `/v1/rooms/${code}/join`, { name: 'Late' })).status, 404);
});

test('the relay sleeps and wakes: the room is still there and nobody is dropped for the sleep', async () => {
  const env = fakeEnv();
  const made = await call(env, 'POST', '/v1/rooms', { name: 'Mia', title: EPISODE });
  const code = made.data.room.code;
  const joined = await call(env, 'POST', `/v1/rooms/${code}/join`, { name: 'Alex' });
  const object = env.objects.get(code);
  // as stored, everyone was last seen long ago; a fresh object reads it
  const data = structuredClone(object.room.data);
  for (const m of data.members) m.seen -= 10 * MEMBER_GONE_MS;
  await object.ctx.storage.put('room', data);
  env.objects.set(code, new RoomObject(object.ctx, {}));
  const again = await call(env, 'GET', `/v1/rooms/${code}`, undefined, joined.data.token);
  assert.equal(again.status, 200);
  assert.equal(again.data.room.members.length, 2);
});

test('the pages: an invitation shows the code and the relay, never a token', async () => {
  const env = fakeEnv();
  const invite = await call(env, 'GET', '/j/kmtqxr');
  assert.equal(invite.status, 200);
  assert.ok(invite.text.includes('KMT QXR'));
  assert.ok(invite.text.includes('relay.example'));
  const bad = await call(env, 'GET', '/j/<script>');
  assert.equal(bad.text.includes('<script>alert'), false);
  assert.ok(bad.text.includes('not complete'));
  const home = await call(env, 'GET', '/');
  assert.ok(home.text.includes('Watch Party relay'));
});
