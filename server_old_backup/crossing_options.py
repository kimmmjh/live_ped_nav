"""Find graph-connected alternatives around four-crosswalk intersections. No signal API calls."""
import math
import time
from collections import defaultdict
from .routing import cumulative, distance, RouteError
from .route_costs import RouteObjective, ObjectiveUnavailable


def crossing_options(graph, payload, blocked=frozenset()):
    if not isinstance(payload,dict): raise ValueError('경로 객체가 필요합니다.')
    links=payload.get('links')
    if not isinstance(links,list) or not 1<=len(links)<=10000:
        raise ValueError('경로 링크가 필요합니다.')
    steps=[]
    for link in links:
        identity=link['id']; a=float(link['from_fraction']); b=float(link['to_fraction'])
        if identity not in graph.edges or not all(math.isfinite(v) and 0<=v<=1 for v in (a,b)):
            raise ValueError('유효하지 않은 경로 링크입니다.')
        if identity in blocked and a != b:
            return []
        if a!=b: steps.append((identity,a,b))
    if not steps: return []
    start={'coordinates':graph.segment(*steps[0])[0],'distance_m':0}
    end={'coordinates':graph.segment(*steps[-1])[-1],'distance_m':0}
    route=graph.materialize(steps,start,end)
    positions=[0.0]
    for step in steps: positions.append(positions[-1]+cumulative(graph.segment(*step))[-1])
    grouped=defaultdict(list)
    for f in route['crosswalk_candidates']:
        if f['has_signal']==1 and f['tgis_intersection_id'] and f['distance_m']<=5:
            grouped[f['tgis_intersection_id']].append(f)
    results=[]; deadline=time.monotonic()+4
    for identity,facilities in grouped.items():
        if time.monotonic()>deadline: break
        if len({f['id'] for f in facilities})!=2: continue
        offsets=sorted(f['along_m'] for f in facilities)
        if offsets[-1]-offsets[0]>150: continue
        indices=[i for i,(road,a,b) in enumerate(steps) if any(f['road_id']==road for f in facilities)]
        if not indices: continue
        lo=max(0,min(indices)-1); hi=min(len(steps),max(indices)+2)
        if positions[hi]-positions[lo]>250: continue
        section=steps[lo:hi]
        source=graph.segment(*section[0])[0]; target=graph.segment(*section[-1])[-1]
        if distance(source,target)<10: continue
        try:
            original=graph.materialize(section,{'coordinates':source,'distance_m':0},{'coordinates':target,'distance_m':0})
            alternate=graph.route(source,target,penalties={f['road_id']:1000 for f in facilities},
                objective=RouteObjective(graph,'distance',deadline=min(deadline,time.monotonic()+0.5)),
                upper_bound=min(400,original['distance_m']*3+50), blocked=blocked)
            if any(alternate[k]['distance_m']>2 for k in ('snapped_origin','snapped_destination')): continue
            if distance(source,alternate['coordinates'][0])>2 or distance(target,alternate['coordinates'][-1])>2: continue
            other=[f for f in alternate['crosswalk_candidates'] if f['has_signal']==1 and f['distance_m']<=5]
            if len({f['id'] for f in other})!=2 or any(f['tgis_intersection_id']!=identity for f in other): continue
            if {f['id'] for f in other}&{f['id'] for f in facilities}: continue
            # Four distinct facilities, two connected routes between the same corners.
            alternate_steps=[(p['id'],p['from_fraction'],p['to_fraction']) for p in alternate['links']]
            full=graph.materialize(steps[:lo]+alternate_steps+steps[hi:],start,end)
            results.append({'id':str(identity),'name':facilities[0]['intersection_name'],
                'start_m':positions[lo],'end_m':positions[hi],
                'options':[original,alternate],'alternative':full})
        except (RouteError,ObjectiveUnavailable): continue
        if len(results)>=8: break
    return results
