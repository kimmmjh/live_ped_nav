from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from demos.live_signal_map import DataError, SIGNAL_URL
from rubik_pi.server.run_budgeted_signals import DailyBudgetAdapter
from server.signals import SignalService


class SignalTests(unittest.TestCase):
    def setUp(self):
        self.now = 1000
        self.client = Mock()
        self.client.fetch.return_value = {'trsmUtcTime': 1000000,
            'ntPdsgStatNm': 'protected-Movement-Allowed', 'ntPdsgRmdrCs': 200}
        self.service = SignalService(self.client, ['1', '2'], clock=lambda: self.now)

    def test_same_intersection_shares_cache_and_ages_countdown(self):
        self.assertEqual(self.service.get('1')[1]['signals'][0]['remaining_seconds'], 20)
        self.now += 5
        self.assertEqual(self.service.get('1')[1]['signals'][0]['remaining_seconds'], 15)
        self.client.fetch.assert_called_once_with(SIGNAL_URL, '1')

    def test_no_location_call_or_unknown_id_call(self):
        self.assertEqual(self.service.get('999')[0], 404)
        self.client.fetch.assert_not_called()

    def test_429_is_shared_and_does_not_leak_upstream_text(self):
        self.client.fetch.side_effect = DataError('secret request URL', 21600)
        status, body = self.service.get('1')
        self.assertEqual(status, 429)
        self.assertNotIn('secret', str(body))
        self.now += 15
        self.assertEqual(self.service.get('2')[0], 429)
        self.assertEqual(self.client.fetch.call_count, 1)

    def test_expired_green_is_unknown(self):
        self.now += 31
        body = self.service.get('1')[1]
        self.assertFalse(body['fresh'])
        self.assertEqual(body['signals'][0]['status'], 'unknown')

    def test_cross_intersection_burst_guard(self):
        self.service.get('1')
        self.assertEqual(self.service.get('2')[0], 429)
        self.now += 11
        self.assertEqual(self.service.get('2')[0], 200)
        self.assertEqual(self.client.fetch.call_count, 2)

    def test_more_than_100_calls_are_allowed(self):
        for _ in range(105):
            self.client.fetch.return_value['trsmUtcTime'] = self.now * 1000
            self.assertEqual(self.service.get('1')[0], 200)
            self.now += 11
        self.assertEqual(self.client.fetch.call_count, 105)
        self.assertEqual(self.service.stats()['api_calls'], 105)

    def test_invalid_data_is_retried_immediately_and_counted(self):
        valid = self.client.fetch.return_value.copy()
        invalid = {**valid, 'ntPdsgStatNm': 'unexpected'}
        self.client.fetch.side_effect = [invalid, valid]
        code, body = self.service.get('1')
        self.assertEqual(code, 200)
        self.assertEqual(body['signals'][0]['status'], 'green')
        self.assertEqual(self.service.calls, 2)
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 2)

    def test_repeated_invalid_data_has_bounded_retry_and_seven_second_cache(self):
        self.client.fetch.return_value['ntPdsgStatNm'] = 'unexpected'
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 2)
        self.now += 6
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 2)
        self.now += 1
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 4)

    def test_huge_countdown_retries_then_recovers(self):
        valid = self.client.fetch.return_value.copy()
        self.client.fetch.side_effect = [{**valid, 'ntPdsgRmdrCs': 35999}, valid]
        signal = self.service.get('1')[1]['signals'][0]
        self.assertEqual(signal['remaining_seconds'], 20)
        self.assertFalse(signal['invalid_time'])
        self.assertEqual(self.client.fetch.call_count, 2)

    def test_repeated_huge_countdown_is_hidden_and_retries_after_seven_seconds(self):
        self.client.fetch.return_value['ntPdsgRmdrCs'] = 35999
        signal = self.service.get('1')[1]['signals'][0]
        self.assertEqual(signal['status'], 'unknown')
        self.assertIsNone(signal['remaining_seconds'])
        self.assertTrue(signal['invalid_time'])
        self.assertEqual(self.client.fetch.call_count, 2)
        self.now += 6
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 2)
        self.now += 1
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 4)

    def test_invalid_retry_honors_upstream_rate_limit(self):
        invalid = {**self.client.fetch.return_value, 'trsmUtcTime': None}
        self.client.fetch.side_effect = [invalid, DataError('secret', 60)]
        code, body = self.service.get('1')
        self.assertEqual(code, 429)
        self.assertEqual(body['retry_after'], 60)
        self.assertEqual(self.service.calls, 2)
        self.now += 2
        self.assertEqual(self.service.get('2')[0], 429)
        self.assertEqual(self.client.fetch.call_count, 2)

    def test_mock_never_calls_upstream(self):
        self.service.mock = True
        self.assertTrue(self.service.get('1')[1]['mock'])
        self.client.fetch.assert_not_called()

    def test_stats_counts_upstream_attempts_only(self):
        self.assertEqual(self.service.stats()['api_calls'], 0)
        self.client.fetch.assert_not_called()
        self.service.get('1')
        self.service.get('1')
        self.assertEqual(self.service.stats()['api_calls'], 1)
        self.now += 11
        self.client.fetch.side_effect = DataError('failed')
        self.service.get('1')
        self.assertEqual(self.service.stats()['api_calls'], 2)
        self.assertNotIn('max_calls', self.service.stats())

    def test_stats_roll_over_at_kst_midnight_with_a_cached_signal(self):
        self.now = datetime(2026, 11, 28, 14, 59, 59, tzinfo=timezone.utc).timestamp()
        self.client.fetch.return_value['trsmUtcTime'] = self.now * 1000
        self.service.get('1')
        self.assertEqual(self.service.stats()['api_calls'], 1)
        self.assertEqual(self.service.stats()['api_calls_day'], '2026-11-28')

        self.now += 1
        self.assertEqual(self.service.stats()['api_calls'], 0)
        self.assertEqual(self.service.stats()['api_calls_day'], '2026-11-29')
        self.service.get('1')
        self.assertEqual(self.service.stats()['api_calls'], 0)
        self.assertEqual(self.client.fetch.call_count, 1)

        self.now += 11
        self.client.fetch.return_value['trsmUtcTime'] = self.now * 1000
        self.service.get('1')
        self.assertEqual(self.service.stats()['api_calls'], 1)
        self.assertEqual(self.client.fetch.call_count, 2)

    def test_budget_stats_use_persistent_reservations_for_each_kst_day(self):
        self.now = datetime(2026, 11, 28, 14, 59, 59, tzinfo=timezone.utc).timestamp()
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'calls.sqlite3'
            budget = DailyBudgetAdapter(path, limit=1, clock=lambda: self.now)
            budget.reserve()
            with self.assertRaises(DataError):
                budget.reserve()

            restarted = DailyBudgetAdapter(path, limit=1, clock=lambda: self.now)
            service = SignalService(self.client, ['1'], clock=lambda: self.now, calls_for_day=restarted.calls_on)
            self.assertEqual(service.stats()['api_calls'], 1)
            self.now += 1
            self.assertEqual(service.stats()['api_calls'], 0)
            restarted.reserve()
            self.assertEqual(service.stats()['api_calls'], 1)
            self.assertEqual(service.stats()['api_calls_day'], '2026-11-29')
            self.client.fetch.assert_not_called()

    def test_cache_expires_at_signal_transition(self):
        self.client.fetch.return_value['ntPdsgRmdrCs'] = 30
        self.service.get('1')
        self.now += 2
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 1)
        self.now += 1
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 2)

    def test_empty_response_retries_without_request_storm(self):
        self.client.fetch.return_value = {'trsmUtcTime': 1000000}
        self.service.get('1')
        self.now += 1
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 1)
        self.now += 1
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 2)

    def test_unchanged_expired_response_is_cached_briefly(self):
        self.client.fetch.return_value['ntPdsgRmdrCs'] = 30
        self.service.get('1')
        self.now += 3
        self.assertEqual(self.service.get('1')[1]['signals'][0]['status'], 'unknown')
        self.now += 1
        self.service.get('1')
        self.assertEqual(self.client.fetch.call_count, 2)


if __name__ == '__main__':
    unittest.main()
