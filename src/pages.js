// The two small pages a phone sees: the relay's front page and an invitation.

export const SETUP_URL = 'https://github.com/delosdinh/prism-watch-party-relay#readme';

const STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         background: #0b0b0f; color: #f5f5f7; font: 17px/1.45 -apple-system, "SF Pro Text", Inter, Roboto, sans-serif; }
  main { width: min(92vw, 460px); padding: 28px 24px; border-radius: 32px; background: #1c1c22;
         box-shadow: 0 24px 60px rgba(0,0,0,.45); }
  h1 { margin: 0 0 6px; font-size: 26px; letter-spacing: -.01em; }
  p { margin: 10px 0; color: #c7c7cf; }
  ol { margin: 14px 0; padding-left: 22px; color: #c7c7cf; }
  li { margin: 6px 0; }
  .code { margin: 18px 0; padding: 18px 10px; border-radius: 24px; background: #f5f5f7; color: #111114;
          font: 700 40px/1 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: .14em; text-align: center; }
  button, a.button { display: block; width: 100%; margin-top: 12px; padding: 15px; border: 0; border-radius: 16px;
          background: #0a84ff; color: #fff; font: 600 17px/1 inherit; text-align: center; text-decoration: none; }
  a.quiet { display: block; margin-top: 16px; color: #8e8e98; font-size: 14px; text-align: center; }
  small { color: #8e8e98; }
`;

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>`;
}

export function splitCode(code) {
  return code.slice(0, 3) + ' ' + code.slice(3);
}

/** What a friend sees after opening an invitation link. `origin` is this relay's address. */
export function invitePage(origin, code) {
  if (!code) {
    return page('Prism TV Watch Party', `<h1>Watch Party</h1><p>This invitation is not complete. Ask for the link again.</p>`);
  }
  const host = origin.replace(/^https?:\/\//, '');
  return page('Join my Watch Party', `
<h1>You're invited to a Watch Party</h1>
<p>Watch together, each on your own TV with Prism TV. Play, pause and skipping stay in step.</p>
<div class="code">${splitCode(code)}</div>
<ol>
  <li>On your TV, open Prism TV and hold Back on the top bar for the Control Centre.</li>
  <li>Choose <b>Watch Party</b>, then <b>Join</b>, and type the six letters above.</li>
</ol>
<button id="share">Share this invitation</button>
<p><small>First time? In Prism TV's settings, Watch Party needs this relay address once:<br><b>${host}</b></small></p>
<script>
  const b = document.getElementById('share');
  b.onclick = async () => {
    const data = { title: 'Watch Party', text: 'Join my Prism TV Watch Party: ${splitCode(code)}', url: location.href };
    try { if (navigator.share) { await navigator.share(data); return; } } catch (e) { return; }
    try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; } catch (e) { b.textContent = location.href; }
  };
</script>`);
}

export function homePage(origin) {
  const host = origin.replace(/^https?:\/\//, '');
  return page('Prism TV Watch Party relay', `
<h1>Watch Party relay</h1>
<p>This relay is running. It keeps Prism TV boxes in step during a Watch Party: which title, playing or paused, and
the position. No video and no links pass through it.</p>
<p>In Prism TV, enter this address under Settings, Accounts, Watch Party relay:</p>
<div class="code" style="font-size:18px;letter-spacing:0">${host}</div>
<a class="quiet" href="${SETUP_URL}">How to make a relay of your own</a>`);
}
