# Watch Party: the room rules (version 1)

Any app that follows this page can be in the same Watch Party as a Prism TV box: Kodi, an Android app, anything
that can send HTTPS requests and seek its own player. The relay passes on **which title, playing or paused, and
the position**. It never carries video or a link to video: every device finds its own stream for the title.

All calls are JSON over HTTPS. `RELAY` is the relay's address (for example `https://prism-watch-party.NAME.workers.dev`).

## The room, as every answer gives it

```json
{
  "v": 1,
  "code": "KMTQXR",
  "rev": 12,
  "now": 1765135800250,
  "status": "open",
  "open_control": true,
  "title": { "type": "movie", "tmdb": 693134, "imdb": "tt15239678", "name": "Dune: Part Two", "year": 2024 },
  "play": { "state": "playing", "position": 1420.5, "at": 1765135790000, "by": "Alex", "by_id": "m2", "kind": "seek" },
  "members": [ { "id": "m1", "name": "Mia", "host": true }, { "id": "m2", "name": "Alex", "host": false } ],
  "you": { "id": "m2", "name": "Alex", "host": false }
}
```

- `rev` grows by one with every change. `now` and `play.at` are the **relay's** clock in milliseconds; a
  device never uses its own clock for them.
- `title.type` is `movie` or `episode` (then with `season` and `episode`). `tmdb` is the TMDb number of the film or
  of the show. `title` can be `null` while the host has picked nothing.
- `play.state`: `playing`, `paused`, or `waiting` (the host is between titles or still loading).
- `play.kind` says what happened: `start` (a title began), `play`, `pause`, `seek`, `stop` (the host stopped the
  title; the state is then `waiting`), `tick` (the host's half-minute "this is where I am"). `play.by` and
  `play.by_id` say who did it; a device compares `by_id` with `you.id` to know its own doing from someone else's.
- `status` becomes `ended` when the host ends the party or the last one leaves. An ended room is gone two minutes
  later.

### Where the film stands now

```
if play.state is "playing":  position_now = play.position + (now - play.at) / 1000 + seconds since this answer arrived
otherwise:                   position_now = play.position
```

"Seconds since this answer arrived" comes from the device's own steady clock (a monotonic one).

## The calls

| Call | Who | Body | Answer |
|---|---|---|---|
| `POST RELAY/v1/rooms` | anyone | `{ "name", "title", "play": {"state","position"}, "open_control" }` | `201 { "token", "room" }` and you are the host |
| `POST RELAY/v1/rooms/CODE/join` | anyone with the code | `{ "name" }` | `{ "token", "room" }` |
| `GET RELAY/v1/rooms/CODE?rev=N&wait=25` | member | | `{ "room" }` at once when `room.rev > N`, otherwise when something changes or after `wait` seconds (25 at most) |
| `POST RELAY/v1/rooms/CODE/play` | host, or anyone while `open_control` | `{ "state", "position", "kind", "title"? }` | `{ "room" }` |
| `POST RELAY/v1/rooms/CODE/settings` | host | `{ "open_control": true or false }` | `{ "room" }` |
| `POST RELAY/v1/rooms/CODE/leave` | member | `{}` | `{ "room" }` |
| `POST RELAY/v1/rooms/CODE/end` | host | `{}` | `{ "room" }` |

- A member sends its token with every call after joining: `Authorization: Bearer TOKEN`. A token is never put
  in an address.
- A code is six letters from `ABCDEFGHJKLMNPQRSTUVWXYZ` (no I, no O). Small letters, spaces and dashes in what
  someone typed are forgiven.
- Only the host sends a new `title`, a `start`, a `stop` and the `tick`s. A guest's `play`, `pause` and `seek` count only
  while `open_control` is true; otherwise the answer is `403 host_only`.
- A member that has not called for 90 seconds is dropped (its box was switched off). If that was the host, the
  member who has been in the room longest becomes the host. A dropped member gets `401 not_a_member` and may
  simply join again with the code.
- Errors are `{ "error": "..." }` with the status: `400 bad_json / bad_play / bad_title`, `401 not_a_member`,
  `403 host_only`, `404 no_room`, `409 full` (12 members), `410 ended`, `413 too_big`.

## What a device does

**Everyone**
1. Keep one `GET ...?rev=N&wait=25` open at a time; when it answers, act on it and ask again with the new `rev`.
   This is also how the relay knows the device is still there.
2. When `title` differs from what is playing: find your own stream for it and start it. Once the picture runs,
   seek to "where the film stands now".
3. When `play.state` is `paused` and you are playing: pause, and seek to `play.position` if you are more than half
   a second away. When it is `playing` and you are paused because of the room: play.
4. While playing, compare your position with "where the film stands now" every second or two. Seek only when you
   are **more than 2 seconds** off; smaller differences are left alone so the picture never stutters.
5. A seek you do because of the room must not be sent back as a seek of your own. Mark it for a second or two.

**The host** also sends `play` on every start, pause, resume, seek and stop of its own player, and a `tick` every
30 seconds. The host's player is never moved to where the room thinks it is: when the host's stream stalls, its
next `tick` moves the room instead. The host only follows a pause, resume or seek that someone else did.

**A jump takes time.** After a seek a stream needs a moment to start again, so the device lands behind. A device
that is still more than 2 seconds behind after a correction aims that much further ahead on the next one.

**A guest**, while `open_control` is true, sends its own pause, resume and seek the same way. While it is false, a
guest's pause is its own: the room plays on, and on resume the guest is seeked forward to where the room is.

Audio and subtitle choices are never part of the room.

## The pages

- `GET RELAY/` says the relay is running and shows its address.
- `GET RELAY/j/CODE` is the invitation a host shares: the code, how to join, and a Share button.
