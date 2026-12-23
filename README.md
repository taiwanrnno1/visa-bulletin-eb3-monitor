# Visa Bulletin EB-3 Watcher

This folder contains a small watcher for the U.S. Department of State Visa
Bulletin.

It checks the latest Visa Bulletin page and extracts:

- Section: `A. FINAL ACTION DATES FOR EMPLOYMENT-BASED PREFERENCE CASES`
- Row: `3rd`
- Column: `All Chargeability Areas Except Those Listed`

It also compares the new value with the previous bulletin and reports whether
the cutoff date advanced, retrogressed, or stayed the same, including days and
approximate months.

Run it manually with:

```sh
python3 visa_bulletin_watch.py
```

The current bulletin and value are stored in `visa_bulletin_state.json`. Future
runs compare against that file and print a notice whenever a new monthly
bulletin appears, even if the EB-3 value is unchanged. It also reports if the
same bulletin's EB-3 value changes later.

## Phone notifications

The easiest shared phone notification channel is ntfy. This project uses the
free topic:

```text
visa-bulletin-eb3-taiwanrnno1
```

1. Install the ntfy app on your phone.
2. Subscribe to `visa-bulletin-eb3-taiwanrnno1`.
3. Friends can subscribe to the same topic to receive the same monthly notices.

For local testing, put that same topic in a local `.env` file:

```sh
VISA_BULLETIN_NTFY_TOPIC=visa-bulletin-eb3-taiwanrnno1
```

To send a sample notification:

```sh
python3 visa_bulletin_watch.py --test-notification
```

## Free GitHub Pages automation

The free setup is:

- GitHub Pages hosts the Chinese dashboard.
- Cloudflare checks official Visa Bulletin pages every 10 minutes without AI. Official ETag/Last-Modified revalidation avoids reparsing unchanged pages within the free CPU budget; network failures never count as unchanged. Changed pages still pass the complete month and EB-3 table validation.
- When all direct official hosts fail, the Worker uses its `BROWSER` binding to read the canonical `travel.state.gov` pages through Cloudflare Browser Run. It disables browser-service caching, loads only official HTML, and applies the same index/month/table validation. Images, scripts, fonts and styles are blocked to reduce browser usage; requests are spaced 11 seconds apart for the free plan. This does not depend on a local computer, VPN, cookies or an AI model. Browser quotas and challenge pages remain errors, so unverified data never replaces the last verified bulletin. Source failures now include every host and redirect destination in the diagnostic message.
- GitHub Actions independently checks cloud health hourly and saves a static backup.
- If no cloud check has completed for 30 minutes, the watchdog requests one authenticated recovery check. Configure the repository secret `MONITOR_ADMIN_SECRET` to match the Worker secret; never commit its value. Recent upstream or delivery failures still fail the health check with diagnostic details.
- The Cloudflare Worker sends browser push for verified new bulletins or revisions.
- GitHub does not broadcast, so it cannot duplicate the cloud alerts.

After pushing this repo to GitHub:

1. Go to `Settings` -> `Pages`.
2. Under `Build and deployment`, choose `Deploy from a branch`.
3. Choose branch `main` and folder `/(root)`, then click `Save`.
4. Go to `Settings` -> `Secrets and variables` -> `Actions`.
5. Add a repository secret named `NTFY_TOPIC`.
6. Set the value to `visa-bulletin-eb3-taiwanrnno1`.
7. Go to the `Actions` tab, open `Check Visa Bulletin`, and run it once with
   `Run workflow`.

## Optional browser push with Cloudflare Workers

This is the free native browser-notification option. It stores only browser push
subscriptions, not each person's Priority Date.

Cloudflare Worker files live in `worker/`.

1. Create a Cloudflare Workers KV namespace.
2. Put the KV namespace id into `worker/wrangler.toml`.
3. Deploy the Worker with Wrangler.
4. Add Worker secrets:

```sh
VAPID_PRIVATE_JWK
BROADCAST_SECRET
```

5. Add GitHub Actions secrets:

```sh
WORKER_BROADCAST_URL
WORKER_BROADCAST_SECRET
```

`WORKER_BROADCAST_URL` should look like:

```text
https://YOUR_WORKER_URL/api/broadcast
```

The current Worker URL is:

```text
https://visa-bulletin-eb3-push.t6213982-32d.workers.dev
```

## Web dashboard

Run the local web dashboard with:

```sh
python3 web_monitor.py
```

Then open:

```text
http://127.0.0.1:8787
```

The dashboard reads the verified Cloudflare status and checks the public GitHub
backup for publication metadata. It refreshes every 10 minutes. The GitHub
Actions token does not trigger Pages rebuilds, so the current backup is read
from the main branch with a same-origin fallback. While waiting for the next
issue the hourly sync records one baseline per Eastern calendar day. A new
issue gets a published_on date only when the previous and new official issues
were observed on the same Eastern date, or a separately verified release date
is listed in sync_cloud_state.py. Same-month revisions retain the date.

Priority dates and case numbers are saved only on explicit request in the
browser. The USCIS link contains no receipt number. The local server serves
only the public dashboard files and defaults to localhost. Its retired device
and notification APIs are off by default. Only for isolated legacy local
testing, set ENABLE_LEGACY_LOCAL_API=1. Do not expose these to the internet.

Run python3 -m unittest discover and cd worker && npm test for validation.
For iOS notifications, add the HTTPS site to the Home Screen first.
The 2026 Christmas greeting is independent of the bulletin monitor. The
date-limited workflow needs WORKER_BROADCAST_SECRET, discards reruns, and
must not be retried after uncertain delivery. Remove the workflow after
confirming delivery. The seasonal design expires at 2026-12-27 00:00 Taipei.

## Zero-token cloud monitor

The Worker now contains an official-only monitor (`worker/src/monitor.js`).
It does not call an AI API. The cron runs at UTC minutes 03, 13, 23, 33, 43,
and 53 when `MONITOR_ENABLED = "true"`. Live official-source verification and
a real delivery check passed on 2026-09-29 (22 sent, 0 failed). The legacy
GitHub publisher is replaced by a health check/static backup. Codex was paused after successful scheduled runs were verified on 2026-09-30 UTC.

- Validates the official bulletin URL/month and **employment table A**, exact
  **3rd** row and **All Chargeability Areas Except Those Listed** column.
- Uses travel.state.gov first, then the same official pages on the publicly
  indexed childabduction.state.gov and adoptions.state.gov hosts. Records all
  actual verification URLs; no third-party cutoff values are used.
- Rejects missing/ambiguous tables, invalid dates, stale month regressions,
  blocked pages and non-official sources. `C` and `U` are explicit statuses.
- Rechecks the current and previous calendar month's official tables each run.
- Stores the observation plus pending events before delivery. Successful
  recipient receipts prevent ordinary duplicate deliveries; only failed
  recipients retry. Invalid/expired subscriptions are removed.
- Source failures keep the last verified state. Six consecutive failures cause
  a daily-limited outage push; `/api/status` flags data older than 30 minutes.
- `/api/health` returns 503 when an enabled monitor is stale or delivery failed.
  An independent uptime monitor is recommended to detect total Worker outages;
  a stopped Worker cannot alert about itself.

The existing KV namespace is reused under reserved `monitor:` keys. Old push
subscription keys and VAPID keys are preserved. No browser re-subscription is
required. Delivery is **at least once**, not exactly once: KV is eventually
consistent, and a crash between delivery and saving its receipt can duplicate
an alert. Browser notification tags collapse repeated visible notifications.
Keep manual checks and cron runs from overlapping. Do not roll back to the old
unfiltered broadcaster while `monitor:` keys remain in this namespace.

### Validation and deployment

```sh
cd worker
npm test
npx wrangler deploy --dry-run
npx wrangler whoami
npx wrangler deploy --keep-vars
```

Private POST endpoints `/api/monitor/probe` (read-only source verification) and
`/api/monitor/check` (persist and notify) require the `MONITOR_ADMIN_SECRET`
bearer token. The local credential is in ignored, mode-0600
`worker/.monitor-admin.json`; never commit or print it. Existing
`BROADCAST_SECRET` remains separate and unchanged.

After an authenticated cloud probe succeeds, verify the real change notice
and delivery counts, enable `MONITOR_ENABLED`, and wait for a successful
scheduled run. Only then pause the Codex automation and disable the duplicate
GitHub scheduled publisher. Deploy the updated dashboard at the same time;
it reads `/api/status` and labels its static backup as unverified/cached.

Before this change, the last listed Worker version was
`d82c4b06-f4c3-474c-bb54-a507a8657133`. Prefer disabling `MONITOR_ENABLED`
over rolling back the broadcaster, because old code does not filter monitor
keys from the shared subscription namespace.

Run `python3 worker/scripts/verify-monitor.py` for a private read-only cloud probe.
Add `--check` only to perform a real notifying check; avoid overlapping cron.
The hourly GitHub health workflow fails if the monitor is disabled, stale or
unhealthy; enable GitHub Actions failure notifications for an independent alert.

Older chart history is retained in `worker/src/legacy-history.js` and marked
`legacy_cached`; the current and previous month are reverified against official
pages on every check. Dated legacy broadcasts are suppressed while the cloud
monitor is enabled, preventing a second publisher from repeating alerts.
