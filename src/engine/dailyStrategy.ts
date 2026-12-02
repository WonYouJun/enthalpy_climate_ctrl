import {
  EnvInput,
  PERIODS_9P,
  PollenViabilityInput,
  STAGES_9S,
  calcEnthalpyKjKg,
  calcHumidityRatio,
  calcLocalPressureHpa,
  solveRhFromVpdKpa,
} from './enthalpyEngine';

export type StrategyTab = 'temp_rh' | 'light' | 'co2';
export type StrategyZoneId = 'Z1' | 'Z2' | 'Z3' | 'Z4' | 'Z5';

export interface ZoneAdjustments {
  /** 목표 온도 상대 조정 ΔT (°C) */
  delta_t_c: number;
  /** 목표 상대습도 상대 조정 ΔRH (%p) */
  delta_rh_pct: number;
  /** 광량/보광·차광 배율 (1.0 = 9P 기준선 100%) */
  light_scale: number;
  /** CO2 목표 배율 (1.0 = 9P 기준선 100%) */
  co2_scale: number;
}

export interface StrategyZoneMeta {
  id: StrategyZoneId;
  name: string;
  subtitle: string;
  periodIds: string[];
}

export const STRATEGY_ZONES: StrategyZoneMeta[] = [
  {
    id: 'Z1',
    name: '구간 1 · 조조·오전 전환',
    subtitle: 'P2 예열 · P3 기공 개방 · P4 승온',
    periodIds: ['P2', 'P3', 'P4'],
  },
  {
    id: 'Z2',
    name: '구간 2 · 주간 중심 피크',
    subtitle: 'P5 광합성 피크 구간',
    periodIds: ['P5'],
  },
  {
    id: 'Z3',
    name: '구간 3 · 오후 고온 허용',
    subtitle: 'P6 고온 완충 · P7 일몰 전 전류',
    periodIds: ['P6', 'P7'],
  },
  {
    id: 'Z4',
    name: '구간 4 · 초야 보온·전류',
    subtitle: 'P8 방열억제 · P9 초야 전류 (안전 인터락 적용)',
    periodIds: ['P8', 'P9'],
  },
  {
    id: 'Z5',
    name: '구간 5 · 심야 근압·제한적 고습',
    subtitle: 'P1 심야 (자정~허용시간 과습 허용)',
    periodIds: ['P1'],
  },
];

export const PERIOD_TO_ZONE: Record<string, StrategyZoneId> = {
  P1: 'Z5',
  P2: 'Z1',
  P3: 'Z1',
  P4: 'Z1',
  P5: 'Z2',
  P6: 'Z3',
  P7: 'Z3',
  P8: 'Z4',
  P9: 'Z4',
};

export interface DailyStrategyConfig {
  id: string;
  name: string;
  isBuiltin?: boolean;
  sunriseHour: number;
  sunsetHour: number;
  /** 야간(구간 4) 습도 상향(ΔRH > 0) 최대 허용 시간 제한 여부 */
  nightRhLimitEnabled: boolean;
  /** 일몰 후 야간 습도 상향 최대 허용 시간 (단위: 시간, 기본 3시간) */
  nightRhMaxHours: number;
  zones: Record<StrategyZoneId, ZoneAdjustments>;
  updatedAt: string;
}

export interface DailyTrajectoryPoint {
  periodId: string;
  periodLabel: string;
  zoneId: StrategyZoneId;
  zoneName: string;
  startHour: number;
  endHour: number;
  midHour: number;
  timeRangeLabel: string;
  isNight: boolean;
  // 9P 표준 기준선
  t_base: number;
  rh_base: number;
  vpd_base: number;
  h_base: number;
  light_base: number;
  dynamic_lsp_base: number;
  co2_base: number;
  // 전략 적용 목표치
  t_target: number;
  rh_target: number;
  vpd_target: number;
  h_target: number;
  light_target: number;
  dynamic_lsp_target: number;
  co2_target: number;
  // 야간 습도 상향 제한 / 안전 인터락 추적
  effective_delta_rh: number;
  rh_reverted_by_time_limit: boolean;
  rh_reverted_by_interlock: boolean;
  // 안전 점검
  dew_margin_target: number;
  condensation_caution: boolean;
}

export interface DailyChartTimelinePoint {
  key: string;
  hour: number;
  periodId: string;
  periodLabel: string;
  zoneId: StrategyZoneId;
  timeLabel: string;
  t_base: number;
  t_target: number;
  rh_base: number;
  rh_target: number;
  light_base: number;
  light_target: number;
  co2_base: number;
  co2_target: number;
  h_target: number;
  isCutoffStep?: boolean;
}

const DEFAULT_ZONE_ADJ: ZoneAdjustments = {
  delta_t_c: 0,
  delta_rh_pct: 0,
  light_scale: 1.0,
  co2_scale: 1.0,
};

export function cloneZones(
  zones?: Partial<Record<StrategyZoneId, Partial<ZoneAdjustments>>>
): Record<StrategyZoneId, ZoneAdjustments> {
  return {
    Z1: { ...DEFAULT_ZONE_ADJ, ...zones?.Z1 },
    Z2: { ...DEFAULT_ZONE_ADJ, ...zones?.Z2 },
    Z3: { ...DEFAULT_ZONE_ADJ, ...zones?.Z3 },
    Z4: { ...DEFAULT_ZONE_ADJ, ...zones?.Z4 },
    Z5: { ...DEFAULT_ZONE_ADJ, ...zones?.Z5 },
  };
}

export const BUILTIN_STRATEGIES: DailyStrategyConfig[] = [
  {
    id: 'builtin_standard_9p',
    name: '표준 9P 기준선 (무조정)',
    isBuiltin: true,
    sunriseHour: 6.5,
    sunsetHour: 18.5,
    nightRhLimitEnabled: true,
    nightRhMaxHours: 3,
    zones: cloneZones(),
    updatedAt: '2026-01-01',
  },
  {
    id: 'builtin_sealy_energy_save',
    name: '실리 에너지 절감·고온완충 전략',
    isBuiltin: true,
    sunriseHour: 6.5,
    sunsetHour: 18.5,
    nightRhLimitEnabled: true,
    nightRhMaxHours: 3,
    zones: cloneZones({
      Z1: { delta_t_c: -0.5, delta_rh_pct: 2, light_scale: 1.0, co2_scale: 1.0 },
      Z2: { delta_t_c: 0.5, delta_rh_pct: 3, light_scale: 0.85, co2_scale: 0.95 },
      Z3: { delta_t_c: 1.5, delta_rh_pct: 4, light_scale: 0.80, co2_scale: 0.85 },
      Z4: { delta_t_c: -1.0, delta_rh_pct: 0, light_scale: 1.0, co2_scale: 0.90 },
      Z5: { delta_t_c: -1.0, delta_rh_pct: 3, light_scale: 1.0, co2_scale: 0.90 },
    }),
    updatedAt: '2026-01-01',
  },
  {
    id: 'builtin_high_assimilation',
    name: '고광합성·다수확 집중 전략',
    isBuiltin: true,
    sunriseHour: 6.5,
    sunsetHour: 18.5,
    nightRhLimitEnabled: true,
    nightRhMaxHours: 3,
    zones: cloneZones({
      Z1: { delta_t_c: 0.5, delta_rh_pct: -2, light_scale: 1.15, co2_scale: 1.20 },
      Z2: { delta_t_c: 0.0, delta_rh_pct: -3, light_scale: 1.10, co2_scale: 1.25 },
      Z3: { delta_t_c: 0.5, delta_rh_pct: -2, light_scale: 1.05, co2_scale: 1.15 },
      Z4: { delta_t_c: -0.5, delta_rh_pct: -2, light_scale: 1.0, co2_scale: 1.0 },
      Z5: { delta_t_c: -0.5, delta_rh_pct: -2, light_scale: 1.0, co2_scale: 1.0 },
    }),
    updatedAt: '2026-01-01',
  },
];

const STORAGE_KEY = 'enthalpy_sim_daily_strategies_v1';

export function loadSavedStrategies(): DailyStrategyConfig[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
      .map((item) => ({
        id: item.id,
        name: item.name,
        isBuiltin: false,
        sunriseHour: typeof item.sunriseHour === 'number' ? item.sunriseHour : 6.5,
        sunsetHour: typeof item.sunsetHour === 'number' ? item.sunsetHour : 18.5,
        nightRhLimitEnabled:
          typeof item.nightRhLimitEnabled === 'boolean' ? item.nightRhLimitEnabled : true,
        nightRhMaxHours:
          typeof item.nightRhMaxHours === 'number'
            ? clamp(item.nightRhMaxHours, 0.5, 8)
            : 3,
        zones: cloneZones(item.zones),
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '',
      }));
  } catch {
    return [];
  }
}

export function persistSavedStrategies(strategies: DailyStrategyConfig[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const customOnly = strategies.filter((s) => !s.isBuiltin);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // 저장소 접근 제한 환경에서는 메모리 상태만 유지
  }
}

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));
const round1 = (val: number) => Math.round(val * 10) / 10;
const round2 = (val: number) => Math.round(val * 100) / 100;

export function formatHourToHHMM(hour: number): string {
  const clamped = clamp(hour, 0, 24);
  const totalMins = Math.round(clamped * 60);
  const hh = Math.floor(totalMins / 60);
  const mm = totalMins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function computePhotoperiodBounds(sunriseHour: number, sunsetHour: number): Record<string, [number, number]> {
  const sr = clamp(sunriseHour, 4.5, 8.5);
  const ss = clamp(sunsetHour, 16.0, 21.0);
  const noon = (sr + ss) / 2;

  const p1End = Math.max(2.0, sr - 2.0);
  const p2End = sr;
  const p3End = Math.min(noon - 1.5, sr + 2.0);
  const p4End = Math.max(p3End + 1.0, noon - 1.5);
  const p5End = Math.min(ss - 2.5, noon + 1.5);
  const p6End = Math.max(p5End + 1.0, ss - 2.0);
  const p7End = ss;
  const p8End = Math.min(22.5, ss + 2.5);

  return {
    P1: [0, p1End],
    P2: [p1End, p2End],
    P3: [p2End, p3End],
    P4: [p3End, p4End],
    P5: [p4End, p5End],
    P6: [p5End, p6End],
    P7: [p6End, p7End],
    P8: [p7End, p8End],
    P9: [p8End, 24.0],
  };
}

const DAYLIGHT_SHAPE: Record<string, number> = {
  P1: 0,
  P2: 0,
  P3: 0.45,
  P4: 0.78,
  P5: 1.0,
  P6: 0.88,
  P7: 0.50,
  P8: 0,
  P9: 0,
};

const BASE_CO2_BY_PERIOD: Record<string, number> = {
  P1: 430,
  P2: 450,
  P3: 650,
  P4: 750,
  P5: 820,
  P6: 780,
  P7: 620,
  P8: 450,
  P9: 430,
};

export interface NightRhSafetyStatus {
  interlockTriggered: boolean;
  condensationRisk: boolean;
  highRhLimit: boolean;
  dewMarginC: number;
}

/**
 * 실시간 실내 센서 기준 결로 위험(t_leaf - t_dew < 1.5°C) 또는 실내 상대습도 상한(>= 85%) 도달 여부를 평가한다.
 */
export function evaluateNightRhSafetyInterlock(inp: {
  t_in: number;
  rh_in: number;
  t_leaf: number | null;
  altitude_m: number;
}): NightRhSafetyStatus {
  const pLocal = calcLocalPressureHpa(inp.altitude_m);
  const inProps = calcHumidityRatio(inp.rh_in, inp.t_in, pLocal);
  const tLeaf = inp.t_leaf !== null ? inp.t_leaf : inp.t_in - 1.0;
  const dewMarginC = round2(tLeaf - inProps.t_dew);
  const condensationRisk = dewMarginC < 1.5;
  const highRhLimit = inp.rh_in >= 85.0;
  return {
    interlockTriggered: condensationRisk || highRhLimit,
    condensationRisk,
    highRhLimit,
    dewMarginC,
  };
}

export interface TrajectoryComputeOptions {
  nightRhInterlockActive?: boolean;
}

export function computeDailyTrajectory(
  stageId: string,
  strategy: DailyStrategyConfig,
  altitudeM: number,
  options?: TrajectoryComputeOptions
): DailyTrajectoryPoint[] {
  const stage = STAGES_9S.find((s) => s.id === stageId) ?? STAGES_9S[7];
  const pLocal = calcLocalPressureHpa(altitudeM);
  const bounds = computePhotoperiodBounds(strategy.sunriseHour, strategy.sunsetHour);
  const p1Bounds = bounds.P1 ?? [0, 4.5];
  const interlockActive = Boolean(options?.nightRhInterlockActive);

  return PERIODS_9P.map((period) => {
    const zoneId = PERIOD_TO_ZONE[period.id] ?? 'Z2';
    const zoneMeta = STRATEGY_ZONES.find((z) => z.id === zoneId) ?? STRATEGY_ZONES[1];
    const adj = strategy.zones[zoneId] ?? DEFAULT_ZONE_ADJ;
    const [startHour, endHour] = bounds[period.id] ?? [0, 24];
    const midHour = (startHour + endHour) / 2;

    // 1. 9P 표준 기준선
    const tBase = round1(period.t_base + stage.t_offset);
    const vpdBase = round2(clamp(stage.vpd_target + period.vpd_offset, 0.4, 1.6));
    const rhBase = round1(solveRhFromVpdKpa(tBase, vpdBase));
    const baseProps = calcHumidityRatio(rhBase, tBase, pLocal);
    const hBase = round2(calcEnthalpyKjKg(tBase, baseProps.x).total);
    const lightBase = period.is_night
      ? 0
      : Math.round(period.dynamic_lsp * (DAYLIGHT_SHAPE[period.id] ?? 0.7));
    const co2Base = BASE_CO2_BY_PERIOD[period.id] ?? 600;

    // 2. 야간 초야(Z4: P8·P9) 안전 인터락 vs 심야(Z5: P1) 제한적 고습 허용 및 인터락 예외 분기
    let effectiveDeltaRh = adj.delta_rh_pct;
    const rhRevertedByTimeLimit = false;
    let rhRevertedByInterlock = false;

    if (zoneId === 'Z4' && adj.delta_rh_pct > 0 && interlockActive) {
      // 구간 4(초야 P8·P9)는 결로/과습 안전 인터락 정상 적용
      effectiveDeltaRh = 0;
      rhRevertedByInterlock = true;
    } else if (zoneId === 'Z5') {
      if (strategy.nightRhLimitEnabled) {
        // 구간 5(심야 P1) 시간 제한 활성 시:
        // - 양수 ΔRH는 그대로 유지
        // - 0 이하(표준 9P 0%p, 고광합성 -2%p 등)는 음수 하향을 0%p로 보정한 뒤 기본 야간 습도 상향(+3%p) 적용
        effectiveDeltaRh = adj.delta_rh_pct > 0 ? adj.delta_rh_pct : 3;
      } else if (adj.delta_rh_pct > 0 && interlockActive) {
        // 시간 제한 미체크 상태에서는 P1도 일반 안전 인터락 적용
        effectiveDeltaRh = 0;
        rhRevertedByInterlock = true;
      }
    }

    // 미사용 변수 방지용 참조(P1 경계는 타임라인 절단 시각 산출에 활용)
    void p1Bounds;

    // 3. 상대 조정값 적용
    const tTarget = round1(clamp(tBase + adj.delta_t_c, 12.0, 34.0));
    const rhTarget = round1(clamp(rhBase + effectiveDeltaRh, 30.0, 94.0));
    const targetProps = calcHumidityRatio(rhTarget, tTarget, pLocal);
    const vpdTarget = round2(clamp(targetProps.vpd_kpa, 0.3, 2.0));
    const hTarget = round2(calcEnthalpyKjKg(tTarget, targetProps.x).total);

    // 엽온을 보수적으로 목표온도 - 0.5°C로 가정한 결로 여유 점검 (실제 제어는 항상 1.5°C 안전 인터락 우선)
    const dewMarginTarget = round2(tTarget - 0.5 - targetProps.t_dew);
    const condensationCaution = dewMarginTarget < 1.5;

    let lightTarget = Math.round(lightBase * adj.light_scale);
    if (lightBase === 0 && adj.light_scale > 1.0 && (period.id === 'P2' || period.id === 'P8')) {
      // 일출 전/일몰 직후 전환 구간 보광 배율(>100%) 시 보광등 투입량 반영
      lightTarget = Math.round((adj.light_scale - 1.0) * 600);
    }
    const dynamicLspTarget = Math.round(clamp(period.dynamic_lsp * adj.light_scale, 400, 1800));
    const co2Target = Math.round(clamp(co2Base * adj.co2_scale, 380, 1300));

    return {
      periodId: period.id,
      periodLabel: period.label,
      zoneId,
      zoneName: zoneMeta.name,
      startHour,
      endHour,
      midHour,
      timeRangeLabel: `${formatHourToHHMM(startHour)}~${formatHourToHHMM(endHour)}`,
      isNight: period.is_night,
      t_base: tBase,
      rh_base: rhBase,
      vpd_base: vpdBase,
      h_base: hBase,
      light_base: lightBase,
      dynamic_lsp_base: period.dynamic_lsp,
      co2_base: co2Base,
      t_target: tTarget,
      rh_target: rhTarget,
      vpd_target: vpdTarget,
      h_target: hTarget,
      light_target: lightTarget,
      dynamic_lsp_target: dynamicLspTarget,
      co2_target: co2Target,
      effective_delta_rh: effectiveDeltaRh,
      rh_reverted_by_time_limit: rhRevertedByTimeLimit,
      rh_reverted_by_interlock: rhRevertedByInterlock,
      dew_margin_target: dewMarginTarget,
      condensation_caution: condensationCaution,
    };
  });
}

/**
 * 24시간 그래프 렌더링용 타임라인 생성:
 * 야간 습도 상향 시간 제한 체크 시 심야 P1(00:00 ~ 일출 2시간 전 범위 내 최대 허용 시간)을
 * 습도 상향 허용 시간대로 세팅하고, 종료 시각 이후 표준 9P 기준선으로 복귀하는 스텝을 반영한다.
 */
export function computeDailyChartTimeline(
  stageId: string,
  strategy: DailyStrategyConfig,
  altitudeM: number,
  options?: TrajectoryComputeOptions
): { points: DailyChartTimelinePoint[]; nightRhCutoffHour: number | null } {
  const trajectory = computeDailyTrajectory(stageId, strategy, altitudeM, options);
  const p1Point = trajectory.find((p) => p.periodId === 'P1');
  const p1End = p1Point ? p1Point.endHour : 4.5;
  const cutoffHour = strategy.nightRhLimitEnabled
    ? round2(clamp(strategy.nightRhMaxHours || 3, 0.5, p1End))
    : null;

  const timeline: DailyChartTimelinePoint[] = [];

  for (const pt of trajectory) {
    if (pt.periodId === 'P1') {
      const rhHold = pt.rh_target;
      const hHold = pt.h_target;

      // 00:00 시작점 반영 (P1 심야 구간 궤적 가시성 확보)
      timeline.push({
        key: `${pt.periodId}-start`,
        hour: 0,
        periodId: pt.periodId,
        periodLabel: pt.periodLabel,
        zoneId: pt.zoneId,
        timeLabel: `00:00~${formatHourToHHMM(cutoffHour ?? pt.endHour)}`,
        t_base: pt.t_base,
        t_target: pt.t_target,
        rh_base: pt.rh_base,
        rh_target: rhHold,
        light_base: pt.light_base,
        light_target: pt.light_target,
        co2_base: pt.co2_base,
        co2_target: pt.co2_target,
        h_target: hHold,
      });

      if (cutoffHour !== null) {
        const holdMid = cutoffHour / 2;
        timeline.push({
          key: `${pt.periodId}-hold`,
          hour: holdMid,
          periodId: pt.periodId,
          periodLabel: pt.periodLabel,
          zoneId: pt.zoneId,
          timeLabel: `00:00~${formatHourToHHMM(cutoffHour)} (P1 습도상향 허용)`,
          t_base: pt.t_base,
          t_target: pt.t_target,
          rh_base: pt.rh_base,
          rh_target: rhHold,
          light_base: pt.light_base,
          light_target: pt.light_target,
          co2_base: pt.co2_base,
          co2_target: pt.co2_target,
          h_target: hHold,
        });

        if (cutoffHour < pt.endHour - 0.1) {
          const beforeCutoff = Math.max(0.15, cutoffHour - 0.08);
          const afterCutoff = Math.min(pt.endHour - 0.05, cutoffHour + 0.08);
          timeline.push({
            key: `${pt.periodId}-cutoff-pre`,
            hour: beforeCutoff,
            periodId: pt.periodId,
            periodLabel: pt.periodLabel,
            zoneId: pt.zoneId,
            timeLabel: `${formatHourToHHMM(cutoffHour)} (P1 상향 종료)`,
            t_base: pt.t_base,
            t_target: pt.t_target,
            rh_base: pt.rh_base,
            rh_target: rhHold,
            light_base: pt.light_base,
            light_target: pt.light_target,
            co2_base: pt.co2_base,
            co2_target: pt.co2_target,
            h_target: hHold,
            isCutoffStep: true,
          });
          timeline.push({
            key: `${pt.periodId}-cutoff-post`,
            hour: afterCutoff,
            periodId: pt.periodId,
            periodLabel: pt.periodLabel,
            zoneId: pt.zoneId,
            timeLabel: `${formatHourToHHMM(cutoffHour)}~${formatHourToHHMM(pt.endHour)} (기준선 복귀)`,
            t_base: pt.t_base,
            t_target: pt.t_target,
            rh_base: pt.rh_base,
            rh_target: pt.rh_base,
            light_base: pt.light_base,
            light_target: pt.light_target,
            co2_base: pt.co2_base,
            co2_target: pt.co2_target,
            h_target: pt.h_base,
            isCutoffStep: true,
          });
        } else {
          timeline.push({
            key: `${pt.periodId}-end-hold`,
            hour: Math.max(0.2, pt.endHour - 0.08),
            periodId: pt.periodId,
            periodLabel: pt.periodLabel,
            zoneId: pt.zoneId,
            timeLabel: `00:00~${formatHourToHHMM(pt.endHour)} (P1 상향 종료)`,
            t_base: pt.t_base,
            t_target: pt.t_target,
            rh_base: pt.rh_base,
            rh_target: rhHold,
            light_base: pt.light_base,
            light_target: pt.light_target,
            co2_base: pt.co2_base,
            co2_target: pt.co2_target,
            h_target: hHold,
            isCutoffStep: true,
          });
        }
      } else {
        timeline.push({
          key: pt.periodId,
          hour: pt.midHour,
          periodId: pt.periodId,
          periodLabel: pt.periodLabel,
          zoneId: pt.zoneId,
          timeLabel: pt.timeRangeLabel,
          t_base: pt.t_base,
          t_target: pt.t_target,
          rh_base: pt.rh_base,
          rh_target: pt.rh_target,
          light_base: pt.light_base,
          light_target: pt.light_target,
          co2_base: pt.co2_base,
          co2_target: pt.co2_target,
          h_target: pt.h_target,
        });
      }
    } else {
      timeline.push({
        key: pt.periodId,
        hour: pt.midHour,
        periodId: pt.periodId,
        periodLabel: pt.periodLabel,
        zoneId: pt.zoneId,
        timeLabel: pt.timeRangeLabel,
        t_base: pt.t_base,
        t_target: pt.t_target,
        rh_base: pt.rh_base,
        rh_target: pt.rh_target,
        light_base: pt.light_base,
        light_target: pt.light_target,
        co2_base: pt.co2_base,
        co2_target: pt.co2_target,
        h_target: pt.h_target,
      });
    }
  }

  return { points: timeline, nightRhCutoffHour: cutoffHour };
}

/**
 * 현재 일일 9P 궤적과 실내 온습도 상태를 바탕으로 PVI 산출용 24시간·야간·고온노출 추정치를 계산
 */
export function derivePviThermalInputs(
  trajectory: DailyTrajectoryPoint[] | undefined,
  input: EnvInput,
  selectedPeriodId?: string
): PollenViabilityInput {
  if (!trajectory || trajectory.length === 0) {
    const t24Fallback = input.is_night ? input.t_in + 2.0 : input.t_in - 2.5;
    const tNightFallback = input.is_night ? input.t_in : Math.max(15.0, input.t_target - 6.0);
    const peakFallback =
      !input.is_night && input.t_in > 32.0
        ? Number(Math.min(6, 1.0 + (input.t_in - 32.0) * 1.4).toFixed(1))
        : 0;
    return {
      t24AvgC: Number(t24Fallback.toFixed(1)),
      tNightMinC: Number(tNightFallback.toFixed(1)),
      peakOver32Hours: peakFallback,
    };
  }

  let totalHours = 0;
  let weightedTempSum = 0;
  let nightMin = Infinity;
  let dayPeak = -Infinity;

  for (const pt of trajectory) {
    const dur = Math.max(0.5, pt.endHour - pt.startHour);
    totalHours += dur;
    weightedTempSum += pt.t_target * dur;
    if (pt.isNight) {
      nightMin = Math.min(nightMin, pt.t_target);
    } else {
      dayPeak = Math.max(dayPeak, pt.t_target);
    }
  }

  const baseT24 = totalHours > 0 ? weightedTempSum / totalHours : input.t_target;
  const activePt = selectedPeriodId
    ? trajectory.find((p) => p.periodId === selectedPeriodId)
    : undefined;
  const refTarget = activePt ? activePt.t_target : input.t_target;
  const indoorOffset = input.t_in - refTarget;

  const t24AvgC = Number(
    (baseT24 + (input.is_night ? indoorOffset * 0.35 : Math.max(-1.5, indoorOffset * 0.38))).toFixed(1)
  );
  const tNightMinC = Number(
    (
      (Number.isFinite(nightMin) ? nightMin : input.t_target - 5.0) +
      (input.is_night ? indoorOffset * 0.65 : Math.max(0, indoorOffset * 0.15))
    ).toFixed(1)
  );

  const effectiveDayPeak = Math.max(
    Number.isFinite(dayPeak) ? dayPeak : input.t_in,
    !input.is_night ? input.t_in : -Infinity
  );

  let peakOver32Hours = 0;
  if (effectiveDayPeak > 32.0) {
    peakOver32Hours = Math.min(6.0, 0.8 + (effectiveDayPeak - 32.0) * 1.3);
  }

  return {
    t24AvgC,
    tNightMinC,
    peakOver32Hours: Number(peakOver32Hours.toFixed(1)),
  };
}
