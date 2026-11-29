// Fake Google Apps Script services, enough to run loader.gs + app.js end to end in Node.
const fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');
const ROOT = process.argv[2] || require('path').join(__dirname, '..');

function makeEnv(opts) {
  opts = opts || {};
  const sheets = {};             // name -> array of rows
  const mails = [], triggers = [], props = {}, cache = {};
  const fetchLog = [];
  function Sheet(name) {
    const self = {
      _name: name,
      getName: () => name,
      getLastRow: () => { const d = sheets[name]; let n = d.length; while (n && d[n - 1].every(v => v === '')) n--; return n; },
      getLastColumn: () => Math.max(0, ...sheets[name].map(r => { let n = r.length; while (n && r[n - 1] === '') n--; return n; })),
      getRange: (r, c, nr, nc) => ({
        getValues: () => { const out = []; for (let i = 0; i < (nr || 1); i++) { const row = sheets[name][r - 1 + i] || []; const o = []; for (let j = 0; j < (nc || 1); j++) o.push(row[c - 1 + j] === undefined ? '' : row[c - 1 + j]); out.push(o); } return out; },
        setValues: (vals) => { vals.forEach((row, i) => { const ri = r - 1 + i; while (sheets[name].length <= ri) sheets[name].push([]); row.forEach((v, j) => { sheets[name][ri][c - 1 + j] = v; }); }); return { setFontWeight: () => {} }; },
        setFontWeight: () => {}
      }),
      appendRow: (row) => { const n = self.getLastRow(); sheets[name].splice(n, 0, row.slice()); },
      deleteRow: (r) => { sheets[name].splice(r - 1, 1); },
      deleteRows: (r, n) => { sheets[name].splice(r - 1, n); },
      clear: () => { sheets[name] = []; },
      setFrozenRows: () => {}
    };
    return self;
  }
  const ss = {
    getId: () => 'SHEET123',
    getSheetByName: (n) => sheets[n] ? Sheet(n) : null,
    insertSheet: (n) => { sheets[n] = []; return Sheet(n); },
    getSheets: () => Object.keys(sheets).map(Sheet),
    deleteSheet: (s) => { delete sheets[s._name]; }
  };
  // pre-existing sheet from Friday
  sheets['Addresses'] = [['Name', 'Address', 'Lat', 'Lng', 'Likelihood %', 'Status', 'Nearest outage', 'Customers out', 'Cause', 'Crew status', 'Est. restoration', 'Last checked', 'Alerted']];
  sheets['Settings'] = [['Setting', 'Value', 'What it means'], ['Alert email', 'tunabagelllc@gmail.com', 'x'], ['Alert at %', 50, ''], ['Clear at %', 10, ''], ['Reach factor', 60, ''], ['Minimum reach (m)', 150, '']];
  sheets['Log'] = [['Time', 'Message']];

  const toBytes = (buf) => Array.from(buf).map(b => b > 127 ? b - 256 : b);
  const fromBytes = (arr) => Buffer.from(arr.map(b => b & 255));
  const Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (alg, s) => toBytes(crypto.createHash(alg).update(String(s), 'utf8').digest()),
    base64EncodeWebSafe: (b) => fromBytes(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64Encode: (b) => fromBytes(b).toString('base64'),
    getUuid: () => crypto.randomUUID(),
    formatDate: (d, tz, f) => d.toLocaleString('en-US', { timeZone: tz })
  };
  const mkCache = () => ({
    get: (k) => { const e = cache[k]; return e && e.exp > Date.now() ? e.v : null; },
    put: (k, v, s) => { cache[k] = { v: String(v), exp: Date.now() + (s || 600) * 1000 }; },
    putAll: (o, s) => Object.keys(o).forEach(k => { cache[k] = { v: String(o[k]), exp: Date.now() + (s || 600) * 1000 }; }),
    getAll: (keys) => { const o = {}; keys.forEach(k => { const e = cache[k]; if (e && e.exp > Date.now()) o[k] = e.v; }); return o; },
    remove: (k) => { delete cache[k]; }
  });
  const resp = (code, text) => ({ getResponseCode: () => code, getContentText: () => text });
  function fetch(url) {
    fetchLog.push(url);
    if (url.indexOf('raw.githubusercontent.com') >= 0) {
      if (opts.githubDown) throw new Error('DNS error');
      const f = url.split('/main/')[1].split('?')[0];
      const p = path.join(opts.srcDir || ROOT, f);
      return fs.existsSync(p) ? resp(200, fs.readFileSync(p, 'utf8')) : resp(404, '');
    }
    if (url.indexOf('currentState') >= 0) return opts.kubraDown ? resp(403, '') : resp(200, JSON.stringify({ data: { cluster_interval_generation_data: 'cluster-data/{qkh}/AAA/BBB' } }));
    const m = url.match(/cluster-data\/(\d{3})\/AAA\/BBB\/public\/cluster-7\/(\d+)\.json/);
    if (m) {
      if (m[1] !== m[2].slice(-3).split('').reverse().join('')) return resp(500, 'bad qkh');
      const t = (opts.tiles || {})[m[2]];
      return t ? resp(200, JSON.stringify({ file_title: 'x', file_data: t })) : resp(404, '');
    }
    return resp(404, '');
  }
  const ctx = {
    console, JSON, Math, Date, Number, String, Array, Object, Error, isNaN, RegExp, Infinity,
    SpreadsheetApp: { getActive: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => props[k] === undefined ? null : props[k], setProperty: (k, v) => { props[k] = String(v); },
      setProperties: (o) => Object.assign(props, o), deleteProperty: k => { delete props[k]; } }) },
    CacheService: { getScriptCache: mkCache },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} }) },
    Utilities,
    MailApp: { sendEmail: (o) => mails.push(o), getRemainingDailyQuota: () => 100 },
    UrlFetchApp: { fetch, fetchAll: (reqs) => reqs.map(r => fetch(r.url)) },
    Maps: { newGeocoder: () => { const g = { setRegion: () => g, setBounds: () => g, geocode: (q) => (opts.geocode || (() => ({ status: 'ZERO_RESULTS', results: [] })))(q) }; return g; } },
    ScriptApp: { getProjectTriggers: () => triggers.slice(), deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => { const b = { timeBased: () => b, everyMinutes: (n) => { b.n = n; return b; }, create: () => { const t = { getHandlerFunction: () => fn, n: b.n }; triggers.push(t); return t; } }; return b; },
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'tunabagelllc@gmail.com' }) },
    HtmlService: { createHtmlOutput: (h) => { const o = { html: h, setTitle: () => o, addMetaTag: () => o, setXFrameOptionsMode: () => o }; return o; }, XFrameOptionsMode: { DEFAULT: 'D' } },
    ContentService: { createTextOutput: (t) => { const o = { text: t, setMimeType: () => o }; return o; }, MimeType: { JSON: 'json' } },
    Logger: { log: () => {} }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'loader.gs'), 'utf8'), ctx, { filename: 'loader.gs' });
  return { ctx, sheets, mails, triggers, props, cache, fetchLog, opts };
}
module.exports = { makeEnv };
