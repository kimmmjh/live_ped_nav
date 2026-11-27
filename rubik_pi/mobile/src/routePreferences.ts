export type PreferenceLevel = 'low' | 'normal' | 'high';
export type RoutePreferences = Record<'slope' | 'crossings' | 'turns', PreferenceLevel>;
export const defaultRoutePreferences: RoutePreferences = { slope: 'normal', crossings: 'normal', turns: 'normal' };
export function parseRoutePreferences(raw: string | null): RoutePreferences {
  try {
    const data = JSON.parse(raw ?? '{}');
    const result = { ...defaultRoutePreferences };
    for (const key of Object.keys(result) as (keyof RoutePreferences)[]) {
      if (['low', 'normal', 'high'].includes(data?.[key])) result[key] = data[key];
    }
    return result;
  } catch { return { ...defaultRoutePreferences }; }
}
