import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, createApi, errorMessage, normaliseServerUrl } from './api.ts';

function fake(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
  return { fn, calls };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

test('server URL is normalised and validated', () => {
  assert.equal(normaliseServerUrl(' http://127.0.0.1:8787/ '), 'http://127.0.0.1:8787');
  assert.equal(normaliseServerUrl('https://api.stirps.app//'), 'https://api.stirps.app');
  assert.throws(() => normaliseServerUrl('127.0.0.1:8787'), ApiError);
  assert.throws(() => normaliseServerUrl('ftp://x'), ApiError);
});

test('GET routes hit the right paths and decode JSON', async () => {
  const f = fake(() => json(200, { ok: true, cluster: 'devnet' }));
  const api = createApi({ baseUrl: 'http://127.0.0.1:8787/', fetchImpl: f.fn });
  const h = await api.health();
  assert.equal(h.cluster, 'devnet');
  await api.prices();
  await api.sniperBoard();
  await api.sniperReceipt('POOL');
  await api.token('TOKEN');
  await api.comparables();
  await api.sgt('WALLET');
  assert.deepEqual(
    f.calls.map((c) => c.url),
    [
      'http://127.0.0.1:8787/health',
      'http://127.0.0.1:8787/api/prices',
      'http://127.0.0.1:8787/api/sniper-board',
      'http://127.0.0.1:8787/api/sniper-board/POOL',
      'http://127.0.0.1:8787/api/tokens/TOKEN',
      'http://127.0.0.1:8787/api/comparables',
      'http://127.0.0.1:8787/api/sgt/WALLET',
    ],
  );
  assert.ok(f.calls.every((c) => c.init.method === 'GET' && c.init.body === undefined));
});

test('POST routes send JSON bodies', async () => {
  const f = fake(() => json(200, { ok: true }));
  const api = createApi({ baseUrl: 'http://x.test', fetchImpl: f.fn });
  await api.challenge('W');
  await api.seekerPass({ wallet: 'W', nonce: 'n', signature: 's', launch: 'L' });
  await api.judgePass({ wallet: 'W', nonce: 'n', signature: 's', launch: 'L', code: 'judge-abc12345' });
  await api.registerPush({ token: 'ExponentPushToken[x]', platform: 'android' });
  assert.deepEqual(
    f.calls.map((c) => [c.url, c.init.method, JSON.parse(String(c.init.body))]),
    [
      ['http://x.test/api/auth/challenge', 'POST', { wallet: 'W' }],
      ['http://x.test/api/pass/seeker', 'POST', { wallet: 'W', nonce: 'n', signature: 's', launch: 'L' }],
      ['http://x.test/api/pass/judge', 'POST', { wallet: 'W', nonce: 'n', signature: 's', launch: 'L', code: 'judge-abc12345' }],
      ['http://x.test/api/notifications/register', 'POST', { token: 'ExponentPushToken[x]', platform: 'android' }],
    ],
  );
  assert.equal((f.calls[0]?.init.headers as Record<string, string>)['content-type'], 'application/json');
});

test('server errors become ApiError with the server code and a readable message', async () => {
  const f = fake(() => json(403, { error: { code: 'NO_SEEKER_GENESIS_TOKEN', message: 'This wallet holds no Seeker Genesis Token on mainnet.' } }));
  const api = createApi({ baseUrl: 'http://x.test', fetchImpl: f.fn });
  await assert.rejects(api.seekerPass({ wallet: 'W', nonce: 'n', signature: 's', launch: 'L' }), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.status, 403);
    assert.equal(e.code, 'NO_SEEKER_GENESIS_TOKEN');
    assert.equal(errorMessage(e), 'This wallet holds no Seeker Genesis Token on mainnet.');
    return true;
  });
  const g = fake(() => new Response('not json', { status: 502 }));
  await assert.rejects(createApi({ baseUrl: 'http://x.test', fetchImpl: g.fn }).prices(), (e: unknown) => e instanceof ApiError && e.code === 'HTTP_502');
  const h = fake(() => new Response('', { status: 200 }));
  await assert.rejects(createApi({ baseUrl: 'http://x.test', fetchImpl: h.fn }).prices(), (e: unknown) => e instanceof ApiError && e.code === 'BAD_RESPONSE');
});

test('offline and timeout are distinguished', async () => {
  const off = fake(() => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(createApi({ baseUrl: 'http://x.test', fetchImpl: off.fn }).health(), (e: unknown) => e instanceof ApiError && e.code === 'OFFLINE');
  const slow = (async (_u: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })) as typeof fetch;
  await assert.rejects(createApi({ baseUrl: 'http://x.test', fetchImpl: slow, timeoutMs: 20 }).health(), (e: unknown) => e instanceof ApiError && e.code === 'TIMEOUT');
});

test('path parameters are URL-encoded', async () => {
  const f = fake(() => json(200, {}));
  await createApi({ baseUrl: 'http://x.test', fetchImpl: f.fn }).sgt('a/b?c');
  assert.equal(f.calls[0]?.url, 'http://x.test/api/sgt/a%2Fb%3Fc');
});

test('sniper refresh: 202 starts a scan; 429 is a readable RATE_LIMITED ApiError', async () => {
  let n = 0;
  const f = fake(() =>
    n++ === 0
      ? json(202, { started: true })
      : json(429, { error: { code: 'RATE_LIMITED', message: 'One refresh every 30 seconds.' }, retryAfterMs: 12000 }),
  );
  const api = createApi({ baseUrl: 'http://127.0.0.1:8787', fetchImpl: f.fn });
  assert.deepEqual(await api.refreshSniperBoard(), { started: true });
  assert.equal(f.calls[0]?.url, 'http://127.0.0.1:8787/api/sniper-board/refresh');
  assert.equal(f.calls[0]?.init.method, 'POST');
  await assert.rejects(
    api.refreshSniperBoard(),
    (e: unknown) => e instanceof ApiError && e.status === 429 && e.code === 'RATE_LIMITED' && errorMessage(e) === 'One refresh every 30 seconds.',
  );
});
