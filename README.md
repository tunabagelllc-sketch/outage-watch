# Outage Watch

Get an email when a watched address is likely to lose power, based on JCP&L's public outage map.

Everything is done on the website: logging in, adding addresses, managing who can log in, and who gets alerts.

## How it works

- **Data:** every 5 minutes it reads JCP&L's outage map data (Kubra StormCenter, the same data the map at outages-nj.firstenergycorp.com uses). For each address it scores how likely the power is out, from the distance to nearby outages and how many customers each one affects. Being inside an outage area scores about 97%.
- **Alerts:** when an address reaches the alert level (50% by default), every active email on the alert list gets a "Power likely OUT" email. When it drops back below 10%, they get "Power likely RESTORED".
- **Addresses:** typed addresses are checked with Google's address lookup. You pick the right match, and it's flagged if it's only approximate or outside New Jersey.
- **Logins:** you enter your email and get a 6-digit PIN by email (10 minutes, 5 tries). A login lasts 90 days on each device and renews while it's used. Only approved people can log in. Someone new who tries is added as "waiting" and the admins get an email. Admins approve, block, remove, or log people out everywhere. Every PIN, login, wrong PIN and admin change is in the login log.
- **Storage:** a Google Sheet ("JCP&L Outage Watch") holds the data. Nobody needs to open it.

## Files

| File | What it is |
|---|---|
| `loader.gs` | Pasted once into Apps Script. It downloads `app.js` and `index.html` from this repo on each run (cached about 2 minutes), so pushes go live by themselves. If GitHub is down, or a new version breaks, it keeps using the last version that worked. |
| `app.js` | All server code: logins, users, alert list, addresses, outage checks. |
| `index.html` | The website. |

## One-time setup

1. Open the Google Sheet, then **Extensions → Apps Script**. Replace everything in `Code.gs` with `loader.gs` and save.
2. Pick **setup** in the function list, click **Run**, and approve the permissions. This creates the tabs, makes the sheet owner an admin, and starts the 5-minute checks.
3. **Deploy → New deployment →** type **Web app**, *Execute as:* **Me**, *Who has access:* **Anyone**, then **Deploy**. Open the web app URL. That's the website.

Changes after that need only a push to `main`. The web app URL stays the same.

## Notes

- This is not an official JCP&L API. If the map format changes, the Settings page and the Log tab show "Could not read JCP&L outage data".
- All email goes out from the sheet owner's Gmail. Consumer Gmail allows about 100 recipients a day, and PIN emails count toward that.
- Anyone who can push to this repo can run code in the owner's Google account. Keep push access to the owner only.
