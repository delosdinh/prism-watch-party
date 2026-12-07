// Prism TV Watch Party relay: the rules of one room. Plain JavaScript with no Cloudflare in it, so the
// same rules run under the tests (node --test) and in the Durable Object (index.js).
//
// A room holds what is being watched and where the film stands. It never holds a link to a video:
// every box finds its own stream.

export const VERSION = 1;
export const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // no I and no O: they read as 1 and 0 on a TV
export const CODE_LENGTH = 6;
export const MAX_MEMBERS = 12;
export const MAX_NAME = 24;
export const MAX_BODY = 4096;                // bytes of a request's JSON
export const POLL_MAX = 25;                  // seconds a "wait for a change" request is held
export const MEMBER_GONE_MS = 90 * 1000;     // a member that has not asked for this long has left
export const ENDED_ROOM_MS = 2 * 60 * 1000;  // an ended room stays this long, so every guest hears of it
export const ROOM_MAX_MS = 24 * 60 * 60 * 1000;
export const MAX_POSITION = 24 * 60 * 60;    // seconds; anything longer is not a film

const STATES = ['playing', 'paused', 'waiting'];
const KINDS = ['start', 'play', 'pause', 'seek', 'stop', 'tick'];

export function newCode(random = Math.random) {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[Math.floor(random() * ALPHABET.length) % ALPHABET.length];
  return code;
}

/** What someone typed or scanned, as a room code; '' when it cannot be one. */
export function cleanCode(text) {
  const code = String(text || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== CODE_LENGTH) return '';
  for (const letter of code) if (!ALPHABET.includes(letter)) return '';
  return code;
}

export function newToken() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let text = '';
  for (const b of bytes) text += b.toString(16).padStart(2, '0');
  return text;
}

function cleanName(text, fallback) {
  // letters, digits and a few signs; no control characters, nothing that could be read as markup
  const name = String(text || '').replace(/[\u0000-\u001f<>&"\[\]]/g, '').trim().slice(0, MAX_NAME);
  return name || fallback;
}

function cleanId(value, max) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : null;
}

/** The title a room is watching. Only numbers and short names: never an address. */
export function cleanTitle(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = raw.type === 'episode' ? 'episode' : raw.type === 'movie' ? 'movie' : '';
  const tmdb = cleanId(raw.tmdb, 99999999);
  if (!type || !tmdb) return null;
  const imdb = /^tt\d{5,10}$/.test(String(raw.imdb || '')) ? String(raw.imdb) : '';
  const title = { type, tmdb, imdb, name: cleanName(raw.name, ''), year: cleanId(raw.year, 2200) || 0 };
  if (type === 'episode') {
    title.season = cleanId(raw.season, 999);
    title.episode = cleanId(raw.episode, 9999);
    if (title.season === null || title.episode === null) return null;
  }
  return title;
}

function sameTitle(a, b) {
  if (!a || !b) return a === b;
  return a.type === b.type && a.tmdb === b.tmdb && a.season === b.season && a.episode === b.episode;
}

function cleanPlay(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const position = Number(raw.position);
  if (!STATES.includes(raw.state) || !Number.isFinite(position) || position < 0 || position > MAX_POSITION) return null;
  return { state: raw.state, position: Math.round(position * 1000) / 1000, kind: KINDS.includes(raw.kind) ? raw.kind : 'tick' };
}

export function fail(status, error) {
  return { ok: false, status, error };
}

export class Room {
  constructor(data) {
    this.data = data;
  }

  /** A new room, with its host. Returns {room, token} or a failure. */
  static create(code, body, now) {
    const title = cleanTitle(body && body.title);
    const play = cleanPlay(body && body.play) || { state: 'waiting', position: 0, kind: 'start' };
    const host = { id: 'm1', name: cleanName(body && body.name, 'Host'), host: true, token: newToken(), seen: now };
    const room = new Room({
      v: VERSION,
      code,
      rev: 1,
      status: 'open',
      made: now,
      changed: now,
      open_control: !body || body.open_control !== false,
      title,
      play: { state: play.state, position: play.position, at: now, by: host.name, by_id: host.id, kind: 'start' },
      members: [host],
      next: 2,
    });
    return { ok: true, room, token: host.token, member: host };
  }

  get rev() {
    return this.data.rev;
  }

  bump(now) {
    this.data.rev += 1;
    this.data.changed = now;
  }

  auth(token) {
    if (!token) return null;
    return this.data.members.find((m) => m.token === token) || null;
  }

  touch(member, now) {
    member.seen = now;
  }

  join(body, now) {
    if (this.data.status !== 'open') return fail(410, 'ended');
    if (this.data.members.length >= MAX_MEMBERS) return fail(409, 'full');
    const taken = new Set(this.data.members.map((m) => m.name.toLowerCase()));
    let name = cleanName(body && body.name, 'Guest');
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = cleanName(body && body.name, 'Guest').slice(0, MAX_NAME - 2) + ' ' + n;
    const member = { id: 'm' + this.data.next, name, host: false, token: newToken(), seen: now };
    this.data.next += 1;
    this.data.members.push(member);
    this.bump(now);
    return { ok: true, token: member.token, member };
  }

  /** Play, pause, a jump, a new title, or the host's half-minute "this is where I am". */
  play(member, body, now) {
    if (this.data.status !== 'open') return fail(410, 'ended');
    const play = cleanPlay(body);
    if (!play) return fail(400, 'bad_play');
    const wantsTitle = body.title !== undefined;
    const title = wantsTitle ? cleanTitle(body.title) : this.data.title;
    if (wantsTitle && !title) return fail(400, 'bad_title');
    const newTitle = wantsTitle && !sameTitle(title, this.data.title);
    if (!member.host) {
      if (newTitle) return fail(403, 'host_only');          // only the host picks what is watched
      if (!this.data.open_control) return fail(403, 'host_only');
      if (['tick', 'start', 'stop'].includes(play.kind)) return fail(403, 'host_only');    // the host's clock leads
    }
    if (wantsTitle) this.data.title = title;
    this.data.play = {
      state: play.state, position: play.position, at: now, by: member.name, by_id: member.id, kind: newTitle ? 'start' : play.kind,
    };
    this.bump(now);
    return { ok: true };
  }

  settings(member, body, now) {
    if (!member.host) return fail(403, 'host_only');
    if (!body || typeof body.open_control !== 'boolean') return fail(400, 'bad_settings');
    if (this.data.open_control !== body.open_control) {
      this.data.open_control = body.open_control;
      this.bump(now);
    }
    return { ok: true };
  }

  /** The room always has one host while anyone is in it: the one who has been in it longest. With nobody
   *  left, the party is over. */
  _afterSomeoneLeft() {
    if (this.data.members.length === 0) {
      this.data.status = 'ended';
    } else if (!this.data.members.some((m) => m.host)) {
      this.data.members[0].host = true;
    }
  }

  /** Someone leaves; the others carry on (the host's place passes to the next one). */
  leave(member, now) {
    this.data.members = this.data.members.filter((m) => m !== member);
    this._afterSomeoneLeft();
    this.bump(now);
    return { ok: true };
  }

  /** The host ends the party for everyone. Each box keeps playing by itself. */
  end(member, now) {
    if (!member.host) return fail(403, 'host_only');
    this.data.status = 'ended';
    this.bump(now);
    return { ok: true };
  }

  /** Drop members that stopped asking (a box switched off). True when someone was dropped. */
  prune(now) {
    if (this.data.status !== 'open') return false;
    const before = this.data.members.length;
    this.data.members = this.data.members.filter((m) => now - m.seen <= MEMBER_GONE_MS);
    if (this.data.members.length === before) return false;
    this._afterSomeoneLeft();
    this.bump(now);
    return true;
  }

  /** After the relay woke up again: nobody is counted as gone for the time it slept. */
  graceAll(now) {
    for (const m of this.data.members) m.seen = now;
  }

  expired(now) {
    if (now - this.data.made > ROOM_MAX_MS) return true;
    if (this.data.status === 'ended') return now - this.data.changed > ENDED_ROOM_MS;
    return false;
  }

  /** What a member is told. Never a token, never anyone's address. */
  view(member, now) {
    const d = this.data;
    return {
      v: VERSION,
      code: d.code,
      rev: d.rev,
      now,
      status: d.status,
      open_control: d.open_control,
      title: d.title,
      play: d.play,
      members: d.members.map((m) => ({ id: m.id, name: m.name, host: m.host })),
      you: member ? { id: member.id, name: member.name, host: member.host } : null,
    };
  }
}

/** Where the film stands now for someone holding `view` (seconds). The same sum every client does. */
export function expectedPosition(view, now = view.now) {
  if (!view.play) return 0;
  if (view.play.state !== 'playing') return view.play.position;
  return view.play.position + Math.max(0, now - view.play.at) / 1000;
}
