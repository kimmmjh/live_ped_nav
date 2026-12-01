import unittest
from unittest.mock import Mock
import requests
from server.places import PlaceService, URL, normalize_place

ITEM = {'title': '<b>신촌</b> &amp; 카페', 'roadAddress': '서울 서대문구',
        'mapx': '1269400000', 'mapy': '375700000'}

class PlaceTests(unittest.TestCase):
    def service(self, status=200, payload=None):
        session = Mock()
        session.get.return_value.status_code = status
        session.get.return_value.json.return_value = payload if payload is not None else {'items': [ITEM]}
        return PlaceService('test-id', 'test-secret', session)

    def test_coordinates_and_html(self):
        place = normalize_place(ITEM)
        self.assertEqual(place['name'], '신촌 & 카페')
        self.assertEqual((place['latitude'], place['longitude']), (37.57, 126.94))
        self.assertEqual(normalize_place({**ITEM, 'mapx': '126.94', 'mapy': '37.57'}), place)

    def test_search_contract(self):
        service = self.service()
        code, body = service.search(' 신촌 ')
        self.assertEqual(code, 200)
        self.assertEqual(len(body['places']), 1)
        args, kwargs = service.session.get.call_args
        self.assertEqual(args, (URL,))
        self.assertEqual(kwargs['params']['query'], '신촌')
        self.assertEqual(kwargs['headers']['X-NCP-APIGW-API-KEY'], 'test-secret')
        self.assertNotIn('test-secret', str(body))

    def test_empty_and_malformed_results(self):
        self.assertEqual(self.service(payload={'items': []}).search('a'), (200, {'places': []}))
        self.assertEqual(self.service(payload={'items': [{'mapx': 'NaN'}]}).search('a')[0], 502)
        self.assertEqual(self.service(payload={'items': [None, ITEM]}).search('a')[0], 200)
        self.assertEqual(self.service(payload=[]).search('a')[0], 502)

    def test_validation_does_not_call_upstream(self):
        service = self.service()
        self.assertEqual(service.search(' ')[0], 400)
        self.assertEqual(service.search('a' * 101)[0], 400)
        service.secret = None
        self.assertEqual(service.search('a')[0], 503)
        service.session.get.assert_not_called()

    def test_rate_limit(self):
        service = self.service(status=429)
        self.assertEqual(service.search('a')[0], 429)
        self.assertEqual(service.search('b')[0], 429)
        self.assertEqual(service.session.get.call_count, 1)

    def test_errors_do_not_leak_upstream(self):
        service = self.service(status=403)
        self.assertEqual(service.search('a')[0], 502)
        service = self.service()
        service.session.get.side_effect = requests.ConnectionError('test-secret')
        code, body = service.search('a')
        self.assertEqual(code, 502)
        self.assertNotIn('test-secret', str(body))

if __name__ == '__main__':
    unittest.main()
