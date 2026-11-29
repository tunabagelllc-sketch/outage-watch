// Drives index.html in jsdom, with google.script.run wired to the mocked server.
const { JSDOM } = require('jsdom');
const fs = require('fs'), vm = require('vm');
const { makeEnv } = require('./mock');
const assert = require('assert');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log('  ok -', m); };
const wait = (ms) => new Promise(r => setTimeout(r, ms || 30));

const HOME = [40.0821, -74.2097];
const geocode = () => ({ status: 'OK', results: [
  { formatted_address: '123 Main St, Lakewood, NJ 08701, USA', geometry: { location: { lat: HOME[0], lng: HOME[1] } }, types: ['street_address'], address_components: [{ short_name: 'NJ', types: ['administrative_area_level_1'] }] },
  { formatted_address: 'Main St, Toms River, NJ, USA', geometry: { location: { lat: 39.95, lng: -74.2 } }, types: ['route'], address_components: [{ short_name: 'NJ', types: ['administrative_area_level_1'] }] }] });
const env = makeEnv({ tiles: {}, geocode });
env.ctx.setup();

function page(storage) {
  const html = fs.readFileSync(require('path').join(__dirname, '../index.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://n-test.googleusercontent.com/', pretendToBeVisual: true });
  const w = dom.window;
  if (storage) Object.keys(storage).forEach(k => w.localStorage.setItem(k, storage[k]));
  w.google = { script: { get run() {
    let ok, fail;
    const runner = {
      withSuccessHandler(f) { ok = f; return runner; },
      withFailureHandler(f) { fail = f; return runner; },
      api(action, args) {
        setTimeout(() => {
          try { vm.runInContext('delete App', env.ctx); const r = env.ctx.api(action, JSON.parse(JSON.stringify(args))); ok(JSON.parse(JSON.stringify(r))); }
          catch (e) { fail(e); }
        }, 5);
      }
    };
    return runner;
  } } };
  w.scrollTo = () => {};
  w.__drawn = { markers: 0, circles: 0, polys: 0, views: [] };
  const D = w.__drawn, layer = () => ({ addTo() { return this; }, bindPopup() { return this; } });
  const group = () => ({ items: 0, addTo() { return this; }, clearLayers() { this.items = 0; } });
  w.L = {
    map: () => ({ _h: {}, on(ev, f) { this._h[ev] = f; }, setView(c, z) { D.views.push(['set', c, z]); this.c = c; this.z = z; if (this._h.moveend) this._h.moveend(); return this; },
      fitBounds(b) { D.views.push(['fit', b]); if (this._h.moveend) this._h.moveend(); return this; },
      getBounds: () => ({ getSouth: () => 40.05, getWest: () => -74.25, getNorth: () => 40.12, getEast: () => -74.15 }),
      getCenter() { return this.c || [40, -74]; }, getZoom() { return this.z || 12; }, remove() {}, removeLayer() {} }),
    tileLayer: () => layer(), layerGroup: () => group(), divIcon: (o) => o,
    marker: () => { D.markers++; return layer(); }, circleMarker: () => { D.circles++; return layer(); }, polygon: () => { D.polys++; return layer(); }
  };
  const errors = [];
  w.addEventListener('error', e => errors.push(e.message));
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1];
  w.eval(script);
  return { w, d: w.document, errors };
}
const $ = (p, s) => p.d.querySelector(s);
const text = (p) => p.d.querySelector('#app').textContent.replace(/\s+/g, ' ');
async function submit(p, form) { $(p, form).dispatchEvent(new p.w.Event('submit', { cancelable: true })); await wait(60); }
async function click(p, sel) { $(p, sel).click(); await wait(60); }
function lastPin(to) { return env.mails.filter(m => m.to === to).pop().subject.match(/(\d{6})/)[1]; }

(async () => {
  console.log('login');
  let p = page();
  await wait();
  ok(/Email me a PIN/.test(text(p)), 'login screen shows');
  $(p, '#email').value = 'TunaBagelLLC@gmail.com';
  await submit(p, '#f-email');
  ok($(p, '#pin') && /We emailed a 6-digit PIN/.test(text(p)), 'PIN step shows');
  $(p, '#pin').value = '000001';
  await submit(p, '#f-pin');
  ok(/Wrong PIN/.test(text(p)), 'wrong PIN message shows');
  $(p, '#pin').value = lastPin('tunabagelllc@gmail.com');
  await submit(p, '#f-pin');
  await wait(100);
  ok(/Watch an address/.test(text(p)) && /Log out/.test(text(p)), 'logged in, addresses page');
  ok(/Users/.test(text(p)) && /Alert list/.test(text(p)), 'admin sees admin tabs');
  const token = p.w.localStorage.getItem('ow_token');
  ok(token && token.length > 40, 'token saved on device');

  console.log('stays logged in');
  p = page({ ow_token: token });
  await wait(120);
  ok(/Check now/.test(text(p)), 'reopening the page skips login');

  console.log('add address');
  $(p, '#a-name').value = 'Office';
  $(p, '#a-q').value = '123 main st lakewood';
  await submit(p, '#f-look');
  ok(p.d.querySelectorAll('input[name=pick]').length === 2, 'two Google matches to pick from');
  ok(/Exact address/.test(text(p)) && /Approximate/.test(text(p)), 'exact vs approximate badges');
  await click(p, '#b-add');
  ok(/Pick one of the addresses/.test(text(p)), 'must pick a match');
  p.d.querySelector('input[name=pick][value="0"]').checked = true;
  await click(p, '#b-add');
  await wait(100);
  ok(/Address added/.test(text(p)) && /123 Main St, Lakewood/.test(text(p)) && /Office/.test(text(p)), 'address card shows');
  ok(/0%/.test(text(p)) && /Likely on/.test(text(p)), 'scored right away (no outage)');

  console.log('rename & remove');
  await click(p, '[data-more]'); await click(p, '[data-rename]');
  $(p, '#rn').value = 'Main office';
  await click(p, '#rn-save');
  ok(/Main office/.test(text(p)), 'renamed');
  await click(p, '[data-more]'); await click(p, '[data-rm]');
  ok(/Yes, stop watching/.test(text(p)), 'remove asks to confirm');
  await click(p, '[data-cancel]');
  ok(/Main office/.test(text(p)), 'cancel keeps it');

  console.log('compact card, menu & share');
  ok(!/Nearest outage/.test(text(p)), 'card is compact (details hidden)');
  await click(p, '[data-open]');
  ok(/Nearest outage|No JCP&L outage/.test(text(p)), 'tap card shows details');
  await click(p, '[data-open]');
  await click(p, '[data-more]');
  ok($(p, '.menu') && /Who gets alerts/.test(text(p)) && /Rename/.test(text(p)) && /Remove/.test(text(p)), 'three-dot menu');
  await click(p, '[data-more]');
  ok(!$(p, '.menu'), 'menu closes');
  await click(p, '[data-share]');
  ok($(p, '.sheet') && /Power likely ON/.test($(p, '.sheet .preview').textContent) && /Main office/.test($(p, '.sheet .preview').textContent), 'share sheet with message');
  const wa = [...p.d.querySelectorAll('.sheet a')].map(a => a.getAttribute('href'));
  ok(wa.some(h => h.startsWith('https://wa.me/?text=')) && wa.some(h => h.startsWith('sms:?body=')) && wa.some(h => h.startsWith('mailto:')), 'WhatsApp, text and email links');
  await click(p, '#sh-x');
  ok(!$(p, '.sheet'), 'share sheet closes');

  console.log('per-address alerts');
  await click(p, '[data-open]');
  ok(/Alerts: everyone on the alert list/.test(text(p)), 'details show who gets alerts');
  await click(p, '[data-more]'); await click(p, '[data-alerts]');
  await wait(60);
  ok($(p, '#ed') && p.d.querySelectorAll('input[name=ae]').length >= 1, 'alert picker opens with people');
  const meBox = p.d.querySelector('input[name=ae][value="tunabagelllc@gmail.com"]');
  meBox.checked = true; meBox.dispatchEvent(new p.w.Event('change'));
  ok(p.d.querySelector('input[name=am][value=some]').checked, 'ticking a person switches to "only these"');
  await click(p, '#ae-save');
  await wait(60);
  ok(/Alerts: You/.test(text(p)) && /Alert setting saved/.test(text(p)), 'saved: only me');
  await click(p, '[data-more]'); await click(p, '[data-alerts]'); await wait(60);
  p.d.querySelector('input[name=am][value=none]').checked = true;
  await click(p, '#ae-save'); await wait(60);
  ok(/Muted/.test(text(p)), 'muted');
  await click(p, '[data-more]'); await click(p, '[data-alerts]'); await wait(60);
  p.d.querySelector('input[name=am][value=all]').checked = true;
  await click(p, '#ae-save'); await wait(60);
  ok(/everyone on the alert list/.test(text(p)), 'back to everyone');

  console.log('map tab');
  await click(p, '[data-view=map]');
  await wait(250);
  ok(/Lakewood/.test(text(p)) && /Toms River/.test(text(p)) && /Howell/.test(text(p)) && /All/.test(text(p)), 'town buttons');
  ok(p.w.__drawn.markers >= 1, 'watched address pinned on the map');
  ok(/No JCP&L outages in this view|outage/.test($(p, '#mstat').textContent), 'status line: ' + $(p, '#mstat').textContent);
  await click(p, '[data-place="All"]');
  ok(p.w.__drawn.views.some(v => v[0] === 'fit'), 'All zooms out to the whole area');
  await click(p, '[data-place="Toms River"]');
  ok(p.w.__drawn.views.some(v => v[0] === 'set' && v[1][0] === 39.96), 'Toms River button moves the map');
  ok(p.w.localStorage.getItem('ow_place') === 'Toms River', 'remembers the last town');
  await click(p, '[data-view=addresses]');
  await wait(80);

  console.log('access request from someone new');
  const q = page();
  await wait();
  $(q, '#email').value = 'new@example.com'; $(q, '#name').value = 'New Person';
  await submit(q, '#f-email');
  ok(/request was sent/.test(text(q)), 'newcomer told to wait for approval');

  console.log('admin pages');
  p = page({ ow_token: token });
  await wait(150);
  ok(/1 person is waiting for approval/.test(text(p)), 'pending banner for admin');
  await click(p, '[data-view=users]');
  await wait(80);
  ok(/Waiting for approval/.test(text(p)) && /New Person/.test(text(p)), 'pending user listed');
  await click(p, '[data-approve]');
  await wait(80);
  ok(!/Waiting for approval/.test(text(p)) && /Last login: never/.test(text(p)), 'approved');
  $(p, '#u-email').value = 'helper@example.com'; $(p, '#u-name').value = 'Helper';
  await submit(p, '#f-user');
  await wait(60);
  ok(/Helper/.test(text(p)), 'add person from the site');

  await click(p, '[data-view=alerts]');
  await wait(80);
  ok(/Who gets alerts/.test(text(p)) && /tunabagelllc@gmail.com/.test(text(p)), 'alert list shows owner');
  $(p, '#r-email').value = 'ops@example.com'; $(p, '#r-name').value = 'Ops';
  await submit(p, '#f-rec');
  await wait(60);
  ok(/Ops/.test(text(p)), 'add alert email from the site');
  await click(p, '#b-test');
  await wait(60);
  ok(/Test alert sent to 2 emails/.test(text(p)), 'test alert');

  await click(p, '[data-view=activity]');
  await wait(80);
  ok(/Login log/.test(text(p)) && /Requested access/.test(text(p)) && /Wrong PIN/.test(text(p)), 'login log page');

  await click(p, '[data-view=settings]');
  await wait(80);
  $(p, '#s-alert').value = '60';
  await submit(p, '#f-set');
  await wait(60);
  ok(/Saved/.test(text(p)), 'settings saved from the site');

  console.log('plain user');
  const u = page();
  await wait();
  $(u, '#email').value = 'new@example.com';
  await submit(u, '#f-email');
  $(u, '#pin').value = lastPin('new@example.com');
  await submit(u, '#f-pin');
  await wait(120);
  ok(/Main office/.test(text(u)) && !/Alert list/.test(text(u)), 'user sees addresses, no admin tabs');

  console.log('log out');
  await click(p, '#b-out');
  await wait(60);
  ok(/Email me a PIN/.test(text(p)) && !p.w.localStorage.getItem('ow_token'), 'log out returns to login and forgets device');

  ok(p.errors.length + q.errors.length + u.errors.length === 0, 'no script errors: ' + [p.errors, q.errors, u.errors].join(' '));
  console.log('outside Google (GitHub Pages)');
  {
    const html = fs.readFileSync(require('path').join(__dirname, '../index.html'), 'utf8');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://tunabagelllc-sketch.github.io/outage-watch/', pretendToBeVisual: true });
    const w = dom.window, hits = [];
    w.scrollTo = () => {};
    w.fetch = async (url, opts) => {
      hits.push({ url, opts });
      const u = new URL(url);
      vm.runInContext('delete App', env.ctx);
      const out = env.ctx.doGet({ parameter: { action: u.searchParams.get('action'), args: u.searchParams.get('args') } });
      return { json: async () => JSON.parse(out.text) };
    };
    w.eval([...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1]);
    await wait(60);
    const P = { w, d: w.document };
    ok(/Email me a PIN/.test(text(P)), 'login shows without google.script.run');
    for (const k in env.cache) if (k.startsWith('pin')) delete env.cache[k];
    $(P, '#email').value = 'tunabagelllc@gmail.com';
    await submit(P, '#f-email'); await wait(60);
    $(P, '#pin').value = lastPin('tunabagelllc@gmail.com');
    await submit(P, '#f-pin'); await wait(150);
    ok(/Check now/.test(text(P)), 'logged in through the JSON API');
    ok(hits.length && hits.every(h => h.url.startsWith('https://script.google.com/macros/s/') && h.opts.credentials === 'omit'), 'calls go to the web app without Google cookies');
  }

  console.log('\n' + pass + ' page checks passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
