import unittest
from scripts.audit_intersection_duplicates import duplicate_groups, choose_preferred


class DuplicateAuditTests(unittest.TestCase):
    def test_nearby_names_only(self):
        a = dict(id='1', name='Test', longitude=127, latitude=37.5)
        rows = [a, {**a, 'id': '2', 'longitude':127.00002},
                {**a, 'id':'3', 'longitude':127.01}, {**a, 'id':'4', 'name':'Other'}]
        self.assertEqual([g['ids'] for g in duplicate_groups(rows)], [['1','2']])

    def test_only_unique_supported_id(self):
        def choose(a,b):
            return choose_preferred({'evidence':{'1':{'result':a},'2':{'result':b}}})
        self.assertEqual(choose('available','no_response'),'1')
        self.assertEqual(choose('stale','no_response'),'1')
        self.assertIsNone(choose('available','available'))
        self.assertIsNone(choose('available','request_error'))
        self.assertIsNone(choose('no_pedestrian_signal','no_response'))


if __name__ == '__main__':
    unittest.main()
