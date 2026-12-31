// The pages in plain HTML, for readers without scripts: search engines, previews, people who switch scripts off. The app replaces it.
import { formatUnits } from 'viem';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const amount = (v, d) => { const [a, b = ''] = formatUnits(BigInt(v), d).split('.'); return a.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (b ? '.' + b.slice(0, 6) : ''); };
const LEAD = '<h1>Call them. If they read back the same three words, the money is going to them.</h1><p>Readback holds the first payment to every new or changed wallet on X Layer until somebody has called. The payer and the payee see the same three words. Same words on the phone: one signature, and the money goes out. Otherwise it goes back.</p>';
const NEED = '<p>This page needs JavaScript, because your keys are made in your own browser and never leave it.</p>';

export function numbersHtml(n, contract) {
  const o = n.others, w = n.welcome, f = n.film;
  return `<h1>Everything Readback says is on X Layer</h1><p>Counted from the contract at block ${n.block}. Other people's use and our own are kept apart.</p>
<h2>Other people</h2><table><tr><th>Payees who opened a pay link</th><td>${o.links}</td></tr><tr><th>Company vaults</th><td>${o.vaults}</td></tr><tr><th>Payers</th><td>${o.payers}</td></tr><tr><th>Payees paid by somebody other than us</th><td>${o.payees}</td></tr><tr><th>Payments</th><td>${o.payments}: ${o.paid} paid, ${o.waiting} waiting, ${o.returned} went back</td></tr><tr><th>Pairs who paid more than once</th><td>${o.repeat}</td></tr><tr><th>Paid out</th><td>${amount(o.usdt, 6)} USDT, ${amount(o.usdc, 6)} USDC, ${amount(o.okb, 18)} OKB</td></tr></table>
<h2>Our own payments</h2><table><tr><th>Welcome payments of 0.0005 OKB, a gift from us to each new pay link</th><td>${w.payments}: ${w.paid} paid, ${w.waiting} waiting, ${w.returned} went back</td></tr><tr><th>Payments made for our film</th><td>${f.payments}</td></tr><tr><th>Pay links of our own</th><td>${f.links}</td></tr></table>
<p>Post-quantum signatures accepted by X Layer for all of this: ${n.checks}.</p><p>Contract: <a href="https://web3.okx.com/explorer/x-layer/evm/address/${esc(contract)}">${esc(contract)}</a>. No owner, no upgrade, no pause. Check all of it yourself: <code>npm run verify</code> in the <a href="https://github.com/swiftbotlabs/readback">source code</a>.</p>`;
}

export async function withText(request, env, url) {
  const page = await env.ASSETS.fetch(new Request(new URL('/', url), request));
  if (request.method !== 'GET' || !page.ok || !/html/.test(page.headers.get('content-type') || '')) return page;
  let html = LEAD + NEED;
  if (url.pathname === '/proof') {
    try { const r = await env.RELAY.get(env.RELAY.idFromName('one')).fetch('https://relay/api/numbers'); if (r.ok) html = numbersHtml(await r.json(), env.CONTRACT); } catch { /* the plain text stays */ }
  } else if (url.pathname === '/') html = LEAD + '<p>Get your own pay link in a minute, with no wallet app and no gas: <a href="/me">open one</a>. Pay suppliers from a company vault whose approver key is post-quantum (ML-DSA-65): <a href="/desk">open a vault</a>. <a href="/proof">Live numbers from the contract</a>. <a href="https://youtu.be/RN6qbAZJRFo">Film, 93 seconds</a>.</p><h2>Why the keys are post-quantum</h2><p>Every permission that decides where money may go is an ML-DSA-65 or SLH-DSA signature, checked by X Layer itself. A stolen wallet key cannot redirect a pay link, and no ordinary key can empty a vault.</p><h2>What it costs</h2><p>Getting paid is free. The payer adds 0.1%, at most 1 dollar per payment.</p>' + NEED;
  const out = new HTMLRewriter().on('#page', { element(e) { e.setInnerContent(html, { html: true }); } }).transform(page);
  const headers = new Headers(out.headers); headers.set('cache-control', 'no-cache'); headers.delete('etag');
  return new Response(out.body, { status: 200, headers });
}
