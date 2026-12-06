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

    def test_steep_descent_has_zero_slope_cost(self):
        graph = self.choices()
        class Incline:
            def elevation(self, lon, lat, deadline): return (lon-127)*X_SCALE*0.12
        for strategy, uphill in [('recommended', 1.3*(5*12 + 0.5*100)), ('gentle', 10*12 + 20*4)]:
            objective = RouteObjective(graph, strategy, Incline())
            self.assertAlmostEqual(objective.slope_cost(1,0,1), uphill, places=5)
            self.assertEqual(objective.slope_cost(1,1,0), 0)

    def test_composite_search_uses_slope_and_crossing_costs(self):
        # Leave room for the newly added turn penalty on the detour.
        graph = self.choices(via=125)
        class Hill:
            def elevation(self, lon, lat, deadline):
                x,y=(lon-127)*X_SCALE,(lat-37.5)*Y_SCALE
                return 40*max(0,1-abs(x-50)/40)*max(0,1-abs(y)/20)
        preferences={'slope':'high'}
        objective=RouteObjective(graph,'recommended',Hill(),preferences=preferences)
        shortest=graph.route(self.a,self.c)
        normal=graph.route(self.a,self.c,objective=RouteObjective(graph,'recommended',Hill()))
        self.assertEqual(normal['links'],shortest['links'])
        result=graph.route(self.a,self.c,objective=objective,upper_bound=objective.score(shortest))
        self.assertEqual([link['id'] for link in result['links']],[3,4,2])
        self.assertLess(objective.score(result),objective.score(shortest))
        routes=graph.alternatives(self.a,self.c,terrain=Hill(),preferences=preferences)
        self.assertTrue(routes[0]['recommended'])
        self.assertEqual([link['id'] for link in routes[0]['links']],[3,4,2])
        self.assertAlmostEqual(routes[0]['recommendation_cost_seconds'],objective.score(result)/1.3)

    def test_preferences_change_recommended_path_only(self):
        graph=self.choices(via=52)
        class Flat:
            def elevation(self,*args): return 0
        graph.crossing_positions[1]=[(0.5,'crossing')]
        low=RouteObjective(graph,'recommended',Flat(),preferences={'crossings':'low','turns':'low'})
        high=RouteObjective(graph,'recommended',Flat(),preferences={'crossings':'high','turns':'low'})
        self.assertEqual([p['id'] for p in graph.route(self.a,self.c,objective=low)['links']],[1,2])
        self.assertEqual([p['id'] for p in graph.route(self.a,self.c,objective=high)['links']],[3,4,2])
        for strategy in ('distance','turns','crossings','gentle'):
            scores=[RouteObjective(graph,strategy,Flat(),preferences={'crossings':level,'turns':level,'slope':level}).score(graph.route(self.a,self.c)) for level in ('low','high')]
            self.assertEqual(scores[0],scores[1])
        # A stronger turn preference selects the straight path again.
        turn_high=RouteObjective(graph,'recommended',Flat(),preferences={'crossings':'high','turns':'high'})
        self.assertEqual([p['id'] for p in graph.route(self.a,self.c,objective=turn_high)['links']],[1,2])

    def test_preference_request_validation_and_slope_weight(self):
        from unittest.mock import Mock, patch
        from server.routing import RouteService
        service=RouteService(self.root/'unused.db')
        service.graph=Mock()
        service.graph.alternatives.return_value=[{'distance_m':1}]
        service.graph.alternative_notes=[]
        params={'origin_lon':['127'],'origin_lat':['37.5'],'destination_lon':['127.01'],'destination_lat':['37.5'],
                'prefer_slope':['high'],'prefer_turns':['low']}
        with patch('server.elevation.attach_profiles'):
            self.assertEqual(service.get(params)[0],200)
        self.assertEqual(service.graph.alternatives.call_args.kwargs['preferences'],{'slope':'high','crossings':'normal','turns':'low'})
        params['prefer_slope']=['nan']
        self.assertEqual(service.get(params)[0],400)
        graph=self.choices()
        class Hill:
            def elevation(self,lon,lat,deadline): return (lon-127)*X_SCALE*0.1
        costs=[RouteObjective(graph,'recommended',Hill(),preferences={'slope':level}).extra_cost(None,1,0,1) for level in ('low','normal','high')]
        self.assertAlmostEqual(costs[0]/0.5,costs[1]/0.7)
        self.assertAlmostEqual(costs[2]/1.5,costs[1]/0.7)

    def test_recommended_distance_and_penalties_use_requested_formula(self):
        graph=self.choices()
        class Flat:
            def elevation(self,*args): return 0
        direct=graph.route(self.a,self.c)
        objective=RouteObjective(graph,'recommended',Flat())
        self.assertAlmostEqual(objective.score(direct)/1.3, direct['distance_m']/1.3 + 4)
        # Use a straight, single edge for an exact distance + crossing formula.
        segment=graph.materialize([(1,0,1)],{'coordinates':self.a},{'coordinates':self.b})
        graph.crossing_positions[1]=[(0.5,'crossing')]
        objective=RouteObjective(graph,'recommended',Flat())
        self.assertAlmostEqual(objective.score(segment)/1.3,100/1.3+5)
        self.assertEqual(RouteObjective(graph,'distance').score(segment),100)

    def test_composite_counts_split_crossing_once(self):
        graph=self.choices()
        class Flat:
            def elevation(self,*args): return 0
        for identity in [1,2]:
            edge=graph.edges[identity]
            graph.edges[identity]=(*edge[:3],1,edge[4])
        objective=RouteObjective(graph,'recommended',Flat())
        self.assertEqual(objective.extra_cost(None,1,0,1),6.5)
        self.assertEqual(objective.extra_cost((1,0,1),2,0,1),0)
        graph.crossing_positions[1]=[(0.8,'facility')]
        objective=RouteObjective(graph,'recommended',Flat())
        # An explicit facility is only charged when its position is traversed.
        edge=graph.edges[1]
        graph.edges[1]=(*edge[:3],0,edge[4])
        self.assertEqual(objective.extra_cost(None,1,0,0.5),0)
        self.assertEqual(objective.extra_cost(None,1,0.5,1),6.5)

    def test_similar_paths_remain_separate_strategy_cards(self):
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
        self.assertEqual(len(routes),5)
        self.assertEqual([r['strategies'] for r in routes],[['recommended'],['distance'],['turns'],['crossings'],['gentle']])
        self.assertFalse(graph.alternative_notes)

    def test_same_path_has_five_cards_and_missing_terrain_is_not_flat(self):
        graph = self.graph([(1,1,2,100,0,[self.a,self.b]),(2,2,3,100,0,[self.b,self.c])])
        class Flat:
            def elevation(self,*args): return 10
        routes=graph.alternatives(self.a,self.c,terrain=Flat())
        self.assertEqual(len(routes),5)
        self.assertEqual([r['strategies'] for r in routes],[['recommended'],['distance'],['turns'],['crossings'],['gentle']])
        self.assertEqual(len({tuple(p['id'] for p in r['links']) for r in routes}),1)
        self.assertEqual(sum(bool(r.get('recommended')) for r in routes),1)
        class Missing:
            def elevation(self,*args): raise OSError('no terrain')
        routes=graph.alternatives(self.a,self.c,terrain=Missing())
        self.assertNotIn('gentle',routes[0]['strategies'])
        self.assertFalse(any(route.get('recommended') for route in routes))
        self.assertTrue(any('고도 데이터 조회 실패' in note for note in graph.alternative_notes))

if __name__=='__main__': unittest.main()
