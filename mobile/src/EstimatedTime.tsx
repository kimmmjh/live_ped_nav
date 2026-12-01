import {useState} from 'react';
import {formatEstimatedWait} from './walkingGuidance';

// Keep the displayed bucket while the estimate hovers near its rounding boundary.
export function EstimatedTime({seconds,now}:{seconds:number;now:number}) {
  const [shown,setShown]=useState({seconds,at:now});
  const label=formatEstimatedWait(seconds);
  const previous=formatEstimatedWait(shown.seconds);
  const center=Math.round(shown.seconds/30)*30;
  if(label!==previous && now-shown.at>=10000 &&
    (seconds===0 || shown.seconds===0 || Math.abs(seconds-center)>=20)) {
    setShown({seconds,at:now});
    return label;
  }
  return previous;
}
