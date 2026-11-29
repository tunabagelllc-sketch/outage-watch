/**
 * Outage Watch - LOADER. Paste this once into Extensions > Apps Script of the "JCP&L Outage Watch" sheet.
 *
 * The real code (app.js) and the website (index.html) live in GitHub:
 *   https://github.com/tunabagelllc-sketch/outage-watch
 * Every run downloads the latest version (cached ~2 minutes), so changes pushed to GitHub go live
 * by themselves. No redeploying, no pasting.
 *
 * Safety: if a new version fails to load, or GitHub can't be reached, the last version that worked is used.
 * Anyone who can push to that repo can run code in this Google account. Keep it to yourself.
 */

var REPO_RAW = 'https://raw.githubusercontent.com/tunabagelllc-sketch/outage-watch/main/';
var SRC_CACHE_SECONDS = 120;

// ---------- entry points (these names must stay here) ----------
function doGet(e) { return app_().doGet(e); }
function api(action, args) { return app_().api(action, args); }
function checkOutages() { return app_().checkOutages(); }
function setup() { return app_().setup(); }

// ---------- loader ----------
function app_() {
  if (typeof App !== 'undefined') return App;
  var src = fetchSrc_('app.js');
  try {
    (0, eval)(src);
    if (typeof App === 'undefined') throw new Error('app.js did not define App');
    saveGood_('app.js', src);
  } catch (err) {
    var good = loadGood_('app.js');
    if (!good || good === src) throw err;
    (0, eval)(good);
    try { App.logError('New version of app.js failed (' + err.message + '). Running the last working version.'); } catch (e2) {}
  }
  return App;
}

/** Latest text of a repo file: script cache, then GitHub, then the last good copy. */
function fetchSrc_(name) {
  var cache = CacheService.getScriptCache();
  var hit = chunkGet_(cache, 'src:' + name);
  if (hit) return hit;
  var text = null;
  try {
    var r = UrlFetchApp.fetch(REPO_RAW + name + '?t=' + Date.now(), { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) text = r.getContentText();
  } catch (e) {}
  if (!text) {
    text = loadGood_(name);
    if (!text) throw new Error('Could not download ' + name + ' from GitHub, and no saved copy exists yet.');
  } else if (name !== 'app.js') {
    saveGood_(name, text);
  }
  chunkPut_(cache, 'src:' + name, text, SRC_CACHE_SECONDS);
  return text;
}

function saveGood_(name, text) {
  var p = PropertiesService.getScriptProperties();
  var h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text, Utilities.Charset.UTF_8));
  if (p.getProperty('good:' + name + ':h') === h) return;
  var parts = split_(text, 8000), all = {};
  parts.forEach(function (s, i) { all['good:' + name + ':' + i] = s; });
  all['good:' + name + ':n'] = String(parts.length);
  all['good:' + name + ':h'] = h;
  p.setProperties(all, false);
}

function loadGood_(name) {
  var p = PropertiesService.getScriptProperties();
  var n = Number(p.getProperty('good:' + name + ':n') || 0), out = '';
  for (var i = 0; i < n; i++) out += p.getProperty('good:' + name + ':' + i) || '';
  return out || null;
}

function chunkPut_(cache, key, text, secs) {
  var parts = split_(text, 90000), all = {};
  parts.forEach(function (s, i) { all[key + ':' + i] = s; });
  all[key + ':n'] = String(parts.length);
  try { cache.putAll(all, secs); } catch (e) {}
}

function chunkGet_(cache, key) {
  var n = Number(cache.get(key + ':n') || 0);
  if (!n) return null;
  var keys = [];
  for (var i = 0; i < n; i++) keys.push(key + ':' + i);
  var got = cache.getAll(keys), out = '';
  for (var j = 0; j < n; j++) { if (got[keys[j]] == null) return null; out += got[keys[j]]; }
  return out;
}

function split_(s, size) {
  var out = [];
  for (var i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
  return out.length ? out : [''];
}

/** Never called. It names every Google service the app uses, so Apps Script asks for those permissions up front. */
function permissions_() {
  SpreadsheetApp.getActive(); MailApp.getRemainingDailyQuota(); UrlFetchApp.fetch('https://kubra.io');
  Maps.newGeocoder(); ScriptApp.getProjectTriggers(); LockService.getScriptLock(); HtmlService.createHtmlOutput('');
  CacheService.getScriptCache(); PropertiesService.getScriptProperties(); Session.getEffectiveUser(); ContentService.createTextOutput('');
}
