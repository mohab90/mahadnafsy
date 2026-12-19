// Reads JSON from the live site while a release is built. 19 Dec 2026: the GitHub runner could not reach the site for a moment, the one attempt
// failed, and a release whose tests had all passed was not built. A lost connection, a 429 or a 5xx is asked again; any other answer is final.
const WAITS_MS = [2000, 5000, 10000, 20000];

const passing = status => status === 429 || status >= 500;

export async function readSiteJson(url, { fetchImpl = fetch, waits = WAITS_MS, sleep = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    let failure;
    try {
      const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (res.ok) return await res.json();
      failure = new Error(`${url} → HTTP ${res.status}`);
      if (!passing(res.status)) failure.final = true;
    } catch (error) {
      failure = new Error(`${url} → ${error.cause?.code || error.message}`);
    }
    if (failure.final || attempt >= waits.length) throw failure;
    console.error(`seo: ${failure.message}; asking again in ${waits[attempt] / 1000}s`);
    await sleep(waits[attempt]);
  }
}
