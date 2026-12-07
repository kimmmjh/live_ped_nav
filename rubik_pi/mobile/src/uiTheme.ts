import { reloadAppAsync } from 'expo';
import * as SecureStore from 'expo-secure-store';
import { Appearance, StyleSheet } from 'react-native';

export type ThemePreference = 'system' | 'light' | 'dark';
const themeKey = 'ui-theme';

function storedThemePreference(): ThemePreference {
  try {
    const value = SecureStore.getItem(themeKey);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

// The palette is chosen once at start-up from the saved choice (or the system setting); styles across the app are
// created from it, so changing the choice saves it and reloads the app.
export const themePreference = storedThemePreference();
export const scheme: 'light' | 'dark' = themePreference === 'system'
  ? Appearance.getColorScheme() === 'dark' ? 'dark' : 'light'
  : themePreference;
export const dark = scheme === 'dark';

export async function setThemePreference(value: ThemePreference) {
  if (value === themePreference) return;
  await SecureStore.setItemAsync(themeKey, value);
  await reloadAppAsync('화면 테마 변경');
}

// Monochrome map-app palette: neutral cool grays, with near-black (near-white in dark) for actions and selection
// so the slope-coloured route line stays the only strong colour on screen.
const light = {
  canvas: '#f2f4f6',
  surface: '#ffffff',
  raised: '#ffffff', // Selected segment and other surfaces that sit on a filled track.
  text: '#191f28',
  muted: '#5b6472',
  disabled: '#9aa2ad',
  border: '#0000000f',
  controlBorder: '#d6dbe1',
  accent: '#111418',
  accentFill: '#111418', // Background of filled buttons.
  accentTint: '#eceef1',
  onAccent: '#ffffff', // Text and icons on accent, success and error fills.
  tint: '#0000000a',
  pressed: '#eceef1',
  pressedOverlay: '#0000001a',
  scrim: '#00000066',
  switchOff: '#e2e5e9',
  handle: '#d1d6dc',
  toast: '#191f28eb',
  success: '#198100',
  error: '#c9303a',
  danger: '#76000c',
  dangerTint: '#ffc4be',
  warning: '#4b3900',
  warningTint: '#fae19e',
  warningBadge: '#ffce2f',
  textSuccess: '#2f7d33',
  textError: '#c0262c',
  route: '#111418',
  walkway: '#8a3ffc',
  walkLink: '#5b647259', // Every walkway link when map details are on; translucent so the base map stays readable.
};

const night: typeof light = {
  canvas: '#0f1216',
  surface: '#1b1f26',
  raised: '#2b313a',
  text: '#eceff3',
  muted: '#a2abb8',
  disabled: '#6b7480',
  border: '#ffffff17',
  controlBorder: '#373e48',
  accent: '#f2f4f6',
  accentFill: '#f2f4f6',
  accentTint: '#2b313a',
  onAccent: '#111418', // Dark text and icons on the near-white accent fill.
  tint: '#ffffff12',
  pressed: '#262b33',
  pressedOverlay: '#ffffff1f',
  scrim: '#000000a6',
  switchOff: '#5c6573', // Light enough for the dark switch thumb to show when off.
  handle: '#4a525e',
  toast: '#323843f2',
  success: '#2f9e44',
  error: '#e5484d',
  danger: '#ffb3ad',
  dangerTint: '#4d1d20',
  warning: '#ffd970',
  warningTint: '#3f3210',
  warningBadge: '#ffce2f',
  textSuccess: '#6fcf7c',
  textError: '#ff8a84',
  route: '#e8eaed',
  walkway: '#b58cff',
  walkLink: '#a2abb859',
};

export const color = dark ? night : light;

// Naver map marker captions default to dark text on a white halo, which disappears on the night map.
export const mapCaption = dark ? { color: night.text, haloColor: night.canvas } : { color: light.text, haloColor: '#ffffff' };

export const radius = { control: 12, card: 16, sheet: 24, pill: 9999 };
export const fontFamily = 'Pretendard';

export const type = StyleSheet.create({
  title: { fontFamily, color: color.text, fontSize: 20, fontWeight: '700', lineHeight: 28, letterSpacing: -0.3 },
  headline: { fontFamily, color: color.text, fontSize: 28, fontWeight: '700', lineHeight: 36, letterSpacing: -0.5 },
  label: { fontFamily, color: color.text, fontSize: 14, fontWeight: '600', lineHeight: 20 },
  body: { fontFamily, color: color.text, fontSize: 14, fontWeight: '400', lineHeight: 20 },
  note: { fontFamily, color: color.muted, fontSize: 12, fontWeight: '400', lineHeight: 18 },
  section: { fontFamily, color: color.muted, fontSize: 13, fontWeight: '600', lineHeight: 18 },
  number: { fontVariant: ['tabular-nums'] },
});

// Light surfaces lift with soft shadows; dark surfaces separate by a faint outline instead of muddy black shadows.
const lift = (opacity: number, radiusPx: number, y: number, elevation: number) => dark
  ? { borderWidth: 1, borderColor: color.border }
  : { shadowColor: '#0b1a33', shadowOpacity: opacity, shadowRadius: radiusPx, shadowOffset: { width: 0, height: y }, elevation };

export const ui = StyleSheet.create({
  card: { backgroundColor: color.surface, borderColor: color.border, borderWidth: 1, borderRadius: radius.card },
  floating: lift(0.14, 14, 4, 5),
  fab: { width: 48, height: 48, borderRadius: 24, backgroundColor: color.surface, alignItems: 'center', justifyContent: 'center',
    ...lift(0.16, 10, 3, 5) },
  sheet: { backgroundColor: color.surface, borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    ...(dark ? { borderTopWidth: 1, borderColor: color.border } : lift(0.12, 16, -2, 12)) },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: color.handle, marginBottom: 8 },
  toast: { backgroundColor: color.toast, borderRadius: radius.control, paddingVertical: 12, paddingHorizontal: 16 },
  toastText: { fontFamily, color: '#ffffff', fontSize: 14, fontWeight: '500', lineHeight: 20 },
  input: {
    ...type.body, backgroundColor: color.surface, borderColor: color.controlBorder,
    borderWidth: 1, borderRadius: radius.control, minHeight: 48, paddingHorizontal: 12, fontSize: 16,
  },
  pressed: { backgroundColor: color.pressed },
  error: { ...type.body, backgroundColor: color.dangerTint, color: color.danger, borderRadius: radius.control, padding: 12 },
});
