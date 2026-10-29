import unittest
from live_signal_map import Client, Demo, DataError, MAP_URL, SIGNAL_URL, location_from_row, signal_snapshot

LOCATION = {'itstId': '20392', 'itstNm': 'Test', 'mapCtptIntLat': 37.599055, 'mapCtptIntLot': 127.0344679}

class DemoTests(unittest.TestCase):
    def test_separate_api_keys(self):
        from unittest.mock import Mock
        client = Client('test-signal-key', 'test-map-key')
        response = Mock(status_code=200)
        response.json.return_value = [LOCATION]
        client.session.get = Mock(return_value=response)
        client.fetch(MAP_URL, '20392')
        self.assertEqual(client.session.get.call_args.args[0], f'{MAP_URL}?apikey=test-map-key')
        client.fetch(SIGNAL_URL, '20392')
        self.assertEqual(client.session.get.call_args.args[0], f'{SIGNAL_URL}?apikey=test-signal-key')
        with self.assertRaises(DataError):
            Client('test-signal-key', None).fetch(MAP_URL, '20392')
        with self.assertRaises(DataError):
            client.fetch('https://example.com', '20392')

    def test_persistent_map_cache_and_repeat_limit(self):
        import tempfile
        from unittest.mock import Mock
        with tempfile.TemporaryDirectory() as directory:
            client = Client('signal', 'map', directory)
            response = Mock(status_code=200)
            response.json.return_value = [LOCATION]
            client.session.get = Mock(return_value=response)
            client.fetch(MAP_URL, '20392')
            restarted = Client('signal', 'map', directory)
            restarted.session.get = Mock(side_effect=AssertionError('Must use saved location'))
            self.assertEqual(restarted.fetch(MAP_URL, '20392'), LOCATION)
        with tempfile.TemporaryDirectory() as directory:
            client = Client('signal', 'map', directory)
            response = Mock(status_code=429, headers={'Retry-After': '5986, 5986'})
            response.json.return_value = {'code':'V2X_REPEAT_CALL_LIMIT', 'retryAfterSeconds':5986,
                                         'nextCallAvailableAt':'2026-10-29 04:28:56'}
            client.session.get = Mock(return_value=response)
            with self.assertRaises(DataError) as error:
                client.fetch(MAP_URL, '20392')
            self.assertEqual(error.exception.retry_after, 5986)
            self.assertIn('6시간', str(error.exception))
            restarted = Client('signal', 'map', directory)
            restarted.session.get = Mock(side_effect=AssertionError('Must respect cooldown'))
            with self.assertRaises(DataError): restarted.fetch(MAP_URL, '20392')

    def test_new_intersection_is_not_blocked_by_other_or_legacy_cooldown(self):
        import time
        from unittest.mock import Mock
        client = Client('signal', 'map')
        client.map_cache = {
            'retry_until': time.time()+21600, 'retry_message': 'legacy',
            'cooldowns': {'20392': {'retry_until': time.time()+21600, 'retry_message': 'old rejection'}}}
        response = Mock(status_code=200)
        response.json.return_value = [{**LOCATION, 'itstId': '20386'}]
        client.session.get = Mock(return_value=response)
        result = client.fetch(MAP_URL, '20386')
        self.assertEqual(result['itstId'], '20386')
        client.session.get.assert_called_once()
        self.assertEqual(client.session.get.call_args.kwargs['params']['itstId'], '20386')
        with self.assertRaisesRegex(DataError, '로컬 대기'):
            client.fetch(MAP_URL, '20392')
        client.session.get.assert_called_once()

    def test_coordinates(self):
        self.assertEqual(location_from_row(LOCATION)['longitude'], 127.0344679)
        with self.assertRaises(DataError):
            location_from_row({**LOCATION, 'mapCtptIntLat': 375990550})

    def test_units_and_expiry(self):
        row = {'trsmUtcTime': 1000000, 'etPdsgStatNm': 'protected-Movement-Allowed', 'etPdsgRmdrCs': 120}
        result = signal_snapshot(row, 1002, 30)
        self.assertEqual(result['signals'][0]['remaining_seconds'], 10)
        self.assertEqual(result['signals'][0]['status'], 'green')
        self.assertEqual(signal_snapshot(row, 1013, 30)['signals'][0]['status'], 'unknown')
        self.assertFalse(signal_snapshot(row, 1031, 30)['fresh'])
        self.assertFalse(signal_snapshot(row, 999, 30)['fresh'])
        self.assertFalse(signal_snapshot({**row, 'trsmUtcTime': None}, 1002, 30)['fresh'])

    def test_unknown_state_and_null_remaining(self):
        row = {'trsmUtcTime':1000000, 'etPdsgStatNm':'unexpected', 'etPdsgRmdrCs':None}
        self.assertEqual(signal_snapshot(row, 1001, 30)['signals'][0]['status'], 'unknown')

    def test_cache_budget_and_error(self):
        class Fake:
            def __init__(self):self.calls = 0
            def fetch(self, url, intersection):
                self.calls += 1
                return LOCATION if url == MAP_URL else {'trsmUtcTime':1000000,'etPdsgStatNm':'stop-And-Remain'}
        client = Fake();demo = Demo(client, '20392', max_calls=2)
        demo.snapshot();demo.snapshot()
        self.assertEqual(client.calls, 2)
        demo.next_poll = 0
        result = demo.snapshot()
        self.assertEqual(client.calls, 2)
        self.assertIsNotNone(result['error'])
        self.assertEqual(result['signals'][0]['status'], 'unknown')

    def test_rate_limit_backoff(self):
        import time
        class Limited:
            def fetch(self, *args):
                raise DataError('429', retry_after=60)
        demo=Demo(Limited(), '20392')
        result=demo.snapshot()
        self.assertEqual(result['error'],'429')
        self.assertGreater(demo.next_poll-time.monotonic(),59)
        demo.snapshot()
        self.assertEqual(demo.calls,1)

    def test_mock_is_labeled(self):
        result=Demo(None,'20392',mock=True).snapshot()
        self.assertTrue(result['mock']);self.assertEqual(result['location']['id'], 'MOCK')
        self.assertEqual(result['api_calls'],0)

if __name__ == '__main__':unittest.main()
