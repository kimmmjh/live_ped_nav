import { StyleSheet } from 'react-native';

// Light values from resolveThemeTokens(neutralTheme, { mode: 'light' })
// using @astryxdesign/core and @astryxdesign/theme-neutral v0.7.17.
export const color = {
  canvas: '#f1f1f1', // --color-background-body
  surface: '#ffffff', // --color-background-surface
  text: '#000000', // --color-text-primary
  muted: '#474747', // --color-text-secondary
  disabled: '#919191', // --color-text-disabled
  border: '#00000014', // --color-border
  controlBorder: '#d4d4d4', // --color-border-emphasized
  accent: '#1b1b1b', // --color-accent
  tint: '#0000000f', // --color-neutral
  pressedOverlay: '#0000001a', // --color-overlay-pressed
  scrim: '#00000080', // --color-overlay
  switchOff: '#e2e2e2', // --color-background-gray
  success: '#198100', // --color-success
  error: '#c9303a', // --color-error
  danger: '#76000c', // --color-on-error-muted
  dangerTint: '#ffc4be', // --color-error-muted
  warning: '#4b3900', // --color-on-warning-muted
  warningTint: '#fae19e', // --color-warning-muted
  warningBadge: '#ffce2f', // --color-warning
  textSuccess: '#2f7d33', // --color-text-success
  textError: '#c0262c', // --color-text-error
  route: '#0171e3', // --color-data-categorical-blue
  walkway: '#8a3ffc', // Matched-walkway highlight in the capture archive; not an Astryx token.
};

// --radius-element, --radius-container and --radius-full at a 16px root.
export const radius = { control: 10, card: 12, pill: 9999 };
export const fontFamily = 'Pretendard';

export const type = StyleSheet.create({
  title: { fontFamily, color: color.text, fontSize: 20, fontWeight: '600', lineHeight: 28 },
  label: { fontFamily, color: color.text, fontSize: 14, fontWeight: '500', lineHeight: 20 },
  body: { fontFamily, color: color.text, fontSize: 14, fontWeight: '400', lineHeight: 20 },
  note: { fontFamily, color: color.muted, fontSize: 12, fontWeight: '400', lineHeight: 20 },
  number: { fontVariant: ['tabular-nums'] },
});

export const ui = StyleSheet.create({
  card: { backgroundColor: color.surface, borderColor: color.border, borderWidth: 1, borderRadius: radius.card },
  floating: { shadowColor: color.text, shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  input: {
    ...type.body, backgroundColor: color.surface, borderColor: color.controlBorder,
    borderWidth: 1, borderRadius: radius.control, minHeight: 48, paddingHorizontal: 12, fontSize: 16,
  },
  pressed: { backgroundColor: '#e5e5e5' }, // --color-overlay-pressed over --color-background-surface
  error: { ...type.body, backgroundColor: color.dangerTint, color: color.danger, borderRadius: radius.control, padding: 10 },
});
