export {};
/**
 * Measures PBKDF2-SHA256 cost per iteration count with WebCrypto.
 * Workers run on server CPUs comparable to (usually faster than) a laptop, so the laptop number
 * is a conservative estimate. Free plan budget: 10 ms CPU per invocation; the login handler also
 * parses JSON and signs a cookie (~1 ms), so we target <= ~7 ms for the hash.
 *
 * To measure on Cloudflare itself: deploy, log in a few times and look at "CPU time" in
 * Workers & Pages > leadflow > Functions metrics.
 */
const enc = new TextEncoder();

async function run(iterations: number): Promise<number> {
  const key = await crypto.subtle.importKey('raw', enc.encode('correct horse battery staple'), 'PBKDF2', false, ['deriveBits']);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const t0 = performance.now();
  const N = 10;
  for (let i = 0; i < N; i++) {
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  }
  return (performance.now() - t0) / N;
}

const counts = [5_000, 10_000, 20_000, 30_000, 50_000, 100_000];
await run(1000); // warm-up
let best = 0;
for (const c of counts) {
  const ms = await run(c);
  console.log(`${String(c).padStart(7)} iterations: ${ms.toFixed(2)} ms`);
  if (ms <= 7) best = c;
}
console.log(`\nHighest tested count within ~7 ms on this machine: ${best || '< 5000'}`);
