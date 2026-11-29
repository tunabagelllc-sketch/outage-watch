const { makeEnv } = require('./mock');
const assert = require('assert');
let pass = 0;
function ok(cond, msg) { assert.ok(cond, msg); pass++; console.log('  ok -', msg); }

// polyline encoder for fixtures
function enc(points) {
  let out = '', pl = 0, pg = 0;
  const e = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  points.forEach(([la, ln]) => { const a = Math.round(la * 1e5), b = Math.round(ln * 1e5); out += e(a - pl) + e(b - pg); pl = a; pg = b; });
  return out;
}
function qk(lat, lng, z) { const s = Math.sin(lat * Math.PI / 180), n = 2 ** z; const x = Math.floor((lng + 180) / 360 * n), y = Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n); let q = ''; for (let i = z; i > 0; i--) { let d = 0, m = 1 << (i - 1); if (x & m) d++; if (y & m) d += 2; q += d; } return q; }

const HOME = [40.0821, -74.2097];          // test address
const OUT_PT = [40.0827, -74.2097];        // ~67 m north
const tiles = {};
function setOutage(on) {
  for (const k in tiles) delete tiles[k];
  if (!on) return;
  tiles[qk(OUT_PT[0], OUT_PT[1], 13)] = [{ id: '13-0', title: 'Area Outage', desc: { n_out: 1, cust_a: { val: 19, mask: 20 }, cause: { 'EN-US': 'Tree contact', orig: 'Tree contact' }, crew_status: { orig: 'Crew assigned' }, etr: '2026-11-29T23:00:00Z', cluster: false }, geom: { p: [enc([OUT_PT])] } }];
  // same id in a neighbouring tile, different outage (ids are per tile)
  const far = [40.1, -74.17];
  tiles[qk(far[0], far[1], 13)] = (tiles[qk(far[0], far[1], 13)] || []).concat([{ id: '13-0', title: 'Area Outage', desc: { n_out: 1, cust_a: { val: 300 }, cause: { orig: 'x' }, crew_status: { orig: 'y' }, etr: 'ETR-NULL' }, geom: { p: [enc([far])], a: [enc([[far[0] - .01, far[1] - .01], [far[0] + .01, far[1] - .01], [far[0] + .01, far[1] + .01], [far[0] - .01, far[1] + .01]])] } }]);
}

const geocode = (q) => q.includes('nowhere') ? { status: 'ZERO_RESULTS', results: [] } : { status: 'OK', results: [
  { formatted_address: '123 Main St, Lakewood, NJ 08701, USA', geometry: { location: { lat: HOME[0], lng: HOME[1] } }, types: ['street_address'], address_components: [{ short_name: 'NJ', types: ['administrative_area_level_1'] }] },
  { formatted_address: 'Main St, Brooklyn, NY, USA', geometry: { location: { lat: 40.6, lng: -73.9 } }, types: ['route'], partial_match: true, address_components: [{ short_name: 'NY', types: ['administrative_area_level_1'] }] }] };

const env = makeEnv({ tiles, geocode });
const C = env.ctx;
const vm = require('vm');
const fresh = (c) => { vm.runInContext('delete App', c || C); };           // simulate a new Apps Script execution
const api = (a, args) => { fresh(); return C.api(a, args); };

console.log('setup');
const msg = C.setup();
ok(/JCP&L data: OK/.test(msg), 'setup reaches JCP&L data: ' + msg);
ok(env.triggers.length === 1 && env.triggers[0].n === 5, 'one 5-minute trigger');
C.setup();
ok(env.triggers.length === 1, 're-running setup keeps one trigger');
ok(env.sheets['Users'][1][0] === 'tunabagelllc@gmail.com' && env.sheets['Users'][1][2] === 'admin', 'owner is admin');
ok(env.sheets['Users'].length === 2, 'owner not duplicated');
ok(!env.sheets['Settings'].some(r => r[0] === 'Alert email'), 'old Alert email row removed');
ok(env.sheets['Recipients'].length === 2, 'owner on alert list once');
ok(env.sheets['Addresses'][0][0] === 'Id', 'Addresses tab got new columns');

console.log('auth');
ok(api('listAddresses', {}).auth === true, 'no token -> auth error');
ok(api('listAddresses', { token: 'x'.repeat(64) }).auth === true, 'bad token -> auth error');
let r = api('requestPin', { email: 'bad' });
ok(!r.ok && /valid email/.test(r.error), 'invalid email rejected');
r = api('requestPin', { email: ' TunaBagelLLC@gmail.com ', device: 'Chrome on Windows' });
ok(r.ok && r.data.state === 'sent', 'owner gets PIN');
const pinMail = env.mails[env.mails.length - 1];
const pin = pinMail.subject.match(/(\d{6})/)[1];
ok(pinMail.to === 'tunabagelllc@gmail.com', 'PIN emailed to the owner');
r = api('requestPin', { email: 'tunabagelllc@gmail.com' });
ok(!r.ok && /just sent/.test(r.error), 'PIN rate limit');
r = api('verifyPin', { email: 'tunabagelllc@gmail.com', pin: pin === '000000' ? '111111' : '000000' });
ok(!r.ok && /4 tries left/.test(r.error), 'wrong PIN counted');
r = api('verifyPin', { email: 'tunabagelllc@gmail.com', pin, device: 'Chrome on Windows' });
ok(r.ok && r.data.token && r.data.me.role === 'admin', 'right PIN logs in as admin');
const T = r.data.token;
ok(!env.sheets['Sessions'].some(row => row.includes(T)), 'raw token is not stored in the sheet');
r = api('verifyPin', { email: 'tunabagelllc@gmail.com', pin });
ok(!r.ok && /expired/.test(r.error), 'PIN works only once');
ok(env.sheets['Users'][1][4] instanceof Date, 'last login recorded');
ok(api('whoami', { token: T }).data.email === 'tunabagelllc@gmail.com', 'session works');
for (const k in env.cache) if (k.startsWith('ses:')) delete env.cache[k];
ok(api('whoami', { token: T }).ok, 'session works after cache expiry (read from sheet)');

console.log('new user flow');
r = api('requestPin', { email: 'moshe@example.com', name: 'Moshe', device: 'Safari on iPhone' });
ok(r.ok && r.data.state === 'pending', 'unknown email -> pending');
ok(env.mails.some(m => /asked for access/.test(m.subject) && m.to === 'tunabagelllc@gmail.com'), 'admin emailed about the request');
r = api('requestPin', { email: 'moshe@example.com' });
ok(r.data.state === 'pending', 'still pending, no PIN');
ok(api('listUsers', { token: T }).data[0].status === 'pending', 'pending listed first');
r = api('setUser', { token: T, email: 'moshe@example.com', status: 'approved' });
ok(r.ok && env.mails.some(m => m.to === 'moshe@example.com' && /now have access/.test(m.subject)), 'approve emails the user');
r = api('requestPin', { email: 'moshe@example.com' });
ok(r.data.state === 'sent', 'approved user gets a PIN');
const p2 = env.mails[env.mails.length - 1].subject.match(/(\d{6})/)[1];
let T2 = api('verifyPin', { email: 'moshe@example.com', pin: p2 }).data.token;
ok(api('whoami', { token: T2 }).data.role === 'user', 'Moshe logged in as user');
ok(api('listUsers', { token: T2 }).error === 'Only admins can do that.', 'user cannot open admin pages');
ok(!api('setUser', { token: T, email: 'tunabagelllc@gmail.com', role: 'user' }).ok, 'admin cannot demote self');
ok(!api('setUser', { token: T, email: 'tunabagelllc@gmail.com', status: 'blocked' }).ok, 'admin cannot block self');
api('setUser', { token: T, email: 'moshe@example.com', status: 'blocked' });
ok(api('whoami', { token: T2 }).auth === true, 'blocked user is logged out at once');
ok(api('requestPin', { email: 'moshe@example.com' }).data.state === 'blocked', 'blocked user gets no PIN');
api('setUser', { token: T, email: 'moshe@example.com', status: 'approved' });
for (const k in env.cache) if (k.startsWith('pinrl:')) delete env.cache[k];
ok(api('requestPin', { email: 'moshe@example.com' }).data.state === 'sent', 're-approved user gets a PIN again');
T2 = api('verifyPin', { email: 'moshe@example.com', pin: env.mails[env.mails.length - 1].subject.match(/(\d{6})/)[1] }).data.token;
r = api('addUser', { token: T, email: 'leah@example.com', name: '=HYPERLINK("x")', role: 'user', notify: true });
ok(r.ok && env.sheets['Users'].some(row => row[0] === 'leah@example.com' && String(row[1]).startsWith("'")), 'formula-looking names are made safe');
ok(env.mails.some(m => m.to === 'leah@example.com'), 'added user emailed the link');
ok(!api('addUser', { token: T, email: 'leah@example.com' }).ok, 'duplicate user rejected');
ok(api('removeUser', { token: T, email: 'leah@example.com' }).ok, 'remove user');

console.log('addresses');
r = api('lookupAddress', { token: T2, q: '123 main st lakewood' });
ok(r.ok && r.data.results.length === 2 && r.data.results[0].exact && r.data.results[0].nj, 'lookup returns exact NJ match');
ok(!r.data.results[1].exact && !r.data.results[1].nj && r.data.results[1].partial, 'second result flagged approximate / not NJ / partial');
ok(api('lookupAddress', { token: T2, q: 'nowhere at all' }).data.results.length === 0, 'no results case');
ok(!api('lookupAddress', { token: T2, q: 'ab' }).ok, 'too-short lookup rejected');
setOutage(true);
const lid = r.data.id;
ok(!api('addAddress', { token: T2, lookupId: 'nope', index: 0 }).ok, 'add needs a real lookup');
r = api('addAddress', { token: T2, lookupId: lid, index: 0, name: 'Office' });
ok(r.ok, 'address added');
let a = r.data.items[0];
ok(a.name === 'Office' && a.address.startsWith('123 Main') && a.exact, 'saved with Google formatted address');
ok(a.pct >= 85 && a.status === 'Likely out', 'first check ran: ' + a.pct + '% ' + a.status);
ok(/ft away/.test(a.nearest) && a.customers === 'fewer than 20' && a.cause === 'Tree contact', 'details: ' + a.nearest);
ok(env.mails.some(m => /Power likely OUT: Office/.test(m.subject) && m.to === 'tunabagelllc@gmail.com'), 'alert emailed to alert list');
ok(!api('addAddress', { token: T2, lookupId: lid, index: 0 }).ok, 'duplicate address rejected');
const before = env.mails.length;
fresh(); C.checkOutages();
ok(env.mails.length === before, 'no repeat alert while still out');
setOutage(false);
fresh(); C.checkOutages();
ok(env.mails.some(m => /RESTORED: Office/.test(m.subject)), 'restored email when outage clears');
a = api('listAddresses', { token: T2 }).data.items[0];
ok(a.pct === 0 && a.status === 'Likely on' && a.nearest === 'None nearby', 'back to likely on');
ok(api('renameAddress', { token: T2, id: a.id, name: 'Main office' }).data.items[0].name === 'Main office', 'rename');

console.log('alert list & settings');
r = api('addRecipient', { token: T, email: 'ops@example.com', name: 'Ops' });
ok(r.ok && r.data.length === 2, 'recipient added');
ok(!api('addRecipient', { token: T, email: 'ops@example.com' }).ok, 'duplicate recipient rejected');
api('setRecipient', { token: T, email: 'ops@example.com', active: false });
r = api('testAlert', { token: T });
ok(r.ok && r.data.sent === 1, 'test alert skips inactive recipient');
api('setRecipient', { token: T, email: 'ops@example.com', active: true });
setOutage(true); fresh(); C.checkOutages();
ok(env.mails.some(m => /OUT: Main office/.test(m.subject) && m.to.includes('ops@example.com') && m.to.includes('tunabagelllc')), 'alerts go to the whole active list');
ok(!api('saveSettings', { token: T, alertAt: 40, clearAt: 60, reach: 60, minReach: 150 }).ok, 'clear must be below alert');
r = api('saveSettings', { token: T, alertAt: 70, clearAt: 15, reach: 80, minReach: 200 });
ok(r.ok && r.data.alertAt === 70 && r.data.reach === 80, 'settings saved');
ok(api('getSettings', { token: T }).data.lastRun !== '', 'last run shown');
ok(api('listLoginLog', { token: T }).data.some(x => x.event === 'Wrong PIN'), 'login log has wrong-PIN entries');
ok(api('removeAddress', { token: T2, id: a.id }).data.items.length === 0, 'remove address');

console.log('per-address alerts');
r = api('lookupAddress', { token: T, q: '123 main st lakewood' });
r = api('addAddress', { token: T, lookupId: r.data.id, index: 0, name: 'Home' });
let home = r.data.items.find(x => x.name === 'Home');
ok(home.alertTo.mode === 'all', 'new address alerts everyone by default');
let opts = api('alertOptions', { token: T2 }).data;
ok(opts.some(o => o.email === 'ops@example.com') && opts.some(o => o.me && o.email === 'moshe@example.com' && !o.onList), 'options = alert list + me');
ok(!api('setAddressAlerts', { token: T2, id: home.id, mode: 'some', emails: ['stranger@evil.com'] }).ok, 'cannot add an email outside the list');
ok(!api('setAddressAlerts', { token: T2, id: home.id, mode: 'some', emails: [] }).ok, 'some needs at least one person');
r = api('setAddressAlerts', { token: T2, id: home.id, mode: 'some', emails: ['moshe@example.com'] });
ok(r.ok && r.data.items.find(x => x.id === home.id).alertTo.emails[0] === 'moshe@example.com', 'Home alerts only Moshe');
ok(r.data.people['moshe@example.com'] === 'Moshe', 'names come with the list');
setOutage(false); fresh(); C.checkOutages();
setOutage(true); let n0 = env.mails.length; fresh(); C.checkOutages();
let sent = env.mails.slice(n0);
ok(sent.some(m => /OUT: Home/.test(m.subject) && m.to === 'moshe@example.com'), 'Home alert went only to Moshe');
ok(!sent.some(m => /Home/.test(m.subject) && m.to.includes('ops@example.com')), 'nobody else got the Home alert');
api('setAddressAlerts', { token: T, id: home.id, mode: 'none' });
setOutage(false); n0 = env.mails.length; fresh(); C.checkOutages();
ok(!env.mails.slice(n0).some(m => /Home/.test(m.subject)), 'muted address sends nothing');
api('setUser', { token: T, email: 'moshe@example.com', status: 'blocked' });
api('setAddressAlerts', { token: T, id: home.id, mode: 'all' });
ok(api('setAddressAlerts', { token: T, id: home.id, mode: 'some', emails: ['moshe@example.com'] }).ok === false, 'blocked user cannot be picked');
api('setUser', { token: T, email: 'moshe@example.com', status: 'approved' });
for (const k in env.cache) if (k.startsWith('pinrl:')) delete env.cache[k];
api('requestPin', { email: 'moshe@example.com' });
T2 = api('verifyPin', { email: 'moshe@example.com', pin: env.mails[env.mails.length - 1].subject.match(/(\d{6})/)[1] }).data.token;

console.log('map');
setOutage(true);
r = api('mapData', { token: T2, s: 40.05, w: -74.25, n: 40.12, e: -74.15 });
ok(r.ok && r.data.total >= 2 && r.data.zoom >= 11, 'town view: ' + r.data.total + ' outages at zoom ' + r.data.zoom);
ok(r.data.outages.some(o => o.area && o.area.length === 4), 'area outlines included up close');
ok(r.data.customers >= 319, 'customer total');
r = api('mapData', { token: T2, s: 39.7, w: -75.2, n: 41.2, e: -73.95 });
ok(r.ok && r.data.zoom === 9, 'all-NJ view uses the wide zoom');
ok(!api('mapData', { token: T2, s: 'x' }).ok, 'bad area rejected');
ok(api('mapData', {}).auth, 'map needs login');

console.log('sessions');
ok(api('signOutUser', { token: T, email: 'moshe@example.com' }).ok, 'admin logs Moshe out everywhere');
ok(api('whoami', { token: T2 }).auth, 'Moshe token dead');
ok(api('logout', { token: T }).ok && api('whoami', { token: T }).auth, 'logout kills own token');

console.log('JSON API for the GitHub Pages site');
fresh(); let jr = JSON.parse(C.doGet({ parameter: { action: 'requestPin', args: JSON.stringify({ email: 'bad' }) } }).text);
ok(jr.ok === false && /valid email/.test(jr.error), 'GET ?action= answers JSON');
fresh(); jr = JSON.parse(C.doGet({ parameter: { action: 'whoami', args: '{not json' } }).text);
ok(jr.auth === true, 'bad args handled, still needs login');
ok(env.mails.some(m => /script\.google\.com\/macros\/s\//.test(m.body)), 'emails link to the site');

console.log('web page + loader resilience');
fresh(); const page = C.doGet({});
ok(/<title>Outage Watch<\/title>/.test(page.html), 'doGet serves the page');
// GitHub down -> last good copy
const env2 = makeEnv({ tiles, geocode });
env2.ctx.setup();
for (const k in env2.cache) delete env2.cache[k];
env2.opts.githubDown = true;
fresh(env2.ctx);
ok(/Outage Watch/.test(env2.ctx.doGet({}).html), 'GitHub down: page served from saved copy');
// broken new version -> falls back
env2.opts.githubDown = false;
const fs = require('fs'), os = require('os'), path = require('path');
const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-'));
fs.writeFileSync(path.join(bad, 'app.js'), 'var App = (function(){ syntax error here');
fs.copyFileSync(require('path').join(__dirname, '../index.html'), path.join(bad, 'index.html'));
env2.opts.srcDir = bad;
for (const k in env2.cache) delete env2.cache[k];
fresh(env2.ctx);
ok(env2.ctx.api('whoami', {}).auth === true, 'broken push: last working app.js still answers');
ok(env2.sheets['Log'].some(r => /failed/.test(r[1])), 'broken push is logged');
// JCP&L blocked
const env3 = makeEnv({ tiles, geocode, kubraDown: true });
ok(/FAILED/.test(env3.ctx.setup()), 'setup reports when JCP&L data cannot be read');

console.log('\n' + pass + ' checks passed');

// Google's HTML service treats "//" as a comment even inside strings, so the page script must never contain it
{
  const html = require('fs').readFileSync(require('path').join(__dirname, '../index.html'), 'utf8');
  const bad = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].flatMap(m => m[1].split('\n')).filter(l => l.includes('//') && !l.trim().startsWith('//'));
  ok(bad.length === 0, 'page script has no "//" that Google would cut' + (bad.length ? ': ' + bad[0].trim().slice(0, 80) : ''));
}
