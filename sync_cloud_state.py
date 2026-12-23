#!/usr/bin/env python3
"""Zero-AI health watchdog and verified static backup; Worker owns all pushes."""
import json
import os
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import visa_bulletin_watch as watcher
from github_action_check import meaningful_state_changed

BASE = 'https://visa-bulletin-eb3-push.t6213982-32d.workers.dev'
MAX_AGE_SECONDS = 1800


def get_json(path, *, method='GET', token=None):
    headers = {'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    # Retry reads only. A timed-out POST may already have completed remotely.
    attempts = 3 if method == 'GET' else 1
    for attempt in range(attempts):
        try:
            request = Request(BASE + path, headers=headers, method=method,
                              data=b'' if method == 'POST' else None)
            try:
                response = urlopen(request, timeout=90 if method == 'POST' else 30)
            except HTTPError as error:
                # Health deliberately uses 503 for stale data. Read its diagnosis.
                if error.code == 503 and path in ('/api/health', '/api/monitor/check'):
                    response = error
                else:
                    raise
            with response:
                return json.load(response)
        except (URLError, TimeoutError, json.JSONDecodeError) as error:
            if isinstance(error, HTTPError) and error.code < 500 and error.code != 429:
                raise
            if attempt + 1 == attempts:
                raise RuntimeError(f'{path}: failed after {attempts} attempt(s): {error}') from error
            time.sleep(2 * (attempt + 1))


def age_seconds(timestamp):
    if not timestamp:
        return float('inf')
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(timestamp.replace('Z', '+00:00'))).total_seconds()
    except (ValueError, TypeError):
        return float('inf')


def diagnosis(payload):
    health = payload.get('health') or {}
    return (f"last_attempt={health.get('last_attempt')}; "
            f"last_success={health.get('last_success')}; "
            f"error={health.get('last_error')}; "
            f"delivery_failures={(health.get('delivery') or {}).get('failed', 0)}")


def fresh_state(result):
    current = result.get('state') or {}
    return (result.get('ok') and not result.get('stale')
            and current.get('official_verified')
            and 0 <= age_seconds(current.get('checked_at')) <= MAX_AGE_SECONDS)


EASTERN = ZoneInfo("America/New_York")

# Online publication dates, not the CA/VO dateline or PDF creation date.
# Contemporaneous release reporting for archive backfill only. Cutoff values
# are always taken from the monitor, never from the news reports.
# Cross-check: https://www.f1jobs.io/resources/blog/december-2026-visa-bulletin-predictions-release-date
RELEASES = {
    (2025, 2): '2025-01-13',  # https://theh1bguy.com/f/the-h1b-guy-grades-february-2025-visa-bulletin-predictions
    (2025, 3): '2025-02-11',  # https://theh1bguy.com/f/the-h1b-guy-grades-march-2025-visa-bulletin-predictions
    (2025, 4): '2025-03-10',  # https://www.aila.org/library/visa-bulletin-for-april-2025
    (2025, 5): '2025-04-11',  # https://fakhouryglobal.com/immigration-alerts/fgi-five-u-s-immigration-news-summary-week-of-april-18-2025/
    (2025, 6): '2025-05-13',  # https://fakhouryglobal.com/immigration-alerts/fgi-five-u-s-immigration-news-summary-week-of-may-16-2025/
    (2025, 7): '2025-06-10',  # https://www.aila.org/library/visa-bulletin-for-july-2025
    (2025, 8): '2025-07-14',  # https://fakhouryglobal.com/immigration-alerts/fgi-five-u-s-immigration-news-summary-week-of-july-18-2025/
    (2025, 9): '2025-08-12',  # https://eiglaw.com/september-2025-visa-bulletin-released/
    (2025, 10): '2025-09-12',  # https://www.linkedin.com/posts/manifestlaw_visabulletin-immigrationupdates-immigrationnews-activity-7372449972065247232-HYsL
    (2025, 11): '2025-10-15',  # https://fakhouryglobal.com/immigration-alerts/department-of-state-releases-visa-bulletin-for-november-2025-no-movement-in-the-employment-based-categories/
    (2025, 12): '2025-11-14',  # https://fakhouryglobal.com/immigration-alerts/department-of-state-releases-visa-bulletin-for-december-2025-dates-for-filing-stay-the-same-some-advances-in-final-action-dates/
    (2026, 1): '2025-12-17',  # https://blog.lucidtext.com/author/ebfive/page/2/
    (2026, 2): '2026-01-12',  # https://www.fragomen.com/insights/united-states-february-2026-visa-bulletin-eb-categories-remain-the-same-except-modest-advancement-in-worldwide-eb-3-professionals-and-skilled-workers.html
    (2026, 3): '2026-02-19',  # https://fakhouryglobal.com/immigration-alerts/fgi-update-this-weeks-summary-of-u-s-immigration-news-6/
    (2026, 4): '2026-03-17',  # https://www.sanshalawoffice.com/major-forward-movement-continues-in-the-april-2026-visa-bulletin-file-your-green-card-before-this-window-closes
    (2026, 5): '2026-04-14',  # https://fakhouryglobal.com/immigration-alerts/fgi-update-special-update-on-dos-visa-bulletin/
    (2026, 6): '2026-05-13',  # https://fakhouryglobal.com/immigration-alerts/fgi-update-this-weeks-summary-of-u-s-immigration-news-15/
    (2026, 7): '2026-06-16',  # https://eiglaw.com/july-2026-visa-bulletin-released/
    (2026, 8): '2026-07-20',  # https://manifestlaw.com/news/august-2026-visa-bulletin-released-07-20-2026
    (2026, 9): '2026-08-21',  # Git history, Aug 22 03:07 UTC (Aug 21 ET), corroborated by F1Jobs
    (2026, 10): '2026-09-29',  # https://visabulletintracker.com/when-is-the-next-visa-bulletin
    (2026, 11): '2026-10-22',  # https://eiglaw.com/november-2026-visa-bulletin-released/
    (2026, 12): '2026-11-27',  # https://immigrationvisaattorney.com/december-2026-visa-bulletin/
    (2027, 1): '2026-12-22',  # https://immigrationvisaattorney.com/january-2027-visa-bulletin/
}


def eastern_day(state):
    stamp = state.get('checked_at')
    if stamp and state.get('official_verified'):
        try:
            observed = datetime.fromisoformat(stamp.replace('Z', '+00:00'))
            if observed.tzinfo:
                return observed.astimezone(EASTERN).date()
        except (ValueError, AttributeError):
            pass
    return None


def record_releases(previous, current):
    """Return True if a dated observation of the still-current issue is due."""
    today, before = eastern_day(current), eastern_day(previous)
    key = (current.get('year'), current.get('month'))
    if not today or not all(key):
        return False
    known = {(row['year'], row['month']): row['published_on']
             for row in previous.get('history', []) if row.get('published_on')}
    # Bracket an index change between two successful observations on the
    # same Eastern day. Across midnight or gaps leave publication unknown.
    if (before == today and previous.get('source_url')
            and previous['source_url'] == current.get('previous_bulletin_source_url')
            and datetime.fromisoformat(previous['checked_at'].replace('Z', '+00:00'))
            < datetime.fromisoformat(current['checked_at'].replace('Z', '+00:00'))):
        known.setdefault(key, today.isoformat())
    known.update(RELEASES)
    for item in [current, *current.get('history', [])]:
        issue = (item.get('year'), item.get('month'))
        if issue in known:
            item['published_on'] = known[issue]
    # Keep one baseline per candidate release day, without hourly commits.
    return key == (today.year, today.month) and before != today


def main():
    health = get_json('/api/health')
    if not health.get('monitor_enabled'):
        raise RuntimeError('Cloud monitor disabled; cached state retained')
    recovered = False
    if not health.get('healthy'):
        detail = diagnosis(health)
        # Only recover a missed/stalled run, not a recent official-source or push failure.
        if age_seconds((health.get('health') or {}).get('last_attempt')) <= MAX_AGE_SECONDS:
            raise RuntimeError('Cloud monitor unhealthy; cached state retained. ' + detail)
        token = os.environ.get('MONITOR_ADMIN_SECRET', '').strip()
        if not token:
            raise RuntimeError('Cloud monitor missed checks; configure MONITOR_ADMIN_SECRET for recovery. ' + detail)
        print('Cloud monitor missed checks; requesting one authenticated recovery. ' + detail)
        result = get_json('/api/monitor/check', method='POST', token=token)
        if not result.get('ok'):
            raise RuntimeError('Cloud recovery failed; cached state retained. ' + diagnosis(result))
        recovered = True

    result = get_json('/api/status')
    # KV readers in another location may briefly retain pre-recovery state.
    if recovered:
        for delay in (5, 15, 45):
            if fresh_state(result):
                break
            time.sleep(delay)
            result = get_json('/api/status')
    if not fresh_state(result):
        raise RuntimeError('No fresh, officially verified bulletin; cached state retained. ' + diagnosis(result))
    current = result['state']
    previous = watcher.load_state(watcher.STATE_PATH)
    baseline_due = record_releases(previous or {}, current)
    if baseline_due or meaningful_state_changed(previous, current):
        watcher.save_state(watcher.STATE_PATH, current)
        print('Updated verified static backup:', current['bulletin'])
    else:
        print('Cloud monitor healthy; official bulletin unchanged. No push sent by GitHub.')
    if recovered:
        print('Missed cloud check recovered; fresh official data verified.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
