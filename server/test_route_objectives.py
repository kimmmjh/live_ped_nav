"""Objective tests use synthetic graphs and heights; never call terrain or signal APIs."""
import contextlib
import io
import json
import math
from pathlib import Path
import tempfile
import unittest
from scripts.build_walk_network import build
from server.routing import WalkingGraph, X_SCALE, Y_SCALE
from server.route_costs import RouteObjective, TURN_COST, CROSSING_COST


def point(x, y):
    return [127 + x/X_SCALE, 37.5 + y/Y_SCALE]


class ObjectivesTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.a, self.b, self.c, self.d = point(0,0), point(100,0), point(200,0), point(100,100)

    def graph(self, edges):
        features = [{'properties':{'lnkg_id':i,'bgng_lnkg_id':u,'end_lnkg_id':v,'lnkg_len':length,'crswk':crossing},
                     'geometry':{'type':'LineString','coordinates':coords}} for i,u,v,length,crossing,coords in edges]
        source, db = self.root/'source.json', self.root/'walk.db'
        source.write_text(json.dumps({'features':features}))
        with contextlib.redirect_stdout(io.StringIO()): build(source,db)
        return WalkingGraph(db)

    def choices(self, via=30, crossing=0):
        return self.graph([(1,1,2,100,0,[self.a,self.b]),(2,2,3,100,0,[self.b,self.c]),
                           (3,1,4,via,crossing,[self.a,self.d]),(4,4,2,via,0,[self.d,self.b])])

    def test_turns_keep_distinct_incoming_states_at_merge(self):
        graph = self.choices()
        shortest = graph.route(self.a,self.c)
        objective = RouteObjective(graph,'turns')
        result = graph.route(self.a,self.c,objective=objective,upper_bound=objective.score(shortest))
        self.assertEqual(shortest['distance_m'],160)
        self.assertEqual([p['id'] for p in result['links']],[1,2])
        self.assertEqual(result['distance_m'],200)
        self.assertEqual(objective.score(result),200,'Straight split edges are not turns')
        self.assertGreater(objective.score(shortest),objective.score(result))

    def test_crossing_penalty_changes_path_and_excludes_partial_candidates(self):
        graph = self.choices(crossing=1)
        objective = RouteObjective(graph,'crossings')
        self.assertEqual([p['id'] for p in graph.route(self.a,self.c,objective=objective)['links']],[1,2])
        graph.crossing_positions[1]=[(0.8,'facility')]
        objective = RouteObjective(graph,'crossings')
        self.assertEqual(objective.extra_cost(None,1,0,0.5),0)
        self.assertEqual(objective.extra_cost(None,1,0.5,1),CROSSING_COST)
        self.assertEqual(objective.extra_cost(None,1,1,0.5),CROSSING_COST)
        self.assertEqual(objective.extra_cost((1,0.5,0.8),1,0.8,1),0,'Shared facility at boundary counted once')

    def test_gentle_search_avoids_hill_not_just_reorders_old_candidates(self):
        graph = self.choices(via=135)
        class Hill:
            def elevation(self, lon, lat, deadline):
                x,y=(lon-127)*X_SCALE,(lat-37.5)*Y_SCALE
                return 40*max(0,1-abs(x-50)/40)*max(0,1-abs(y)/20)
        objective = RouteObjective(graph,'gentle',Hill())
        shortest = graph.route(self.a,self.c)
        gentle = graph.route(self.a,self.c,objective=objective,upper_bound=objective.score(shortest))
        self.assertEqual([p['id'] for p in shortest['links']],[1,2])
        self.assertEqual([p['id'] for p in gentle['links']],[3,4,2])
        self.assertLess(objective.score(gentle),objective.score(shortest))
        self.assertEqual(gentle['distance_m'],370,'Return actual distance, not weighted score')

    def test_directional_slope_and_split_tagged_crossings(self):
        graph = self.choices()
        class Incline:
            def elevation(self, lon, lat, deadline): return (lon-127)*X_SCALE*0.05
        slope = RouteObjective(graph,'gentle',Incline())
        self.assertGreater(slope.slope_cost(1,0,1),slope.slope_cost(1,1,0))
        crossing = RouteObjective(graph,'crossings')
        for identity in [1,2]:
            edge=graph.edges[identity]
            graph.edges[identity]=(*edge[:3],1,edge[4])
        self.assertEqual(crossing.extra_cost(None,1,0,1),CROSSING_COST)
        self.assertEqual(crossing.extra_cost((1,0,1),2,0,1),0)

    def test_almost_identical_detour_is_not_shown_as_another_card(self):
        start, finish = point(-1000,0), point(1100,0)
        middle = point(50,50)
        graph = self.graph([(1,10,1,1000,0,[start,self.a]),
                            (2,1,2,100,1,[self.a,self.b]),
                            (3,1,4,70,0,[self.a,middle]),
                            (4,4,2,70,0,[middle,self.b]),
                            (5,2,5,1000,0,[self.b,finish])])
        class Flat:
            def elevation(self,*args): return 10
        routes=graph.alternatives(start,finish,terrain=Flat())
        self.assertEqual(len(routes),1)
        self.assertNotIn('crossings',routes[0]['strategies'],'Do not claim rejected alternative criteria for the shortest route')
        self.assertTrue(any('대부분 겹쳐' in note for note in graph.alternative_notes))

    def test_same_path_merges_criteria_and_missing_terrain_is_not_flat(self):
        graph = self.graph([(1,1,2,100,0,[self.a,self.b]),(2,2,3,100,0,[self.b,self.c])])
        class Flat:
            def elevation(self,*args): return 10
        routes=graph.alternatives(self.a,self.c,terrain=Flat())
        self.assertEqual(len(routes),1)
        self.assertEqual(routes[0]['strategies'],['distance','turns','crossings','gentle'])
        class Missing:
            def elevation(self,*args): raise OSError('no terrain')
        routes=graph.alternatives(self.a,self.c,terrain=Missing())
        self.assertNotIn('gentle',routes[0]['strategies'])
        self.assertTrue(any('고도 데이터 조회 실패' in note for note in graph.alternative_notes))

if __name__=='__main__': unittest.main()
