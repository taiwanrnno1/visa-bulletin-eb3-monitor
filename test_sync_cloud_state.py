import io
import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from urllib.error import HTTPError, URLError
import sync_cloud_state as sync


def stamp(minutes=0):
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat()


def status(**changes):
    result = {'ok': True, 'stale': False, 'state': {
        'official_verified': True, 'checked_at': stamp(), 'bulletin': 'test'}}
    result.update(changes)
    return result


class WatchdogTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict('os.environ', {'MONITOR_ADMIN_SECRET': 'test-secret'})
        self.env.start()
        self.addCleanup(self.env.stop)

    def run_main(self, responses):
        with patch.object(sync, 'get_json', side_effect=responses) as get, \
             patch.object(sync.watcher, 'load_state', return_value={}), \
             patch.object(sync.watcher, 'save_state') as save, \
             patch.object(sync.time, 'sleep'):
            sync.main()
            return get.call_args_list, save

    def test_healthy_never_requests_recovery(self):
        calls, save = self.run_main([{'monitor_enabled': True, 'healthy': True}, status()])
        self.assertEqual([call.args[0] for call in calls], ['/api/health', '/api/status'])
        save.assert_called_once()

    def test_missed_run_recovers_once_then_waits_for_fresh_state(self):
        calls, save = self.run_main([
            {'monitor_enabled': True, 'healthy': False, 'health': {'last_attempt': stamp(300)}},
            {'ok': True}, status(stale=True), status()])
        self.assertEqual(sum(c.args[0] == '/api/monitor/check' for c in calls), 1)
        self.assertEqual(calls[1].kwargs, {'method': 'POST', 'token': 'test-secret'})
        save.assert_called_once()

    def test_unhealthy_cases_do_not_write_backup(self):
        cases = [
            [{'monitor_enabled': False}],
            [{'monitor_enabled': True, 'healthy': False, 'health': {'last_attempt': stamp(), 'last_error': 'Official HTTP 403'}}],
            [{'monitor_enabled': True, 'healthy': False}, {'ok': False}],
            [{'monitor_enabled': True, 'healthy': True}, status(stale=True)],
            [{'monitor_enabled': True, 'healthy': True}, status(state={'official_verified': True, 'checked_at': stamp(90)})],
            [{'monitor_enabled': True, 'healthy': True}, status(state={'official_verified': True, 'checked_at': stamp(-5)})],
            [{'monitor_enabled': True, 'healthy': True}, status(state={'official_verified': False, 'checked_at': stamp()})],
        ]
        for responses in cases:
            with self.subTest(responses=responses), patch.object(sync, 'get_json', side_effect=responses), patch.object(sync.watcher, 'save_state') as save:
                with self.assertRaises(RuntimeError): sync.main()
                save.assert_not_called()

    def test_health_503_preserves_json_diagnostics(self):
        body = {'healthy': False, 'health': {'last_error': 'official unavailable'}}
        error = HTTPError('https://example.test', 503, 'Unavailable', {}, io.BytesIO(json.dumps(body).encode()))
        with patch.object(sync, 'urlopen', side_effect=error):
            self.assertEqual(sync.get_json('/api/health'), body)

    def test_read_retries_but_recovery_post_does_not(self):
        with patch.object(sync, 'urlopen', side_effect=URLError('temporary')) as read, patch.object(sync.time, 'sleep'):
            with self.assertRaises(RuntimeError): sync.get_json('/api/status')
            self.assertEqual(read.call_count, 3)
        with patch.object(sync, 'urlopen', side_effect=TimeoutError('timeout')) as post:
            with self.assertRaises(RuntimeError): sync.get_json('/api/monitor/check', method='POST', token='test-secret')
            self.assertEqual(post.call_count, 1)

    def test_missing_secret_does_not_request_recovery(self):
        with patch.dict('os.environ', {'MONITOR_ADMIN_SECRET': ''}), patch.object(sync, 'get_json', return_value={'monitor_enabled': True, 'healthy': False}) as get:
            with self.assertRaisesRegex(RuntimeError, 'configure MONITOR_ADMIN_SECRET'): sync.main()
            self.assertEqual(get.call_count, 1)

    def test_unchanged_bulletin_does_not_write_backup(self):
        current = status()
        with patch.object(sync, 'get_json', side_effect=[{'monitor_enabled': True, 'healthy': True}, current]), patch.object(sync.watcher, 'load_state', return_value={**current['state'], 'checked_at': stamp(20)}), patch.object(sync.watcher, 'save_state') as save:
            sync.main()
            save.assert_not_called()


class ReleaseDateTests(unittest.TestCase):
    def snapshot(self, date, month):
        return dict(official_verified=True, year=2027, month=month, checked_at=date,
                    source_url=str(month), previous_bulletin_source_url=str(month-1),
                    history=[dict(year=2027, month=m) for m in (month-1, month)])

    def test_transition_in_eastern_time_and_revision(self):
        previous = self.snapshot("2027-01-21T23:15:00Z", 1)
        current = self.snapshot("2027-01-22T00:15:00Z", 2)
        sync.record_releases(previous, current)
        self.assertEqual(current['published_on'], '2027-01-21')
        revised = self.snapshot("2027-01-24T14:15:00Z", 2)
        sync.record_releases(current, revised)
        self.assertEqual(current['published_on'], revised['published_on'])
        march = self.snapshot("2027-02-20T14:15:00Z", 3)
        sync.record_releases(revised, march)
        self.assertEqual(march['history'][0]['published_on'], '2027-01-21')
        self.assertNotIn('published_on', march)

    def test_unknown_across_local_midnight_or_missing_proof(self):
        current = self.snapshot("2027-01-22T05:15:00Z", 2)
        for prev in ({}, self.snapshot("2027-01-22T04:15:00Z", 1),
                     self.snapshot("2027-01-22T05:16:00Z", 1)):
            sync.record_releases(prev, current)
            self.assertNotIn('published_on', current)

    def test_one_baseline_per_possible_release_day(self):
        a = self.snapshot("2027-03-21T15:00:00Z", 3)
        b = self.snapshot("2027-03-22T15:00:00Z", 3)
        c = self.snapshot("2027-03-22T16:00:00Z", 3)
        self.assertTrue(sync.record_releases(a,b))
        self.assertFalse(sync.record_releases(b,c))
        self.assertNotIn('published_on', c)


class PublicFilesTests(unittest.TestCase):
    def test_only_public_assets_are_servable(self):
        from web_monitor import ROOT, public_static_file
        for path in ("web/index.html", "assets/flight.webp", "manifest.json", "web/app.js"):
            self.assertTrue(public_static_file(ROOT / path))
        for path in ("worker/", ".git/config", "push_users.json", "vapid_keys.json",
                     "worker/.monitor-admin.json", "web/../.env", "assets/private.txt"):
            self.assertFalse(public_static_file(ROOT / path))


if __name__ == '__main__':
    unittest.main()
