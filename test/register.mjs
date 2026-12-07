// Lets the tests load src/index.js outside Cloudflare: "cloudflare:workers" becomes a stand-in.
import { register } from 'node:module';

register('./cf-loader.mjs', import.meta.url);
