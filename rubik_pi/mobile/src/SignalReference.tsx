import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ActionButton } from './ActionButton';
import type { intersectionReference } from './seoulSignalReference';
import { color, radius, type } from './uiTheme';

type Reference = NonNullable<ReturnType<typeof intersectionReference>>;
// Police PLAN_DY values 1–7 run from Monday to Sunday.
const weekdays = ['월', '화', '수', '목', '금', '토', '일'];
const timeOfDay = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const stamp = (time: string) => time.slice(0, 19).replace('T', ' ');

function OfficialPlan({ plan }: Pick<Reference, 'plan'>) {
  const [day, setDay] = useState(() => (new Date(Date.now() + 9 * 3600000).getUTCDay() + 6) % 7);
  const number = plan.week[day];
  return <View style={styles.details}>
    <Text style={type.label}>공식 운영계획 · {weekdays[day]}요일</Text>
    <Text style={type.note}>경찰청 수집 {stamp(plan.collected)} KST · 일반 요일 · 계획 {number}</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.controls}>
      {weekdays.map((label, index) => <ActionButton key={label} label={label}
        accessibilityLabel={label + '요일 운영계획'} onPress={() => setDay(index)}
        variant={index === day ? 'primary' : 'secondary'} />)}
    </ScrollView>
    {plan.schedules[number].map(([minute, seconds]) => <View key={minute} style={styles.row}>
      <Text style={[type.label, type.number]}>{timeOfDay(minute)}</Text>
      <Text style={type.body}>교차로 주기 {seconds}초</Text>
    </View>)}
  </View>;
}

function ObservedReplay({ observations }: Pick<Reference, 'observations'>) {
  const [sample, setSample] = useState(() => Math.max(0, observations.findIndex(item =>
    item.startKst.startsWith('2026-11-26T07:28:51'))));
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const cycle = observations[sample];
  const last = cycle.events.length - 1;
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (step < last) setStep(step + 1);
      else setPlaying(false);
    }, 1200);
    return () => clearTimeout(timer);
  }, [playing, step, last]);

  const move = (offset: number) => {
    setPlaying(false);
    setStep(0);
    setSample(index => index + offset);
  };
  const toggle = () => {
    if (!playing && step === last) setStep(0);
    setPlaying(value => !value);
  };

  return <View style={styles.details}>
    <Text style={type.label}>관측 기록 재생 · {sample + 1}/{observations.length}</Text>
    <Text style={[type.note, type.number]}>{stamp(cycle.startKst)} KST</Text>
    <Text style={type.note}>T-Data가 녹색 시작을 보낸 시점을 단계별로 재생해요.</Text>
    <View style={styles.controls}>
      <ActionButton variant="secondary" label="이전 기록" disabled={sample === 0} onPress={() => move(-1)} />
      <ActionButton label={playing ? '일시정지' : '재생'} onPress={toggle} />
      <ActionButton variant="secondary" label="다음 기록" disabled={sample + 1 === observations.length} onPress={() => move(1)} />
    </View>
    {cycle.events.map(([elapsed, directions], index) => <View key={elapsed}
      style={[styles.row, index === step && styles.active]}
      accessible accessibilityLabel={`${index === step ? '선택된 단계, ' : ''}시작 후 약 ${Math.round(elapsed)}초, API ${directions.join('와 ')}`}>
      <Text style={[type.label, type.number]}>+{Math.round(elapsed)}초</Text>
      <Text style={type.body}>{directions.map(direction => direction.toUpperCase()).join(' + ')}</Text>
    </View>)}
  </View>;
}

export function SignalReference({ reference }: { reference: Reference | null }) {
  const [section, setSection] = useState<'plan' | 'history' | null>(null);
  if (!reference) return null;

  return <View style={styles.reference}>
    <View style={styles.controls}>
      <ActionButton label="공식 운영계획" variant={section === 'plan' ? 'primary' : 'secondary'}
        onPress={() => setSection(section === 'plan' ? null : 'plan')} />
      {reference.observations.length > 0 && <ActionButton label="관측 기록 재생"
        variant={section === 'history' ? 'primary' : 'secondary'}
        onPress={() => setSection(section === 'history' ? null : 'history')} />}
    </View>
    {section === 'plan' && <OfficialPlan plan={reference.plan} />}
    {section === 'history' && <ObservedReplay observations={reference.observations} />}
  </View>;
}

const styles = StyleSheet.create({
  reference: { gap: 8, marginTop: 12 },
  details: { gap: 6 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 36, gap: 8, paddingHorizontal: 8, borderRadius: radius.control },
  active: { backgroundColor: color.tint },
});

