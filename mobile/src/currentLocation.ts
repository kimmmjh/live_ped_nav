import * as Location from "expo-location";
import type { Place } from "./PlaceSearch";

export async function ensureWalkLocationAccess() {
  let permission = await Location.getForegroundPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) {
    permission = await Location.requestForegroundPermissionsAsync();
  }
  if (!permission.granted) throw new Error("휴대폰 설정에서 위치 접근을 허용해 주세요.");
  if (permission.android?.accuracy === "coarse") throw new Error("앱 설정 → 권한 → 위치에서 정확한 위치 사용을 켜 주세요.");
  if (!await Location.hasServicesEnabledAsync()) throw new Error("휴대폰 위치 서비스를 켜 주세요.");
}

export async function currentLocationPlace(): Promise<Place> {
  await ensureWalkLocationAccess();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const location = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("현재 위치를 찾지 못했습니다. 잠시 후 다시 시도해 주세요.")), 15000);
      }),
    ]);
    const { latitude, longitude } = location.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error("위치 좌표를 확인할 수 없습니다.");
    return { name: "현위치", address: "선택한 시점의 현재 위치", latitude, longitude };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
