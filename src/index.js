// Prism TV Watch Party relay: a Cloudflare Worker with one Durable Object per room.
// It passes on which title a room watches, playing or paused, and the position. No video, no links.
// The rules of a room are in room.js; PROTOCOL.md describes every call for any app that wants to join in.

import { DurableObject } from 'cloudflare:workers';
import { Room, newCode, cleanCode, fail, MAX_BODY, POLL_MAX } from './room.js';
import { homePage, invitePage } from './pages.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400',
};
const ALARM_MS = 2 * 60 * 1000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

function html(text) {
  return new Response(text, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

function failed(result) {
  return json({ error: result.error }, result.status);
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  if (!text) return {};
  try {
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch (e) {
    return null;
  }
}

function bearer(request) {
  const head = request.headers.get('authorization') || '';
  return head.startsWith('Bearer ') ? head.slice(7).trim() : '';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (parts.length === 0) return html(homePage(url.origin));
    if (parts[0] === 'j' && parts.length === 2) return html(invitePage(url.origin, cleanCode(parts[1])));
    if (parts[0] !== 'v1' || parts[1] !== 'rooms') return json({ error: 'not_found' }, 404);

    if (parts.length === 2) {
      if (request.method !== 'POST') return json({ error: 'method' }, 405);
      const text = await request.text();
      if (text.length > MAX_BODY) return json({ error: 'too_big' }, 413);
      // a new room: try codes until one is free (a clash is one in millions)
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const answer = await stub.fetch(new Request(`${url.origin}/v1/rooms/${code}/create`, {
          method: 'POST', body: text, headers: { 'content-type': 'application/json' },
        }));
        if (answer.status !== 409) return answer;
      }
      return json({ error: 'busy' }, 503);
    }

    const code = cleanCode(parts[2]);
    if (!code || parts.length > 4 || parts[3] === 'create') return json({ error: 'not_found' }, 404);
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
  },
};

export class RoomObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = undefined;      // undefined: not read yet; null: there is no such room
    this.waiters = new Set();   // requests waiting for a change
  }

  async load() {
    if (this.room === undefined) {
      const data = await this.ctx.storage.get('room');
      this.room = data ? new Room(data) : null;
      if (this.room) this.room.graceAll(Date.now());
    }
    return this.room;
  }

  async save() {
    await this.ctx.storage.put('room', this.room.data);
  }

  wake() {
    const waiting = [...this.waiters];
    this.waiters.clear();
    for (const go of waiting) go();
  }

  async changed() {
    await this.save();
    this.wake();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);   // v1, rooms, CODE, action
    const code = parts[2];
    const action = parts[3] || '';
    const now = Date.now();
    let room = await this.load();

    if (room && room.expired(now)) {
      await this.ctx.storage.deleteAll();
      this.room = room = null;
      this.wake();
    }

    if (action === 'create') {
      if (room) return json({ error: 'taken' }, 409);
      const body = await readJson(request);
      if (!body) return json({ error: 'bad_json' }, 400);
      const made = Room.create(code, body, now);
      this.room = made.room;
      await this.save();
      await this.ctx.storage.setAlarm(now + ALARM_MS);
      return json({ token: made.token, room: made.room.view(made.member, now) }, 201);
    }

    if (!room) return json({ error: 'no_room' }, 404);

    if (action === 'join' && request.method === 'POST') {
      const body = await readJson(request);
      if (!body) return json({ error: 'bad_json' }, 400);
      room.prune(now);
      const joined = room.join(body, now);
      if (!joined.ok) return failed(joined);
      await this.changed();
      return json({ token: joined.token, room: room.view(joined.member, now) });
    }

    const member = room.auth(bearer(request));
    if (!member) return json({ error: 'not_a_member' }, 401);
    room.touch(member, now);

    if (action === '' && request.method === 'GET') {
      if (room.prune(now)) await this.changed();
      const since = Number(url.searchParams.get('rev')) || 0;
      const wait = Math.max(0, Math.min(POLL_MAX, Number(url.searchParams.get('wait')) || 0));
      if (room.rev <= since && wait > 0 && room.data.status === 'open') {
        await new Promise((resolve) => {
          const timer = setTimeout(() => { this.waiters.delete(go); resolve(); }, wait * 1000);
          const go = () => { clearTimeout(timer); resolve(); };
          this.waiters.add(go);
        });
      }
      if (!this.room) return json({ error: 'no_room' }, 404);
      const later = Date.now();
      const still = this.room.auth(member.token);
      if (!still) return json({ error: 'not_a_member' }, 401);
      this.room.touch(still, later);
      return json({ room: this.room.view(still, later) });
    }

    if (request.method !== 'POST') return json({ error: 'method' }, 405);
    const body = await readJson(request);
    if (!body) return json({ error: 'bad_json' }, 400);
    let result;
    if (action === 'play') result = room.play(member, body, now);
    else if (action === 'settings') result = room.settings(member, body, now);
    else if (action === 'leave') result = room.leave(member, now);
    else if (action === 'end') result = room.end(member, now);
    else result = fail(404, 'not_found');
    if (!result.ok) return failed(result);
    await this.changed();
    const stillIn = room.auth(member.token);
    return json({ room: room.view(stillIn, now) });
  }

  /** Every two minutes while a room exists: drop boxes that went away, remove a finished room. */
  async alarm() {
    const room = await this.load();
    if (!room) return;
    const now = Date.now();
    if (room.prune(now)) await this.changed();
    if (room.expired(now)) {
      await this.ctx.storage.deleteAll();
      this.room = null;
      this.wake();
      return;
    }
    await this.ctx.storage.setAlarm(now + ALARM_MS);
  }
}
