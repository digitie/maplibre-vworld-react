/** 바탕지도 상태가 바뀔 때만 전달한다. since는 전이 시각(Unix 밀리초). */
export interface VWorldBasemapStatus {
  /** disposed는 이전 감지기 종료이며 서비스 복구가 아니다. */
  status: 'degraded' | 'ok' | 'disposed';
  since: number;
  failures: number;
  /** 감지기마다 고유하다. 종료 시 같은 함수를 전달하며 이후에는 동작하지 않는다. */
  retry: () => void;
}

export interface BasemapDetectionOptions {
  /** 연속 실패 기준. 기본 8회. */
  basemapFailureThreshold?: number;
  /** 비율 집계 구간. 기본 30초. */
  basemapFailureWindowMs?: number;
}

export const BASEMAP_COOLDOWN_MS = 10_000;

/** 지도 인스턴스마다 하나씩 생성한다. 전이가 없으면 undefined를 반환한다. */
export function createBasemapDetector(options: BasemapDetectionOptions = {}) {
  const { basemapFailureThreshold: threshold = 8, basemapFailureWindowMs: windowMs = 30_000 } = options;
  const limit = Number.isSafeInteger(threshold) && threshold > 0 ? threshold : 8;
  const span = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 30_000;
  let degraded = false;
  let cooldownUntil = -Infinity;
  let streak = 0;
  let failures = 0;
  let head = 0;
  let samples: { at: number; ok: boolean }[] = [];

  // 표본 없이 호출하면 재진입 대기 중에 쌓인 실패를 다시 판정한다.
  return (ok?: boolean, now = Date.now()): Omit<VWorldBasemapStatus, 'retry'> | undefined => {
    while (head < samples.length && samples[head].at <= now - span) {
      if (!samples[head++].ok) failures--;
    }
    if (head > 256 && head * 2 >= samples.length) {
      samples = samples.slice(head);
      head = 0;
    }
    if (ok !== undefined) {
      samples.push({ at: now, ok });
      if (!ok) failures++;
      streak = ok === degraded ? streak + 1 : 0;
    }
    const count = samples.length - head;
    if (now < cooldownUntil || !count || !streak) return;
    const ratio = failures / count;
    if (degraded) {
      if (streak < 3 && ratio > 0.5) return;
      cooldownUntil = now + BASEMAP_COOLDOWN_MS;
    } else if (streak < limit && (count < 6 || ratio < 0.8)) {
      return;
    }
    degraded = !degraded;
    // 장애 전 정상 타일은 복구 근거가 아니다. 진입 시 실패 표본만 유지한다.
    const event: Omit<VWorldBasemapStatus, 'retry'> = {
      status: degraded ? 'degraded' : 'ok', since: now, failures,
    };
    streak = 0;
    if (degraded) {
      samples = samples.slice(head).filter((s) => !s.ok);
    } else {
      samples.length = 0;
      failures = 0;
    }
    head = 0;
    return event;
  };
}
