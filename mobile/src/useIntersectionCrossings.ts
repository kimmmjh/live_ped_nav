import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { allIntersections, type Intersection } from './intersections';
import { allowsOriginalLink, joinSplitSignalPassage, mergeSurveyCandidate, referenceCrossings, routeCrossings, type RouteCrossing } from './routeCrossings';
import { projectProgress, type Coord } from './walkingGuidance';
import { crossingLineCoordinates } from './crossingDisplay';

export function useIntersectionCrossings(intersection:Intersection) {
  const db=useSQLiteContext();
  const [state,setState]=useState<{id:string;crossings:RouteCrossing[];error?:string}|null>(null);
  useEffect(()=>{
    let active=true;
    async function load() {
      const surveyed=referenceCrossings(intersection);
      const dx=70/(111320*Math.cos(intersection.latitude*Math.PI/180)),dy=70/111320;
      const rows=await db.getAllAsync<{id:string;intersection_name:string;has_signal:number;longitude:number;latitude:number;tgis_intersection_id:string;road_id:number;distance_m:number;coordinates:string;crswk:number;status:string;projected_longitude:number;projected_latitude:number}>(
        `SELECT f.id,f.intersection_name,f.has_signal,f.longitude,f.latitude,f.tgis_intersection_id,c.road_id,c.distance_m,c.status,c.projected_longitude,c.projected_latitude,r.coordinates,r.crswk
         FROM crosswalk_facilities f JOIN crosswalk_road_candidates c ON c.facility_id=f.id JOIN roads r ON r.id=c.road_id
         WHERE f.longitude BETWEEN ? AND ? AND f.latitude BETWEEN ? AND ? AND (c.distance_m<=5 OR c.status='crossing_edge')
         ORDER BY r.crswk DESC,c.distance_m,c.rank`,[intersection.longitude-dx,intersection.longitude+dx,intersection.latitude-dy,intersection.latitude+dy]);
      const seen=new Set<string>(),crossings:RouteCrossing[]=[...surveyed];
      for(const row of rows) {
        if(seen.has(row.id) || !allowsOriginalLink(row.id,row.road_id)) continue;
        const coordinates=JSON.parse(row.coordinates) as Coord[];
        const matches=routeCrossings({coordinates,crosswalks:[],distance_m:0,snapped_origin:{distance_m:0},snapped_destination:{distance_m:0},
          crosswalk_candidates:[{...row,edge_point:row.status==='crossing_edge'?[row.projected_longitude,row.projected_latitude]:undefined,along_m:0,status:'unverified'}]},allIntersections,false);
        const crossing=matches.find(c=>c.referenceDirection===undefined && c.intersection?.id===intersection.id);
        if(crossing){
          seen.add(row.id);
          if(mergeSurveyCandidate(surveyed,row.road_id,intersection,row.has_signal,[crossing.center],crossing.direction,undefined,[row.id])) continue;
          crossings.push({...crossing,displayCoordinates:crossingLineCoordinates(coordinates,row.crswk===1||row.status==='crossing_edge',projectProgress([row.longitude,row.latitude],coordinates).along)});}
      }
      if(active)setState({id:intersection.id,crossings:joinSplitSignalPassage(crossings,false)});
    }
    void load().catch(()=>{if(active)setState({id:intersection.id,crossings:[],error:'횡단보도 위치를 불러오지 못했습니다.'});});
    return ()=>{active=false;};
  },[db,intersection]);
  return state?.id===intersection.id?state:null;
}
