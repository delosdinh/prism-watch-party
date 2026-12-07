// The relay on this computer, for trying a client against it: `node --import ./test/register.mjs test/serve.mjs 8787`.
// Cloudflare is stood in for (rooms live in memory and are gone when this stops). Not for real use.
import http from 'node:http';
import worker, { RoomObject } from '../src/index.js';

function fakeEnv() {
  const objects = new Map();
  return {
    ROOMS: {
      idFromName: (name) => name,
      get(name) {
        if (!objects.has(name)) {
          const stored = new Map();
          const ctx = {
            storage: {
              get: async (key) => (stored.has(key) ? structuredClone(stored.get(key)) : undefined),
              put: async (key, value) => { stored.set(key, structuredClone(value)); },
              deleteAll: async () => { stored.clear(); },
              setAlarm: async () => {},
            },
          };
          objects.set(name, new RoomObject(ctx, {}));
        }
        return objects.get(name);
      },
    },
  };
}

const env = fakeEnv();
const port = Number(process.argv[2]) || 8787;

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers[key] = value;
  try {
    const answer = await worker.fetch(new Request(`http://127.0.0.1:${port}${req.url}`, {
      method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    }), env);
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  } catch (err) {
    res.writeHead(500);
    res.end(String(err));
  }
}).listen(port, '127.0.0.1', () => console.log(`relay stand-in on http://127.0.0.1:${port}`));
