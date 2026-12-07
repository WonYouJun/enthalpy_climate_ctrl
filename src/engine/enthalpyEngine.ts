/**
 * enthalpyEngine.ts
 * ---------------------------------------------------------------------------
 * 기준 소스:
 * 1) enthalpy_ventilation_engine.py (Python 엔진 코어)
 * 2) 엔탈피_보고서.pdf (4.1. 엔탈피 기반 에너지 관리, Layer 1~3 및 통합 데이터 딕셔너리)
 *
 * 주요 보완 사항 (1:1 Python & 보고서 동기화):
 * - 최우선 안전 인터락 분리: 강우(R) 시 천창 safety_cap = 0.0% 긴급 전폐(Rate Limit 무시 즉시 0%),
 *   비강우 강풍(W, wind_speed >= 15.0) 시 천창 safety_cap = 15.0% 상한 제한.
 * - 강풍(W) 시 스크린 무조건 0% 수축 제거: 진동 방지 텐션(15%) 및 한파·차광·보온 조건 유지.
 * - Layer 2 (P1~P4) 금지 조합 강제 치환(Inhibit & Promote/Demote):
 *   * AC-01: P1/P4 금지 → P3 [S1 / 0] 강제 조향 (S1 >= 45%, S2 = 0%)
 *   * AC-09, AC-14: P4 이중 밀폐 금지 → P2 [0 / S2] 배습 가능 포지션 조향 (S1 = 0%, S2 >= 98.5%)
 * - 야간(is_night) + 과습(x_in > x_target 또는 latent_excess) 시 Mode D(0% 밀폐) 대신 Mode C 분기.
 * - Layer 1 (AC-01~AC-14) 분기 정교화(AC-14 도달 가능) 및 AC-04/AC-13/AC-11 고압 포그 활성화.
 * - 강우/강풍(!severe_weather) 시 Mode A 자연환기 차단 및 고온·고습 시 Mode B 기계 냉방/제습 전환.
 * - AC-05 등 미세 배습 상황 시 Mode A 10% 하한 강제 해제(1~5% 미세 개방 허용).
 * - 실리(Sealy) 기계 냉방 경제성 정책(allow_mechanical_cooling / hvac_cooling_active) 및
 *   6대 구동기 요약(actuators) + 권고 문구(advisory_message) 동기화.
 */

export interface EnvInput {
  /** 실내 건구온도 (°C) - 표준코드: env_temp_dry */
  t_in: number;
  /** 실내 상대습도 (%) - 표준코드: env_rh */
  rh_in: number;
  /** 외기 건구온도 (°C) */
  t_out: number;
  /** 외기 상대습도 (%) */
  rh_out: number;
  /** 외부 일사량 (W/m²) - 보고서: solar_rad_out */
  rad: number;
  /** 외기 풍속 (m/s) */
  wind_speed: number;
  /** 강우 여부 (Layer 3 코드 R 트리거 -> 천창 0% 긴급 전폐) */
  is_raining: boolean;
  /** 외부 기상대 강우량 (mm, >0 시 강우 감지 및 Layer 3 R 인터락 연동) */
  rainfall_mm?: number;
  /** 9S-9P 목표 온도 (°C) */
  t_target: number;
  /** 9S-9P 목표 VPD (kPa) */
  vpd_target: number;
  /** 9S-9P 목표 상대습도 (%, 미입력 시 t_target·vpd_target으로부터 역산) */
  rh_target?: number;
  /** 9S-9P 목표 PPFD (μmol/m²/s) */
  ppfd_target?: number;
  /** 엽온 (°C, 미입력 시 t_in - 1.0 추정) - 표준코드: env_crop_temp */
  t_leaf: number | null;
  /** 실측 PPFD (umol/m²/s) */
  ppfd: number | null;
  /** 동적 광포화점 (umol/m²/s) */
  dynamic_lsp: number;
  /** 야간/보온 시간대(P8~P9 / P9~P3) 여부 */
  is_night: boolean;
  /** 실내 절대습도(x_in) 상한 초과 여부 (스크린 2 Micro-gap 판단) */
  latent_excess: boolean;
  /** 히트펌프 냉방/제습 수동·외부 가동 여부 */
  hvac_cooling_active: boolean;
  /** 온실 고도 (m, 텍사스 실리 기본 36m) */
  altitude_m: number;
  /** 직전 천창 개도율 (%) */
  prev_vent_pct: number;
  /** 1주기당 천창 최대 변화율 (%p, Rate Limit) */
  max_vent_step_pct: number;
  /** [보고서 확장 매핑] 맞바람/풍향 편향 감지 (Layer 3 코드 L) */
  leeward_wind: boolean;
  /** [보고서 확장 매핑] 일사 급증/스파이크 감지 (Layer 3 코드 S) */
  rad_spike: boolean;
  /** [보고서 확장 매핑] 실내 CO2 농도 (ppm) */
  co2_in: number;
  /** [보고서 확장 매핑] 엔탈피 비례대 p_band_h (kJ/kgDA, 기본 10.0) */
  p_band_h: number;
  /** [보고서 확장 매핑] 천창 물리 최대 개도 각도 (°deg, 기본 40°) */
  vent_max_angle: number;
  /** [보고서 확장 매핑] 일일 누적광량 DLI (mol/m²/d, 미입력 시 PPFD 기반 추정) */
  dli_daily?: number;
  /** 실리(Sealy) 경제성 정책: 기본 false(비상/수동 허용 시에만 기계식 냉방·칠러 가동) */
  allow_mechanical_cooling?: boolean;
  /** UI 수동 해제 연동: 일사 급증 스파이크(S)가 재배사에 의해 수동 해제된 경우 true */
  rad_spike_released?: boolean;
  /** [v4.8.1 공통 조인 키] 온실 구역 ID (기본 'Z-TX-01') */
  zone_id?: string;
  /** [v4.8.1 공통 조인 키] 재배 주차 (1~52) */
  week_no?: number;
  /** [v4.8.1 통일 지표] T/R 지수 (구 tr_ratio 대체) */
  tr_index?: number;
  /** [v4.8.1 통일 지표] 8주 순광합성 적산 (mol CO2/m² 또는 g/m², 구 cum_p_n_8w 대체) */
  cum_pn_8w?: number;
  /** 온실 피복재 유형 (Priva·Hoogendoorn 표준 풍속 기준 자동 세팅) */
  cladding_type?: CladdingTypeId;
  /** 맞바람 전환 풍속 임계값 (m/s) */
  leeward_wind_threshold_ms?: number;
  /** 강풍 1단계 주의 풍속 임계값 (m/s, 천창 개도 상한 제한) */
  wind_caution_threshold_ms?: number;
  /** 강풍 1단계 주의 시 최대 천창 개도 상한 (%) */
  wind_caution_vent_cap_pct?: number;
  /** 강풍 인터락 풍속 임계값 (m/s, 천창 0% 긴급 전폐) */
  wind_interlock_threshold_ms?: number;
  /** 보광등 가동 여부 */
  supplemental_light_on?: boolean;
  /** 보광등 광량 (μmol/m²/s, 기본 150) */
  supplemental_light_ppfd?: number;
  /** 2단계 냉각 분기: 포그 전담 온도차 ΔT_fog (°C, 기본값 2.0) */
  delta_t_fog?: number;
  /** 2단계 냉각 → 포그 전환 후 복귀 히스테리시스(+0.5°C) 유지 래치 */
  cooling_stage_off_latch?: boolean;
}

export const DEFAULT_DELTA_T_FOG_C = 2.0;
export const COOLING_RECOVERY_HYSTERESIS_C = 0.5;

export function resolveNextCoolingLatch(
  prevInput: Pick<EnvInput, 't_in' | 't_target' | 'delta_t_fog' | 'cooling_stage_off_latch'>,
  nextInput: Pick<EnvInput, 't_in' | 't_target' | 'delta_t_fog'>
): boolean {
  const deltaTFog = roundTo(
    Math.max(
      0.5,
      Math.min(6.0, nextInput.delta_t_fog ?? prevInput.delta_t_fog ?? DEFAULT_DELTA_T_FOG_C)
    ),
    1
  );
  const prevDeltaT = roundTo(prevInput.t_in - prevInput.t_target, 2);
  const nextDeltaT = roundTo(nextInput.t_in - nextInput.t_target, 2);
  if (nextDeltaT <= 0) return false;
  if (nextDeltaT >= roundTo(deltaTFog + COOLING_RECOVERY_HYSTERESIS_C, 2)) return false;
  if (prevInput.cooling_stage_off_latch) return true;
  if (prevDeltaT > deltaTFog && nextDeltaT <= deltaTFog) return true;
  return false;
}

export const CLADDING_PAR_TRANSMITTANCE: Record<CladdingTypeId, number> = {
  venlo_glass: 0.875,
  po_pe_film: 0.80,
  pc_lightweight: 0.78,
};

export interface PpfdBreakdown {
  naturalUnshadedPpfd: number;
  claddingTransmittance: number;
  screen1Pct: number;
  screen2Pct: number;
  screenTransmittance: number;
  naturalPpfd: number;
  supplementalOn: boolean;
  supplementalPpfd: number;
  totalPpfd: number;
}

export function calcNaturalAndTotalPpfd(
  inp: Pick<
    EnvInput,
    | 'rad'
    | 'cladding_type'
    | 'supplemental_light_on'
    | 'supplemental_light_ppfd'
  >,
  screen1Pct = 0,
  screen2Pct = 0
): PpfdBreakdown {
  const claddingId: CladdingTypeId =
    inp.cladding_type && CLADDING_PAR_TRANSMITTANCE[inp.cladding_type]
      ? inp.cladding_type
      : 'venlo_glass';
  const claddingTransmittance = CLADDING_PAR_TRANSMITTANCE[claddingId];
  const naturalUnshadedPpfd = Math.max(0, inp.rad) * 2.0 * claddingTransmittance;
  const s1Factor = Math.max(0.5, 1.0 - 0.5 * (Math.max(0, Math.min(100, screen1Pct)) / 100));
  const s2Factor = Math.max(0.85, 1.0 - 0.12 * (Math.max(0, Math.min(100, screen2Pct)) / 100));
  const screenTransmittance = Number((s1Factor * s2Factor).toFixed(4));
  const naturalPpfd = Math.round(naturalUnshadedPpfd * screenTransmittance);
  const supplementalOn = Boolean(inp.supplemental_light_on);
  const supplementalRaw =
    inp.supplemental_light_ppfd !== undefined && Number.isFinite(inp.supplemental_light_ppfd)
      ? Math.max(0, Math.min(600, inp.supplemental_light_ppfd))
      : 150;
  const supplementalPpfd = supplementalOn ? Math.round(supplementalRaw) : 0;
  const totalPpfd = Math.round(Math.max(0, Math.min(2500, naturalPpfd + supplementalPpfd)));

  return {
    naturalUnshadedPpfd: Math.round(naturalUnshadedPpfd),
    claddingTransmittance,
    screen1Pct,
    screen2Pct,
    screenTransmittance,
    naturalPpfd,
    supplementalOn,
    supplementalPpfd,
    totalPpfd,
  };
}

export type CladdingTypeId = 'venlo_glass' | 'po_pe_film' | 'pc_lightweight';

export interface CladdingWindProfile {
  id: CladdingTypeId;
  label: string;
  shortLabel: string;
  leewardThresholdMs: number;
  windCautionThresholdMs: number;
  windCautionVentCapPct: number;
  windInterlockThresholdMs: number;
}

export const GREENHOUSE_CLADDING_PROFILES: Record<CladdingTypeId, CladdingWindProfile> = {
  venlo_glass: {
    id: 'venlo_glass',
    label: '고투과 투명유리 (Venlo)',
    shortLabel: '투명유리',
    leewardThresholdMs: 5.0,
    windCautionThresholdMs: 8.0,
    windCautionVentCapPct: 20,
    windInterlockThresholdMs: 12.0,
  },
  po_pe_film: {
    id: 'po_pe_film',
    label: '연동 비닐온실 (PO/PE)',
    shortLabel: '비닐온실',
    leewardThresholdMs: 4.0,
    windCautionThresholdMs: 6.0,
    windCautionVentCapPct: 15,
    windInterlockThresholdMs: 9.0,
  },
  pc_lightweight: {
    id: 'pc_lightweight',
    label: '폴리카보네이트 / 경량 온실',
    shortLabel: 'PC/경량',
    leewardThresholdMs: 4.5,
    windCautionThresholdMs: 7.0,
    windCautionVentCapPct: 15,
    windInterlockThresholdMs: 10.0,
  },
};

export interface ResolvedWindThresholds extends CladdingWindProfile {
  isCustomized: boolean;
}

export function resolveWindThresholds(
  inp: Pick<
    EnvInput,
    | 'cladding_type'
    | 'leeward_wind_threshold_ms'
    | 'wind_caution_threshold_ms'
    | 'wind_caution_vent_cap_pct'
    | 'wind_interlock_threshold_ms'
  >
): ResolvedWindThresholds {
  const claddingId: CladdingTypeId =
    inp.cladding_type && GREENHOUSE_CLADDING_PROFILES[inp.cladding_type]
      ? inp.cladding_type
      : 'venlo_glass';
  const base = GREENHOUSE_CLADDING_PROFILES[claddingId];

  const leewardThresholdMs =
    inp.leeward_wind_threshold_ms !== undefined && Number.isFinite(inp.leeward_wind_threshold_ms)
      ? Math.max(0.5, inp.leeward_wind_threshold_ms)
      : base.leewardThresholdMs;
  const windCautionThresholdMs =
    inp.wind_caution_threshold_ms !== undefined && Number.isFinite(inp.wind_caution_threshold_ms)
      ? Math.max(0.5, inp.wind_caution_threshold_ms)
      : base.windCautionThresholdMs;
  const windCautionVentCapPct =
    inp.wind_caution_vent_cap_pct !== undefined && Number.isFinite(inp.wind_caution_vent_cap_pct)
      ? Math.max(5, Math.min(50, inp.wind_caution_vent_cap_pct))
      : base.windCautionVentCapPct;
  const windInterlockThresholdMs =
    inp.wind_interlock_threshold_ms !== undefined && Number.isFinite(inp.wind_interlock_threshold_ms)
      ? Math.max(1.0, inp.wind_interlock_threshold_ms)
      : base.windInterlockThresholdMs;

  const isCustomized =
    Math.abs(leewardThresholdMs - base.leewardThresholdMs) > 0.05 ||
    Math.abs(windCautionThresholdMs - base.windCautionThresholdMs) > 0.05 ||
    Math.abs(windInterlockThresholdMs - base.windInterlockThresholdMs) > 0.05 ||
    Math.abs(windCautionVentCapPct - base.windCautionVentCapPct) > 0.1;

  return {
    ...base,
    leewardThresholdMs,
    windCautionThresholdMs,
    windCautionVentCapPct,
    windInterlockThresholdMs,
    isCustomized,
  };
}

export interface Stage9SPreset {
  id: string;
  code: string;
  label: string;
  description: string;
  t_offset: number;
  vpd_target: number;
}

export interface Period9PPreset {
  id: string;
  code: string;
  label: string;
  timeRange: string;
  t_base: number;
  vpd_offset: number;
  is_night: boolean;
  dynamic_lsp: number;
}

export interface ScenarioPreset {
  id: string;
  name: string;
  subtitle: string;
  stageId: string;
  periodId: string;
  input: EnvInput;
}

export const STAGES_9S: Stage9SPreset[] = [
  { id: 'S1', code: 'S1', label: 'S1 육묘·정식 초기', description: '활착 안정 및 고습 순화', t_offset: -0.5, vpd_target: 0.65 },
  { id: 'S2', code: 'S2', label: 'S2 영양생장 초기', description: '줄기·엽면적 균형 발달', t_offset: 0.0, vpd_target: 0.80 },
  { id: 'S3', code: 'S3', label: 'S3 영양생장 성기', description: '활발한 광합성 및 증산 유도', t_offset: 0.5, vpd_target: 0.90 },
  { id: 'S4', code: 'S4', label: 'S4 화아분화·개화기', description: '수분 스트레스 및 결로 억제', t_offset: 0.0, vpd_target: 0.95 },
  { id: 'S5', code: 'S5', label: 'S5 착과 초기', description: '초세 균형 및 생식생장 전환', t_offset: 0.5, vpd_target: 1.00 },
  { id: 'S6', code: 'S6', label: 'S6 과실 비대기', description: '동화산물 전류 극대화', t_offset: 1.0, vpd_target: 1.05 },
  { id: 'S7', code: 'S7', label: 'S7 착색·성숙기', description: '당도 향상 및 배꼽썩음 방어', t_offset: 0.5, vpd_target: 1.10 },
  { id: 'S8', code: 'S8', label: 'S8 봄철 피크 다수확기', description: '텍사스 Sealy 표준 피크 설정', t_offset: 0.0, vpd_target: 1.00 },
  { id: 'S9', code: 'S9', label: 'S9 하계 고온·휴작 전환', description: '고온기 엽온 및 탈진 방어', t_offset: 1.5, vpd_target: 1.15 },
];

export const PERIODS_9P: Period9PPreset[] = [
  { id: 'P1', code: 'P1', label: 'P1 심야 최저보온', timeRange: '00:00~04:00', t_base: 17.5, vpd_offset: -0.35, is_night: true, dynamic_lsp: 600 },
  { id: 'P2', code: 'P2', label: 'P2 일출 전 예열', timeRange: '04:00~06:30', t_base: 19.0, vpd_offset: -0.25, is_night: true, dynamic_lsp: 800 },
  { id: 'P3', code: 'P3', label: 'P3 일출·기공 개방', timeRange: '06:30~08:30', t_base: 21.5, vpd_offset: -0.10, is_night: false, dynamic_lsp: 1000 },
  { id: 'P4', code: 'P4', label: 'P4 오전 승온기', timeRange: '08:30~10:30', t_base: 24.0, vpd_offset: 0.00, is_night: false, dynamic_lsp: 1150 },
  { id: 'P5', code: 'P5', label: 'P5 오전 광합성 피크', timeRange: '10:30~13:30', t_base: 25.0, vpd_offset: 0.05, is_night: false, dynamic_lsp: 1200 },
  { id: 'P6', code: 'P6', label: 'P6 오후 고온 완충', timeRange: '13:30~16:30', t_base: 25.5, vpd_offset: 0.10, is_night: false, dynamic_lsp: 1200 },
  { id: 'P7', code: 'P7', label: 'P7 일몰 전 동화전류', timeRange: '16:30~18:30', t_base: 22.5, vpd_offset: -0.05, is_night: false, dynamic_lsp: 950 },
  { id: 'P8', code: 'P8', label: 'P8 야간 방열억제 전환', timeRange: '18:30~21:00', t_base: 19.5, vpd_offset: -0.20, is_night: true, dynamic_lsp: 700 },
  { id: 'P9', code: 'P9', label: 'P9 야간 전류·휴식', timeRange: '21:00~24:00', t_base: 18.0, vpd_offset: -0.30, is_night: true, dynamic_lsp: 600 },
];

export const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: 'sealy_day_peak',
    name: '텍사스 실리 주간 자연환기 (Mode A / AC-01)',
    subtitle: 'h_out < h_in · x_out < x_in · 일사 780 W/m² · P3 차광+대환기',
    stageId: 'S8',
    periodId: 'P5',
    input: {
      t_in: 31.0,
      rh_in: 75.0,
      t_out: 29.0,
      rh_out: 55.0,
      rad: 780.0,
      wind_speed: 4.5,
      is_raining: false,
      t_target: 25.0,
      vpd_target: 1.0,
      t_leaf: 30.0,
      ppfd: 1350,
      dynamic_lsp: 1200.0,
      is_night: false,
      latent_excess: false,
      hvac_cooling_active: false,
      altitude_m: 36.0,
      prev_vent_pct: 15.0,
      max_vent_step_pct: 10.0,
      leeward_wind: false,
      rad_spike: false,
      co2_in: 650,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
  {
    id: 'roof_vent_100_test',
    name: '천창 100% 개방 테스트 (고온·대환기)',
    subtitle: 't_in 31.0°C · t_out 24.0°C · 풍속 3.0 m/s · 강우 0 mm · 15%→100%(40°) 단계 개방',
    stageId: 'S8',
    periodId: 'P5',
    input: {
      t_in: 31.0,
      rh_in: 75.0,
      t_out: 24.0,
      rh_out: 55.0,
      rad: 780.0,
      wind_speed: 3.0,
      is_raining: false,
      rainfall_mm: 0.0,
      t_target: 25.0,
      vpd_target: 1.0,
      t_leaf: 30.0,
      ppfd: 1350,
      dynamic_lsp: 1200.0,
      is_night: false,
      latent_excess: false,
      hvac_cooling_active: false,
      altitude_m: 36.0,
      prev_vent_pct: 15.0,
      max_vent_step_pct: 10.0,
      leeward_wind: false,
      rad_spike: false,
      co2_in: 650,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
  {
    id: 'muggy_hvac',
    name: '극한 고온다습 Muggy 공조 (Mode B / AC-02)',
    subtitle: 'h_out >= h_in · 천창 0~5% 억제 + 히트펌프 냉방·응축 제습',
    stageId: 'S9',
    periodId: 'P6',
    input: {
      t_in: 33.5,
      rh_in: 82.0,
      t_out: 35.5,
      rh_out: 74.0,
      rad: 940.0,
      wind_speed: 3.2,
      is_raining: false,
      t_target: 26.5,
      vpd_target: 1.1,
      t_leaf: 34.5,
      ppfd: 1580,
      dynamic_lsp: 1200.0,
      is_night: false,
      latent_excess: true,
      hvac_cooling_active: true,
      altitude_m: 36.0,
      prev_vent_pct: 12.0,
      max_vent_step_pct: 10.0,
      leeward_wind: false,
      rad_spike: true,
      co2_in: 520,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
  {
    id: 'severe_dry_fog_ac04',
    name: '고온·건조 악성 밀폐 포그 (AC-04)',
    subtitle: 'h_out >= h_in · VPD > 1.2 kPa · 이중 차광 밀폐 + 고압 포그 기화냉각',
    stageId: 'S9',
    periodId: 'P6',
    input: {
      t_in: 33.0,
      rh_in: 35.0,
      t_out: 36.0,
      rh_out: 45.0,
      rad: 920.0,
      wind_speed: 4.0,
      is_raining: false,
      t_target: 26.5,
      vpd_target: 1.15,
      t_leaf: 33.5,
      ppfd: 1610,
      dynamic_lsp: 1200.0,
      is_night: false,
      latent_excess: false,
      hvac_cooling_active: false,
      altitude_m: 36.0,
      prev_vent_pct: 8.0,
      max_vent_step_pct: 10.0,
      leeward_wind: false,
      rad_spike: false,
      co2_in: 580,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
  {
    id: 'condensation_dehum_heat',
    name: '저온·고습 결로 방어 난방 (Mode C / AC-09)',
    subtitle: 't_leaf - t_dew < 1.5°C · P4 금지(P2 조향) · 외기 건조 천창 5% 배습',
    stageId: 'S4',
    periodId: 'P2',
    input: {
      t_in: 17.5,
      rh_in: 91.0,
      t_out: 14.0,
      rh_out: 68.0,
      rad: 90.0,
      wind_speed: 2.8,
      is_raining: false,
      t_target: 19.0,
      vpd_target: 0.7,
      t_leaf: 16.5,
      ppfd: 120,
      dynamic_lsp: 800.0,
      is_night: true,
      latent_excess: true,
      hvac_cooling_active: false,
      altitude_m: 36.0,
      prev_vent_pct: 0.0,
      max_vent_step_pct: 10.0,
      leeward_wind: false,
      rad_spike: false,
      co2_in: 450,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
  {
    id: 'night_thermal_microgap',
    name: '야간 보온 + 과습 Mode C 배습 전환',
    subtitle: 'P9 야간 · x_in > x_target 시 Mode D 밀폐 차단 → Mode C 미세배습 + S2 98.5%',
    stageId: 'S6',
    periodId: 'P9',
    input: {
      t_in: 18.2,
      rh_in: 84.0,
      t_out: 4.0,
      rh_out: 72.0,
      rad: 0.0,
      wind_speed: 3.5,
      is_raining: false,
      t_target: 18.5,
      vpd_target: 0.75,
      t_leaf: 17.6,
      ppfd: 0,
      dynamic_lsp: 600.0,
      is_night: true,
      latent_excess: true,
      hvac_cooling_active: false,
      altitude_m: 36.0,
      prev_vent_pct: 4.0,
      max_vent_step_pct: 10.0,
      leeward_wind: false,
      rad_spike: false,
      co2_in: 480,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
  {
    id: 'passive_dehum_ac05',
    name: '적온·과습 패시브 미세 배습 (Mode A / AC-05)',
    subtitle: 't_in ≈ t_target · x_out < x_in · 1~5% 미세 개방 허용',
    stageId: 'S5',
    periodId: 'P4',
    input: {
      t_in: 24.0,
      rh_in: 85.0,
      t_out: 22.5,
      rh_out: 60.0,
      rad: 560.0,
      wind_speed: 3.0,
      is_raining: false,
      t_target: 24.0,
      vpd_target: 1.0,
      t_leaf: 23.5,
      ppfd: 980,
      dynamic_lsp: 1150.0,
      is_night: false,
      latent_excess: true,
      hvac_cooling_active: false,
      altitude_m: 36.0,
      prev_vent_pct: 2.0,
      max_vent_step_pct: 10.0,
      leeward_wind: false,
      rad_spike: false,
      co2_in: 620,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
  {
    id: 'storm_safety_interlock',
    name: '강우·강풍 비상 안전 인터락 (RW)',
    subtitle: '강우 R 천창 즉시 0% 전폐 + 강풍 W 텐션 유지 + 히트펌프 제습 전환',
    stageId: 'S8',
    periodId: 'P4',
    input: {
      t_in: 28.0,
      rh_in: 78.0,
      t_out: 24.0,
      rh_out: 88.0,
      rad: 320.0,
      wind_speed: 17.5,
      is_raining: true,
      rainfall_mm: 4.5,
      t_target: 24.0,
      vpd_target: 1.0,
      t_leaf: 27.0,
      ppfd: 580,
      dynamic_lsp: 1150.0,
      is_night: false,
      latent_excess: false,
      hvac_cooling_active: false,
      altitude_m: 36.0,
      prev_vent_pct: 25.0,
      max_vent_step_pct: 10.0,
      leeward_wind: true,
      rad_spike: false,
      co2_in: 420,
      p_band_h: 10.0,
      vent_max_angle: 40.0,
      allow_mechanical_cooling: false,
    },
  },
];

// ============================================================================
// 1. 습공기 물성 및 엔탈피 핵심 연산 함수 (고도 보정 포함)
// ============================================================================

/** 고도 보정 국소 대기압 (hPa): P_local = 1013.25 * (1 - 0.0065 * altitude_m / 288.15)^5.255 */
export function calcLocalPressureHpa(altitudeM: number): number {
  return 1013.25 * Math.pow(1.0 - (0.0065 * altitudeM) / 288.15, 5.255);
}

/** Tetens/Magnus 기반 포화수증기압 (hPa): e_s = 6.1078 * exp((17.27 * t) / (t + 237.3)) */
export function calcSvpHpa(tempC: number): number {
  return 6.1078 * Math.exp((17.27 * tempC) / (tempC + 237.3));
}

/** 실제 수증기압(hPa) 기반 이슬점 온도 (°C) */
export function calcDewPointC(vpHpa: number): number {
  const safeVp = Math.max(vpHpa, 1e-6);
  const gamma = Math.log(safeVp / 6.1078);
  return (237.3 * gamma) / (17.27 - gamma);
}

/** 절대습도비 x (kg/kgDA), VPD (kPa), 이슬점 (°C), 실제 수증기압 e (hPa) 산출 */
export function calcHumidityRatio(
  rhPct: number,
  tempC: number,
  pLocalHpa: number
): { x: number; vpd_kpa: number; t_dew: number; e_hpa: number; es_hpa: number } {
  const rhClamped = Math.max(1.0, Math.min(100.0, rhPct));
  const esHpa = calcSvpHpa(tempC);
  const eHpa = esHpa * (rhClamped / 100.0);
  const x = 0.622 * (eHpa / Math.max(pLocalHpa - eHpa, 1.0));
  const vpdKpa = Math.max(0.0, (esHpa - eHpa) / 10.0);
  const tDew = calcDewPointC(eHpa);
  return { x, vpd_kpa: vpdKpa, t_dew: tDew, e_hpa: eHpa, es_hpa: esHpa };
}

/** 습공기 엔탈피 h = 1.006*t + x*(2501 + 1.84*t) (kJ/kgDA) 및 현열/잠열 성분 반환 */
export function calcEnthalpyKjKg(
  tempC: number,
  xKgKgda: number
): { total: number; sensible: number; latent: number } {
  const sensible = 1.006 * tempC;
  const latent = xKgKgda * (2501.0 + 1.84 * tempC);
  return { total: sensible + latent, sensible, latent };
}

/** 목표 온도와 목표 VPD로부터 목표 상대습도(%) 역산 */
export function solveRhFromVpdKpa(tempC: number, vpdTargetKpa: number): number {
  const svpKpa = calcSvpHpa(tempC) / 10.0;
  if (svpKpa <= 1e-6) return 80.0;
  const rh = (1.0 - vpdTargetKpa / svpKpa) * 100.0;
  return Math.max(20.0, Math.min(98.0, rh));
}

/** 목표 온도와 목표 상대습도(%)로부터 목표 VPD(kPa) 산출 */
export function solveVpdFromTempRhKpa(tempC: number, rhTargetPct: number): number {
  const svpKpa = calcSvpHpa(tempC) / 10.0;
  const rhClamped = Math.max(20.0, Math.min(98.0, rhTargetPct));
  const vpd = svpKpa * (1.0 - rhClamped / 100.0);
  return Math.max(0.2, Math.min(2.5, Math.round(vpd * 100) / 100));
}

export const PERIOD_PPFD_DAYLIGHT_SHAPE: Record<string, number> = {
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

/** 9S 생육 단계 및 9P 일주기 구간 기준 기본 목표 PPFD (μmol/m²/s) 산출 */
export function calcDefaultPpfdTarget(stageId: string, periodId: string): number {
  const period = PERIODS_9P.find((p) => p.id === periodId) ?? PERIODS_9P[4];
  if (period.is_night) return 0;
  const stageFactor = STAGE_LSP_FACTORS[stageId] ?? 1.0;
  const shape = PERIOD_PPFD_DAYLIGHT_SHAPE[period.id] ?? 0.7;
  const raw = period.dynamic_lsp * shape * stageFactor;
  return Math.round(Math.max(0, Math.min(1800, raw)) / 10) * 10;
}

/** 천창 개도율 변화율 제한(Rate Limit) 적용 */
export function applyRateLimit(targetPct: number, prevPct: number, maxStep: number): number {
  const delta = targetPct - prevPct;
  if (Math.abs(delta) <= maxStep) {
    return Math.round(targetPct * 10) / 10;
  }
  const sign = delta >= 0 ? 1 : -1;
  return Math.round((prevPct + sign * maxStep) * 10) / 10;
}

function roundTo(val: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

/**
 * 작물 수분 스트레스 지수 CWSI (0.000 ~ 1.000)
 * - Idso 경험 기반: (t_leaf - t_dry)와 VPD(kPa) 관계로부터 산출
 */
export function calcCwsi(tDryC: number, tLeafC: number, vpdKpa: number): number {
  const dt = tLeafC - tDryC;
  const dtLower = -0.35 - 1.15 * Math.min(2.5, Math.max(0.0, vpdKpa));
  const dtUpper = 1.5;
  const raw = (dt - dtLower) / Math.max(0.5, dtUpper - dtLower);
  return roundTo(Math.max(0.0, Math.min(1.0, raw)), 3);
}

// ============================================================================
// 2. 보고서 Layer 1 (AC-01~AC-14) / Layer 2 (P1~P4) / Layer 3 (N,R,W,L,S)
//    및 v4.8.1 통합 마스터 변수코드 딕셔너리(ReportDataDictionary)
// ============================================================================

export const MASTER_SCHEMA_VERSION = '4.8.1' as const;

export interface ReportDataDictionary {
  schema_version: typeof MASTER_SCHEMA_VERSION;
  zone_id: string;
  week_no: number;
  timestamp: string;
  date: string;
  enthalpy_in: number;
  enthalpy_out: number;
  enthalpy_target: number;
  /** 보고서 기준 엔탈피 편차 = h_in - h_target (양수: 배출 필요, 음수: 가온/가습 필요; delta_h = h_target - h_in과 부호 반대) */
  enthalpy_diff: number;
  humidity_abs_in: number;
  humidity_abs_out: number;
  humidity_abs_target: number;
  vpd_mean: number;
  vpd_max: number;
  vpd_out: number;
  t_mean: number;
  t_dry: number;
  t_leaf: number;
  cwsi: number;
  dli_daily: number;
  rh_mean: number;
  co2_in: number;
  solar_rad_out: number;
  layer1_code: string;
  layer2_code: 'P1' | 'P2' | 'P3' | 'P4';
  layer3_code: string;
  screen1_pos: number;
  screen2_pos: number;
  vent_base_pct: number;
  vent_target_pct: number;
  vent_target_angle: number;
  vent_leeward_pos: number;
  vent_windward_pos: number;
  p_band_h: number;
  vent_max_angle: number;
  pai_score: number;
  pai_temp_fit: number;
  pai_rh_fit: number;
  pai_vpd_fit: number;
  pvi_score: number;
  high_temp_hours_10d: number;
  dew_point: number;
  dew_margin: number;
  condensation_risk: boolean;
  tr_index: number;
  cum_pn_8w: number;
  pressure_local: number;
  vapor_pressure_kpa: number;
  ach: number;
  actuator_priority: number;
}

export interface SimulateStepContext {
  zoneId?: string;
  weekNo?: number;
  timestamp?: string;
  stageId?: string;
  periodId?: string;
  tMeanC?: number;
  vpdMaxKpa?: number;
  pviScore?: number;
  highTempHours10d?: number;
  hvacManualForced?: boolean;
}

export type LightTargetStatus =
  | 'OPTIMAL'
  | 'DEFICIT'
  | 'OVER_TARGET'
  | 'OVER_LSP'
  | 'NIGHT_STANDBY'
  | 'NIGHT_SUPPLEMENTAL';

export type CoolingStageStatus =
  | 'IDLE'
  | 'FREE_COOLING'
  | 'DEHUM_ONLY'
  | 'STAGE1_FOG_PRIORITY'
  | 'STAGE1_HYSTERESIS_HOLD'
  | 'STAGE2_HEATPUMP_AND_FOG';

export interface ReportMappingResult {
  layer1_code: string;
  layer1_label: string;
  layer2_code: 'P1' | 'P2' | 'P3' | 'P4';
  layer2_label: string;
  layer3_code: string;
  layer3_label: string;
  actuator_priority: number;
  actuator_priority_label: string;
  vent_base_pct: number;
  vent_target_angle: number;
  vent_leeward_pos: number;
  vent_windward_pos: number;
  ach: number;
  fog_active: boolean;
  fog_rh_limit: number;
  fog_status_reason: string;
  delta_t: number;
  delta_t_fog: number;
  cooling_hysteresis_c: number;
  cooling_stage: CoolingStageStatus;
  cooling_stage_label: string;
  cooling_stage_reason: string;
  circulation_fan_on: boolean;
  circulation_fan_mode: string;
  circulation_fan_reason: string;
  interlock_control_note: string | null;
  screen_arbitration_note: string | null;
  wind_thresholds: ResolvedWindThresholds;
  wind_caution_cap_pct: number | null;
  ppfd_breakdown: PpfdBreakdown;
  effective_ppfd: number;
  ppfd_target: number;
  ppfd_delta: number;
  ppfd_target_ratio_pct: number;
  light_target_status: LightTargetStatus;
  light_judgment_label: string;
  advisory_message: string;
}

export interface ActuatorStatusSummary {
  vent_open_pct: number;
  screen1_pct: number;
  screen2_pct: number;
  fog_pulse: boolean;
  boiler_heating: boolean;
  cooling_dehumidify: boolean;
  cooling_dehumidify_mode: string;
  advisory_message: string;
}

export interface SimulationOutput {
  layer1: {
    p_local_hpa: number;
    h_in: number;
    h_in_sensible: number;
    h_in_latent: number;
    h_out: number;
    h_out_sensible: number;
    h_out_latent: number;
    h_target: number;
    h_target_sensible: number;
    h_target_latent: number;
    /** Python 기준: Δh = h_target - h_in (양수면 에너지 투입 필요, 음수면 배출 필요) */
    delta_h: number;
    /** 보고서 표기 기준: env_enthalpy_diff = h_in - h_target */
    enthalpy_diff_report: number;
    delta_qs: number;
    delta_ql: number;
    sensible_share_pct: number;
    latent_share_pct: number;
    x_in: number;
    x_out: number;
    x_target: number;
    rh_target: number;
    vpd_in_kpa: number;
    vpd_out_kpa: number;
    t_dew_in_c: number;
    t_leaf_c: number;
    dew_margin_c: number;
    e_in_hpa: number;
    e_in_kpa: number;
    can_cool_by_temp: boolean;
    can_dehumidify: boolean;
    enthalpy_favorable: boolean;
    condensation_risk: boolean;
    high_wind: boolean;
    wind_caution: boolean;
    severe_weather: boolean;
  };
  layer2: {
    mode: string;
    mode_code: 'Mode A' | 'Mode B' | 'Mode C' | 'Mode D';
    safety_overrides: string[];
    vent_interlock_active: boolean;
    heat_pump_on: boolean;
    heat_pump_mode: 'OFF' | 'COOLING_DEHUMIDIFY' | 'DEHUMIDIFY' | 'HEATING' | 'HEATING_DEHUMIDIFY';
    boiler_on: boolean;
    mode_reason: string;
  };
  layer3: {
    screen1_pct: number;
    screen2_pct: number;
    roof_vent_pct: number;
    vent_safety_cap_pct: number;
    sensible_req_pct: number;
    latent_req_pct: number;
    raw_vent_pct: number;
    clamped_vent_pct: number;
    rate_limited: boolean;
    screen1_reason: string;
    screen2_reason: string;
  };
  actuators: ActuatorStatusSummary;
  report: ReportMappingResult;
  data_dictionary: ReportDataDictionary;
}

function resolveReportLayer1(
  inp: EnvInput,
  hIn: number,
  hOut: number,
  hTarget: number,
  xIn: number,
  xTarget: number,
  enthalpyFavorable: boolean,
  canDehumidify: boolean,
  condensationRisk: boolean,
  severeWeather: boolean,
  vpdIn: number
): { code: string; label: string } {
  const highTemp = inp.t_in > inp.t_target + 0.5;
  const lowTemp = inp.t_in < inp.t_target - 0.5;
  const highHum = xIn > xTarget * 1.03 || inp.latent_excess;
  const lowHum = xIn < xTarget * 0.95 || vpdIn > Math.max(1.2, inp.vpd_target + 0.15);

  // 1) 저온·다습 분기 (AC-10, AC-14, AC-09) — AC-14가 도달 가능하도록 왜곡 조건을 AC-09보다 선행 분기
  if (lowTemp && highHum && severeWeather) {
    return { code: 'AC-10', label: '저온·다습 혹한악천후 (폭설/비)' };
  }
  if (lowTemp && highHum && !condensationRisk && Math.abs(hIn - hTarget) <= 4.0) {
    return { code: 'AC-14', label: '저온·과습 왜곡 (등엔탈피 배습)' };
  }
  if (condensationRisk || (lowTemp && highHum)) {
    return { code: 'AC-09', label: '저온·다습 (결로 방어 H&V)' };
  }

  // 2) 저온·건조 분기 (AC-07, AC-08)
  if (lowTemp && lowHum) {
    if (!severeWeather && inp.t_out > inp.t_in && hOut > hIn) {
      return { code: 'AC-07', label: '저온·건조 (자연 승온 환기)' };
    }
    return { code: 'AC-08', label: '저온·건조 혹한 (보온 난방)' };
  }

  // 3) 고온·고습 분기 (AC-01, AC-02)
  if (highTemp && highHum) {
    return !severeWeather && enthalpyFavorable && canDehumidify
      ? { code: 'AC-01', label: '고온·고습 (자연환기 가능)' }
      : { code: 'AC-02', label: '고온·고습 피크 (기계냉방)' };
  }

  // 4) 고온·건조 분기 (AC-04, AC-13, AC-03) — 외기 악성(h_out >= h_in) 또는 악천후 시 AC-04 우선
  if (highTemp && lowHum) {
    if (!enthalpyFavorable || severeWeather) {
      return { code: 'AC-04', label: '고온·건조 악성 (밀폐 복합)' };
    }
    if (Math.abs(hIn - hTarget) <= 4.0 && vpdIn > inp.vpd_target + 0.25) {
      return { code: 'AC-13', label: '고온·건조 왜곡 (등엔탈피 치환)' };
    }
    return { code: 'AC-03', label: '고온·건조 (등엔탈피 포그)' };
  }

  // 5) 적온·과습 / 적온·건조 (AC-05, AC-06, AC-11)
  if (!highTemp && !lowTemp && highHum) {
    return canDehumidify && !inp.is_raining
      ? { code: 'AC-05', label: '적온·과습 (자연 패시브 배습)' }
      : { code: 'AC-06', label: '적온·과습 침투 (밀폐 제습)' };
  }
  if (!highTemp && !lowTemp && lowHum) {
    return { code: 'AC-11', label: '적온·건조 (순수 포그 가습)' };
  }

  // 6) 단순 저온·단순 고온 보완 및 이상 균형(AC-12)
  if (lowTemp) {
    return { code: 'AC-08', label: '저온·건조 혹한 (보온 난방)' };
  }
  if (highTemp) {
    return !severeWeather && enthalpyFavorable
      ? { code: 'AC-01', label: '고온·고습 (자연환기 가능)' }
      : { code: 'AC-02', label: '고온·고습 피크 (기계냉방)' };
  }

  return { code: 'AC-12', label: '완전 이상 균형 (대기 Standby)' };
}

function resolveReportLayer2(screen1Pct: number, screen2Pct: number): { code: 'P1' | 'P2' | 'P3' | 'P4'; label: string } {
  const s1On = screen1Pct > 0;
  const s2On = screen2Pct > 0;
  if (s1On && s2On) return { code: 'P4', label: 'P4 [S1 / S2] 태양광 차단 및 이중 보온' };
  if (s1On && !s2On) return { code: 'P3', label: 'P3 [S1 / 0] 태양광 50% 차단 · 상부 배습' };
  if (!s1On && s2On) return { code: 'P2', label: 'P2 [0 / S2] 산광 분산 및 보온·투습' };
  return { code: 'P1', label: 'P1 [0 / 0] 자연광 투과 상태' };
}

function resolveReportLayer3(inp: EnvInput): { code: string; label: string } {
  const wt = resolveWindThresholds(inp);
  const r = inp.is_raining;
  const w = inp.wind_speed >= wt.windInterlockThresholdMs;
  const w1 = !w && inp.wind_speed >= wt.windCautionThresholdMs;
  const l = inp.leeward_wind || (!w && inp.wind_speed >= wt.leewardThresholdMs);
  const s = inp.rad_spike || (inp.rad > 900 && !inp.rad_spike_released);

  if (!r && !w && !w1 && !l && !s) return { code: 'N', label: 'N (Normal) 정상 기상' };
  let code = '';
  if (r) code += 'R';
  if (w) code += 'W';
  else if (w1) code += 'W1';
  if (l && !w && !w1) code += 'L';
  if (s) code += 'S';
  if (!code) code = 'N';

  if (r) return { code, label: `${code} (R 최우선: 강우 천창 0% 긴급 전폐)` };
  if (w) {
    return {
      code,
      label: `${code} (W 강풍 인터락: ≥${wt.windInterlockThresholdMs.toFixed(1)} m/s 천창 0% 긴급 전폐)`,
    };
  }
  if (w1) {
    return {
      code,
      label: `${code} (강풍 1단계 주의: ≥${wt.windCautionThresholdMs.toFixed(1)} m/s 개도 ≤${wt.windCautionVentCapPct}% · 풍하측 우선)`,
    };
  }
  if (l && s) return { code: 'S/L', label: 'S/L (맞바람 풍하측 배기 + 차광 동시)' };
  if (l) return { code: 'L', label: `L (Leeward ≥${wt.leewardThresholdMs.toFixed(1)} m/s: 풍상측 제한·풍하측 배기)` };
  return { code: 'S', label: 'S (Spike: 일사 급증 피드포워드 차광)' };
}

export interface CirculationFanDecision {
  on: boolean;
  modeLabel: string;
  reason: string;
}

/**
 * 순환팬(교반기) ON/OFF 및 1줄 판정 사유 산출
 * - 정지(OFF) 우선조건: 환기창 대개방·강제 배기(기류 충돌/에너지 낭비 방지), 고온·건조(과도한 증산 위조·팁번 방지)
 * - 작동(ON) 조건: 고습·결로 우려, 난방·제습 설비 연동, 밀폐·보온 시간대, 광합성·CO2 시비 시간대
 */
export function resolveCirculationFanState(params: {
  inp: EnvInput;
  vpdKpa: number;
  finalVentPct: number;
  modeCode: 'Mode A' | 'Mode B' | 'Mode C' | 'Mode D';
  heatPumpOn: boolean;
  boilerOn: boolean;
  condensationRisk: boolean;
  nightOverHumid: boolean;
  effectivePpfd?: number;
}): CirculationFanDecision {
  const {
    inp,
    vpdKpa,
    finalVentPct,
    modeCode,
    heatPumpOn,
    boilerOn,
    condensationRisk,
    nightOverHumid,
    effectivePpfd,
  } = params;

  const highTempDryStress =
    inp.t_in >= 24.0 &&
    !boilerOn &&
    (vpdKpa > Math.max(1.5, inp.vpd_target + 0.35) ||
      (vpdKpa > 1.35 && inp.t_in >= 28.0 && !condensationRisk));

  const wideVentActive = finalVentPct >= 35.0;
  const forcedExhaustCollision =
    heatPumpOn && !boilerOn && !condensationRisk && inp.rh_in < 75.0 && finalVentPct >= 15.0;

  // 1) OFF 우선조건: 고온·건조 조건(위조·팁번 예방)
  if (highTempDryStress) {
    return {
      on: false,
      modeLabel: 'OFF (건조 스트레스 보호)',
      reason: `고온·건조(VPD ${vpdKpa.toFixed(2)} kPa) → 과도한 증산(위조·팁번) 방지를 위해 정지`,
    };
  }

  // 2) OFF 우선조건: 환기창 대개방 또는 강제 배기 충돌 구간
  if (wideVentActive) {
    return {
      on: false,
      modeLabel: 'OFF (대환기 연동 정지)',
      reason: `환기창 대개방(${finalVentPct.toFixed(1)}% ≥ 35%) → 자연환기 기류 충돌 및 에너지 낭비 방지 정지`,
    };
  }

  if (forcedExhaustCollision) {
    return {
      on: false,
      modeLabel: 'OFF (배기 충돌 방지)',
      reason: `기계 배기·환기 병행(${finalVentPct.toFixed(1)}%) → 기류 충돌 및 전력 낭비 방지 정지`,
    };
  }

  // 3) ON 조건: 난방 + 고습·결로 복합 연동 (난방 온열 분포 + 결로 예방 동시 강조)
  if (boilerOn && (condensationRisk || nightOverHumid || inp.rh_in >= 82.0 || inp.latent_excess)) {
    return {
      on: true,
      modeLabel: 'ON (난방·결로 순환)',
      reason: `온수 난방·결로 방어 연동(RH ${inp.rh_in.toFixed(0)}%) → 온열 균일 분포 및 엽면 결로 예방 가동`,
    };
  }

  // 4) ON 조건: 고습·결로 우려
  if (condensationRisk || nightOverHumid || inp.rh_in >= 82.0 || inp.latent_excess) {
    const humCause = condensationRisk
      ? `결로 위험(RH ${inp.rh_in.toFixed(0)}%)`
      : `고습 상태(RH ${inp.rh_in.toFixed(0)}%)`;
    return {
      on: true,
      modeLabel: 'ON (결로·정체 완화)',
      reason: `${humCause} → 공기 정체 해소 및 엽면 결로 예방을 위해 교반 가동`,
    };
  }

  // 5) ON 조건: 난방·제습 설비 연동
  const wtForFan = resolveWindThresholds(inp);
  if (
    boilerOn ||
    modeCode === 'Mode C' ||
    (heatPumpOn &&
      (inp.rh_in >= 75.0 ||
        finalVentPct < 15.0 ||
        inp.is_raining ||
        inp.wind_speed >= wtForFan.windInterlockThresholdMs))
  ) {
    const equipLabel = boilerOn
      ? heatPumpOn
        ? '온수 난방·히트펌프 연동'
        : '온수 난방 가동'
      : modeCode === 'Mode C'
        ? '제습 난방(Mode C)'
        : '히트펌프 공조 연동';
    return {
      on: true,
      modeLabel: boilerOn ? 'ON (난방·균일 순환)' : 'ON (공조·교반)',
      reason: `${equipLabel} → 실내 온·습도 편차 완화 및 기류 순환 가동`,
    };
  }

  // 5) ON 조건: 밀폐·보온 시간대 (야간, 동절기 주간, 환기창 폐쇄/미세개방)
  const isWinterDayEnclosed = !inp.is_night && inp.t_out < 12.0 && finalVentPct < 15.0;
  if (inp.is_night || isWinterDayEnclosed || finalVentPct < 15.0) {
    const periodLabel = inp.is_night
      ? '야간 밀폐·보온'
      : isWinterDayEnclosed
        ? `동절기 저온 보온(외기 ${inp.t_out.toFixed(1)}°C)`
        : `천창 밀폐·미세개방(${finalVentPct.toFixed(1)}%)`;
    return {
      on: true,
      modeLabel: 'ON (보온·균일 교반)',
      reason: `${periodLabel} 시간대 → 온실 내 상하·수평 온습도 편차 완화 가동`,
    };
  }

  // 6) ON 조건: 광합성·CO2 시비 시간대 (주간 또는 보광등 가동 중 중·소 환기 시 엽면 경계층 완화)
  const co2Val = inp.co2_in > 0 ? inp.co2_in : 400;
  const ppfdActive = (effectivePpfd ?? inp.ppfd ?? 0) >= 100.0;
  if ((!inp.is_night || (Boolean(inp.supplemental_light_on) && ppfdActive)) && finalVentPct < 35.0 && (inp.rad > 100.0 || ppfdActive || co2Val >= 450)) {
    return {
      on: true,
      modeLabel: 'ON (경계층 완화)',
      reason: `광합성·CO₂ 시비(일사 ${inp.rad.toFixed(0)}W/m² · ${Math.round(co2Val)}ppm) → 엽면 경계층 완화 가동`,
    };
  }

  return {
    on: false,
    modeLabel: 'OFF (대기)',
    reason: `적정 환기·온습도 균형(${finalVentPct.toFixed(1)}%) → 불필요 전력 절감 대기`,
  };
}

// ============================================================================
// 3. 통합 1스텝 시뮬레이션 실행 함수 (simulateStep)
// ============================================================================

export function simulateStep(
  inp: EnvInput,
  context?: SimulateStepContext
): SimulationOutput {
  // [1단계] 고도 보정 국소 대기압 (약 36m -> ~1008.93 hPa)
  const pLocal = calcLocalPressureHpa(inp.altitude_m);

  // Layer 1: 습공기 물성 및 현열·잠열 에너지 진단
  const inProps = calcHumidityRatio(inp.rh_in, inp.t_in, pLocal);
  const outProps = calcHumidityRatio(inp.rh_out, inp.t_out, pLocal);
  const rhTarget =
    inp.rh_target !== undefined && Number.isFinite(inp.rh_target)
      ? Math.max(20.0, Math.min(98.0, inp.rh_target))
      : solveRhFromVpdKpa(inp.t_target, inp.vpd_target);
  const targetProps = calcHumidityRatio(rhTarget, inp.t_target, pLocal);

  const hIn = calcEnthalpyKjKg(inp.t_in, inProps.x);
  const hOut = calcEnthalpyKjKg(inp.t_out, outProps.x);
  const hTarget = calcEnthalpyKjKg(inp.t_target, targetProps.x);

  // Python 기준: Δh = h_target - h_in (양수: 가열/가습 투입 필요, 음수: 냉각/제습 배출 필요)
  // 보고서 Data Dictionary(env_enthalpy_diff): h_in - h_target (부호 반대임을 명확히 구분)
  const deltaH = hTarget.total - hIn.total;
  const enthalpyDiffReport = hIn.total - hTarget.total;
  const deltaQs = hTarget.sensible - hIn.sensible;
  const deltaQl = hTarget.latent - hIn.latent;

  const totalAbs = Math.abs(deltaQs) + Math.abs(deltaQl);
  const sensibleSharePct = totalAbs > 1e-6 ? roundTo((Math.abs(deltaQs) / totalAbs) * 100.0, 1) : 50.0;
  const latentSharePct = roundTo(100.0 - sensibleSharePct, 1);

  // 환기 제습 허용 조건 및 자연환기 가용성
  const canCoolByTemp = inp.t_out < inp.t_in;
  const canDehumidify = outProps.x < inProps.x;
  const enthalpyFavorable = hOut.total < hIn.total;

  // 결로 위험(t_leaf - t_dew < 1.5°C) 및 피복재 기준 3단계 풍속(맞바람 L / 강풍 1단계 주의 / 강풍 인터락 W 0%)
  const wt = resolveWindThresholds(inp);
  const tLeaf = inp.t_leaf !== null ? inp.t_leaf : inp.t_in - 1.0;
  const dewMarginC = tLeaf - inProps.t_dew;
  const condensationRisk = dewMarginC < 1.5;
  const windInterlock = inp.wind_speed >= wt.windInterlockThresholdMs;
  const windCaution = !windInterlock && inp.wind_speed >= wt.windCautionThresholdMs;
  const highWind = windInterlock;
  const severeWeather = inp.is_raining || windInterlock;

  // 보고서 Layer 1 상태 코드(AC-01~AC-14) 선행 진단 (Layer 2 스크린 중재 및 포그 판정에 활용)
  const rLayer1 = resolveReportLayer1(
    inp,
    hIn.total,
    hOut.total,
    hTarget.total,
    inProps.x,
    targetProps.x,
    enthalpyFavorable,
    canDehumidify,
    condensationRisk,
    severeWeather,
    inProps.vpd_kpa
  );

  // Layer 2: 최우선 안전 인터락 및 공조 모드(A~D) 분기
  const safetyOverrides: string[] = [];
  if (inp.is_raining) {
    safetyOverrides.push('RAIN_EMERGENCY_CLOSE_0PCT');
  }
  if (windInterlock) {
    safetyOverrides.push('HIGH_WIND_EMERGENCY_CLOSE_0PCT');
  } else if (windCaution) {
    safetyOverrides.push(`WIND_CAUTION_CAP_${wt.windCautionVentCapPct}PCT`);
  }
  if (condensationRisk) {
    safetyOverrides.push('CONDENSATION_RISK_DEHUM_HEAT');
  }

  // 야간 과습(x_in > x_target 또는 latent_excess) 시 Mode D 밀폐 차단 -> Mode C 제습 난방 분기
  // 천창 인터락(강우 R · 강풍 인터락 W)으로 자연환기 개도가 0% 전폐된 경우, 자연환기 전제와 분리된 인터락 전용 능동 제어 경로로 분기한다.
  const ventInterlocked = inp.is_raining || windInterlock;
  const interlockCauseLabel =
    inp.is_raining && windInterlock
      ? `강우 R · 강풍 W(≥${wt.windInterlockThresholdMs.toFixed(1)} m/s) 천창 0% 전폐`
      : inp.is_raining
        ? '강우 R 천창 0% 전폐'
        : `강풍 W(≥${wt.windInterlockThresholdMs.toFixed(1)} m/s · ${wt.shortLabel}) 천창 0% 전폐`;

  const nightOverHumid = inp.is_night && (inProps.x > targetProps.x || inp.latent_excess);
  const deltaTFog = roundTo(
    Math.max(0.5, Math.min(6.0, inp.delta_t_fog ?? DEFAULT_DELTA_T_FOG_C)),
    1
  );
  const coolingHysteresisC = COOLING_RECOVERY_HYSTERESIS_C;
  const deltaT = roundTo(inp.t_in - inp.t_target, 2);
  const coolingReengageDeltaT = roundTo(deltaTFog + coolingHysteresisC, 2);

  const needHeating =
    inp.t_in < inp.t_target - 0.5 ||
    (inp.t_in < inp.t_target && deltaH > 0) ||
    (tLeaf < inp.t_target - 1.5 && deltaH > 0);
  const needTempCooling = !needHeating && deltaT > 0.0;
  const needCoolingOrDehum =
    !needHeating && (deltaT > 0.0 || inProps.x > targetProps.x);

  const stage2CoolingHysteresisHold = Boolean(
    inp.cooling_stage_off_latch && deltaT > deltaTFog && deltaT < coolingReengageDeltaT
  );
  const hvacForcedActive =
    context?.hvacManualForced !== undefined
      ? Boolean(context.hvacManualForced)
      : Boolean(inp.hvac_cooling_active);
  const freeCoolingSufficient =
    needTempCooling &&
    !ventInterlocked &&
    enthalpyFavorable &&
    canDehumidify &&
    inp.t_out <= inp.t_target &&
    !hvacForcedActive;
  const stage2HeatPumpCooling =
    needTempCooling &&
    !freeCoolingSufficient &&
    deltaT > deltaTFog &&
    !stage2CoolingHysteresisHold;

  const mechCoolAllowed = Boolean(hvacForcedActive || inp.allow_mechanical_cooling);

  // 고압 포그(fog_active): 야간·결로·강우·난방/저온(ΔT < 0) 시 무조건 차단 + 저VPD/목표습도 도달·초과/잠열 초과 시 과습 방지 제한
  const fogRhLimit = roundTo(Math.min(78.0, Math.max(74.0, rhTarget + 6.0)), 1);
  const rhTargetRounded = roundTo(rhTarget, 1);
  const vpdNow = roundTo(inProps.vpd_kpa, 2);
  const vpdTargetRounded = roundTo(inp.vpd_target, 2);
  const rhNow = roundTo(inp.rh_in, 1);
  const deltaTStr = `${deltaT >= 0 ? '+' : ''}${deltaT.toFixed(1)}°C`;

  const fogHeatingBlocked = needHeating || deltaT < 0;
  const fogLowVpdBlocked = vpdNow < vpdTargetRounded || vpdNow < 0.85;
  const fogOverHumidBlocked =
    inp.latent_excess || rhNow >= fogRhLimit || rhNow >= rhTargetRounded;
  const fogHumidityBlocked = fogLowVpdBlocked || fogOverHumidBlocked;

  const dryOrHighVpd =
    inProps.vpd_kpa > Math.max(1.2, inp.vpd_target + 0.15) || inProps.x < targetProps.x * 0.95;
  const fogEligibleState =
    rLayer1.code === 'AC-03' ||
    rLayer1.code === 'AC-04' ||
    rLayer1.code === 'AC-11' ||
    rLayer1.code === 'AC-13' ||
    inProps.vpd_kpa > 1.2;
  const fogDemand = (needTempCooling && deltaT > 0.1) || dryOrHighVpd || fogEligibleState;

  const fogActive =
    !inp.is_night &&
    !condensationRisk &&
    !inp.is_raining &&
    !fogHeatingBlocked &&
    !fogHumidityBlocked &&
    fogDemand;

  let fogStatusReason = `포그 가동 요구 없음 (적온·균형 · 현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · ΔT ${deltaTStr})`;
  if (inp.is_night) {
    fogStatusReason = `야간 시간대 → 결로·과습 방지를 위해 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · ΔT ${deltaTStr})`;
  } else if (inp.is_raining) {
    fogStatusReason = `강우(R) 감지 → 과습·결로 방지를 위해 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · ΔT ${deltaTStr})`;
  } else if (condensationRisk) {
    fogStatusReason = `결로 위험(여유 ${roundTo(dewMarginC, 2).toFixed(2)}°C < 1.5°C) → 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · ΔT ${deltaTStr})`;
  } else if (fogHeatingBlocked) {
    fogStatusReason =
      deltaT < 0
        ? `난방·저온 구간(t_in ${inp.t_in.toFixed(1)}°C < 목표 ${inp.t_target.toFixed(1)}°C · ΔT ${deltaTStr}) → 기화냉각 포그 OFF (RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa)`
        : `엽온 난방 구간(엽온 ${tLeaf.toFixed(1)}°C · t_in ${inp.t_in.toFixed(1)}°C · ΔT ${deltaTStr}) → 기화냉각 포그 OFF (RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa)`;
  } else if (inp.latent_excess) {
    fogStatusReason = `잠열 상한 초과(latent_excess) → 과습 방지 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · ΔT ${deltaTStr})`;
  } else if (fogLowVpdBlocked && (rhNow >= rhTargetRounded || rhNow >= fogRhLimit)) {
    fogStatusReason = `저VPD(${vpdNow.toFixed(2)} < ${Math.max(0.85, vpdTargetRounded).toFixed(2)} kPa)·목표 습도 도달(RH ${rhNow.toFixed(1)}% ≥ ${rhTargetRounded.toFixed(1)}%) → 과습 방지 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · ΔT ${deltaTStr})`;
  } else if (vpdNow < vpdTargetRounded) {
    fogStatusReason = `저VPD(현재 ${vpdNow.toFixed(2)} kPa < 목표 ${vpdTargetRounded.toFixed(2)} kPa) → 과습·저증산 방지를 위해 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · ΔT ${deltaTStr})`;
  } else if (vpdNow < 0.85) {
    fogStatusReason = `저VPD(${vpdNow.toFixed(2)} kPa < 0.85 kPa) → 기화 여력 부족으로 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · ΔT ${deltaTStr})`;
  } else if (rhNow >= fogRhLimit) {
    fogStatusReason = `상대습도 상한 초과(RH ${rhNow.toFixed(1)}% ≥ 상한 ${fogRhLimit.toFixed(1)}%) → 과습 방지 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · VPD ${vpdNow.toFixed(2)} kPa · ΔT ${deltaTStr})`;
  } else if (rhNow >= rhTargetRounded) {
    fogStatusReason = `목표 상대습도 도달·초과(RH ${rhNow.toFixed(1)}% ≥ 목표 ${rhTargetRounded.toFixed(1)}%) → 과습 방지 포그 OFF (현재 ${inp.t_in.toFixed(1)}°C · VPD ${vpdNow.toFixed(2)} kPa · ΔT ${deltaTStr})`;
  } else if (fogActive) {
    fogStatusReason = `기화 냉각 가동 (현재 ${inp.t_in.toFixed(1)}°C · ΔT ${deltaTStr} · RH ${rhNow.toFixed(1)}% < 목표 ${rhTargetRounded.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} ≥ ${vpdTargetRounded.toFixed(2)} kPa)`;
  }

  let coolingStage: CoolingStageStatus = 'IDLE';
  let coolingStageLabel = needHeating
    ? '난방·보온 구간'
    : deltaT < 0
      ? '저온 보온 대기'
      : '목표 균형 대기';
  let coolingStageReason = `현재 ${inp.t_in.toFixed(1)}°C (목표 ${inp.t_target.toFixed(1)}°C · ΔT ${deltaTStr} · ΔT_fog ${deltaTFog.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa) · 냉각 비활성`;

  if (freeCoolingSufficient) {
    coolingStage = 'FREE_COOLING';
    coolingStageLabel = '자연환기 Free Cooling (히트펌프 OFF)';
    coolingStageReason = `외기 온도(t_out ${inp.t_out.toFixed(1)}°C ≤ 목표 ${inp.t_target.toFixed(1)}°C) · 엔탈피 유리(h_out < h_in) → 히트펌프 OFF, 천창 대환기 우선 제어 (현재 ${inp.t_in.toFixed(1)}°C · ΔT ${deltaTStr} · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · ΔT_fog ${deltaTFog.toFixed(1)}°C)`;
  } else if (needTempCooling && stage2HeatPumpCooling) {
    coolingStage = 'STAGE2_HEATPUMP_AND_FOG';
    coolingStageLabel = '2단계: 히트펌프 병행 냉각';
    const fogTag = fogActive
      ? `고압 포그 병행 ON (RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa)`
      : fogHumidityBlocked
        ? `고습/저VPD(RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa)로 포그 제한`
        : inp.is_raining
          ? '강우 중 포그 정지'
          : inp.is_night
            ? '야간 포그 정지'
            : '포그 대기';
    coolingStageReason = `ΔT > ΔT_fog로 히트펌프 병행 냉각 중 (현재 ${inp.t_in.toFixed(1)}°C · ΔT ${deltaTStr} > ${deltaTFog.toFixed(1)}°C · ${fogTag})`;
  } else if (needTempCooling && stage2CoolingHysteresisHold) {
    coolingStage = 'STAGE1_HYSTERESIS_HOLD';
    coolingStageLabel = fogActive ? '1단계: 히스테리시스 포그 유지' : '1단계: 히스테리시스 환기 유지';
    coolingStageReason = `ΔT ≤ ΔT_fog 도달로 히트펌프 OFF·${
      fogActive ? '포그 전환 유지' : '환기·스크린 제어 (포그 제한)'
    } (현재 ${inp.t_in.toFixed(1)}°C · ΔT ${deltaTStr} · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa, 복귀 히스테리시스 +${coolingHysteresisC.toFixed(1)}°C 적용 → 재가동 ≥ +${coolingReengageDeltaT.toFixed(1)}°C)`;
  } else if (needTempCooling) {
    coolingStage = 'STAGE1_FOG_PRIORITY';
    coolingStageLabel = fogActive ? '1단계: 포그·환기 전담 냉각' : '1단계: 환기·스크린 전담 냉각';
    coolingStageReason = `ΔT ≤ ΔT_fog 도달로 히트펌프 OFF·${
      fogActive ? '포그' : '환기·스크린'
    } 전환 (현재 ${inp.t_in.toFixed(1)}°C · ΔT ${deltaTStr} ≤ ${deltaTFog.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · 남은 0~${deltaTFog.toFixed(1)}°C ${
      fogActive ? '고압 포그·환기/스크린 제어' : '환기·스크린 제어 (포그 제한)'
    })`;
  } else if (!needHeating && inProps.x > targetProps.x) {
    coolingStage = 'DEHUM_ONLY';
    coolingStageLabel = '잠열 배습 모드';
    coolingStageReason = `온도 편차 ΔT ${deltaTStr} ≤ 0°C · 잠열 배습 제어 (현재 ${inp.t_in.toFixed(1)}°C · RH ${rhNow.toFixed(1)}% · VPD ${vpdNow.toFixed(2)} kPa · ΔT_fog ${deltaTFog.toFixed(1)}°C)`;
  }

  let mode = '';
  let modeCode: 'Mode A' | 'Mode B' | 'Mode C' | 'Mode D' = 'Mode A';
  let heatPumpOn = false;
  let heatPumpMode: 'OFF' | 'COOLING_DEHUMIDIFY' | 'DEHUMIDIFY' | 'HEATING' | 'HEATING_DEHUMIDIFY' = 'OFF';
  let boilerOn = false;
  let modeReason = '';

  if (ventInterlocked) {
    // [천창 인터락 전용 능동 제어 경로] 자연환기 냉각/배습 전제 배제 → 능동 설비(히트펌프·온수난방) 및 스크린 2 연동
    if (
      condensationRisk ||
      (needHeating && (inProps.x > targetProps.x || inp.latent_excess || inp.rh_in >= 80.0)) ||
      nightOverHumid
    ) {
      mode = inp.is_night ? 'Mode C (인터락 야간 제습·난방)' : 'Mode C (인터락 저온·고습 제습 난방)';
      modeCode = 'Mode C';
      boilerOn = true;
      heatPumpOn = true;
      heatPumpMode = needHeating ? 'HEATING_DEHUMIDIFY' : 'DEHUMIDIFY';
      modeReason = `천창 인터락(${interlockCauseLabel}) 자연환기 불가 · 저온/결로·고습 대응 → 온수 난방 + 히트펌프(난방·제습) + 순환팬 가동`;
    } else if (needHeating) {
      mode = inp.is_night ? 'Mode D (인터락 야간 보온·난방)' : 'Mode C (인터락 저온 승온·난방)';
      modeCode = inp.is_night ? 'Mode D' : 'Mode C';
      boilerOn = true;
      heatPumpOn = true;
      heatPumpMode = 'HEATING';
      modeReason = `천창 인터락(${interlockCauseLabel}) 자연환기 분리 · 저온 승온 요구(t_in ${inp.t_in.toFixed(1)}°C < 목표 ${inp.t_target.toFixed(1)}°C, 엽온 ${tLeaf.toFixed(1)}°C, Δh +${roundTo(Math.max(0, deltaH), 1)} kJ/kg) → 온수 난방 + 히트펌프 난방 가동`;
    } else if (needCoolingOrDehum) {
      modeCode = 'Mode B';
      boilerOn = false;
      if (needTempCooling) {
        heatPumpOn = stage2HeatPumpCooling || hvacForcedActive;
        heatPumpMode = heatPumpOn ? 'COOLING_DEHUMIDIFY' : 'OFF';
        mode = heatPumpOn
          ? 'Mode B (인터락 2단계 히트펌프 병행 냉각)'
          : fogActive
            ? 'Mode B (인터락 1단계 포그·스크린 냉각)'
            : 'Mode B (인터락 1단계 차광·스크린 냉각)';
        modeReason = `천창 인터락(${interlockCauseLabel}) · ${coolingStageReason}`;
      } else {
        heatPumpOn = true;
        heatPumpMode = 'DEHUMIDIFY';
        mode = 'Mode B (인터락 능동 응축 제습)';
        modeReason = `천창 인터락(${interlockCauseLabel})으로 자연환기 배기 불가 → 히트펌프(응축 제습) 가동 + 스크린 2 연동`;
      }
    } else {
      mode = inp.is_night ? 'Mode D (인터락 야간 보온 유지)' : 'Mode D (인터락 온도 유지·보온)';
      modeCode = 'Mode D';
      boilerOn = inp.t_in < inp.t_target - 0.3;
      heatPumpOn = false;
      heatPumpMode = 'OFF';
      modeReason = `천창 인터락(${interlockCauseLabel}) · 실내 목표 균형 구간(${inp.t_in.toFixed(1)}°C / ${inp.rh_in.toFixed(0)}%) → 스크린 2 연동 보온·온도 유지`;
    }
  } else if (
    condensationRisk ||
    (inp.t_in < inp.t_target && (inProps.x > targetProps.x || inp.latent_excess)) ||
    nightOverHumid
  ) {
    mode = 'Mode C (저온·고습 제습 난방)';
    modeCode = 'Mode C';
    heatPumpOn = !canDehumidify;
    heatPumpMode = heatPumpOn ? 'DEHUMIDIFY' : 'OFF';
    boilerOn = true;
    modeReason = condensationRisk
      ? `결로 위험(여유 ${roundTo(dewMarginC, 2)}°C < 1.5°C) → 온수 난방 가온 + ${canDehumidify ? '외기 건조 미세 배습(5%)' : '기계(히트펌프) 제습'}`
      : nightOverHumid
        ? `야간 과습(x_in > x_target 또는 잠열 초과) → Mode D 밀폐 차단, Mode C 전환(${canDehumidify ? '미세 배습' : '히트펌프 제습'} + 보온 난방)`
        : `저온(t_in < t_target)·과습 → 온수 난방 + ${canDehumidify ? '천창 미세 개방(5%)' : '히트펌프 제습'}`;
  } else if (needHeating && inp.is_night) {
    mode = 'Mode D (야간 보온·난방 가온)';
    modeCode = 'Mode D';
    heatPumpOn = false;
    heatPumpMode = 'OFF';
    boilerOn = true;
    modeReason = `야간 저온 난방 요구(t_in ${inp.t_in.toFixed(1)}°C < 목표 ${inp.t_target.toFixed(1)}°C, 엽온 ${tLeaf.toFixed(1)}°C) → 천창 0% 밀폐 + 온수 난방 가온`;
  } else if (needHeating) {
    mode = 'Mode C (저온 보온·난방 가온)';
    modeCode = 'Mode C';
    heatPumpOn = false;
    heatPumpMode = 'OFF';
    boilerOn = true;
    modeReason = `저온·열 부족(t_in ${inp.t_in.toFixed(1)}°C < 목표 ${inp.t_target.toFixed(1)}°C, 엽온 ${tLeaf.toFixed(1)}°C, Δh +${roundTo(Math.max(0, deltaH), 1)} kJ/kg) → 온수 난방 + 순환팬 가동`;
  } else if (inp.is_night) {
    mode = 'Mode D (야간 보온·에너지 보존)';
    modeCode = 'Mode D';
    heatPumpOn = false;
    heatPumpMode = 'OFF';
    boilerOn = inp.t_in < inp.t_target - 1.0;
    modeReason = `야간 보온 시간대(과습 없음) → 천창 0% 밀폐·스크린 2 전개${boilerOn ? ' + 야간 온도 하한 보일러 가온' : ''}`;
  } else if (enthalpyFavorable && canDehumidify && needCoolingOrDehum) {
    if (needTempCooling && (stage2HeatPumpCooling || hvacForcedActive)) {
      mode = 'Mode B (2단계 히트펌프 병행 냉각)';
      modeCode = 'Mode B';
      heatPumpOn = true;
      heatPumpMode = 'COOLING_DEHUMIDIFY';
      boilerOn = false;
      modeReason = `${coolingStageReason} · 외기 유리(h_out < h_in) 조건이나 초과 편차 해소를 위해 히트펌프 병행 가동`;
    } else {
      mode = needTempCooling
        ? fogActive
          ? 'Mode A (1단계 자연환기·포그 냉각)'
          : 'Mode A (1단계 자연환기 냉각)'
        : 'Mode A (자연환기 냉각·제습)';
      modeCode = 'Mode A';
      heatPumpOn = false;
      heatPumpMode = 'OFF';
      boilerOn = false;
      modeReason = needTempCooling
        ? `안전 기상(!R/!W) · h_out(${roundTo(hOut.total, 1)}) < h_in(${roundTo(hIn.total, 1)}) · ${coolingStageReason}`
        : `안전 기상(!R/!W) · h_out(${roundTo(hOut.total, 1)}) < h_in(${roundTo(hIn.total, 1)}) · x_out < x_in 충족 → 히트펌프 OFF, 천창 자연환기`;
    }
  } else if (needCoolingOrDehum) {
    modeCode = 'Mode B';
    boilerOn = false;
    if (needTempCooling) {
      heatPumpOn = stage2HeatPumpCooling || hvacForcedActive;
      heatPumpMode = heatPumpOn ? 'COOLING_DEHUMIDIFY' : 'OFF';
      mode = heatPumpOn
        ? 'Mode B (고온다습/2단계 히트펌프 병행 냉각)'
        : fogActive
          ? 'Mode B (1단계 포그·차광 냉각)'
          : 'Mode B (1단계 차광·자연환기 냉각)';
      modeReason = `외기 불리(${!enthalpyFavorable ? 'h_out ≥ h_in' : 'x_out ≥ x_in'}) · ${coolingStageReason}`;
    } else {
      heatPumpOn = mechCoolAllowed;
      heatPumpMode = heatPumpOn ? 'DEHUMIDIFY' : 'OFF';
      mode = 'Mode B (고온다습/Muggy 공조 냉방·응축 제습)';
      modeReason = !enthalpyFavorable || !canDehumidify
        ? `외기 불리(${!enthalpyFavorable ? 'h_out ≥ h_in' : 'x_out ≥ x_in'}) → 천창 0~5% 최소 유지 + ${heatPumpOn ? '기계 냉방·응축 제습' : '자연환기·차광 우선(칠러 보류)'}`
        : '고온·과습 대응 대기/최소 환기 유지';
    }
  } else {
    mode = 'Mode D (목표 균형 · 보온 대기)';
    modeCode = 'Mode D';
    heatPumpOn = false;
    heatPumpMode = 'OFF';
    boilerOn = false;
    modeReason = '실내 온습도 목표 균형 구간 → 난방·냉방 대기(Standby)';
  }

  // Layer 3: 스크린 1·2 기본 산출 + 강풍 텐션 보호 + 천창 인터락 연동 + Layer 2 금지 조합 강제 치환
  const ppfdTarget =
    inp.ppfd_target !== undefined && Number.isFinite(inp.ppfd_target)
      ? Math.round(Math.max(0, Math.min(1800, inp.ppfd_target)))
      : context?.stageId && context?.periodId
        ? calcDefaultPpfdTarget(context.stageId, context.periodId)
        : inp.is_night
          ? 0
          : Math.round(Math.max(0, Math.min(1800, inp.dynamic_lsp)) / 10) * 10;

  const preScreenPpfdBreakdown = calcNaturalAndTotalPpfd(inp, 0, 0);
  const effectiveInputPpfd = inp.ppfd !== null ? inp.ppfd : preScreenPpfdBreakdown.totalPpfd;
  const highLight =
    inp.rad > 700.0 ||
    Math.max(effectiveInputPpfd, preScreenPpfdBreakdown.totalPpfd) > inp.dynamic_lsp ||
    inp.rad_spike;
  let screen1Pct = 0.0;
  let screen1Reason = '';

  if (highLight) {
    screen1Pct = inp.t_in >= 35.0 ? 100.0 : 45.0;
    const suppTag = preScreenPpfdBreakdown.supplementalOn
      ? `, 보광 +${preScreenPpfdBreakdown.supplementalPpfd}`
      : '';
    screen1Reason =
      inp.t_in >= 35.0
        ? `극고온(t_in ≥ 35°C) + 강광(Rad=${inp.rad} W/m², PPFD=${Math.round(effectiveInputPpfd)}${suppTag}) → 100% 전면 차광`
        : `일사/PPFD 임계 초과(Rad=${inp.rad} W/m², PPFD=${Math.round(effectiveInputPpfd)}${suppTag}, LSP=${inp.dynamic_lsp}) → 45% 반사 차광`;
  } else if (inp.is_night && inp.t_out <= 5.0) {
    screen1Pct = 100.0;
    screen1Reason = `야간 한파(t_out=${inp.t_out}°C ≤ 5°C) → 이중 보온 보조 100% 전개`;
  } else if (highWind) {
    screen1Pct = 15.0;
    screen1Reason = `강풍(W, ${inp.wind_speed.toFixed(1)} m/s) → 진동 방지 최소 텐션(15%) 유지`;
  } else {
    screen1Pct = 0.0;
    screen1Reason =
      ppfdTarget > 0 && effectiveInputPpfd < ppfdTarget - 20
        ? `차광 조건 미해당 · 목표 PPFD(${ppfdTarget} μmol) 확보를 위해 완전 개방(0%)`
        : '차광/한파 조건 미해당 → 완전 개방(0%)';
  }

  let screen2Pct = 0.0;
  let screen2Reason = '';
  const needMicroGap = inp.latent_excess || condensationRisk || inProps.x > targetProps.x;

  if (ventInterlocked) {
    if (needHeating || (inp.is_night && !needCoolingOrDehum)) {
      screen2Pct = needMicroGap ? 98.5 : 100.0;
      screen2Reason = needMicroGap
        ? `천창 인터락(${interlockCauseLabel}) + 저온·과습 보온 연동 → 98.5% (1.5% Micro-gap 결로 예방·열손실 차단)`
        : `천창 인터락(${interlockCauseLabel}) + 저온 승온·온도 유지 보온 연동 → 100.0% 전개(난방 열손실 차단)`;
    } else if (needCoolingOrDehum) {
      if (inp.rad >= 500.0 && inp.rad <= 700.0) {
        screen2Pct = 100.0;
        screen2Reason = `천창 인터락(${interlockCauseLabel}) + 중광기 냉방 부하 완충 → 100.0% 산광·차열 전개`;
      } else if (inp.rad >= 250.0 || inp.t_out > inp.t_in + 1.0) {
        screen2Pct = 50.0;
        screen2Reason = `천창 인터락(${interlockCauseLabel}) + 히트펌프 냉각 부하 완충 → 50.0% 산광·외기 열차단 전개`;
      } else if (highWind) {
        screen2Pct = 15.0;
        screen2Reason = `천창 인터락(강풍 W) + 히트펌프 냉각·제습 가동 → 진동 방지 텐션(15.0%) 유지`;
      } else {
        screen2Pct = 30.0;
        screen2Reason = `천창 인터락(${interlockCauseLabel}) + 히트펌프 제습·온도 안정 연동 → 30.0% 완충 전개`;
      }
    } else {
      screen2Pct = inp.t_out < inp.t_in - 2.0 ? 85.0 : highWind ? 15.0 : 50.0;
      screen2Reason = `천창 인터락(${interlockCauseLabel}) + 실내 온도 유지 조건 → ${screen2Pct.toFixed(1)}% 보온·완충 연동`;
    }
  } else if (inp.is_night) {
    screen2Pct = needMicroGap ? 98.5 : 100.0;
    screen2Reason = needMicroGap
      ? '야간 보온 + 과습/결로 방어 → 98.5% (1.5% Micro-gap 상부 배습)'
      : '야간 보온 시간대 → 100% 보온 전개';
  } else if (inp.rad >= 500.0 && inp.rad <= 700.0) {
    screen2Pct = 100.0;
    screen2Reason = `중광기 직달광(500~700 W/m², 현재 ${inp.rad} W/m²) → 100% 산광 전개`;
  } else if (needHeating) {
    screen2Pct = needMicroGap ? 98.5 : 100.0;
    screen2Reason = needMicroGap
      ? '주간 저온 난방 + 과습 방어 → 98.5% 보온(1.5% Micro-gap)'
      : '주간 저온 승온·보온 유지 → 100.0% 보온 전개';
  } else if (highWind) {
    screen2Pct = 15.0;
    screen2Reason = `강풍(W, ${inp.wind_speed.toFixed(1)} m/s) → 스크린 진동 방지 최소 텐션(15%) 유지`;
  } else {
    screen2Pct = 0.0;
    screen2Reason = '주간 강광/약광 구간 → 배습 통로 확보를 위해 완전 개방(0%)';
  }

  // Layer 2 (P1~P4) 금지 조합 강제 치환 (Inhibit & Promote/Demote)
  let screenArbitrationNote: string | null = null;
  if (rLayer1.code === 'AC-01') {
    const changedS1 = screen1Pct < 45.0;
    const changedS2 = screen2Pct > 0.0;
    if (changedS1 || changedS2) {
      screen1Pct = Math.max(screen1Pct, 45.0);
      screen2Pct = 0.0;
      screenArbitrationNote = 'AC-01 중재: P1·P4 금지 → P3[S1/0] 승격 (알루미늄 차광 + 상부 배습 통로 확보)';
      screen1Reason += ' [AC-01 P3 승격]';
      screen2Reason = 'AC-01 대류·배습 통로 확보를 위해 스크린 2 개방(0%) 강제 치환';
    }
  } else if (rLayer1.code === 'AC-09' || rLayer1.code === 'AC-14') {
    const changedS1 = screen1Pct > 0.0;
    const changedS2 = screen2Pct < 98.5;
    if (changedS1 || changedS2) {
      screen1Pct = 0.0;
      screen2Pct = inp.latent_excess || condensationRisk || inProps.x > targetProps.x ? 98.5 : Math.max(screen2Pct, 98.5);
      screenArbitrationNote = `${rLayer1.code} 중재: P4 이중 밀폐 금지 → P2[0/S2] 배습 포지션 조향 (S1=0%, S2=${screen2Pct}%)`;
      screen1Reason = `${rLayer1.code} 상부 배습 통로 확보를 위해 스크린 1 개방(0%) 강제 치환`;
      if (changedS2) {
        screen2Reason = `${rLayer1.code} 결로·냉기 방어용 P2 고투습 보온(${screen2Pct}%) 조향`;
      }
    }
  }

  // 천창 개도율 산출 (현열/잠열 요구 개도율 합성 -> 최우선 인터락/안전 상한 -> 변화율 제한)
  const sensibleReqPct = canCoolByTemp ? Math.max(0.0, Math.min(100.0, (inp.t_in - inp.t_target) * 40.0)) : 0.0;
  let latentReqPct = canDehumidify
    ? Math.max(0.0, Math.min(100.0, Math.max(0.0, (inProps.x - targetProps.x) * 10000.0)))
    : 0.0;

  if (modeCode === 'Mode C' && canDehumidify && !ventInterlocked && (condensationRisk || nightOverHumid)) {
    latentReqPct = Math.max(latentReqPct, 3.0);
  }

  let rawVentPct = Math.max(sensibleReqPct, latentReqPct);

  // 최우선 안전 상한 가드: 강우(R)·강풍인터락(W) 0.0% > Mode D 0.0% > 강풍1단계주의(W1) 15~20% > 기계공조 5.0% > Mode C 5.0%
  let safetyCap = 100.0;
  if (inp.is_raining || windInterlock) {
    safetyCap = 0.0;
    rawVentPct = 0.0;
  } else if (modeCode === 'Mode D') {
    safetyCap = 0.0;
    rawVentPct = 0.0;
  } else if (windCaution) {
    safetyCap =
      heatPumpOn || hvacForcedActive
        ? Math.min(5.0, wt.windCautionVentCapPct)
        : wt.windCautionVentCapPct;
  } else if (heatPumpOn || hvacForcedActive) {
    safetyCap = 5.0;
  } else if (modeCode === 'Mode C') {
    safetyCap = canDehumidify ? 5.0 : 0.0;
  } else {
    safetyCap = 100.0;
  }

  let clampedVentPct = Math.min(safetyCap, rawVentPct);

  // Mode A 하한 처리: AC-05 또는 미세 배습 상황(현열 냉각 불필요·잠열 배습 중심)에서는 1~5% 미세 개방 허용
  const isMicroDehum =
    rLayer1.code === 'AC-05' ||
    (!canCoolByTemp && canDehumidify) ||
    (inp.t_in <= inp.t_target + 0.5 && inProps.x > targetProps.x);

  if (modeCode === 'Mode A' && clampedVentPct > 0.0) {
    const floorPct = isMicroDehum ? 1.0 : 10.0;
    clampedVentPct = Math.max(floorPct, Math.min(safetyCap, clampedVentPct));
  }

  // Rate Limit 적용 후에도 강우(R)·강풍인터락(W) 시 0.0% 즉시 긴급 전폐, 강풍1단계주의(W1) 시 safetyCap 상한 준수
  let finalVentPct =
    inp.is_raining || windInterlock
      ? 0.0
      : applyRateLimit(clampedVentPct, inp.prev_vent_pct, inp.max_vent_step_pct);

  if (windCaution) {
    finalVentPct = Math.min(safetyCap, finalVentPct);
  }
  const rateLimited =
    !(inp.is_raining || windInterlock) && Math.abs(finalVentPct - clampedVentPct) > 0.05;

  // 보고서 확장 지표 계산 (Layer 2 P1~P4, Layer 3 코드, 포그, 각도, ACH)
  const rLayer2 = resolveReportLayer2(screen1Pct, screen2Pct);
  const rLayer3 = resolveReportLayer3(inp);

  let actuatorPriority = 2;
  let actuatorPriorityLabel = '2순위: 천창 자연환기 (Free Cooling)';
  if (heatPumpOn && boilerOn) {
    actuatorPriority = 5;
    actuatorPriorityLabel = '5순위: 온수 난방 + 히트펌프 제습 (저온·강우/다습 대응)';
  } else if (heatPumpOn || (hvacForcedActive && needCoolingOrDehum)) {
    actuatorPriority = 5;
    actuatorPriorityLabel = fogActive
      ? '5순위: 2단계 히트펌프 냉각 + 고압 포그 병행'
      : '5순위: 기계식 냉방/제습 (최후 수단)';
  } else if (fogActive) {
    actuatorPriority = 4;
    actuatorPriorityLabel = '4순위: 고압 포그 등엔탈피 단열냉각';
  } else if (screen2Pct > 0 && screen1Pct === 0) {
    actuatorPriority = 3;
    actuatorPriorityLabel = boilerOn
      ? '3순위: 스크린 2 보온 + 온수 난방 가온'
      : '3순위: 스크린 2 산광·보온 및 Micro-gap';
  } else if (boilerOn) {
    actuatorPriority = 3;
    actuatorPriorityLabel = '3순위: 온수 난방 가온 · 순환팬 균일 순환';
  } else if (screen1Pct > 0) {
    actuatorPriority = 1;
    actuatorPriorityLabel = '1순위: 스크린 1 복사열 사전 차단 (Passive First)';
  }

  const ventBasePct =
    !severeWeather && enthalpyFavorable && hIn.total > hTarget.total
      ? Math.max(0, Math.min(100, ((hIn.total - hTarget.total) / Math.max(inp.p_band_h, 0.5)) * 100.0))
      : 0;

  const ventTargetAngle =
    inp.is_raining || windInterlock
      ? 0.0
      : roundTo((finalVentPct / 100.0) * inp.vent_max_angle, 1);

  const isLeewardActive = windCaution || inp.leeward_wind || inp.wind_speed >= wt.leewardThresholdMs;
  const ventLeewardPos = inp.is_raining || windInterlock ? 0.0 : finalVentPct;
  const ventWindwardPos =
    inp.is_raining || windInterlock
      ? 0.0
      : isLeewardActive
        ? roundTo(finalVentPct * 0.25, 1)
        : finalVentPct;

  const ach =
    inp.is_raining || windInterlock
      ? 0.0
      : roundTo((finalVentPct / 100.0) * (6.0 + inp.wind_speed * 2.4), 1);

  // 일일 누적광량 DLI (mol/m²/d): 입력값 우선, 미입력 시 실측 PPFD(자연광+보광등) 기준 10시간 환산 추정
  const ppfdBreakdown = calcNaturalAndTotalPpfd(inp, screen1Pct, screen2Pct);
  const estPpfd = Math.round(inp.ppfd !== null ? inp.ppfd : ppfdBreakdown.totalPpfd);
  const ppfdDelta = estPpfd - ppfdTarget;
  const ppfdTargetRatioPct =
    ppfdTarget > 0 ? Math.round((estPpfd / ppfdTarget) * 100) : estPpfd > 0 ? 100 : 100;

  let lightTargetStatus: LightTargetStatus = 'OPTIMAL';
  let lightJudgmentLabel = '목표 PPFD 최적 충족';
  if (estPpfd > inp.dynamic_lsp) {
    lightTargetStatus = 'OVER_LSP';
    lightJudgmentLabel = `광포화(LSP ${inp.dynamic_lsp}) 초과 (+${estPpfd - inp.dynamic_lsp} · 차광/CO₂ 보정)`;
  } else if (ppfdTarget === 0 && estPpfd <= 20) {
    lightTargetStatus = 'NIGHT_STANDBY';
    lightJudgmentLabel = '야간 광 휴지 (목표 0 μmol)';
  } else if (ppfdTarget === 0 && estPpfd > 20) {
    lightTargetStatus = 'NIGHT_SUPPLEMENTAL';
    lightJudgmentLabel = `야간 보광 가동 (+${estPpfd} μmol)`;
  } else if (ppfdDelta < -30) {
    lightTargetStatus = 'DEFICIT';
    lightJudgmentLabel = `목표 미달 (${ppfdDelta} μmol${!ppfdBreakdown.supplementalOn ? ' · 보광등 권고' : ''})`;
  } else if (ppfdDelta > 50) {
    lightTargetStatus = 'OVER_TARGET';
    lightJudgmentLabel = `목표 충족 (+${ppfdDelta} μmol · LSP 이내)`;
  }

  const envDli =
    inp.dli_daily !== undefined
      ? roundTo(inp.dli_daily, 2)
      : roundTo((estPpfd * 36000) / 1_000_000, 2);

  const eInKpa = roundTo(inProps.e_hpa / 10.0, 3);

  let coolingDehumidifyMode = 'NONE';
  if (heatPumpOn && boilerOn) {
    coolingDehumidifyMode =
      heatPumpMode === 'HEATING' ? 'INTERLOCK_HYBRID_HEATING' : 'HEAT_PUMP_DEHUMIDIFY_AND_BOILER';
  } else if (heatPumpOn) {
    coolingDehumidifyMode =
      heatPumpMode === 'HEATING'
        ? 'HEAT_PUMP_HEATING'
        : modeCode === 'Mode C'
          ? 'HEAT_PUMP_DEHUMIDIFY'
          : 'CHILLER_COOL_DEHUMIDIFY';
  } else if (boilerOn && finalVentPct > 0) {
    coolingDehumidifyMode = 'HEATING_AND_VENTING_DEHUMIDIFY';
  } else if (boilerOn) {
    coolingDehumidifyMode = 'BOILER_WARM_PASSIVE_SINK';
  } else if (fogActive) {
    coolingDehumidifyMode = 'ADIABATIC_FOG_COOLING';
  } else if (finalVentPct > 0) {
    coolingDehumidifyMode = isLeewardActive ? 'NATURAL_VENT_LEEWARD_ONLY' : 'NATURAL_VENT_EXHAUST';
  } else if (modeCode === 'Mode B' && needCoolingOrDehum && !mechCoolAllowed) {
    coolingDehumidifyMode = 'VENT_FIRST_DEFER_CHILLER';
  } else {
    coolingDehumidifyMode = 'STANDBY_0W';
  }

  const circulationFan = resolveCirculationFanState({
    inp,
    vpdKpa: inProps.vpd_kpa,
    finalVentPct,
    modeCode,
    heatPumpOn,
    boilerOn,
    condensationRisk,
    nightOverHumid,
    effectivePpfd: estPpfd,
  });

  const interlockControlNote: string | null = ventInterlocked
    ? `천창 인터락(${interlockCauseLabel})으로 인한 히트펌프(${
        heatPumpOn
          ? heatPumpMode === 'HEATING'
            ? 'ON 난방'
            : heatPumpMode === 'HEATING_DEHUMIDIFY'
              ? 'ON 난방·제습'
              : 'ON 냉각/제습'
          : 'OFF'
      }) · 온수 난방(${boilerOn ? 'ON 가온' : 'OFF'}) 및 스크린 2(${screen2Pct.toFixed(1)}% ${
        needHeating || inp.is_night ? '보온' : needCoolingOrDehum ? '차열·완충' : '온도유지'
      }) 제어`
    : null;

  const advisoryMessage =
    `[권고:${rLayer1.code}-${rLayer2.code}-${rLayer3.code}] ` +
    `천창 ${finalVentPct.toFixed(1)}% (풍하 ${ventLeewardPos.toFixed(1)}%/풍상 ${ventWindwardPos.toFixed(1)}%), ` +
    `스크린1 ${screen1Pct.toFixed(0)}% / 스크린2 ${screen2Pct.toFixed(1)}%, ` +
    `포그=${fogActive ? 'ON' : 'OFF'}, 순환팬=${circulationFan.on ? 'ON' : 'OFF'}, 보일러=${boilerOn ? 'ON' : 'OFF'}, ` +
    `히트펌프=${heatPumpOn ? `ON(${heatPumpMode})` : 'OFF'}(${coolingDehumidifyMode})`;

  const actuators: ActuatorStatusSummary = {
    vent_open_pct: finalVentPct,
    screen1_pct: screen1Pct,
    screen2_pct: screen2Pct,
    fog_pulse: fogActive,
    boiler_heating: boilerOn,
    cooling_dehumidify: heatPumpOn,
    cooling_dehumidify_mode: coolingDehumidifyMode,
    advisory_message: advisoryMessage,
  };

  const paiResult = calcPollinationActivityIndex(
    inp.t_in,
    inp.rh_in,
    inProps.vpd_kpa,
    inp.is_night
  );
  const tMeanEst =
    context?.tMeanC !== undefined
      ? roundTo(context.tMeanC, 1)
      : roundTo(inp.t_in - (inp.is_night ? -1.5 : 2.0), 1);
  const tNightEst = inp.is_night ? inp.t_in : roundTo(Math.max(15.0, inp.t_target - 5.5), 1);
  const highTempHours10d =
    context?.highTempHours10d !== undefined
      ? roundTo(context.highTempHours10d, 1)
      : !inp.is_night && inp.t_in > 32.0
        ? roundTo(Math.min(6.0, 1.0 + (inp.t_in - 32.0) * 1.4), 1)
        : 0.0;
  const pviResult = calcPollenViabilityIndex({
    t24AvgC: tMeanEst,
    tNightMinC: tNightEst,
    peakOver32Hours: highTempHours10d,
  });
  const pviScore =
    context?.pviScore !== undefined ? roundTo(context.pviScore, 1) : pviResult.score;

  const vpdMaxEst =
    context?.vpdMaxKpa !== undefined
      ? roundTo(Math.max(inProps.vpd_kpa, context.vpdMaxKpa), 2)
      : roundTo(Math.max(inProps.vpd_kpa, inp.vpd_target + 0.15), 2);
  const cwsiVal = calcCwsi(inp.t_in, tLeaf, inProps.vpd_kpa);

  const stageFactorForTr = STAGE_LSP_FACTORS[context?.stageId ?? 'S8'] ?? 1.0;
  const trIndexVal =
    inp.tr_index !== undefined
      ? roundTo(inp.tr_index, 3)
      : roundTo(
          Math.max(0.55, Math.min(1.45, 0.96 * stageFactorForTr + (inProps.vpd_kpa - 1.0) * 0.08)),
          3
        );
  const cumPn8wVal =
    inp.cum_pn_8w !== undefined
      ? roundTo(inp.cum_pn_8w, 1)
      : roundTo(envDli * 1.85 * 56 * (0.9 + Math.min(0.25, Math.max(-0.15, (inp.co2_in - 400) / 1600))), 1);

  const nowIso = context?.timestamp ?? new Date().toISOString();
  const dateStr = nowIso.slice(0, 10);
  const zoneId = context?.zoneId ?? inp.zone_id ?? 'Z-TX-01';
  const weekNo = context?.weekNo ?? inp.week_no ?? 14;

  const dataDictionary: ReportDataDictionary = {
    schema_version: MASTER_SCHEMA_VERSION,
    zone_id: zoneId,
    week_no: weekNo,
    timestamp: nowIso,
    date: dateStr,
    enthalpy_in: roundTo(hIn.total, 2),
    enthalpy_out: roundTo(hOut.total, 2),
    enthalpy_target: roundTo(hTarget.total, 2),
    enthalpy_diff: roundTo(enthalpyDiffReport, 2),
    humidity_abs_in: roundTo(inProps.x, 5),
    humidity_abs_out: roundTo(outProps.x, 5),
    humidity_abs_target: roundTo(targetProps.x, 5),
    vpd_mean: roundTo(inProps.vpd_kpa, 2),
    vpd_max: vpdMaxEst,
    vpd_out: roundTo(outProps.vpd_kpa, 2),
    t_mean: tMeanEst,
    t_dry: roundTo(inp.t_in, 2),
    t_leaf: roundTo(tLeaf, 2),
    cwsi: cwsiVal,
    dli_daily: envDli,
    rh_mean: roundTo(inp.rh_in, 1),
    co2_in: Math.round(inp.co2_in > 0 ? inp.co2_in : 400),
    solar_rad_out: roundTo(inp.rad, 1),
    layer1_code: rLayer1.code,
    layer2_code: rLayer2.code,
    layer3_code: rLayer3.code,
    screen1_pos: screen1Pct,
    screen2_pos: screen2Pct,
    vent_base_pct: roundTo(ventBasePct, 1),
    vent_target_pct: finalVentPct,
    vent_target_angle: ventTargetAngle,
    vent_leeward_pos: ventLeewardPos,
    vent_windward_pos: ventWindwardPos,
    p_band_h: roundTo(inp.p_band_h, 1),
    vent_max_angle: roundTo(inp.vent_max_angle, 1),
    pai_score: paiResult.score,
    pai_temp_fit: paiResult.tempScore,
    pai_rh_fit: paiResult.rhScore,
    pai_vpd_fit: paiResult.vpdScore,
    pvi_score: pviScore,
    high_temp_hours_10d: highTempHours10d,
    dew_point: roundTo(inProps.t_dew, 2),
    dew_margin: roundTo(dewMarginC, 2),
    condensation_risk: condensationRisk,
    tr_index: trIndexVal,
    cum_pn_8w: cumPn8wVal,
    pressure_local: roundTo(pLocal, 2),
    vapor_pressure_kpa: eInKpa,
    ach,
    actuator_priority: actuatorPriority,
  };

  return {
    layer1: {
      p_local_hpa: roundTo(pLocal, 2),
      h_in: roundTo(hIn.total, 2),
      h_in_sensible: roundTo(hIn.sensible, 2),
      h_in_latent: roundTo(hIn.latent, 2),
      h_out: roundTo(hOut.total, 2),
      h_out_sensible: roundTo(hOut.sensible, 2),
      h_out_latent: roundTo(hOut.latent, 2),
      h_target: roundTo(hTarget.total, 2),
      h_target_sensible: roundTo(hTarget.sensible, 2),
      h_target_latent: roundTo(hTarget.latent, 2),
      delta_h: roundTo(deltaH, 2),
      enthalpy_diff_report: roundTo(enthalpyDiffReport, 2),
      delta_qs: roundTo(deltaQs, 2),
      delta_ql: roundTo(deltaQl, 2),
      sensible_share_pct: sensibleSharePct,
      latent_share_pct: latentSharePct,
      x_in: roundTo(inProps.x, 5),
      x_out: roundTo(outProps.x, 5),
      x_target: roundTo(targetProps.x, 5),
      rh_target: roundTo(rhTarget, 1),
      vpd_in_kpa: roundTo(inProps.vpd_kpa, 2),
      vpd_out_kpa: roundTo(outProps.vpd_kpa, 2),
      t_dew_in_c: roundTo(inProps.t_dew, 2),
      t_leaf_c: roundTo(tLeaf, 1),
      dew_margin_c: roundTo(dewMarginC, 2),
      e_in_hpa: roundTo(inProps.e_hpa, 2),
      e_in_kpa: eInKpa,
      can_cool_by_temp: canCoolByTemp,
      can_dehumidify: canDehumidify,
      enthalpy_favorable: enthalpyFavorable,
      condensation_risk: condensationRisk,
      high_wind: highWind,
      wind_caution: windCaution,
      severe_weather: severeWeather,
    },
    layer2: {
      mode,
      mode_code: modeCode,
      safety_overrides: safetyOverrides,
      vent_interlock_active: ventInterlocked,
      heat_pump_on: heatPumpOn,
      heat_pump_mode: heatPumpMode,
      boiler_on: boilerOn,
      mode_reason: modeReason,
    },
    layer3: {
      screen1_pct: screen1Pct,
      screen2_pct: screen2Pct,
      roof_vent_pct: finalVentPct,
      vent_safety_cap_pct: safetyCap,
      sensible_req_pct: roundTo(sensibleReqPct, 1),
      latent_req_pct: roundTo(latentReqPct, 1),
      raw_vent_pct: roundTo(rawVentPct, 1),
      clamped_vent_pct: roundTo(clampedVentPct, 1),
      rate_limited: rateLimited,
      screen1_reason: screen1Reason,
      screen2_reason: screen2Reason,
    },
    actuators,
    report: {
      layer1_code: rLayer1.code,
      layer1_label: rLayer1.label,
      layer2_code: rLayer2.code,
      layer2_label: rLayer2.label,
      layer3_code: rLayer3.code,
      layer3_label: rLayer3.label,
      actuator_priority: actuatorPriority,
      actuator_priority_label: actuatorPriorityLabel,
      vent_base_pct: roundTo(ventBasePct, 1),
      vent_target_angle: ventTargetAngle,
      vent_leeward_pos: ventLeewardPos,
      vent_windward_pos: ventWindwardPos,
      ach,
      fog_active: fogActive,
      fog_rh_limit: fogRhLimit,
      fog_status_reason: fogStatusReason,
      delta_t: deltaT,
      delta_t_fog: deltaTFog,
      cooling_hysteresis_c: coolingHysteresisC,
      cooling_stage: coolingStage,
      cooling_stage_label: coolingStageLabel,
      cooling_stage_reason: coolingStageReason,
      circulation_fan_on: circulationFan.on,
      circulation_fan_mode: circulationFan.modeLabel,
      circulation_fan_reason: circulationFan.reason,
      interlock_control_note: interlockControlNote,
      screen_arbitration_note: screenArbitrationNote,
      wind_thresholds: wt,
      wind_caution_cap_pct: windCaution ? wt.windCautionVentCapPct : null,
      ppfd_breakdown: ppfdBreakdown,
      effective_ppfd: estPpfd,
      ppfd_target: ppfdTarget,
      ppfd_delta: ppfdDelta,
      ppfd_target_ratio_pct: ppfdTargetRatioPct,
      light_target_status: lightTargetStatus,
      light_judgment_label: lightJudgmentLabel,
      advisory_message: advisoryMessage,
    },
    data_dictionary: dataDictionary,
  };
}

// ============================================================================
// 4. 운전 조건 플래그 자동 판정 및 재배사 수동 해제(Override) 동기화
// ============================================================================

export type OperatingFlagKey =
  | 'is_raining'
  | 'is_night'
  | 'latent_excess'
  | 'hvac_cooling_active'
  | 'leeward_wind'
  | 'rad_spike';

export type FlagOverrideMode = 'released' | 'forced';
export type FlagControlStatus = 'auto' | 'manual_released' | 'manual_forced';

export type OperatingFlagMap = Record<OperatingFlagKey, boolean>;
export type OperatingFlagOverrideMap = Partial<Record<OperatingFlagKey, FlagOverrideMode>>;
export type OperatingFlagStatusMap = Record<OperatingFlagKey, FlagControlStatus>;

export const OPERATING_FLAG_KEYS: OperatingFlagKey[] = [
  'is_raining',
  'is_night',
  'latent_excess',
  'hvac_cooling_active',
  'leeward_wind',
  'rad_spike',
];

export interface SyncedOperatingFlagsResult {
  nextInput: EnvInput;
  nextOverrides: OperatingFlagOverrideMap;
  autoFlags: OperatingFlagMap;
  statuses: OperatingFlagStatusMap;
}

/**
 * 현재 환경 센서·시간대(9P)·엔탈피/습공기 물성 조건을 평가해 6개 운전 조건 플래그의 자동 판정값을 산출한다.
 */
export function evaluateAutoOperatingFlags(
  inp: EnvInput,
  periodIsNight?: boolean,
  resolvedContext?: Partial<Pick<OperatingFlagMap, 'is_raining' | 'is_night'>>
): OperatingFlagMap {
  const pLocal = calcLocalPressureHpa(inp.altitude_m);
  const inProps = calcHumidityRatio(inp.rh_in, inp.t_in, pLocal);
  const outProps = calcHumidityRatio(inp.rh_out, inp.t_out, pLocal);
  const rhTarget =
    inp.rh_target !== undefined && Number.isFinite(inp.rh_target)
      ? Math.max(20.0, Math.min(98.0, inp.rh_target))
      : solveRhFromVpdKpa(inp.t_target, inp.vpd_target);
  const targetProps = calcHumidityRatio(rhTarget, inp.t_target, pLocal);

  const hIn = calcEnthalpyKjKg(inp.t_in, inProps.x);
  const hOut = calcEnthalpyKjKg(inp.t_out, outProps.x);

  const tLeaf = inp.t_leaf !== null ? inp.t_leaf : inp.t_in - 1.0;
  const dewMarginC = tLeaf - inProps.t_dew;
  const condensationRisk = dewMarginC < 1.5;

  const enthalpyFavorable = hOut.total < hIn.total;
  const canDehumidify = outProps.x < inProps.x;

  // 1) 강우 (R): 강우량 계측(>0 mm) 또는 외기 고습(>= 88%) + 저일사(<= 500 W/m²) 조건
  const rainfallMm = inp.rainfall_mm ?? 0;
  const autoRaining = rainfallMm > 0 || (inp.rh_out >= 88.0 && inp.rad <= 500.0);

  // 2) 야간 (P8~P3): 9P 야간 구간(P8, P9, P1, P2) 또는 일사량 10 W/m² 이하
  const autoNight = Boolean(periodIsNight) || inp.rad <= 10.0;

  // 3) 잠열 상한 초과: 목표 대비 절대습도 초과(x_in > 1.03*x_target) & RH >= 80% 또는 결로 위험(< 1.5°C)
  const autoLatentExcess =
    (inProps.x > targetProps.x * 1.03 && inp.rh_in >= 80.0) || condensationRisk;

  // 4) 맞바람 비대칭 환기 (L): 피복재별 맞바람 전환 풍속 이상
  const wt = resolveWindThresholds(inp);
  const autoLeewardWind = inp.wind_speed >= wt.leewardThresholdMs;

  // 5) 일사 급증 스파이크 (S): 일사 > 900 W/m² 또는 실측 PPFD가 동적 광포화점의 135% 초과
  const ppfdForSpike =
    inp.ppfd !== null ? inp.ppfd : calcNaturalAndTotalPpfd(inp, 0, 0).totalPpfd;
  const autoRadSpike =
    inp.rad > 900.0 || ppfdForSpike > inp.dynamic_lsp * 1.35;

  // 6) 기계공조 강제: 주간에 외기 환기 불리(h_out >= h_in & x_out >= x_in) + 고온·과습 축적 또는 강우 전폐 중 비상 고온·고습
  const effectiveRaining = resolvedContext?.is_raining ?? autoRaining;
  const effectiveNight = resolvedContext?.is_night ?? autoNight;
  const deltaTFog = Math.max(0.5, Math.min(6.0, inp.delta_t_fog ?? DEFAULT_DELTA_T_FOG_C));
  const autoHvac =
    (!effectiveNight &&
      !enthalpyFavorable &&
      !canDehumidify &&
      inp.t_in >= inp.t_target + Math.max(3.5, deltaTFog + 0.5) &&
      inp.rh_in >= 75.0 &&
      inProps.x > targetProps.x * 1.2) ||
    (effectiveRaining &&
      inp.t_in >= inp.t_target + Math.max(5.0, deltaTFog + 0.5) &&
      inp.rh_in >= 85.0);

  return {
    is_raining: autoRaining,
    is_night: autoNight,
    latent_excess: autoLatentExcess,
    hvac_cooling_active: autoHvac,
    leeward_wind: autoLeewardWind,
    rad_spike: autoRadSpike,
  };
}

/**
 * 자동 판정 결과와 재배사 수동 해제('released')/수동 적용('forced') 상태를 병합해 입력 플래그를 동기화한다.
 * - 'released' 상태는 자동 조건이 유지되는 동안 false를 강제 유지(덮어쓰기 금지)하며, 조건 해소 시 자동 모드로 복귀한다.
 * - 'forced' 상태는 자동 조건이 성립하면 자동 모드로 병합 복귀한다.
 */
export function syncOperatingFlags(
  inp: EnvInput,
  periodIsNight: boolean,
  overrides: OperatingFlagOverrideMap
): SyncedOperatingFlagsResult {
  const baseAuto = evaluateAutoOperatingFlags(inp, periodIsNight);

  const resolveSingle = (
    key: OperatingFlagKey,
    autoVal: boolean
  ): { value: boolean; status: FlagControlStatus; nextOverride?: FlagOverrideMode } => {
    const ov = overrides[key];
    if (ov === 'released') {
      if (!autoVal) {
        return { value: false, status: 'auto' };
      }
      return { value: false, status: 'manual_released', nextOverride: 'released' };
    }
    if (ov === 'forced') {
      if (autoVal) {
        return { value: true, status: 'auto' };
      }
      return { value: true, status: 'manual_forced', nextOverride: 'forced' };
    }
    return { value: autoVal, status: 'auto' };
  };

  const rainingRes = resolveSingle('is_raining', baseAuto.is_raining);
  const nightRes = resolveSingle('is_night', baseAuto.is_night);

  const autoFlags = evaluateAutoOperatingFlags(inp, periodIsNight, {
    is_raining: rainingRes.value,
    is_night: nightRes.value,
  });

  const nextInput: EnvInput = { ...inp };
  const nextOverrides: OperatingFlagOverrideMap = {};
  const statuses = {} as OperatingFlagStatusMap;

  for (const key of OPERATING_FLAG_KEYS) {
    const res =
      key === 'is_raining'
        ? rainingRes
        : key === 'is_night'
          ? nightRes
          : resolveSingle(key, autoFlags[key]);
    nextInput[key] = res.value;
    statuses[key] = res.status;
    if (res.nextOverride) {
      nextOverrides[key] = res.nextOverride;
    }
  }

  nextInput.rad_spike_released = nextOverrides.rad_spike === 'released';

  return {
    nextInput,
    nextOverrides,
    autoFlags,
    statuses,
  };
}

/**
 * 재배사가 체크박스를 직접 토글할 때 호출:
 * - 자동 조건 성립 중 해제(checked=false) → 'released' ([수동 해제]) 등록
 * - 자동 조건 미성립 중 해제(checked=false) → 자동 모드 복귀
 * - 자동 조건 성립 중 체크(checked=true) → 자동 모드 복귀
 * - 자동 조건 미성립 중 체크(checked=true) → 'forced' ([수동 적용]) 등록
 */
export function toggleOperatingFlag(
  inp: EnvInput,
  periodIsNight: boolean,
  overrides: OperatingFlagOverrideMap,
  flag: OperatingFlagKey,
  checked: boolean
): SyncedOperatingFlagsResult {
  let workingInput = inp;
  if (flag === 'is_raining' && !checked && (inp.rainfall_mm ?? 0) > 0) {
    workingInput = { ...inp, rainfall_mm: 0 };
  }

  const autoFlags = evaluateAutoOperatingFlags(workingInput, periodIsNight, {
    is_raining: workingInput.is_raining,
    is_night: workingInput.is_night,
  });

  const nextOverrides: OperatingFlagOverrideMap = { ...overrides };
  if (!checked) {
    if (autoFlags[flag]) {
      nextOverrides[flag] = 'released';
    } else {
      delete nextOverrides[flag];
    }
  } else {
    if (autoFlags[flag]) {
      delete nextOverrides[flag];
    } else {
      nextOverrides[flag] = 'forced';
    }
  }

  return syncOperatingFlags(workingInput, periodIsNight, nextOverrides);
}

export type PaiStatusLevel = 'optimal' | 'moderate' | 'warning';

export interface PollinationActivityResult {
  /** 종합 수정벌 활동 지수 PAI (0~100%) */
  score: number;
  /** 주간 온도 적합도 (0~100점, 가중치 30%) */
  tempScore: number;
  /** 상대습도 적합도 (0~100점, 가중치 30%) */
  rhScore: number;
  /** VPD 적합도 (0~100점, 가중치 40%) */
  vpdScore: number;
  /** PAI 하락 원인 중 각 요인별 부족 기여 비중 (합 100%, 감점 없을 시 0%) */
  tempPenaltySharePct: number;
  rhPenaltySharePct: number;
  vpdPenaltySharePct: number;
  /** 각 요인별 가중 감점 (%p) */
  tempWeightedLoss: number;
  rhWeightedLoss: number;
  vpdWeightedLoss: number;
  /** 상태 등급: optimal(>=90), moderate(70~89.9), warning(<70) */
  level: PaiStatusLevel;
  /** 상태 배지 문구 */
  statusLabel: string;
  /** 등급별 상세 해석 (보고서 4.3.1절 기준) */
  statusDescription: string;
  /** 주요 제한 요인 한 줄 요약 */
  summary: string;
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, v));
}

export const PAI_OPTIMAL_RANGES = {
  tempMinC: 18.0,
  tempMaxC: 25.0,
  rhMinPct: 55.0,
  rhMaxPct: 75.0,
  vpdMinKpa: 0.65,
  vpdMaxKpa: 1.25,
} as const;

/**
 * [PAI 요소 1] 주간 온도 적합도 (0~100점, 가중치 30%)
 * - 최적: 18~25°C (100점)
 */
export function calcPaiTempSuitability(tIn: number): number {
  const { tempMinC, tempMaxC } = PAI_OPTIMAL_RANGES;
  let raw = 100;
  if (tIn < tempMinC) {
    raw =
      tIn >= 14.0
        ? 100 - ((tempMinC - tIn) / 4.0) * 55
        : 45 - ((14.0 - tIn) / 6.0) * 45;
  } else if (tIn > tempMaxC) {
    if (tIn <= 28.0) {
      raw = 100 - ((tIn - tempMaxC) / 3.0) * 30;
    } else if (tIn <= 33.0) {
      raw = 70 - ((tIn - 28.0) / 5.0) * 55;
    } else {
      raw = 15 - ((tIn - 33.0) / 4.0) * 15;
    }
  }
  return Number(clampScore(raw).toFixed(1));
}

/**
 * [PAI 요소 2] 상대습도 적합도 (0~100점, 가중치 30%)
 * - 최적: 55~75% (100점)
 */
export function calcPaiRhSuitability(rhIn: number): number {
  const { rhMinPct, rhMaxPct } = PAI_OPTIMAL_RANGES;
  let raw = 100;
  if (rhIn < rhMinPct) {
    raw =
      rhIn >= 40.0
        ? 100 - ((rhMinPct - rhIn) / 15.0) * 35
        : 65 - ((40.0 - rhIn) / 20.0) * 65;
  } else if (rhIn > rhMaxPct) {
    if (rhIn <= 85.0) {
      raw = 100 - ((rhIn - rhMaxPct) / 10.0) * 35;
    } else if (rhIn <= 95.0) {
      raw = 65 - ((rhIn - 85.0) / 10.0) * 50;
    } else {
      raw = 15 - ((rhIn - 95.0) / 5.0) * 15;
    }
  }
  return Number(clampScore(raw).toFixed(1));
}

/**
 * [PAI 요소 3] VPD 적합도 (0~100점, 가중치 40%)
 * - 최적: 0.65~1.25 kPa (100점)
 */
export function calcPaiVpdSuitability(vpdKpa: number): number {
  const { vpdMinKpa, vpdMaxKpa } = PAI_OPTIMAL_RANGES;
  let raw = 100;
  if (vpdKpa < vpdMinKpa) {
    raw =
      vpdKpa >= 0.40
        ? 100 - ((vpdMinKpa - vpdKpa) / 0.25) * 45
        : 55 - ((0.40 - vpdKpa) / 0.30) * 55;
  } else if (vpdKpa > vpdMaxKpa) {
    if (vpdKpa <= 1.80) {
      raw = 100 - ((vpdKpa - vpdMaxKpa) / 0.55) * 40;
    } else if (vpdKpa <= 2.60) {
      raw = 60 - ((vpdKpa - 1.80) / 0.80) * 45;
    } else {
      raw = 15 - ((vpdKpa - 2.60) / 1.0) * 15;
    }
  }
  return Number(clampScore(raw).toFixed(1));
}

/**
 * 수정벌(뒤영벌) 활동률 지수 (PAI: Pollination Activity Index, 0~100%)
 * - 보고서 4.3.1절 기준: 주간 온도(30%) + 상대습도(30%) + VPD(40%)
 * - 직접 측정값이 아닌 온습도·VPD 기반 운영용 평가 지수
 */
export function calcPollinationActivityIndex(
  tIn: number,
  rhIn: number,
  vpdKpa: number,
  isNight: boolean
): PollinationActivityResult {
  const tempScore = calcPaiTempSuitability(tIn);
  const rhScore = calcPaiRhSuitability(rhIn);
  const vpdScore = calcPaiVpdSuitability(vpdKpa);

  const score = Number(
    clampScore(tempScore * 0.3 + rhScore * 0.3 + vpdScore * 0.4).toFixed(1)
  );

  const tempWeightedLoss = Number(((100 - tempScore) * 0.3).toFixed(1));
  const rhWeightedLoss = Number(((100 - rhScore) * 0.3).toFixed(1));
  const vpdWeightedLoss = Number(((100 - vpdScore) * 0.4).toFixed(1));
  const totalLoss = tempWeightedLoss + rhWeightedLoss + vpdWeightedLoss;

  const tempPenaltySharePct =
    totalLoss > 0.05 ? Math.round((tempWeightedLoss / totalLoss) * 100) : 0;
  const rhPenaltySharePct =
    totalLoss > 0.05 ? Math.round((rhWeightedLoss / totalLoss) * 100) : 0;
  const vpdPenaltySharePct =
    totalLoss > 0.05
      ? Math.max(0, 100 - tempPenaltySharePct - rhPenaltySharePct)
      : 0;

  const level: PaiStatusLevel =
    score >= 90 ? 'optimal' : score >= 70 ? 'moderate' : 'warning';
  const statusLabel =
    level === 'optimal' ? '최적' : level === 'moderate' ? '보통' : '경고';
  const statusDescription =
    level === 'optimal'
      ? '뒤영벌 비행 및 진동 수분 왕성, 꽃물림 자국 뚜렷'
      : level === 'moderate'
        ? '미세 환경 보정 필요'
        : '벌 활동 정체 또는 꽃가루 뭉침 위험';

  const penalties: Array<{ impact: number; text: string }> = [];
  if (tempScore < 98) {
    penalties.push({
      impact: tempWeightedLoss,
      text:
        tIn > 25.0
          ? `고온 편차(${tIn.toFixed(1)}°C)로 활동 저하 주의`
          : `저온 편차(${tIn.toFixed(1)}°C)로 비행 둔화 주의`,
    });
  }
  if (rhScore < 98) {
    penalties.push({
      impact: rhWeightedLoss,
      text:
        rhIn > 75.0
          ? `RH 고습(${rhIn.toFixed(0)}%)으로 꽃가루 뭉침 주의`
          : `RH 저습(${rhIn.toFixed(0)}%)으로 주두 건조 주의`,
    });
  }
  if (vpdScore < 98) {
    penalties.push({
      impact: vpdWeightedLoss,
      text:
        vpdKpa < 0.65
          ? `저VPD(${vpdKpa.toFixed(2)} kPa) 주의`
          : `고VPD(${vpdKpa.toFixed(2)} kPa) 수분 스트레스 주의`,
    });
  }

  penalties.sort((a, b) => b.impact - a.impact);

  const nightTag = isNight ? ' · 야간 시간대(주간 기준 환산)' : '';
  const summary =
    penalties.length === 0
      ? `온도·습도·VPD 3요소 모두 최적 범위 유지${nightTag}`
      : `${penalties.map((p) => p.text).join(' · ')}${nightTag}`;

  return {
    score,
    tempScore,
    rhScore,
    vpdScore,
    tempPenaltySharePct,
    rhPenaltySharePct,
    vpdPenaltySharePct,
    tempWeightedLoss,
    rhWeightedLoss,
    vpdWeightedLoss,
    level,
    statusLabel,
    statusDescription,
    summary,
  };
}

export interface PollenViabilityInput {
  /** 최근 10일 기준 24시간 평균온도 T24 (°C) */
  t24AvgC: number;
  /** 최근 10일 기준 야간 최저온도 T_night (°C) */
  tNightMinC: number;
  /** 주간 피크 고온 (> 32°C) 일평균 노출 시간 (h) */
  peakOver32Hours: number;
}

export interface PollenViabilityResult {
  /** 개화 화방 화분 활력 지수 PVI (0~100%) */
  score: number;
  /** T24 적합도 (0~100점) */
  t24Score: number;
  /** T_night 적합도 (0~100점) */
  tNightScore: number;
  /** 주간 >32°C 피크 고온 감점 (점) */
  peakPenalty: number;
  /** PVI < 75% 여부 */
  isLowViability: boolean;
  /** 상태 등급 라벨 */
  statusLabel: string;
  /** 75% 미만 시 야간·조조 환기 강온 및 수분 점검 안내 */
  guidance: string;
}

/**
 * 개화 화방 화분 활력 지수 (PVI: Pollen Viability Index, 0~100%)
 * - 최근 10일 기준 T24 ≤ 21~22°C 적합도 + 야간 최저온도 T_night ≤ 19~20°C 적합도 - 주간 피크 고온(>32°C) 노출 시간 감점
 */
export function calcPollenViabilityIndex(
  pviInput: PollenViabilityInput
): PollenViabilityResult {
  const { t24AvgC, tNightMinC, peakOver32Hours } = pviInput;

  // 1. T24 적합도 (≤ 21~22°C 최적)
  let t24Raw = 100;
  if (t24AvgC > 21.0 && t24AvgC <= 22.0) {
    t24Raw = 100 - (t24AvgC - 21.0) * 10; // 22°C에서 90점
  } else if (t24AvgC > 22.0 && t24AvgC <= 26.0) {
    t24Raw = 90 - ((t24AvgC - 22.0) / 4.0) * 50; // 26°C에서 40점
  } else if (t24AvgC > 26.0) {
    t24Raw = 40 - (t24AvgC - 26.0) * 10;
  } else if (t24AvgC < 17.0) {
    t24Raw = 100 - (17.0 - t24AvgC) * 10;
  }
  const t24Score = Number(clampScore(t24Raw).toFixed(1));

  // 2. T_night 적합도 (≤ 19~20°C 최적)
  let tNightRaw = 100;
  if (tNightMinC > 19.0 && tNightMinC <= 20.0) {
    tNightRaw = 100 - (tNightMinC - 19.0) * 10; // 20°C에서 90점
  } else if (tNightMinC > 20.0 && tNightMinC <= 24.0) {
    tNightRaw = 90 - ((tNightMinC - 20.0) / 4.0) * 55; // 24°C에서 35점
  } else if (tNightMinC > 24.0) {
    tNightRaw = 35 - (tNightMinC - 24.0) * 10;
  } else if (tNightMinC < 14.0) {
    tNightRaw = 100 - (14.0 - tNightMinC) * 10;
  }
  const tNightScore = Number(clampScore(tNightRaw).toFixed(1));

  // 3. 주간 피크 고온 (> 32°C) 노출 시간 감점
  const peakHours = Math.max(0, peakOver32Hours);
  const peakPenalty = Number(Math.min(45, peakHours * 8.5).toFixed(1));

  const score = Number(
    clampScore(t24Score * 0.5 + tNightScore * 0.5 - peakPenalty).toFixed(1)
  );
  const isLowViability = score < 75.0;
  const statusLabel = isLowViability ? '활력 저하 (<75%)' : '활력 양호 (≥75%)';

  const guidance = isLowViability
    ? 'PVI 75% 미만: 야간·조조(P1~P3) 천창 환기·강온 우선 및 진동 수분기·수정벌 투입 밀도 점검 권장'
    : '화분 활력 안정(≥75%) · 현 T24·야간 최저온도 관리 범위 유지';

  return {
    score,
    t24Score,
    tNightScore,
    peakPenalty,
    isLowViability,
    statusLabel,
    guidance,
  };
}

// ============================================================================
// 5. 동적 광포화점 (Dynamic LSP) 실시간 연산 모듈
//    Dynamic LSP = Base_LSP * K_temp * K_co2 * K_vpd
// ============================================================================

export const STAGE_LSP_FACTORS: Record<string, number> = {
  S1: 0.75, // 육묘·정식 초기
  S2: 0.85, // 영양생장 초기
  S3: 0.95, // 영양생장 성기
  S4: 0.95, // 화아분화·개화기
  S5: 1.0,  // 착과 초기
  S6: 1.05, // 과실 비대기
  S7: 1.0,  // 착색·성숙기
  S8: 1.0,  // 봄철 피크 다수확기
  S9: 0.95, // 하계 고온·휴작 전환
};

export interface DynamicLspBreakdown {
  /** 기준 광포화점 Base_LSP (μmol/m²/s) */
  baseLsp: number;
  /** 생육단계(9S) 반영 비율 */
  stageFactor: number;
  /** 기준값 출처 라벨 */
  baseSourceLabel: string;
  /** 실내 온도 (°C) */
  tIn: number;
  /** 실내 상대습도 (%) */
  rhIn: number;
  /** t_in, rh_in 기반 산출 VPD (kPa) */
  vpdKpa: number;
  /** 적용 CO2 농도 (ppm, 미입력 시 400 ppm) */
  co2Ppm: number;
  /** 온도 보정 계수 K_temp */
  kTemp: number;
  /** CO2 보정 계수 K_co2 */
  kCo2: number;
  /** VPD 보정 계수 K_vpd */
  kVpd: number;
  /** 반올림 전 원시 계산값 */
  rawLsp: number;
  /** 최종 동적 광포화점 (400~1800 μmol/m²/s) */
  dynamicLsp: number;
}

/**
 * 온도 보정 계수 K_temp (실내 온도 t_in 구간별 광합성 효율 반영)
 * - 20~26°C 최적(1.00), <20°C 효소 활성 저하(0.55~1.00), >26°C 광호흡·고온 스트레스 저하
 */
export function calcKTempForLsp(tIn: number): number {
  let k = 1.0;
  if (tIn < 12.0) {
    k = 0.55;
  } else if (tIn < 20.0) {
    k = 0.55 + ((tIn - 12.0) / 8.0) * 0.45;
  } else if (tIn <= 26.0) {
    k = 1.0;
  } else if (tIn <= 30.0) {
    k = 1.0 - ((tIn - 26.0) / 4.0) * 0.1;
  } else if (tIn <= 35.0) {
    k = 0.9 - ((tIn - 30.0) / 5.0) * 0.25;
  } else {
    k = Math.max(0.45, 0.65 - (tIn - 35.0) * 0.04);
  }
  return Number(k.toFixed(3));
}

/**
 * CO2 보정 계수 K_co2 (실내 CO2 농도 기반, 미입력 시 기본 400 ppm)
 * - 400 ppm 기준 1.00, 시비 상승 시 최대 1.35까지 광포화점 확장, 결핍 시 하향
 */
export function calcKCo2ForLsp(co2In?: number | null): { kCo2: number; co2Ppm: number } {
  const co2Ppm =
    co2In !== undefined && co2In !== null && Number.isFinite(co2In) && co2In > 0
      ? co2In
      : 400;
  let k = 1.0;
  if (co2Ppm < 400) {
    k = Math.max(0.7, 1.0 - ((400 - co2Ppm) / 200) * 0.25);
  } else if (co2Ppm <= 800) {
    k = 1.0 + ((co2Ppm - 400) / 400) * 0.25;
  } else if (co2Ppm <= 1200) {
    k = 1.25 + ((co2Ppm - 800) / 400) * 0.1;
  } else {
    k = 1.35;
  }
  return { kCo2: Number(k.toFixed(3)), co2Ppm: Math.round(co2Ppm) };
}

/**
 * VPD 보정 계수 K_vpd (t_in, rh_in으로부터 산출된 VPD 구간 반영)
 * - 0.70~1.10 kPa 최적(1.00), 저VPD(<0.70) 기공/증산 둔화, 고VPD(>1.10) 기공 폐쇄 감쇠
 */
export function calcKVpdForLsp(vpdKpa: number): number {
  let k = 1.0;
  if (vpdKpa < 0.7) {
    k = Math.max(0.7, 0.72 + ((vpdKpa - 0.2) / 0.5) * 0.28);
  } else if (vpdKpa <= 1.1) {
    k = 1.0;
  } else if (vpdKpa <= 1.8) {
    k = 1.0 - ((vpdKpa - 1.1) / 0.7) * 0.16;
  } else if (vpdKpa <= 2.6) {
    k = 0.84 - ((vpdKpa - 1.8) / 0.8) * 0.24;
  } else {
    k = Math.max(0.45, 0.6 - (vpdKpa - 2.6) * 0.1);
  }
  return Number(k.toFixed(3));
}

/**
 * 생육 단계(9S)·일주기 시간대(9P)·전략 목표를 반영한 기준 광포화점(Base_LSP) 산출
 */
export function calcBaseLsp(
  stageId: string,
  periodId: string,
  options?: { strategyBaseLsp?: number | null; customBaseLsp?: number | null }
): { baseLsp: number; stageFactor: number; baseSourceLabel: string } {
  const stageFactor = STAGE_LSP_FACTORS[stageId] ?? 1.0;
  if (
    options?.customBaseLsp !== undefined &&
    options.customBaseLsp !== null &&
    Number.isFinite(options.customBaseLsp)
  ) {
    return {
      baseLsp: Math.round(Math.max(400, Math.min(1800, options.customBaseLsp))),
      stageFactor,
      baseSourceLabel: '사용자 지정 Base_LSP',
    };
  }
  if (
    options?.strategyBaseLsp !== undefined &&
    options.strategyBaseLsp !== null &&
    Number.isFinite(options.strategyBaseLsp)
  ) {
    return {
      baseLsp: Math.round(Math.max(400, Math.min(1800, options.strategyBaseLsp * stageFactor))),
      stageFactor,
      baseSourceLabel: `일일 전략(${stageId}×${periodId})`,
    };
  }
  const period = PERIODS_9P.find((p) => p.id === periodId) ?? PERIODS_9P[4];
  return {
    baseLsp: Math.round(Math.max(400, Math.min(1800, period.dynamic_lsp * stageFactor))),
    stageFactor,
    baseSourceLabel: `${stageId}×${periodId} 기준`,
  };
}

/**
 * 동적 광포화점 실시간 연산:
 * Dynamic LSP = Base_LSP * K_temp * K_co2 * K_vpd
 */
export function calcDynamicLsp(
  params: {
    t_in: number;
    rh_in: number;
    co2_in?: number | null;
    altitude_m?: number;
  },
  stageId: string,
  periodId: string,
  options?: { strategyBaseLsp?: number | null; customBaseLsp?: number | null }
): DynamicLspBreakdown {
  const pLocal = calcLocalPressureHpa(params.altitude_m ?? 36.0);
  const { vpd_kpa: vpdKpa } = calcHumidityRatio(params.rh_in, params.t_in, pLocal);
  const { baseLsp, stageFactor, baseSourceLabel } = calcBaseLsp(stageId, periodId, options);
  const kTemp = calcKTempForLsp(params.t_in);
  const { kCo2, co2Ppm } = calcKCo2ForLsp(params.co2_in);
  const kVpd = calcKVpdForLsp(vpdKpa);
  const rawLsp = baseLsp * kTemp * kCo2 * kVpd;
  const dynamicLsp = Math.round(Math.max(400, Math.min(1800, rawLsp)));

  return {
    baseLsp,
    stageFactor,
    baseSourceLabel,
    tIn: params.t_in,
    rhIn: params.rh_in,
    vpdKpa: roundTo(vpdKpa, 2),
    co2Ppm,
    kTemp,
    kCo2,
    kVpd,
    rawLsp: roundTo(rawLsp, 1),
    dynamicLsp,
  };
}

