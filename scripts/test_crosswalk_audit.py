"""Regression checks against the bundled Seoul data (no API calls)."""

from contextlib import closing
import json
import unittest

from server.route_costs import CROSSING_COST, RouteObjective
from server.routing import DEFAULT_DB, WalkingGraph


class CrosswalkAuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.graph = WalkingGraph(DEFAULT_DB)

    def test_all_facilities_accounted_for(self):
        graph = self.graph
        with closing(graph.connect()) as db:
            ids = {row[0] for row in db.execute("SELECT id FROM crosswalk_facilities")}
        self.assertFalse(graph.surveyed_facilities.intersection(graph.fallback_links))
        self.assertEqual(ids, graph.surveyed_facilities.union(graph.fallback_links))
        catalog = json.loads((DEFAULT_DB.parent / "intersections.json").read_text())
        sites = {p["id"] for p in catalog["locations"]}
        data = json.loads((DEFAULT_DB.parent / "crosswalk_axes.json").read_text())
        for f in data["axes"]:
            if f["intersectionId"] is not None:
                self.assertIn(f["intersectionId"], sites)
            for road, fraction, start, end, gap in f["roads"]:
                self.assertIn(road, graph.edges)
                self.assertTrue(0 <= start < end <= 1)
                self.assertTrue(0 <= fraction <= 1 and gap <= 5)

    def test_changcheon_church_split_crossing(self):
        objective = RouteObjective(self.graph, "crossings")
        for first, second in [(110178, 250121), (250121, 110178)]:
            incoming = (first, 1, 0)
            self.assertEqual(
                objective.extra_cost(incoming, second, 0, 1), CROSSING_COST
            )
            self.assertEqual(objective.extra_cost(incoming, second, 0, 0.02), 0)
            links = [
                dict(id=r, from_fraction=a, to_fraction=b)
                for r, a, b in (incoming, (second, 0, 1))
            ]
            self.assertIn(
                "06-0000010049",
                {c["id"] for c in self.graph.facility_candidates(links)},
            )
        self.assertEqual(objective.extra_cost((165370, 0, 1), 250121, 0, 1), 0)

    def test_yonsei_diagonal_available_unless_blocked(self):
        diagonal = {250375, 262176}
        corners = [self.graph.segment(road, 0, 1)[0] for road in (250375, 262176)]
        for start, end in (corners, corners[::-1]):
            route = self.graph.route(start, end)
            self.assertTrue(diagonal <= {link['id'] for link in route['links']})
            detour = self.graph.route(start, end, blocked=diagonal)
            self.assertFalse(diagonal & {link['id'] for link in detour['links']})
