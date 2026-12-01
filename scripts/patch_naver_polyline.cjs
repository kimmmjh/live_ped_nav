// Naver 2.9.1 clears touchHandler on removal but does not restore recycled polylines.
// Apply at install time so the fix survives npm ci on teammates' machines.
const fs=require('node:fs');
const path=require('node:path');
// Optional argument: the app folder whose node_modules to patch (default: the general app).
const app=process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'../mobile');
const root=path.join(app,'node_modules/@mj-studio/react-native-naver-map');
function edit(relative,before,after,marker){
 const file=path.join(root,relative),source=fs.readFileSync(file,'utf8');
 if(source.includes(marker))return;
 if(source.split(before).length!==2)throw new Error(`Naver polyline patch needs review: ${relative}`);
 fs.writeFileSync(file,source.replace(before,after));
}
const method=`// live-ped-nav: restore the handler whenever Fabric remounts a polyline.
- (void)ensureTouchHandler {
  if (!_inner.touchHandler) {
    _inner.touchHandler = [self](NMFOverlay* overlay) -> BOOL {
      if (self.emitter) {
        self.emitter->onTapOverlay({});
        return YES;
      }
      return NO;
    };
  }
}

`;
edit('ios/Overlay/Polyline/RNCNaverMapPolyline.h','@property(nonatomic, strong) NMFPolylineOverlay* inner;',
 '@property(nonatomic, strong) NMFPolylineOverlay* inner;\n- (void)ensureTouchHandler;','- (void)ensureTouchHandler;');
edit('ios/Overlay/Polyline/RNCNaverMapPolyline.mm','- (void)updateProps:',method+'- (void)updateProps:','// live-ped-nav: restore');
const before=`  } else if ([subview isKindOfClass:[RNCNaverMapPolyline class]]) {
    auto marker = static_cast<RNCNaverMapPolyline*>(subview).inner;
    marker.mapView = self.mapView;`;
edit('ios/RNCNaverMapViewImpl.mm',before,`  } else if ([subview isKindOfClass:[RNCNaverMapPolyline class]]) {
    [static_cast<RNCNaverMapPolyline*>(subview) ensureTouchHandler]; // live-ped-nav: remount
    auto marker = static_cast<RNCNaverMapPolyline*>(subview).inner;
    marker.mapView = self.mapView;`,'// live-ped-nav: remount');
console.log('Naver polyline remount touch fix applied');
