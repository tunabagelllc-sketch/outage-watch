// Fake server for previewing index.html at phone size (no real data, no emails).
window.__view = window.__view || 'login';
(function () {
  var people = { 'tunabagelllc@gmail.com': 'Yanky', 'ops@example.com': 'Dispatch desk', 'moshe@example.com': 'Moshe K' };
  var items = [
    { id: 'a1', name: 'Office', address: '125 E 8th St, Lakewood, NJ 08701, USA', exact: true, lat: 40.1001, lng: -74.2025, pct: 0, status: 'Likely on', nearest: '12415 ft away', customers: 'fewer than 20', cause: 'Tree Damage', crew: 'Additional Crews Requested', etr: 'Nov 29, 2026 6:00 PM', checked: 'Nov 29, 2026 5:55 PM', addedBy: 'tunabagelllc@gmail.com', alertTo: { mode: 'all', emails: [] } },
    { id: 'a2', name: 'Shore house', address: '210 St Clair Ave, Spring Lake, NJ 07762, USA', exact: true, lat: 40.1575, lng: -74.0263, pct: 99, status: 'Likely out', nearest: 'Inside the outage area', customers: '584', cause: 'Pending Investigation', crew: 'Arrived', etr: 'Nov 29, 2026 11:30 PM', checked: 'Nov 29, 2026 5:55 PM', addedBy: 'tunabagelllc@gmail.com', alertTo: { mode: 'some', emails: ['tunabagelllc@gmail.com', 'moshe@example.com'] } },
    { id: 'a3', name: '', address: '105 Susquehanna St, Toms River, NJ 08755, USA', exact: false, lat: 40.0322, lng: -74.2274, pct: 41, status: 'Possible', nearest: '640 ft away', customers: '212', cause: 'Equipment Failure', crew: 'Dispatched', etr: 'Not given yet', checked: 'Nov 29, 2026 5:55 PM', addedBy: 'moshe@example.com', alertTo: { mode: 'none', emails: [] } }
  ];
  var R = {
    requestPin: { state: 'sent' },
    verifyPin: { token: 'x'.repeat(64), me: { email: 'tunabagelllc@gmail.com', name: 'Yanky', role: 'admin' } },
    whoami: { email: 'tunabagelllc@gmail.com', name: 'Yanky', role: 'admin' },
    listAddresses: { items: items, people: people, lastRun: 'Nov 29, 2026 5:55 PM', lastError: '' },
    alertOptions: [{ email: 'tunabagelllc@gmail.com', name: 'Yanky', onList: true, me: true }, { email: 'ops@example.com', name: 'Dispatch desk', onList: true }, { email: 'moshe@example.com', name: 'Moshe K', onList: false }],
    lookupAddress: { id: 'L1', results: [{ i: 0, address: '125 E 8th St, Lakewood, NJ 08701, USA', exact: true, nj: true }, { i: 1, address: 'E 8th St, Lakewood, NJ, USA', exact: false, nj: true, partial: true }, { i: 2, address: '125 8th St, Brooklyn, NY 11215, USA', exact: true, nj: false }] },
    listRecipients: [{ email: 'tunabagelllc@gmail.com', name: 'Yanky', active: true }, { email: 'ops@example.com', name: 'Dispatch desk', active: true }, { email: 'dispatch-overnight-team-long-address@example.com', name: '', active: false }],
    listUsers: [
      { email: 'newperson@example.com', name: 'New Person', role: 'user', status: 'pending', requested: 'Nov 29, 2026 5:40 PM', lastLogin: '', devices: 0 },
      { email: 'tunabagelllc@gmail.com', name: 'Yanky', role: 'admin', status: 'approved', lastLogin: 'Nov 29, 2026 5:58 PM', devices: 2 },
      { email: 'moshe@example.com', name: 'Moshe K', role: 'user', status: 'approved', lastLogin: 'Nov 28, 2026 9:12 PM', devices: 1 },
      { email: 'blocked@example.com', name: '', role: 'user', status: 'blocked', lastLogin: 'never', devices: 0 }],
    listLoginLog: [
      { time: 'Nov 29, 2026 5:58 PM', email: 'tunabagelllc@gmail.com', event: 'Logged in', device: 'Chrome on Android' },
      { time: 'Nov 29, 2026 5:57 PM', email: 'tunabagelllc@gmail.com', event: 'PIN sent', device: 'Chrome on Android' },
      { time: 'Nov 29, 2026 5:40 PM', email: 'newperson@example.com', event: 'Requested access', device: 'Safari on iPhone/iPad' },
      { time: 'Nov 29, 2026 4:12 PM', email: 'moshe@example.com', event: 'Wrong PIN', device: 'Chrome on Windows' }],
    getSettings: { alertAt: 50, clearAt: 10, reach: 60, minReach: 150, lastRun: 'Nov 29, 2026 5:55 PM', lastError: '', errors: [{ time: 'Nov 29, 2026 4:42 PM', msg: 'Alert sent: 210 St Clair Ave, Spring Lake, NJ 07762, USA (99%) to 1 recipient(s)' }] },
    mapData: { outages: [{ lat: 40.09, lng: -74.21, cust: 19, custText: 'fewer than 20', cause: 'Tree Damage', crew: 'Arrived', etr: 'Not given yet', area: null }, { lat: 40.07, lng: -74.19, cust: 640, custText: '640', cause: 'Equipment', crew: 'Dispatched', etr: 'Nov 29, 2026 9:00 PM', area: [[40.06, -74.2], [40.08, -74.2], [40.08, -74.18], [40.06, -74.18]] }], total: 2, customers: 659, updated: 'Nov 29, 2026 5:55 PM' }
  };
  R.checkNow = R.listAddresses; R.setAddressAlerts = R.listAddresses; R.renameAddress = R.listAddresses; R.removeAddress = R.listAddresses; R.addAddress = R.listAddresses;
  window.google = { script: { get run() {
    var ok, r = { withSuccessHandler: function (f) { ok = f; return r; }, withFailureHandler: function () { return r; },
      api: function (a) { setTimeout(function () { ok(R.hasOwnProperty(a) ? { ok: true, data: JSON.parse(JSON.stringify(R[a])) } : { ok: false, error: 'stub: ' + a }); }, 30); } };
    return r;
  } } };
})();
