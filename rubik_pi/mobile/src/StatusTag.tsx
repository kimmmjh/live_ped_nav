import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { color, radius, type } from './uiTheme';

const tones = {
  neutral: { color: color.text, backgroundColor: color.tint },
  positive: { color: color.onAccent, backgroundColor: color.success },
  danger: { color: color.onAccent, backgroundColor: color.error },
  warning: { color: color.text, backgroundColor: color.warningBadge },
};

export function StatusTag({ label, tone = 'neutral' }: { label: string; tone?: keyof typeof tones }) {
  return <Text style={[styles.tag, tones[tone]]}>{label}</Text>;
}

const styles = StyleSheet.create({
  tag: { ...type.label, ...type.number, alignSelf: 'flex-start', borderRadius: radius.pill, overflow: 'hidden',
    paddingHorizontal: 8, fontSize: 12, lineHeight: 20, textAlign: 'center' },
});
