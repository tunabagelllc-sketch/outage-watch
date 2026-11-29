/**
 * Outage Watch - server code. Loaded at run time by loader.gs (pasted once into Apps Script).
 * Data lives in the bound Google Sheet; nobody needs to open it - everything is done on the website.
 *
 * Tabs (created by setup): Addresses, Users, Sessions, Login log, Recipients, Settings, Log
 */
var App = (function () {
  'use strict';

  // ---------- constants ----------
  var TZ = 'America/New_York';
  var KUBRA = 'https://kubra.io/';
  var STORMCENTER = KUBRA + 'stormcenter/api/v1/stormcenters/6c715f0e-bbec-465f-98cc-0b81623744be/views/fcd7c23d-de37-4471-8ca3-37c3260f94fa/';
  var LAYER = 'public/cluster-7/';
  var TILE_ZOOM = 13;
  var SESSION_DAYS = 90, PIN_MINUTES = 10, PIN_TRIES = 5, PINS_PER_HOUR = 5;
  var DAY = 86400000;
  // link used in emails (the Google web app link; GitHub Pages is not switched on)
  var SITE_URL = 'https://script.google.com/macros/s/AKfycbwURv_G3Dm8iPHhLuDowAtJiP_HjAqMXoqaKK2ZPdRn7548UfpLkVmhTUeljsg2_FLXug/exec';

  var T = {
    'Addresses': ['Id', 'Name', 'Address', 'Lat', 'Lng', 'Exact', 'Likelihood %', 'Status', 'Nearest outage',
                  'Customers out', 'Cause', 'Crew status', 'Est. restoration', 'Last checked', 'Alerted', 'Added by', 'Added at',
                  'Alert to'],
    'Users': ['Email', 'Name', 'Role', 'Status', 'Last login', 'Requested at', 'Approved by'],
    'Sessions': ['Token hash', 'Email', 'Created', 'Last seen', 'Expires', 'Device'],
    'Login log': ['Time', 'Email', 'Event', 'Device'],
    'Recipients': ['Email', 'Name', 'Active', 'Added by', 'Added at'],
    'Settings': ['Setting', 'Value', 'What it means'],
    'Log': ['Time', 'Message']
  };
  var SETTINGS = [
    ['Alert at %', 50, 'Email the alert list when an address reaches this likelihood.'],
    ['Clear at %', 10, 'Email "likely restored" when it drops back below this.'],
    ['Reach factor', 60, 'How far an outage reaches: metres x square root of customers out.'],
    ['Minimum reach (m)', 150, 'Even a 1-customer outage counts this far.']
  ];

  // ---------- sheet helpers ----------
  function ss_() {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
  }

  function sheet_(name) {
    var ss = ss_(), sh = ss.getSheetByName(name), h = T[name];
    if (!sh) sh = ss.insertSheet(name);
    var lastCol = sh.getLastColumn();
    var cur = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].slice(0, h.length) : [];
    if (cur.join('|') !== h.join('|')) {
      if (sh.getLastRow() <= 1) {
        sh.clear();
        sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
        sh.setFrozenRows(1);
      } else if (cur.length < h.length && cur.join('|') === h.slice(0, cur.length).join('|')) {
        sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');   // new columns added at the end
      }
    }
    return sh;
  }

  function read_(name) {
    var sh = sheet_(name), h = T[name], n = sh.getLastRow() - 1;
    var vals = n > 0 ? sh.getRange(2, 1, n, h.length).getValues() : [];
    return {
      sh: sh, h: h,
      rows: vals.map(function (r, i) {
        var o = { _row: i + 2 };
        h.forEach(function (k, j) { o[k] = r[j]; });
        return o;
      })
    };
  }

  function rowOf_(h, o) { return h.map(function (k) { return o[k] === undefined || o[k] === null ? '' : o[k]; }); }
  function write_(t, o) { t.sh.getRange(o._row, 1, 1, t.h.length).setValues([rowOf_(t.h, o)]); }
  function append_(name, o) { var sh = sheet_(name); sh.appendRow(rowOf_(T[name], o)); }
  function deleteRows_(t, list) {
    list.map(function (o) { return o._row; }).sort(function (a, b) { return b - a; })
      .forEach(function (r) { t.sh.deleteRow(r); });
  }
  function trim_(name, max) {
    var sh = sheet_(name), extra = sh.getLastRow() - 1 - max;
    if (extra > 0) sh.deleteRows(2, extra);
  }

  // ---------- small utils ----------
  function norm_(e) { return String(e || '').trim().toLowerCase(); }
  function validEmail_(e) { return e.length < 200 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i.test(e); }
  function clean_(s, max) {                       // user text -> safe cell text
    s = String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 120);
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  }
  function hash_(s) {
    return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));
  }
  function fmt_(d) {
    if (!d) return '';
    d = d instanceof Date ? d : new Date(d);
    if (isNaN(d.getTime())) return '';
    return Utilities.formatDate(d, TZ, 'MMM d, yyyy h:mm a');
  }
  function text_(v) { return v instanceof Date ? fmt_(v) : String(v == null ? '' : v); }
  function bool_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
  function appUrl_() { return SITE_URL; }
  function cache_() { return CacheService.getScriptCache(); }
  function props_() { return PropertiesService.getScriptProperties(); }
  function withLock_(fn) {
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return fn(); } finally { lock.releaseLock(); }
  }
  function securePin_() {
    var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now());
    var n = (((b[0] & 255) << 16) | ((b[1] & 255) << 8) | (b[2] & 255)) % 1000000;
    return ('000000' + n).slice(-6);
  }
  function shortId_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 10); }

  function logError(msg) {
    try { append_('Log', { 'Time': new Date(), 'Message': String(msg).slice(0, 1000) }); trim_('Log', 500); } catch (e) {}
  }
  function logLogin_(email, event, device) {
    append_('Login log', { 'Time': new Date(), 'Email': email, 'Event': event, 'Device': clean_(device, 120) });
    trim_('Login log', 3000);
  }
  function mail_(to, subject, body) {
    if (!to || (Array.isArray(to) && !to.length)) return;
    MailApp.sendEmail({ to: Array.isArray(to) ? to.join(',') : to, subject: subject, body: body, name: 'Outage Watch' });
  }

  // ---------- users & sessions ----------
  function findUser_(email) {
    var t = read_('Users'), u = null;
    t.rows.forEach(function (r) { if (norm_(r.Email) === email) u = r; });
    return { t: t, u: u };
  }
  function adminEmails_() {
    return read_('Users').rows.filter(function (r) { return r.Role === 'admin' && r.Status === 'approved'; })
      .map(function (r) { return norm_(r.Email); });
  }
  function me_(u) { return { email: norm_(u.Email), name: String(u.Name || ''), role: u.Role }; }

  function authErr_() { return new Error('AUTH: Please log in again.'); }

  function auth_(token, needAdmin) {
    if (!token || String(token).length < 40) throw authErr_();
    var h = hash_(String(token)), key = 'ses:' + h, email = cache_().get(key);
    if (!email) {
      var t = read_('Sessions'), s = null;
      t.rows.forEach(function (r) { if (r['Token hash'] === h) s = r; });
      if (!s || new Date(s.Expires).getTime() < Date.now()) throw authErr_();
      email = norm_(s.Email);
      s['Last seen'] = new Date();
      s.Expires = new Date(Date.now() + SESSION_DAYS * DAY);       // stays logged in while used
      write_(t, s);
      cache_().put(key, email, 1800);
    }
    var u = findUser_(email).u;
    if (!u || u.Status !== 'approved') { cache_().remove(key); throw authErr_(); }
    if (needAdmin && u.Role !== 'admin') throw new Error('Only admins can do that.');
    return u;
  }

  function revokeSessions_(email) {
    var t = read_('Sessions');
    var mine = t.rows.filter(function (r) { return norm_(r.Email) === email; });
    mine.forEach(function (r) { cache_().remove('ses:' + r['Token hash']); });
    deleteRows_(t, mine);
    return mine.length;
  }

  function requestPin(a) {
    var email = norm_(a.email);
    if (!validEmail_(email)) throw new Error('Enter a valid email address.');
    return withLock_(function () {
      var f = findUser_(email), u = f.u;
      if (!u) {
        var name = clean_(a.name, 80);
        append_('Users', { 'Email': email, 'Name': name, 'Role': 'user', 'Status': 'pending', 'Requested at': new Date() });
        logLogin_(email, 'Requested access', a.device);
        mail_(adminEmails_(), 'Outage Watch: ' + (name || email) + ' asked for access',
          (name ? name + '\n' : '') + email + ' asked to use Outage Watch.\n\nApprove or block them on the Users page:\n' + appUrl_());
        return { state: 'pending' };
      }
      if (u.Status === 'blocked') return { state: 'blocked' };
      if (u.Status !== 'approved') return { state: 'pending' };

      var c = cache_();
      if (c.get('pinrl:' + email)) throw new Error('A PIN was just sent. Check your email, or wait a minute to ask for another.');
      var hr = Number(c.get('pinhr:' + email) || 0);
      if (hr >= PINS_PER_HOUR) throw new Error('Too many PINs asked for. Try again in an hour.');
      var pin = securePin_();
      c.put('pin:' + email, JSON.stringify({ h: hash_(pin + '|' + email), tries: 0 }), PIN_MINUTES * 60);
      c.put('pinrl:' + email, '1', 60);
      c.put('pinhr:' + email, String(hr + 1), 3600);
      mail_(email, 'Your Outage Watch PIN: ' + pin,
        'Your Outage Watch PIN is ' + pin + '\n\nIt works for ' + PIN_MINUTES + ' minutes. If you did not ask for it, you can ignore this email.');
      logLogin_(email, 'PIN sent', a.device);
      return { state: 'sent' };
    });
  }

  function verifyPin(a) {
    var email = norm_(a.email), pin = String(a.pin || '').replace(/\D/g, '');
    return withLock_(function () {
      var c = cache_(), key = 'pin:' + email, raw = c.get(key);
      if (!raw) throw new Error('That PIN has expired. Ask for a new one.');
      var p = JSON.parse(raw);
      if (hash_(pin + '|' + email) !== p.h) {
        p.tries++;
        logLogin_(email, 'Wrong PIN', a.device);
        if (p.tries >= PIN_TRIES) { c.remove(key); throw new Error('Too many wrong tries. Ask for a new PIN.'); }
        c.put(key, JSON.stringify(p), PIN_MINUTES * 60);
        throw new Error('Wrong PIN. ' + (PIN_TRIES - p.tries) + ' tries left.');
      }
      c.remove(key);
      var f = findUser_(email);
      if (!f.u || f.u.Status !== 'approved') throw new Error('Your access is not approved.');
      var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
      var now = new Date();
      append_('Sessions', { 'Token hash': hash_(token), 'Email': email, 'Created': now, 'Last seen': now,
                            'Expires': new Date(now.getTime() + SESSION_DAYS * DAY), 'Device': clean_(a.device, 120) });
      f.u['Last login'] = now;
      write_(f.t, f.u);
      logLogin_(email, 'Logged in', a.device);
      return { token: token, me: me_(f.u) };
    });
  }

  function logout(a) {
    var h = hash_(String(a.token)), t = read_('Sessions');
    var mine = t.rows.filter(function (r) { return r['Token hash'] === h; });
    cache_().remove('ses:' + h);
    deleteRows_(t, mine);
    return true;
  }

  function whoami(a, u) { return me_(u); }

  // ---------- users (admin) ----------
  function listUsers() {
    var counts = {};
    read_('Sessions').rows.forEach(function (r) {
      if (new Date(r.Expires).getTime() > Date.now()) counts[norm_(r.Email)] = (counts[norm_(r.Email)] || 0) + 1;
    });
    var order = { pending: 0, approved: 1, blocked: 2 };
    return read_('Users').rows.map(function (r) {
      var e = norm_(r.Email);
      return { email: e, name: String(r.Name || ''), role: r.Role || 'user', status: r.Status || 'pending',
               lastLogin: fmt_(r['Last login']), requested: fmt_(r['Requested at']),
               approvedBy: String(r['Approved by'] || ''), devices: counts[e] || 0 };
    }).sort(function (a, b) { return (order[a.status] - order[b.status]) || a.email.localeCompare(b.email); });
  }

  function addUser(a, me) {
    var email = norm_(a.email);
    if (!validEmail_(email)) throw new Error('Enter a valid email address.');
    var role = a.role === 'admin' ? 'admin' : 'user';
    withLock_(function () {
      var f = findUser_(email);
      if (f.u) throw new Error('That email is already on the list.');
      append_('Users', { 'Email': email, 'Name': clean_(a.name, 80), 'Role': role, 'Status': 'approved',
                         'Requested at': new Date(), 'Approved by': norm_(me.Email) });
    });
    if (a.notify) mail_(email, 'You now have access to Outage Watch',
      'You can sign in to Outage Watch here:\n' + appUrl_() + '\n\nSign in with this email address. A PIN will be emailed to you.');
    return listUsers();
  }

  function setUser(a, me) {
    var email = norm_(a.email), self = email === norm_(me.Email);
    var f = findUser_(email);
    if (!f.u) throw new Error('User not found.');
    var was = f.u.Status;
    if (a.status) {
      if (['approved', 'pending', 'blocked'].indexOf(a.status) < 0) throw new Error('Bad status.');
      if (self && a.status !== 'approved') throw new Error("You can't block yourself.");
      f.u.Status = a.status;
      if (a.status === 'approved' && was !== 'approved') f.u['Approved by'] = norm_(me.Email);
    }
    if (a.role) {
      if (['admin', 'user'].indexOf(a.role) < 0) throw new Error('Bad role.');
      if (self && a.role !== 'admin') throw new Error("You can't remove your own admin rights.");
      f.u.Role = a.role;
    }
    if (a.name !== undefined) f.u.Name = clean_(a.name, 80);
    write_(f.t, f.u);
    if (f.u.Status === 'blocked') revokeSessions_(email);
    if (a.status === 'approved' && was !== 'approved') {
      mail_(email, 'You now have access to Outage Watch',
        'You can sign in to Outage Watch here:\n' + appUrl_() + '\n\nSign in with this email address. A PIN will be emailed to you.');
      logLogin_(email, 'Approved by ' + norm_(me.Email), '');
    }
    if (a.status === 'blocked' && was !== 'blocked') logLogin_(email, 'Blocked by ' + norm_(me.Email), '');
    return listUsers();
  }

  function removeUser(a, me) {
    var email = norm_(a.email);
    if (email === norm_(me.Email)) throw new Error("You can't remove yourself.");
    var f = findUser_(email);
    if (f.u) deleteRows_(f.t, [f.u]);
    revokeSessions_(email);
    logLogin_(email, 'Removed by ' + norm_(me.Email), '');
    return listUsers();
  }

  function signOutUser(a, me) {
    var n = revokeSessions_(norm_(a.email));
    logLogin_(norm_(a.email), 'Signed out of ' + n + ' device(s) by ' + norm_(me.Email), '');
    return listUsers();
  }

  function listLoginLog(a) {
    var rows = read_('Login log').rows.slice(-300).reverse();
    return rows.map(function (r) { return { time: fmt_(r.Time), email: String(r.Email || ''), event: String(r.Event || ''), device: String(r.Device || '') }; });
  }

  // ---------- alert recipients (admin) ----------
  function listRecipients() {
    return read_('Recipients').rows.map(function (r) {
      return { email: norm_(r.Email), name: String(r.Name || ''), active: bool_(r.Active), addedBy: String(r['Added by'] || '') };
    });
  }
  function activeRecipients_() { return listRecipients().filter(function (r) { return r.active; }).map(function (r) { return r.email; }); }

  function addRecipient(a, me) {
    var email = norm_(a.email);
    if (!validEmail_(email)) throw new Error('Enter a valid email address.');
    withLock_(function () {
      if (listRecipients().some(function (r) { return r.email === email; })) throw new Error('That email is already on the alert list.');
      append_('Recipients', { 'Email': email, 'Name': clean_(a.name, 80), 'Active': true, 'Added by': norm_(me.Email), 'Added at': new Date() });
    });
    return listRecipients();
  }
  function setRecipient(a) {
    var t = read_('Recipients'), email = norm_(a.email);
    t.rows.forEach(function (r) {
      if (norm_(r.Email) !== email) return;
      if (a.active !== undefined) r.Active = !!a.active;
      if (a.name !== undefined) r.Name = clean_(a.name, 80);
      write_(t, r);
    });
    return listRecipients();
  }
  function removeRecipient(a) {
    var t = read_('Recipients'), email = norm_(a.email);
    deleteRows_(t, t.rows.filter(function (r) { return norm_(r.Email) === email; }));
    return listRecipients();
  }
  function testAlert(a, me) {
    var to = activeRecipients_();
    if (!to.length) throw new Error('No active emails on the alert list.');
    mail_(to, 'Outage Watch test alert', 'This is a test from Outage Watch, sent by ' + norm_(me.Email) + '.\nReal alerts will look like this, with the address, likelihood and JCP&L details.\n\n' + appUrl_());
    return { sent: to.length };
  }

  // ---------- settings (admin) ----------
  function settings_() {
    var map = {};
    read_('Settings').rows.forEach(function (r) { map[r.Setting] = r.Value; });
    return { alertAt: Number(map['Alert at %']) || 50, clearAt: Number(map['Clear at %']) || 10,
             reach: Number(map['Reach factor']) || 60, minReach: Number(map['Minimum reach (m)']) || 150 };
  }
  function getSettings() {
    var s = settings_(), p = props_();
    return { alertAt: s.alertAt, clearAt: s.clearAt, reach: s.reach, minReach: s.minReach,
             lastRun: fmt_(p.getProperty('LAST_RUN') ? Number(p.getProperty('LAST_RUN')) : ''),
             lastError: p.getProperty('LAST_ERROR') || '',
             errors: read_('Log').rows.slice(-20).reverse().map(function (r) { return { time: fmt_(r.Time), msg: String(r.Message || '') }; }) };
  }
  function saveSettings(a) {
    var v = { 'Alert at %': [a.alertAt, 1, 100], 'Clear at %': [a.clearAt, 0, 99], 'Reach factor': [a.reach, 5, 1000], 'Minimum reach (m)': [a.minReach, 10, 5000] };
    Object.keys(v).forEach(function (k) {
      var n = Number(v[k][0]);
      if (isNaN(n) || n < v[k][1] || n > v[k][2]) throw new Error(k + ' must be between ' + v[k][1] + ' and ' + v[k][2] + '.');
    });
    if (Number(a.clearAt) >= Number(a.alertAt)) throw new Error('"Clear at" must be lower than "Alert at".');
    var t = read_('Settings');
    t.rows.forEach(function (r) { if (v[r.Setting]) { r.Value = Number(v[r.Setting][0]); write_(t, r); } });
    return getSettings();
  }

  // ---------- addresses ----------
  function addrView_(r) {
    return { id: String(r.Id), name: String(r.Name || ''), address: String(r.Address || ''), exact: bool_(r.Exact),
             lat: Number(r.Lat), lng: Number(r.Lng),
             pct: r['Likelihood %'] === '' ? null : Number(r['Likelihood %']), status: String(r.Status || 'Not checked yet'),
             nearest: text_(r['Nearest outage']), customers: text_(r['Customers out']), cause: text_(r.Cause),
             crew: text_(r['Crew status']), etr: text_(r['Est. restoration']),
             checked: fmt_(r['Last checked']), addedBy: String(r['Added by'] || ''), alertTo: alertTo_(r) };
  }
  // 'Alert to' cell: '' or 'all' = everyone on the alert list, 'none' = muted, else comma-separated emails
  function alertTo_(r) {
    var v = String(r['Alert to'] || '').trim().toLowerCase();
    if (!v || v === 'all') return { mode: 'all', emails: [] };
    if (v === 'none') return { mode: 'none', emails: [] };
    return { mode: 'some', emails: v.split(',').map(norm_).filter(Boolean) };
  }
  // who may be picked for an address: active alert-list emails and approved users
  function allowedEmails_() {
    var ok = {};
    listRecipients().forEach(function (r) { if (r.active) ok[r.email] = r.name || r.email; });
    read_('Users').rows.forEach(function (u) { if (u.Status === 'approved' && !ok[norm_(u.Email)]) ok[norm_(u.Email)] = String(u.Name || '') || norm_(u.Email); });
    return ok;
  }
  function recipientsFor_(r, allowed, all) {
    var a = alertTo_(r);
    if (a.mode === 'none') return [];
    if (a.mode === 'all') return all;
    return a.emails.filter(function (e) { return allowed[e]; });
  }

  function alertOptions(a, u) {
    var me = norm_(u.Email), list = [];
    listRecipients().forEach(function (r) { if (r.active) list.push({ email: r.email, name: r.name, onList: true }); });
    if (!list.some(function (x) { return x.email === me; })) list.push({ email: me, name: String(u.Name || ''), onList: false });
    return list.map(function (x) { x.me = x.email === me; return x; });
  }

  function setAddressAlerts(a, u) {
    var mode = a.mode, val;
    if (mode === 'all') val = 'all';
    else if (mode === 'none') val = 'none';
    else if (mode === 'some') {
      var allowed = allowedEmails_(), emails = (a.emails || []).map(norm_).filter(function (e, i, arr) { return e && arr.indexOf(e) === i; });
      if (!emails.length) throw new Error('Pick at least one person, or choose "No alerts".');
      emails.forEach(function (e) { if (!allowed[e]) throw new Error(e + ' is not on the alert list.'); });
      val = emails.join(',');
    } else throw new Error('Bad alert setting.');
    withLock_(function () {
      var t = read_('Addresses'), found = false;
      t.rows.forEach(function (r) { if (String(r.Id) === String(a.id)) { r['Alert to'] = val; write_(t, r); found = true; } });
      if (!found) throw new Error('That address was removed.');
    });
    return listAddresses();
  }
  function listAddresses() {
    var p = props_();
    return { items: read_('Addresses').rows.map(addrView_), people: allowedEmails_(),
             lastRun: fmt_(p.getProperty('LAST_RUN') ? Number(p.getProperty('LAST_RUN')) : ''),
             lastError: p.getProperty('LAST_ERROR') || '' };
  }

  function lookupAddress(a) {
    var q = String(a.q || '').trim();
    if (q.length < 5) throw new Error('Type the full address, including the town.');
    if (q.length > 200) throw new Error('That address is too long.');
    // bias results to New Jersey (JCP&L only serves NJ)
    var g = Maps.newGeocoder().setRegion('us').setBounds(38.85, -75.6, 41.4, -73.85).geocode(q);
    if (g.status === 'ZERO_RESULTS' || !g.results || !g.results.length) return { id: null, results: [] };
    if (g.status !== 'OK') throw new Error('Google address lookup failed (' + g.status + '). Try again in a minute.');
    var results = g.results.slice(0, 5).map(function (r) {
      var types = r.types || [], state = '';
      (r.address_components || []).forEach(function (c) { if ((c.types || []).indexOf('administrative_area_level_1') >= 0) state = c.short_name; });
      return { address: r.formatted_address, lat: r.geometry.location.lat, lng: r.geometry.location.lng,
               exact: types.some(function (x) { return ['street_address', 'premise', 'subpremise'].indexOf(x) >= 0; }),
               partial: !!r.partial_match, nj: state === 'NJ' };
    });
    var id = shortId_();
    cache_().put('lk:' + id, JSON.stringify(results), 900);
    return { id: id, results: results.map(function (r, i) { return { i: i, address: r.address, exact: r.exact, partial: r.partial, nj: r.nj }; }) };
  }

  function addAddress(a, me) {
    var raw = cache_().get('lk:' + String(a.lookupId || ''));
    if (!raw) throw new Error('That lookup expired. Look the address up again.');
    var r = JSON.parse(raw)[Number(a.index)];
    if (!r) throw new Error('Pick one of the addresses Google found.');
    var name = clean_(a.name, 80);
    var added = withLock_(function () {
      var t = read_('Addresses');
      if (t.rows.some(function (x) { return String(x.Address) === r.address; })) throw new Error('That address is already being watched.');
      var row = { 'Id': shortId_(), 'Name': name, 'Address': r.address, 'Lat': r.lat, 'Lng': r.lng, 'Exact': r.exact,
                  'Status': 'Not checked yet', 'Alerted': false, 'Added by': norm_(me.Email), 'Added at': new Date() };
      append_('Addresses', row);
      return row.Id;
    });
    try { checkOutages(added); } catch (e) { logError('First check failed: ' + e.message); }
    return listAddresses();
  }

  function renameAddress(a) {
    var t = read_('Addresses');
    t.rows.forEach(function (r) { if (String(r.Id) === String(a.id)) { r.Name = clean_(a.name, 80); write_(t, r); } });
    return listAddresses();
  }

  function removeAddress(a) {
    withLock_(function () {
      var t = read_('Addresses');
      deleteRows_(t, t.rows.filter(function (r) { return String(r.Id) === String(a.id); }));
    });
    return listAddresses();
  }

  function checkNow() { checkOutages(); return listAddresses(); }

  // ---------- outage check (runs every 5 minutes) ----------
  function checkOutages(onlyId) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) return;
    var p = props_();
    try {
      var t = read_('Addresses');
      var rows = t.rows.filter(function (r) { return r.Address && (!onlyId || String(r.Id) === String(onlyId)); });
      if (!rows.length) { p.setProperty('LAST_RUN', String(Date.now())); return; }
      var st = settings_();
      var tmpl = currentTemplate_();
      var tiles = {}, now = new Date(), url = appUrl_(), allowed = null, all = null;
      var whoFor = function (r) { if (!allowed) { allowed = allowedEmails_(); all = activeRecipients_(); } return recipientsFor_(r, allowed, all); };

      rows.forEach(function (r) {
        var lat = Number(r.Lat), lng = Number(r.Lng);
        var res = scoreAddress(lat, lng, outagesNear_(lat, lng, tmpl, tiles), st);
        r['Likelihood %'] = res.pct;
        r.Status = res.pct >= st.alertAt ? 'Likely out' : res.pct >= st.clearAt ? 'Possible' : 'Likely on';
        if (res.nearest) {
          var o = res.nearest.o;
          r['Nearest outage'] = res.nearest.inside ? 'Inside the outage area' : distText_(res.nearest.d);
          r['Customers out'] = o.custText; r.Cause = o.cause; r['Crew status'] = o.crew; r['Est. restoration'] = o.etr;
        } else {
          r['Nearest outage'] = 'None nearby'; r['Customers out'] = r.Cause = r['Crew status'] = r['Est. restoration'] = '';
        }
        r['Last checked'] = now;

        var alerted = bool_(r.Alerted), label = r.Name ? r.Name + ' - ' + r.Address : r.Address;
        if (!alerted && res.pct >= st.alertAt) {
          var to = whoFor(r);
          mail_(to, 'Power likely OUT: ' + (r.Name || r.Address),
            label + '\n\nLikelihood: ' + res.pct + '%\nNearest outage: ' + r['Nearest outage'] + '\nCustomers out: ' + r['Customers out'] +
            '\nCause: ' + r.Cause + '\nCrew: ' + r['Crew status'] + '\nEst. restoration: ' + r['Est. restoration'] +
            '\n\nOutage Watch: ' + url + '\nJCP&L map: https://outages-nj.firstenergycorp.com/');
          r.Alerted = true;
          logError('Alert sent: ' + label + ' (' + res.pct + '%) to ' + to.length + ' recipient(s)');
        } else if (alerted && res.pct < st.clearAt) {
          var to2 = whoFor(r);
          mail_(to2, 'Power likely RESTORED: ' + (r.Name || r.Address),
            label + '\n\nJCP&L no longer reports an outage near this address (' + res.pct + '%).\n\nOutage Watch: ' + url);
          r.Alerted = false;
          logError('Restored notice sent: ' + label + ' to ' + to2.length + ' recipient(s)');
        }
        write_(t, r);
      });
      p.setProperty('LAST_RUN', String(Date.now()));
      p.deleteProperty('LAST_ERROR');
    } catch (e) {
      p.setProperty('LAST_ERROR', fmt_(new Date()) + ': ' + e.message);
      logError('Check failed: ' + e.message);
      throw e;
    } finally {
      lock.releaseLock();
    }
  }

  // ---------- map ----------
  // outages inside the map's current view; picks the most detailed zoom that needs at most 12 tiles
  function mapData(a) {
    var S = Number(a.s), W = Number(a.w), N = Number(a.n), E = Number(a.e);
    if ([S, W, N, E].some(isNaN) || N <= S || E <= W) throw new Error('Bad map area.');
    S = Math.max(S, 38.8); N = Math.min(N, 41.5); W = Math.max(W, -75.7); E = Math.min(E, -73.7);   // NJ only
    if (N <= S || E <= W) return { outages: [], total: 0, customers: 0, updated: '' };
    var z = 13, range;
    for (; z >= 9; z--) { range = tileRange_(S, W, N, E, z); if (range.count <= 12 || z === 9) break; }
    var cs = currentState_(), tmpl = cs.data.cluster_interval_generation_data;
    var c = cache_(), want = [], got = {};
    for (var x = range.x0; x <= range.x1; x++) for (var y = range.y0; y <= range.y1; y++) {
      var q = quadkey(x, y, z), hit = c.get('tile:' + tmpl + q);
      if (hit != null) got[q] = JSON.parse(hit); else want.push(q);
    }
    if (want.length) {
      UrlFetchApp.fetchAll(want.map(function (q) { return { url: tileUrl(tmpl, q), muteHttpExceptions: true }; }))
        .forEach(function (r, i) {
          var list = [];
          if (r.getResponseCode() === 200) { try { list = (JSON.parse(r.getContentText()).file_data || []).map(parseOutage); } catch (e) {} }
          got[want[i]] = list;
          try { c.put('tile:' + tmpl + want[i], JSON.stringify(list), 240); } catch (e) {}   // too big to cache: fine
        });
    }
    var seen = {}, out = [], cust = 0;
    Object.keys(got).forEach(function (q) {
      got[q].forEach(function (o) {
        if (seen[o.key] || !o.pts[0]) return;
        var p = o.pts[0];
        if (p[0] < S - 0.05 || p[0] > N + 0.05 || p[1] < W - 0.05 || p[1] > E + 0.05) return;
        seen[o.key] = 1; cust += o.cust;
        out.push({ lat: p[0], lng: p[1], cust: o.cust, custText: o.custText, cause: o.cause, crew: o.crew, etr: o.etr,
                   area: z >= 11 && o.areas[0] && o.areas[0].length > 2 ? o.areas[0] : null });
      });
    });
    out.sort(function (a2, b2) { return b2.cust - a2.cust; });
    return { outages: out.slice(0, 3000), total: out.length, customers: cust, zoom: z,
             updated: cs.updatedAt ? fmt_(new Date(cs.updatedAt)) : '' };
  }
  function tileRange_(S, W, N, E, z) {
    var a = tileXY(N, W, z), b = tileXY(S, E, z);
    return { x0: a[0], y0: a[1], x1: b[0], y1: b[1], count: (b[0] - a[0] + 1) * (b[1] - a[1] + 1) };
  }
  function currentState_() {
    var c = cache_(), hit = c.get('cs');
    if (hit) return JSON.parse(hit);
    var cs = getJson_(STORMCENTER + 'currentState?preview=false');
    if (!cs || !cs.data || !cs.data.cluster_interval_generation_data)
      throw new Error('Could not read JCP&L outage data (currentState). The map format may have changed.');
    var slim = { updatedAt: cs.updatedAt, data: { cluster_interval_generation_data: cs.data.cluster_interval_generation_data } };
    c.put('cs', JSON.stringify(slim), 60);
    return slim;
  }

  function distText_(m) {
    var ft = m * 3.28084;
    if (ft < 1000) return (Math.round(ft / 10) * 10) + ' ft away';
    var mi = ft / 5280;
    return (mi < 10 ? mi.toFixed(1) : Math.round(mi)) + ' mi away';
  }

  function currentTemplate_() {
    var cs = getJson_(STORMCENTER + 'currentState?preview=false');
    if (!cs || !cs.data || !cs.data.cluster_interval_generation_data)
      throw new Error('Could not read JCP&L outage data (currentState). The map format may have changed.');
    return cs.data.cluster_interval_generation_data;
  }
  function tileUrl(tmpl, q) {
    return KUBRA + tmpl.replace('{qkh}', q.slice(-3).split('').reverse().join('')) + '/' + LAYER + q + '.json';
  }
  function outagesNear_(lat, lng, tmpl, cache) {
    var list = [], seen = {};
    var miss = tilesAround(lat, lng, TILE_ZOOM).filter(function (q) { return !(q in cache); });
    if (miss.length) {
      var resp = UrlFetchApp.fetchAll(miss.map(function (q) { return { url: tileUrl(tmpl, q), muteHttpExceptions: true }; }));
      resp.forEach(function (r, i) {
        var j = null;
        if (r.getResponseCode() === 200) { try { j = JSON.parse(r.getContentText()); } catch (e) {} }
        cache[miss[i]] = (j && j.file_data) ? j.file_data.map(parseOutage) : [];   // 404 = no outages there
      });
    }
    tilesAround(lat, lng, TILE_ZOOM).forEach(function (q) {
      cache[q].forEach(function (o) { if (!seen[o.key]) { seen[o.key] = 1; list.push(o); } });   // ids repeat across tiles
    });
    return list;
  }
  function getJson_(url) {
    var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return null;
    return JSON.parse(r.getContentText());
  }

  // ---------- pure logic ----------
  function parseOutage(d) {
    var ds = d.desc || {}, ca = ds.cust_a || {};
    var etr = (!ds.etr || ds.etr === 'ETR-NULL' || ds.etr === 'ETR-EXP') ? 'Not given yet' : fmt_(new Date(ds.etr));
    var pts = (d.geom && d.geom.p || []).map(function (s) { return decodePolyline(s)[0]; });
    return {
      key: (pts[0] ? pts[0].join(',') : d.id) + '|' + (ca.val || 0),
      pts: pts,
      areas: (d.geom && d.geom.a || []).map(decodePolyline),
      cust: ca.val || 0,
      custText: ca.mask ? 'fewer than ' + ca.mask : String(ca.val || 0),
      cause: (ds.cause && (ds.cause['EN-US'] || ds.cause.orig)) || '',
      crew: (ds.crew_status && ds.crew_status.orig) || '',
      etr: etr || 'Not given yet'
    };
  }
  function scoreAddress(lat, lng, outages, st) {
    var keep = 1, best = null;
    outages.forEach(function (o) {
      var inside = o.areas.some(function (poly) { return poly.length > 2 && pointInPoly(lat, lng, poly); });
      var d = inside ? 0 : Infinity;
      if (!inside) {
        o.pts.forEach(function (q) { d = Math.min(d, distM(lat, lng, q[0], q[1])); });
        o.areas.forEach(function (poly) { poly.forEach(function (q) { d = Math.min(d, distM(lat, lng, q[0], q[1])); }); });
      }
      if (d === Infinity) return;
      var reach = Math.max(st.minReach, st.reach * Math.sqrt(Math.max(1, o.cust)));
      var p = inside ? 0.97 : 0.95 * Math.exp(-Math.pow(d / reach, 2));
      keep *= (1 - p);
      if (!best || p > best.p || (p === best.p && d < best.d)) best = { o: o, d: d, inside: inside, p: p };
    });
    var pct = Math.round(Math.min(0.99, 1 - keep) * 100);
    if (best && best.p < 0.005 && best.d > 5000) best = null;
    return { pct: pct, nearest: best };
  }
  function decodePolyline(str) {
    var i = 0, lat = 0, lng = 0, pts = [];
    while (i < str.length) {
      var b, s = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32);
      lat += (r & 1) ? ~(r >> 1) : (r >> 1);
      s = 0; r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32);
      lng += (r & 1) ? ~(r >> 1) : (r >> 1);
      pts.push([lat / 1e5, lng / 1e5]);
    }
    return pts;
  }
  function tileXY(lat, lng, z) {
    var s = Math.sin(lat * Math.PI / 180), n = Math.pow(2, z);
    return [Math.floor((lng + 180) / 360 * n), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)];
  }
  function quadkey(x, y, z) {
    var q = '';
    for (var i = z; i > 0; i--) { var d = 0, m = 1 << (i - 1); if (x & m) d++; if (y & m) d += 2; q += d; }
    return q;
  }
  function tilesAround(lat, lng, z) {
    var xy = tileXY(lat, lng, z), out = [];
    for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) out.push(quadkey(xy[0] + dx, xy[1] + dy, z));
    return out;
  }
  function distM(a, b, c, d) {
    var R = 6371000, r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2);
    return 2 * R * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y));
  }
  function pointInPoly(lat, lng, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var yi = poly[i][0], xi = poly[i][1], yj = poly[j][0], xj = poly[j][1];
      if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  // ---------- setup (run once from the Apps Script editor) ----------
  function setup() {
    var ss = SpreadsheetApp.getActive();
    props_().setProperty('SHEET_ID', ss.getId());
    Object.keys(T).forEach(sheet_);

    // settings: keep existing values, drop the old "Alert email" row (alerts now use the Recipients list)
    var st = read_('Settings'), have = {}, oldEmail = '';
    st.rows.forEach(function (r) { have[r.Setting] = r; if (r.Setting === 'Alert email') oldEmail = norm_(r.Value); });
    if (have['Alert email']) deleteRows_(st, [have['Alert email']]);
    SETTINGS.forEach(function (s) { if (!have[s[0]]) append_('Settings', { 'Setting': s[0], 'Value': s[1], 'What it means': s[2] }); });

    var owner = norm_(Session.getEffectiveUser().getEmail());
    if (owner && !findUser_(owner).u)
      append_('Users', { 'Email': owner, 'Name': 'Owner', 'Role': 'admin', 'Status': 'approved', 'Requested at': new Date(), 'Approved by': 'setup' });
    [owner, oldEmail].forEach(function (e) {
      if (e && validEmail_(e) && !listRecipients().some(function (r) { return r.email === e; }))
        append_('Recipients', { 'Email': e, 'Name': '', 'Active': true, 'Added by': 'setup', 'Added at': new Date() });
    });
    ['Sheet1'].forEach(function (n) { var s = ss.getSheetByName(n); if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s); });

    ScriptApp.getProjectTriggers().forEach(function (tr) { if (tr.getHandlerFunction() === 'checkOutages') ScriptApp.deleteTrigger(tr); });
    ScriptApp.newTrigger('checkOutages').timeBased().everyMinutes(5).create();

    try { fetchSrc_('index.html'); } catch (e) { logError('Setup: could not download the website yet: ' + e.message); }   // keeps a saved copy

    var ok = 'not tested';
    try { currentTemplate_(); ok = 'OK'; } catch (e) { ok = 'FAILED: ' + e.message; logError('Setup: JCP&L data ' + ok); }
    var msg = 'Setup done. Admin: ' + owner + '. Checks run every 5 minutes. JCP&L data: ' + ok;
    logError(msg);
    Logger.log(msg);
    return msg;
  }

  // ---------- web ----------
  function doGet(e) {
    var p = (e && e.parameter) || {};
    if (p.action) {                            // JSON API, used by the GitHub Pages copy of the site
      var args = {};
      try { args = JSON.parse(p.args || '{}'); } catch (x) {}
      return ContentService.createTextOutput(JSON.stringify(api(p.action, args))).setMimeType(ContentService.MimeType.JSON);
    }
    var html = fetchSrc_('index.html');      // from loader.gs
    return HtmlService.createHtmlOutput(html)
      .setTitle('Outage Watch')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  }

  function clientError(a) {
    var c = cache_(), n = Number(c.get('cerr') || 0);
    if (n > 30) return false;                       // don't let a broken page flood the log
    c.put('cerr', String(n + 1), 600);
    logError('Page error: ' + String(a.msg || '').slice(0, 600) + ' | ' + String(a.ua || '').slice(0, 120));
    return true;
  }
  var PUBLIC = { requestPin: requestPin, verifyPin: verifyPin, clientError: clientError };
  var USER = { whoami: whoami, logout: logout, listAddresses: listAddresses, lookupAddress: lookupAddress,
               addAddress: addAddress, renameAddress: renameAddress, removeAddress: removeAddress, checkNow: checkNow,
               alertOptions: alertOptions, setAddressAlerts: setAddressAlerts, mapData: mapData };
  var ADMIN = { listUsers: listUsers, addUser: addUser, setUser: setUser, removeUser: removeUser, signOutUser: signOutUser,
                listLoginLog: listLoginLog, listRecipients: listRecipients, addRecipient: addRecipient,
                setRecipient: setRecipient, removeRecipient: removeRecipient, testAlert: testAlert,
                getSettings: getSettings, saveSettings: saveSettings };

  function api(action, args) {
    args = args || {};
    action = String(action || '');
    try {
      if (PUBLIC.hasOwnProperty(action)) return { ok: true, data: PUBLIC[action](args) };
      var isAdmin = ADMIN.hasOwnProperty(action);
      if (!isAdmin && !USER.hasOwnProperty(action)) throw new Error('Unknown action.');
      var u = auth_(args.token, isAdmin);
      return { ok: true, data: (isAdmin ? ADMIN : USER)[action](args, u) };
    } catch (e) {
      var m = String(e && e.message || e);
      if (m.indexOf('AUTH:') !== 0 && !/^(Enter|Type|That|Too|Wrong|Pick|Only|You|A PIN|No active|User|Bad|"Clear|Bad map)/.test(m) && m.indexOf(' must be ') < 0 && m.indexOf(' is not on ') < 0)
        logError(action + ': ' + m);
      return { ok: false, auth: m.indexOf('AUTH:') === 0, error: m.replace(/^AUTH: /, '') };
    }
  }

  return {
    doGet: doGet, api: api, checkOutages: function () { return checkOutages(); }, setup: setup, logError: logError,
    _test: { parseOutage: parseOutage, scoreAddress: scoreAddress, decodePolyline: decodePolyline, tilesAround: tilesAround, tileUrl: tileUrl, clean: clean_ }
  };
})();
