import { useEffect, useState } from 'react';
import type { CrossingChoice } from './crossingChoices';
import { isWalkingRoute } from './routesApi';
import { fetchSignalApi } from './signalApi';
import type { WalkingRoute } from './useWalkingRoute';

function isCrossingChoice(value: unknown): value is CrossingChoice {
  if (!value || typeof value !== 'object') return false;
  const choice = value as CrossingChoice;
  return typeof choice.id === 'string' && typeof choice.name === 'string'
    && Number.isFinite(choice.start_m) && Number.isFinite(choice.end_m)
    && choice.end_m >= choice.start_m && isWalkingRoute(choice.alternative)
    && Array.isArray(choice.options) && choice.options.length === 2
    && choice.options.every(isWalkingRoute);
}

export function useCrossingChoices(route: WalkingRoute | undefined) {
  const [result, setResult] = useState<{ route: WalkingRoute; choices: CrossingChoice[]; error?: string } | null>(null);
  useEffect(() => {
    const links = route?.links;
    if (!route || !links?.length) return;
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 20000);

    async function load(currentRoute: WalkingRoute) {
      try {
        const response = await fetchSignalApi('/crossing-options', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ links }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          const message = [404, 405, 501].includes(response.status)
            ? '연결한 서버에서 횡단 순서 비교를 지원하지 않습니다.'
            : data?.error || '횡단 순서 비교를 불러오지 못했습니다.';
          throw new Error(message);
        }
        if (!Array.isArray(data?.choices) || !data.choices.every(isCrossingChoice)) {
          throw new Error('서버에서 올바른 횡단 대안을 받지 못했습니다.');
        }
        if (active) setResult({ route: currentRoute, choices: data.choices });
      } catch (error) {
        if (active) setResult({
          route: currentRoute,
          choices: [],
          error: controller.signal.aborted ? '횡단 순서 비교 요청 시간이 초과됐습니다.'
            : error instanceof Error ? error.message : '횡단 순서 비교를 불러오지 못했습니다.',
        });
      } finally {
        clearTimeout(timeout);
      }
    }

    void load(route);
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [route]);
  return result?.route === route ? result : null;
}
