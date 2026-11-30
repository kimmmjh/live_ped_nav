"""Connected corner alternatives; synthetic data only."""
from unittest import TestCase
from server.test_route_objectives import ObjectivesTests, point
from server.crossing_options import crossing_options
from server.routing import cumulative

class CrossingOptionsTests(TestCase):
    def setUp(self):
        fixture=ObjectivesTests(); fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        a,b,c,d=point(0,0),point(30,0),point(30,30),point(0,30)
        self.graph=fixture.graph([(1,1,2,30,0,[a,b]),(2,2,3,30,0,[b,c]),
                                  (3,1,4,30,0,[a,d]),(4,4,3,30,0,[d,c])])
        def facilities(links):
            out=[]; along=0
            for link in links:
                length=cumulative(self.graph.segment(link['id'],link['from_fraction'],link['to_fraction']))[-1]
                out.append({'id':str(link['id']),'road_id':link['id'],'has_signal':1,
                    'tgis_intersection_id':'junction','distance_m':0,'along_m':along+length/2,'intersection_name':'Test'})
                along+=length
            return out
        self.graph.facility_candidates=facilities
        self.payload={'links':[{'id':i,'from_fraction':0,'to_fraction':1} for i in (1,2)]}

    def test_two_connected_sides_with_four_distinct_crossings(self):
        choices=crossing_options(self.graph,self.payload)
        self.assertEqual(len(choices),1)
        choice=choices[0]
        self.assertEqual([p['id'] for p in choice['options'][0]['links']],[1,2])
        self.assertEqual([p['id'] for p in choice['alternative']['links']],[3,4])
        self.assertEqual(choice['alternative']['distance_m'],60)
        self.assertEqual(choice['options'][0]['coordinates'][0],choice['alternative']['coordinates'][0])
        self.assertEqual(choice['options'][0]['coordinates'][-1],choice['alternative']['coordinates'][-1])

    def test_cannot_relabel_same_crosswalks_as_alternative(self):
        original=self.graph.facility_candidates
        self.graph.facility_candidates=lambda links:[dict(f,id=str((int(f['id'])-1)%2)) for f in original(links)]
        self.assertEqual(crossing_options(self.graph,self.payload),[])

    def test_invalid_payload(self):
        for payload in (None,[],{}, {'links':[{'id':99,'from_fraction':0,'to_fraction':1}]}):
            with self.assertRaises(ValueError): crossing_options(self.graph,payload)
