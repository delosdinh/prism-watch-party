# Prism TV Watch Party relay

Watch a film or an episode together with friends, each on your own TV with Prism TV. Play, pause and skipping stay
in step.

A Watch Party needs a small meeting point on the internet, the **relay**. This is it. You make your own, once, for
free, and share its address with the friends you watch with. It takes about five minutes and no coding.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/delosdinh/prism-watch-party-relay)

## What passes through it

Only this: the room's six-letter code, the names people gave themselves, which title (its TMDb number), playing or
paused, and the position in seconds. **No video and no links.** Every TV finds its own stream with its own sources.
A room is deleted two minutes after the party ends, and after 24 hours at the latest. Nothing is logged and there
are no accounts.

## Make your relay

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup)
account. No card is asked for.

1. Tap **Deploy to Cloudflare** above and sign in to Cloudflare.
2. When asked, connect your GitHub account. Cloudflare puts a copy of this small project there.
3. Leave every field as it is and tap **Create and deploy**. Wait about a minute.
4. Cloudflare shows your relay's address. It looks like `prism-watch-party.YOUR-NAME.workers.dev`. Open it in
   a browser: a page saying "Watch Party relay" means it works.

## Tell Prism TV

On your TV: Settings, Accounts, **Watch Party relay**, and enter the address. Easier: open Prism TV's phone app
(Control Centre, Phone), go to Accounts and paste it there.

Every friend who watches with you enters the **same address** once. After that a party is only a six-letter code.

## What it costs

Nothing on Cloudflare's free plan for watching with friends. The free plan allows 100,000 requests a day and a
daily amount of running time; one evening's party uses a small part of both. If a limit is ever reached the relay
stops answering until midnight UTC, and nothing is charged.

## For developers

`PROTOCOL.md` describes every call, so another app can join the same rooms. `npm test` runs the tests with Node 22
or newer (no install needed). `npx wrangler deploy` deploys from a computer.
