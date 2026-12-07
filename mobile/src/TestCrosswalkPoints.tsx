import React, { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { NaverMapMarkerOverlay } from '@mj-studio/react-native-naver-map';
import { mapCaption } from './uiTheme';
import type { Region } from './walkNetwork';

type FacilityPoint={id:string;intersection_name:string;longitude:number;latitude:number;has_signal:number;candidate_count:number};
export function TestCrosswalkPoints({region}:{region:Region}) {
  const db=useSQLiteContext();
  const [result,setResult]=useState<{key:string;points:FacilityPoint[]}|null>(null);
  const key=JSON.stringify(region);
  useEffect(()=>{
    let active=true;
    async function load(){
      if(Math.max(region.latitudeDelta,region.longitudeDelta)>0.015)return;
      const rows=await db.getAllAsync<FacilityPoint>(
        `SELECT f.id,f.intersection_name,f.longitude,f.latitude,f.has_signal,
          (SELECT COUNT(*) FROM crosswalk_road_candidates c WHERE c.facility_id=f.id) AS candidate_count
         FROM crosswalk_facilities f
         WHERE f.coordinate_status='valid' AND f.longitude BETWEEN ? AND ? AND f.latitude BETWEEN ? AND ?
         ORDER BY f.id LIMIT 501`,[region.longitude-region.longitudeDelta/2,region.longitude+region.longitudeDelta/2,
           region.latitude-region.latitudeDelta/2,region.latitude+region.latitudeDelta/2]);
      if(active)setResult({key,points:rows.length>500?[]:rows});
    }
    void load().catch(()=>{if(active)setResult({key,points:[]});});
    return ()=>{active=false;};
  },[db,key,region]);
  const points=result?.key===key?result.points:[];
  return <>{points.map(point=><NaverMapMarkerOverlay key={`raw-crosswalk-${point.id}`}
    latitude={point.latitude} longitude={point.longitude} width={16} height={22}
    anchor={{x:0.5,y:1}} tintColor={point.candidate_count?'#f97316':'#db2777'}
    globalZIndex={260000} zIndex={500} isForceShowIcon={true} isHideCollidedMarkers={false}
    caption={{...mapCaption,text:'원본점',minZoom:18,textSize:10}}
    onTap={()=>Alert.alert(point.intersection_name||'횡단보도 원본점',
      `시설 ID: ${point.id}\n위도: ${point.latitude.toFixed(7)}\n경도: ${point.longitude.toFixed(7)}\n보행 신호등: ${point.has_signal?'있음':'없음'}\n보행로 후보: ${point.candidate_count}개`)}/>)}</>;
}
