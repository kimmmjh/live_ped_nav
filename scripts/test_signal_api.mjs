import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync(new URL('../mobile/src/signalApi.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const code = 'a'.repeat(64);

// Evaluate the client with its own environment, secure store and network.
function client({ url, invite = code, store = new Map(), fetch }) {
  const requests = [];
  const exports = {};
  const modules = {
    'expo-secure-store': {
      getItemAsync: async key => store.get(key) ?? null,
      setItemAsync: async (key, value) => { store.set(key, value); },
    },
    'expo-crypto': { getRandomBytesAsync: async n => Uint8Array.from({ length: n }, (_, i) => (i * 7 + store.size) % 256) },
  };
  const env = { EXPO_PUBLIC_SIGNAL_API_URL: url, EXPO_PUBLIC_SIGNAL_ENROLLMENT_CODE: invite };
  const network = async (target, options = {}) => {
    const headers = new Headers(options.headers);
    requests.push({ target, method: options.method ?? 'GET', body: options.body, auth: headers.get('Authorization') });
    return fetch(target, options);
  };
  new Function('require', 'exports', 'process', 'fetch', source)(name => modules[name], exports, { env }, network);
  return { api: exports, requests, store };
}

const ok = () => ({ ok: true, status: 200, json: async () => ({}) });

{
  const { api, requests, store } = client({ url: 'https://gateway.test:8443/', fetch: async () => ok() });
  assert.equal(api.hasBundledInvite, true);
  await Promise.all([api.fetchSignalApi('/health'), api.fetchSignalApi('/routes?x=1')]);
  const redeems = requests.filter(r => r.target.endsWith('/v1/invites/redeem'));
  assert.equal(redeems.length, 1, 'Concurrent first requests share one registration');
  const { code: sent, device } = JSON.parse(redeems[0].body);
  assert.equal(sent, code);
  assert.match(device, /^[0-9a-f]{64}$/);
  const reads = requests.filter(r => r.method === 'GET');
  assert.deepEqual(reads.map(r => r.target).sort(), ['https://gateway.test:8443/health', 'https://gateway.test:8443/routes?x=1']);
  assert(reads.every(r => r.auth === `Bearer ${device}`));
  assert.deepEqual(JSON.parse([...store.values()][0]), { origin: 'https://gateway.test:8443', token: device });
  await api.fetchSignalApi('/health');
  assert.equal(requests.filter(r => r.target.endsWith('/v1/invites/redeem')).length, 1, 'A stored token is reused');
}

{
  // A failed response keeps the same device secret so the retry can recover the registration.
  let attempts = 0;
  const { api, requests } = client({ url: 'https://gateway.test', fetch: async target =>
    target.endsWith('/redeem') && ++attempts === 1 ? { ok: false, status: 500 } : ok() });
  await assert.rejects(api.redeemBundledInvite(), /등록하지 못했습니다/);
  assert.equal(await api.redeemBundledInvite(), true);
  const [first, second] = requests.filter(r => r.target.endsWith('/redeem')).map(r => JSON.parse(r.body).device);
  assert.equal(first, second);
}

{
  const { api } = client({ url: 'https://gateway.test', fetch: async () => ({ ok: false, status: 403 }) });
  await assert.rejects(api.redeemBundledInvite(), /신규 등록이 닫혔습니다/);
}

{
  // A token for another server is not sent; this installation registers with the new origin.
  const store = new Map([['signal-api-registration-v1', JSON.stringify({ origin: 'https://old.test', token: 'b'.repeat(64) })]]);
  const { api, requests } = client({ url: 'https://gateway.test', store, fetch: async () => ok() });
  await api.fetchSignalApi('/health');
  assert.equal(requests[0].target, 'https://gateway.test/v1/invites/redeem');
  assert.notEqual(requests[1].auth, `Bearer ${'b'.repeat(64)}`);
}

for (const options of [{ url: 'http://192.168.0.2:18080' }, { url: 'https://gateway.test', invite: '' }]) {
  // Plain HTTP servers on a LAN or tailnet take no token; without a bundled code nothing is registered.
  const { api, requests } = client({ ...options, fetch: async () => ok() });
  assert.equal(api.hasBundledInvite, false);
  await api.fetchSignalApi('/health');
  assert.deepEqual(requests.map(r => [r.target.replace(/^https?:\/\/[^/]+/, ''), r.auth]), [['/health', null]]);
}

{
  const { api } = client({ url: undefined, fetch: async () => ok() });
  await assert.rejects(api.fetchSignalApi('/health'), /서버 주소가 설정되지 않았습니다/);
}

console.log('Signal API client: bundled registration, shared first request, retry, closed invite, origin change and plain HTTP passed');
