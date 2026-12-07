import {
  CladdingTypeId,
  EnvInput,
  MASTER_SCHEMA_VERSION,
  PAI_OPTIMAL_RANGES,
  PERIODS_9P,
  STAGE_LSP_FACTORS,
  STAGES_9S,
  SimulationOutput,
  calcCwsi,
  calcDefaultPpfdTarget,
  calcEnthalpyKjKg,
  calcHumidityRatio,
  calcLocalPressureHpa,
  calcPollinationActivityIndex,
  calcPollenViabilityIndex,
  resolveWindThresholds,
  simulateStep,
  solveRhFromVpdKpa,
} from './enthalpyEngine';

export { MASTER_SCHEMA_VERSION };

/**
 * 텍사스 통합 마스터코드 v4.8.1 (4.1·4.3·4.4절) 표준 변수코드 목록
 * 모든 변수는 [변수명] / [st_변수명] 1:1 쌍을 가진다.
 */
export const MASTER_CORE_VARIABLES = [
  'enthalpy_in',
  'enthalpy_out',
  'enthalpy_target',
  'enthalpy_diff',
  'humidity_abs_in',
  'humidity_abs_out',
  'vpd_mean',
  'vpd_max',
  'vpd_out',
  't_mean',
  't_dry',
  't_leaf',
  'cwsi',
  'dli_daily',
  'rh_mean',
  'co2_in',
  'solar_rad_out',
  'layer1_code',
  'layer2_code',
  'layer3_code',
  'screen1_pos',
  'screen2_pos',
  'vent_base_pct',
  'vent_target_pct',
  'vent_target_angle',
  'vent_leeward_pos',
  'vent_windward_pos',
  'p_band_h',
  'vent_max_angle',
  'pai_score',
  'pai_temp_fit',
  'pai_rh_fit',
  'pai_vpd_fit',
  'pvi_score',
  'high_temp_hours_10d',
  'dew_point',
  'dew_margin',
  'condensation_risk',
  'tr_index',
  'cum_pn_8w',
] as const;

export type MasterCoreVariable = (typeof MASTER_CORE_VARIABLES)[number];
export type StandardCoreVariable = `st_${MasterCoreVariable}`;

export const STANDARD_CORE_VARIABLES: readonly StandardCoreVariable[] =
  MASTER_CORE_VARIABLES.map((v) => `st_${v}` as StandardCoreVariable);

export const MASTER_JOIN_KEYS = ['zone_id', 'week_no', 'timestamp', 'date'] as const;

/**
 * 레거시/상이 변수명 → 마스터 변수코드(v4.8.1) 정규화 매핑 테이블
 * - tr_ratio / st_tr_ratio -> tr_index / st_tr_index
 * - cum_p_n_8w / st_cum_p_n_8w -> cum_pn_8w / st_cum_pn_8w
 * - t_avg / temp_avg -> t_mean, env_temp_dry / t_in / temp_dry -> t_dry
 * - 기존 env_* / ctrl_* 접두사 및 시뮬레이터 내부 별칭 포함
 */
export const LEGACY_ALIAS_MAP: Record<string, string> = {
  // 조인 키 별칭
  zone: 'zone_id',
  week: 'week_no',
  week_num: 'week_no',

  // 중복·상이 표기 통일
  tr_ratio: 'tr_index',
  st_tr_ratio: 'st_tr_index',
  cum_p_n_8w: 'cum_pn_8w',
  cum_pn8w: 'cum_pn_8w',
  st_cum_p_n_8w: 'st_cum_pn_8w',
  st_cum_pn8w: 'st_cum_pn_8w',
  t_avg: 't_mean',
  temp_avg: 't_mean',
  t24: 't_mean',
  t24_avg: 't_mean',
  st_t_avg: 'st_t_mean',
  st_temp_avg: 'st_t_mean',
  st_t24: 'st_t_mean',

  // 4.1·4.3·4.4 레거시 env_* / ctrl_* / 내부 변수 별칭
  env_enthalpy_in: 'enthalpy_in',
  h_in: 'enthalpy_in',
  env_enthalpy_out: 'enthalpy_out',
  h_out: 'enthalpy_out',
  env_enthalpy_target: 'enthalpy_target',
  h_target: 'enthalpy_target',
  env_enthalpy_diff: 'enthalpy_diff',
  enthalpy_diff_report: 'enthalpy_diff',
  env_humidity_abs_in: 'humidity_abs_in',
  env_humidity_abs: 'humidity_abs_in',
  x_in: 'humidity_abs_in',
  env_humidity_abs_out: 'humidity_abs_out',
  x_out: 'humidity_abs_out',
  env_humidity_abs_target: 'humidity_abs_target',
  env_humidity_abs_tgt: 'humidity_abs_target',
  x_target: 'humidity_abs_target',
  env_vpd: 'vpd_mean',
  vpd_in: 'vpd_mean',
  vpd_in_kpa: 'vpd_mean',
  vpd: 'vpd_mean',
  vpd_out_kpa: 'vpd_out',
  env_temp_dry: 't_dry',
  temp_dry: 't_dry',
  t_in: 't_dry',
  env_crop_temp: 't_leaf',
  t_leaf_c: 't_leaf',
  t_crop: 't_leaf',
  env_cwsi: 'cwsi',
  env_dli: 'dli_daily',
  dli: 'dli_daily',
  env_rh: 'rh_mean',
  rh_in: 'rh_mean',
  rh: 'rh_mean',
  co2: 'co2_in',
  co2_ppm: 'co2_in',
  rad: 'solar_rad_out',
  rad_out: 'solar_rad_out',
  solar_rad: 'solar_rad_out',
  ctrl_layer1_code: 'layer1_code',
  ctrl_layer2_code: 'layer2_code',
  ctrl_layer3_code: 'layer3_code',
  ctrl_screen1_pos: 'screen1_pos',
  screen1_pct: 'screen1_pos',
  ctrl_screen2_pos: 'screen2_pos',
  screen2_pct: 'screen2_pos',
  roof_vent_pct: 'vent_target_pct',
  vent_open_pct: 'vent_target_pct',
  vent_pct: 'vent_target_pct',
  pai: 'pai_score',
  pai_temp_score: 'pai_temp_fit',
  pai_rh_score: 'pai_rh_fit',
  pai_vpd_score: 'pai_vpd_fit',
  pvi: 'pvi_score',
  peak_over_32_hours: 'high_temp_hours_10d',
  peak_over_32h: 'high_temp_hours_10d',
  t_dew: 'dew_point',
  t_dew_in_c: 'dew_point',
  dew_margin_c: 'dew_margin',
  delta_t_dew: 'dew_margin',
  env_ach: 'ach',
  env_pressure_local: 'pressure_local',
  env_vapor_pressure_kpa: 'vapor_pressure_kpa',
  ctrl_actuator_priority: 'actuator_priority',
};

export interface StandardBaselineRow {
  schema_version: typeof MASTER_SCHEMA_VERSION;
  zone_id: string;
  week_no: number;
  stage_id: string;
  period_id: string;
  st_enthalpy_in: number;
  st_enthalpy_out: number;
  st_enthalpy_target: number;
  st_enthalpy_diff: number;
  st_humidity_abs_in: number;
  st_humidity_abs_out: number;
  st_vpd_mean: number;
  st_vpd_max: number;
  st_vpd_out: number;
  st_t_mean: number;
  st_t_dry: number;
  st_t_leaf: number;
  st_cwsi: number;
  st_dli_daily: number;
  st_rh_mean: number;
  st_co2_in: number;
  st_solar_rad_out: number;
  st_layer1_code: string;
  st_layer2_code: string;
  st_layer3_code: string;
  st_screen1_pos: number;
  st_screen2_pos: number;
  st_vent_base_pct: number;
  st_vent_target_pct: number;
  st_vent_target_angle: number;
  st_vent_leeward_pos: number;
  st_vent_windward_pos: number;
  st_p_band_h: number;
  st_vent_max_angle: number;
  st_pai_score: number;
  st_pai_temp_fit: number;
  st_pai_rh_fit: number;
  st_pai_vpd_fit: number;
  st_pvi_score: number;
  st_high_temp_hours_10d: number;
  st_dew_point: number;
  st_dew_margin: number;
  st_condensation_risk: boolean;
  st_tr_index: number;
  st_cum_pn_8w: number;
}

export interface HvacStateExchangeJson {
  schema_version: typeof MASTER_SCHEMA_VERSION;
  app_module: '4.1_4.3_4.4_enthalpy_climate_ctrl';
  zone_id: string;
  week_no: number;
  timestamp: string;
  date: string;
  stage_id: string;
  period_id: string;
  enthalpy_in: number;
  enthalpy_out: number;
  enthalpy_target: number;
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
  ach: number;
  mode_code: 'Mode A' | 'Mode B' | 'Mode C' | 'Mode D';
  actuators: {
    boiler_heating: boolean;
    heat_pump_dehumidify: boolean;
    fog_pulse: boolean;
    circulation_fan: boolean;
    actuator_priority: number;
  };
  standards: StandardBaselineRow;
}

export interface HvacActuatorCalibJson {
  schema_version: typeof MASTER_SCHEMA_VERSION;
  calib_module: 'hvac_actuator_calib';
  zone_id: string;
  updated_at: string;
  site_calibration: {
    altitude_m: number;
    cladding_type: CladdingTypeId;
  };
  vent_calibration: {
    p_band_h: number;
    vent_max_angle: number;
    max_vent_step_pct: number;
    leeward_wind_threshold_ms: number;
    wind_caution_threshold_ms: number;
    wind_caution_vent_cap_pct: number;
    high_wind_threshold_ms: number;
    high_wind_vent_cap_pct: number;
    leeward_windward_ratio: number;
    high_wind_windward_ratio: number;
    mode_a_min_vent_pct: number;
    mode_a_micro_dehum_min_pct: number;
  };
  screen_calibration: {
    screen1_shade_rad_threshold: number;
    screen1_shade_pos_pct: number;
    screen1_night_insulation_pos_pct: number;
    screen2_night_pos_pct: number;
    screen2_micro_gap_pos_pct: number;
    screen_wind_tension_pos_pct: number;
  };
  safety_and_policy: {
    dew_margin_threshold_c: number;
    allow_mechanical_cooling: boolean;
  };
}

const STAGE_DEFAULT_WEEK: Record<string, number> = {
  S1: 1,
  S2: 4,
  S3: 6,
  S4: 8,
  S5: 10,
  S6: 12,
  S7: 14,
  S8: 18,
  S9: 26,
};

const PERIOD_BASE_CO2: Record<string, number> = {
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

const PERIOD_RAD_WM2: Record<string, number> = {
  P1: 0,
  P2: 15,
  P3: 240,
  P4: 540,
  P5: 760,
  P6: 680,
  P7: 280,
  P8: 0,
  P9: 0,
};

const roundN = (v: number, digits: number): number => {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
};

/**
 * 9S × 9P 기준선 1행(st_* 1:1 쌍) 산출
 */
export function buildStandardBaselineRow(
  stageId: string,
  periodId: string,
  zoneId = 'Z-TX-01',
  weekNo?: number,
  altitudeM = 36.0
): StandardBaselineRow {
  const stage = STAGES_9S.find((s) => s.id === stageId) ?? STAGES_9S[7];
  const period = PERIODS_9P.find((p) => p.id === periodId) ?? PERIODS_9P[4];
  const resolvedWeek = weekNo ?? STAGE_DEFAULT_WEEK[stage.id] ?? 14;

  const tTarget = roundN(period.t_base + stage.t_offset, 1);
  const vpdTarget = roundN(Math.max(0.4, Math.min(1.6, stage.vpd_target + period.vpd_offset)), 2);
  const rhTarget = roundN(solveRhFromVpdKpa(tTarget, vpdTarget), 1);
  const radStd = PERIOD_RAD_WM2[period.id] ?? 0;
  const co2Std = PERIOD_BASE_CO2[period.id] ?? 600;
  const pLocal = calcLocalPressureHpa(altitudeM);

  // 기준선 외기 참조 조건 (주간 쾌적 외기 vs 야간 저온 외기)
  const tOutStd = period.is_night ? roundN(tTarget - 5.5, 1) : roundN(tTarget - 1.5, 1);
  const rhOutStd = period.is_night ? 70.0 : 55.0;

  const stdInput: EnvInput = {
    zone_id: zoneId,
    week_no: resolvedWeek,
    t_in: tTarget,
    rh_in: rhTarget,
    t_out: tOutStd,
    rh_out: rhOutStd,
    rad: radStd,
    wind_speed: 3.5,
    is_raining: false,
    t_target: tTarget,
    vpd_target: vpdTarget,
    rh_target: rhTarget,
    ppfd_target: calcDefaultPpfdTarget(stage.id, period.id),
    t_leaf: roundN(tTarget - 0.8, 1),
    ppfd: Math.round(radStd * 1.75),
    dynamic_lsp: Math.round(period.dynamic_lsp * (STAGE_LSP_FACTORS[stage.id] ?? 1.0)),
    is_night: period.is_night,
    latent_excess: false,
    hvac_cooling_active: false,
    altitude_m: altitudeM,
    prev_vent_pct: 0,
    max_vent_step_pct: 10,
    leeward_wind: false,
    rad_spike: false,
    co2_in: co2Std,
    p_band_h: 10.0,
    vent_max_angle: 40.0,
    allow_mechanical_cooling: false,
  };

  const simOut = simulateStep(stdInput, {
    zoneId,
    weekNo: resolvedWeek,
    stageId: stage.id,
    periodId: period.id,
  });

  const inProps = calcHumidityRatio(rhTarget, tTarget, pLocal);
  const outProps = calcHumidityRatio(rhOutStd, tOutStd, pLocal);
  const hIn = calcEnthalpyKjKg(tTarget, inProps.x);
  const hOut = calcEnthalpyKjKg(tOutStd, outProps.x);
  const tLeafStd = roundN(tTarget - 0.8, 1);
  const dewMarginStd = roundN(tLeafStd - inProps.t_dew, 2);

  // 일주기 평균온도 st_t_mean 및 최대 VPD st_vpd_max (9P 전체 평균/최대 기반)
  const pMeanTemp = roundN(
    PERIODS_9P.reduce((acc, p) => acc + p.t_base + stage.t_offset, 0) / PERIODS_9P.length,
    1
  );
  const pNightMin = roundN(
    Math.min(...PERIODS_9P.filter((p) => p.is_night).map((p) => p.t_base + stage.t_offset)),
    1
  );
  const pMaxVpd = roundN(
    Math.max(
      ...PERIODS_9P.map((p) => Math.max(0.4, Math.min(1.6, stage.vpd_target + p.vpd_offset)))
    ),
    2
  );
  const highTempHoursStd = pMaxVpd > 1.25 && stage.t_offset >= 1.5 ? 0.5 : 0.0;

  // 표준 PAI(주간 기준선) & PVI
  const paiStd = calcPollinationActivityIndex(
    Math.max(PAI_OPTIMAL_RANGES.tempMinC, Math.min(PAI_OPTIMAL_RANGES.tempMaxC, tTarget)),
    Math.max(PAI_OPTIMAL_RANGES.rhMinPct, Math.min(PAI_OPTIMAL_RANGES.rhMaxPct, rhTarget)),
    Math.max(PAI_OPTIMAL_RANGES.vpdMinKpa, Math.min(PAI_OPTIMAL_RANGES.vpdMaxKpa, vpdTarget)),
    period.is_night
  );
  const pviStd = calcPollenViabilityIndex({
    t24AvgC: pMeanTemp,
    tNightMinC: pNightMin,
    peakOver32Hours: highTempHoursStd,
  });

  const dliStd = roundN(((radStd * 1.75) * 36000) / 1_000_000, 2);
  const trIndexStd = roundN(0.96 * (STAGE_LSP_FACTORS[stage.id] ?? 1.0), 3);
  const cumPn8wStd = roundN(
    Math.max(120, (STAGE_LSP_FACTORS[stage.id] ?? 1.0) * 1650 * (co2Std / 650)),
    1
  );

  return {
    schema_version: MASTER_SCHEMA_VERSION,
    zone_id: zoneId,
    week_no: resolvedWeek,
    stage_id: stage.id,
    period_id: period.id,
    st_enthalpy_in: roundN(hIn.total, 2),
    st_enthalpy_out: roundN(hOut.total, 2),
    st_enthalpy_target: roundN(hIn.total, 2),
    st_enthalpy_diff: 0.0,
    st_humidity_abs_in: roundN(inProps.x, 5),
    st_humidity_abs_out: roundN(outProps.x, 5),
    st_vpd_mean: roundN(inProps.vpd_kpa, 2),
    st_vpd_max: pMaxVpd,
    st_vpd_out: roundN(outProps.vpd_kpa, 2),
    st_t_mean: pMeanTemp,
    st_t_dry: tTarget,
    st_t_leaf: tLeafStd,
    st_cwsi: calcCwsi(tTarget, tLeafStd, inProps.vpd_kpa),
    st_dli_daily: dliStd,
    st_rh_mean: rhTarget,
    st_co2_in: co2Std,
    st_solar_rad_out: radStd,
    st_layer1_code: simOut.report.layer1_code,
    st_layer2_code: simOut.report.layer2_code,
    st_layer3_code: simOut.report.layer3_code,
    st_screen1_pos: simOut.layer3.screen1_pct,
    st_screen2_pos: simOut.layer3.screen2_pct,
    st_vent_base_pct: simOut.report.vent_base_pct,
    st_vent_target_pct: simOut.layer3.roof_vent_pct,
    st_vent_target_angle: simOut.report.vent_target_angle,
    st_vent_leeward_pos: simOut.report.vent_leeward_pos,
    st_vent_windward_pos: simOut.report.vent_windward_pos,
    st_p_band_h: 10.0,
    st_vent_max_angle: 40.0,
    st_pai_score: paiStd.score,
    st_pai_temp_fit: paiStd.tempScore,
    st_pai_rh_fit: paiStd.rhScore,
    st_pai_vpd_fit: paiStd.vpdScore,
    st_pvi_score: pviStd.score,
    st_high_temp_hours_10d: highTempHoursStd,
    st_dew_point: roundN(inProps.t_dew, 2),
    st_dew_margin: dewMarginStd,
    st_condensation_risk: dewMarginStd < 1.5,
    st_tr_index: trIndexStd,
    st_cum_pn_8w: cumPn8wStd,
  };
}

/**
 * hvac_state.json (앱 간 교환용 JSON, schema_version: "4.8.1") 생성
 * - 액추에이터/스크린 전용 캘리브레이션(p_band_h, vent_max_angle 등)은 hvac_actuator_calib.json으로 분리
 */
export function buildHvacStateJson(
  input: EnvInput,
  output: SimulationOutput,
  stageId: string,
  periodId: string
): HvacStateExchangeJson {
  const dd = output.data_dictionary;
  const standards = buildStandardBaselineRow(
    stageId,
    periodId,
    dd.zone_id,
    dd.week_no,
    input.altitude_m
  );

  return {
    schema_version: MASTER_SCHEMA_VERSION,
    app_module: '4.1_4.3_4.4_enthalpy_climate_ctrl',
    zone_id: dd.zone_id,
    week_no: dd.week_no,
    timestamp: dd.timestamp,
    date: dd.date,
    stage_id: stageId,
    period_id: periodId,
    enthalpy_in: dd.enthalpy_in,
    enthalpy_out: dd.enthalpy_out,
    enthalpy_target: dd.enthalpy_target,
    enthalpy_diff: dd.enthalpy_diff,
    humidity_abs_in: dd.humidity_abs_in,
    humidity_abs_out: dd.humidity_abs_out,
    humidity_abs_target: dd.humidity_abs_target,
    vpd_mean: dd.vpd_mean,
    vpd_max: dd.vpd_max,
    vpd_out: dd.vpd_out,
    t_mean: dd.t_mean,
    t_dry: dd.t_dry,
    t_leaf: dd.t_leaf,
    cwsi: dd.cwsi,
    dli_daily: dd.dli_daily,
    rh_mean: dd.rh_mean,
    co2_in: dd.co2_in,
    solar_rad_out: dd.solar_rad_out,
    layer1_code: dd.layer1_code,
    layer2_code: dd.layer2_code,
    layer3_code: dd.layer3_code,
    screen1_pos: dd.screen1_pos,
    screen2_pos: dd.screen2_pos,
    vent_base_pct: dd.vent_base_pct,
    vent_target_pct: dd.vent_target_pct,
    vent_target_angle: dd.vent_target_angle,
    vent_leeward_pos: dd.vent_leeward_pos,
    vent_windward_pos: dd.vent_windward_pos,
    pai_score: dd.pai_score,
    pai_temp_fit: dd.pai_temp_fit,
    pai_rh_fit: dd.pai_rh_fit,
    pai_vpd_fit: dd.pai_vpd_fit,
    pvi_score: dd.pvi_score,
    high_temp_hours_10d: dd.high_temp_hours_10d,
    dew_point: dd.dew_point,
    dew_margin: dd.dew_margin,
    condensation_risk: dd.condensation_risk,
    tr_index: dd.tr_index,
    cum_pn_8w: dd.cum_pn_8w,
    ach: dd.ach,
    mode_code: output.layer2.mode_code,
    actuators: {
      boiler_heating: output.layer2.boiler_on,
      heat_pump_dehumidify: output.layer2.heat_pump_on,
      fog_pulse: output.report.fog_active,
      circulation_fan: output.report.circulation_fan_on,
      actuator_priority: dd.actuator_priority,
    },
    standards,
  };
}

/**
 * hvac_actuator_calib.json (액추에이터·스크린 전용 캘리브레이션 분리 파일) 생성
 */
export function buildHvacActuatorCalibJson(
  input: EnvInput,
  timestamp?: string
): HvacActuatorCalibJson {
  const wt = resolveWindThresholds(input);
  return {
    schema_version: MASTER_SCHEMA_VERSION,
    calib_module: 'hvac_actuator_calib',
    zone_id: input.zone_id ?? 'Z-TX-01',
    updated_at: timestamp ?? new Date().toISOString(),
    site_calibration: {
      altitude_m: input.altitude_m,
      cladding_type: wt.id,
    },
    vent_calibration: {
      p_band_h: input.p_band_h,
      vent_max_angle: input.vent_max_angle,
      max_vent_step_pct: input.max_vent_step_pct,
      leeward_wind_threshold_ms: wt.leewardThresholdMs,
      wind_caution_threshold_ms: wt.windCautionThresholdMs,
      wind_caution_vent_cap_pct: wt.windCautionVentCapPct,
      high_wind_threshold_ms: wt.windInterlockThresholdMs,
      high_wind_vent_cap_pct: 0.0,
      leeward_windward_ratio: 0.25,
      high_wind_windward_ratio: 0.0,
      mode_a_min_vent_pct: 10.0,
      mode_a_micro_dehum_min_pct: 1.0,
    },
    screen_calibration: {
      screen1_shade_rad_threshold: 700.0,
      screen1_shade_pos_pct: 45.0,
      screen1_night_insulation_pos_pct: 100.0,
      screen2_night_pos_pct: 100.0,
      screen2_micro_gap_pos_pct: 98.5,
      screen_wind_tension_pos_pct: 15.0,
    },
    safety_and_policy: {
      dew_margin_threshold_c: 1.5,
      allow_mechanical_cooling: Boolean(input.allow_mechanical_cooling),
    },
  };
}

/**
 * 레거시 키/컬럼명을 마스터 변수코드(v4.8.1)로 자동 정규화
 */
export function resolveCanonicalKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  const lower = trimmed.toLowerCase();
  if (LEGACY_ALIAS_MAP[lower]) {
    return LEGACY_ALIAS_MAP[lower];
  }
  if (lower.startsWith('st_')) {
    const inner = lower.slice(3);
    if (LEGACY_ALIAS_MAP[inner]) {
      return `st_${LEGACY_ALIAS_MAP[inner]}`;
    }
  }
  return lower;
}

export interface NormalizedAliasChange {
  from: string;
  to: string;
}

export interface NormalizedRecordResult {
  record: Record<string, string | number | boolean>;
  normalizedAliases: NormalizedAliasChange[];
}

function coercePrimitive(val: unknown): string | number | boolean {
  if (typeof val === 'boolean' || typeof val === 'number') return val;
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (s === 'true' || s === 'TRUE') return true;
  if (s === 'false' || s === 'FALSE') return false;
  if (s !== '' && !Number.isNaN(Number(s))) return Number(s);
  return s;
}

/**
 * 단일 레코드(CSV 행 또는 JSON 객체)의 레거시 별칭 자동 변환
 */
export function normalizeLegacyRecord(
  raw: Record<string, unknown>
): NormalizedRecordResult {
  const record: Record<string, string | number | boolean> = {};
  const normalizedAliases: NormalizedAliasChange[] = [];

  for (const [rawKey, rawVal] of Object.entries(raw)) {
    const canonical = resolveCanonicalKey(rawKey);
    if (canonical !== rawKey.trim()) {
      normalizedAliases.push({ from: rawKey.trim(), to: canonical });
    }
    if (record[canonical] === undefined || canonical === rawKey.trim()) {
      record[canonical] = coercePrimitive(rawVal);
    }
  }

  return { record, normalizedAliases };
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * cold_start_standards.csv 생성 (9S × 9P 전체 81행, st_ 1:1 기준선 스키마)
 */
export function exportColdStartStandardsCsv(
  zoneId = 'Z-TX-01',
  altitudeM = 36.0
): string {
  const headers: string[] = [
    'schema_version',
    'zone_id',
    'week_no',
    'stage_id',
    'period_id',
    ...STANDARD_CORE_VARIABLES,
  ];
  const lines: string[] = [headers.join(',')];

  for (const stage of STAGES_9S) {
    for (const period of PERIODS_9P) {
      const row = buildStandardBaselineRow(
        stage.id,
        period.id,
        zoneId,
        undefined,
        altitudeM
      );
      const values = headers.map((h) => escapeCsvCell((row as unknown as Record<string, unknown>)[h]));
      lines.push(values.join(','));
    }
  }

  return lines.join('\n');
}

/**
 * 현재 시뮬레이터 스냅샷을 v4.8.1 마스터 데이터 CSV (조인 키 + [변수명] / [st_변수명] 1:1 쌍)로 직렬화
 */
export function exportMasterDataCsv(
  input: EnvInput,
  output: SimulationOutput,
  stageId: string,
  periodId: string
): string {
  const stateJson = buildHvacStateJson(input, output, stageId, periodId);
  const dd = output.data_dictionary;
  const std = stateJson.standards;

  const headers: string[] = [
    'schema_version',
    'zone_id',
    'week_no',
    'timestamp',
    'date',
    'stage_id',
    'period_id',
    ...MASTER_CORE_VARIABLES,
    ...STANDARD_CORE_VARIABLES,
  ];

  const mergedRow: Record<string, unknown> = Object.assign(
    {} as Record<string, unknown>,
    dd,
    std,
    {
    schema_version: MASTER_SCHEMA_VERSION,
    zone_id: dd.zone_id,
    week_no: dd.week_no,
    timestamp: dd.timestamp,
    date: dd.date,
    stage_id: stageId,
    period_id: periodId,
  });

  const values = headers.map((h) => escapeCsvCell(mergedRow[h]));
  return `${headers.join(',')}\n${values.join(',')}`;
}

export interface ParsedMasterCsvResult {
  rows: Array<Record<string, string | number | boolean>>;
  normalizedHeaders: string[];
  normalizedAliases: NormalizedAliasChange[];
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/**
 * CSV 텍스트 파싱 및 레거시 컬럼(tr_ratio, cum_p_n_8w, t_avg, env_*, st_tr_ratio 등) 자동 정규화
 */
export function parseAndNormalizeMasterCsv(csvText: string): ParsedMasterCsvResult {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return { rows: [], normalizedHeaders: [], normalizedAliases: [] };
  }

  const rawHeaders = splitCsvLine(lines[0]).map((h) => h.trim());
  const normalizedAliases: NormalizedAliasChange[] = [];
  const normalizedHeaders = rawHeaders.map((rawH) => {
    const canon = resolveCanonicalKey(rawH);
    if (canon !== rawH) {
      normalizedAliases.push({ from: rawH, to: canon });
    }
    return canon;
  });

  const rows: Array<Record<string, string | number | boolean>> = [];
  for (let r = 1; r < lines.length; r++) {
    const cells = splitCsvLine(lines[r]);
    const rawObj: Record<string, unknown> = {};
    rawHeaders.forEach((h, idx) => {
      rawObj[h] = cells[idx] ?? '';
    });
    const normalized = normalizeLegacyRecord(rawObj);
    rows.push(normalized.record);
  }

  return { rows, normalizedHeaders, normalizedAliases };
}

/**
 * 정규화된 마스터 레코드 또는 hvac_state.json → EnvInput 패치 추출
 */
export function extractEnvPatchFromMasterRecord(
  rawRecord: Record<string, unknown>
): {
  patch: Partial<EnvInput>;
  stageId?: string;
  periodId?: string;
  normalizedAliases: NormalizedAliasChange[];
} {
  const { record, normalizedAliases } = normalizeLegacyRecord(rawRecord);
  const patch: Partial<EnvInput> = {};

  const num = (key: string): number | undefined => {
    const v = record[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  };
  const str = (key: string): string | undefined => {
    const v = record[key];
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
  };

  if (str('zone_id')) patch.zone_id = str('zone_id');
  if (num('week_no') !== undefined) patch.week_no = Math.max(1, Math.min(52, Math.round(num('week_no')!)));

  const tDry = num('t_dry') ?? num('st_t_dry');
  const rhMean = num('rh_mean') ?? num('st_rh_mean');
  const tLeaf = num('t_leaf') ?? num('st_t_leaf');
  const co2In = num('co2_in') ?? num('st_co2_in');
  const radOut = num('solar_rad_out') ?? num('st_solar_rad_out');
  const vpdTarget = num('vpd_mean') ?? num('st_vpd_mean');
  const pBandH = num('p_band_h') ?? num('st_p_band_h');
  const ventMaxAngle = num('vent_max_angle') ?? num('st_vent_max_angle');
  const trIndex = num('tr_index') ?? num('st_tr_index');
  const cumPn8w = num('cum_pn_8w') ?? num('st_cum_pn_8w');
  const dliDaily = num('dli_daily') ?? num('st_dli_daily');

  if (tDry !== undefined) patch.t_in = tDry;
  if (rhMean !== undefined) patch.rh_in = rhMean;
  if (tLeaf !== undefined) patch.t_leaf = tLeaf;
  if (co2In !== undefined) patch.co2_in = co2In;
  if (radOut !== undefined) {
    patch.rad = radOut;
    patch.ppfd = Math.round(radOut * 1.75);
  }
  if (vpdTarget !== undefined && record['st_vpd_mean'] !== undefined && record['vpd_mean'] === undefined) {
    patch.vpd_target = Number(record['st_vpd_mean']);
  }
  const rhTargetRec = num('rh_target');
  const ppfdTargetRec = num('ppfd_target');
  if (rhTargetRec !== undefined) patch.rh_target = rhTargetRec;
  if (ppfdTargetRec !== undefined) patch.ppfd_target = ppfdTargetRec;
  if (pBandH !== undefined) patch.p_band_h = pBandH;
  if (ventMaxAngle !== undefined) patch.vent_max_angle = ventMaxAngle;
  if (trIndex !== undefined) patch.tr_index = trIndex;
  if (cumPn8w !== undefined) patch.cum_pn_8w = cumPn8w;
  if (dliDaily !== undefined) patch.dli_daily = dliDaily;

  return {
    patch,
    stageId: str('stage_id'),
    periodId: str('period_id'),
    normalizedAliases,
  };
}

/**
 * hvac_actuator_calib.json → EnvInput 캘리브레이션 패치 추출
 */
export function extractEnvPatchFromCalibJson(calib: Partial<HvacActuatorCalibJson>): Partial<EnvInput> {
  const patch: Partial<EnvInput> = {};
  if (calib.zone_id) patch.zone_id = calib.zone_id;
  if (calib.site_calibration?.altitude_m !== undefined) {
    patch.altitude_m = calib.site_calibration.altitude_m;
  }
  if (calib.site_calibration?.cladding_type !== undefined) {
    patch.cladding_type = calib.site_calibration.cladding_type;
  }
  if (calib.vent_calibration?.p_band_h !== undefined) {
    patch.p_band_h = calib.vent_calibration.p_band_h;
  }
  if (calib.vent_calibration?.vent_max_angle !== undefined) {
    patch.vent_max_angle = calib.vent_calibration.vent_max_angle;
  }
  if (calib.vent_calibration?.max_vent_step_pct !== undefined) {
    patch.max_vent_step_pct = calib.vent_calibration.max_vent_step_pct;
  }
  if (calib.vent_calibration?.leeward_wind_threshold_ms !== undefined) {
    patch.leeward_wind_threshold_ms = calib.vent_calibration.leeward_wind_threshold_ms;
  }
  if (calib.vent_calibration?.wind_caution_threshold_ms !== undefined) {
    patch.wind_caution_threshold_ms = calib.vent_calibration.wind_caution_threshold_ms;
  }
  if (calib.vent_calibration?.wind_caution_vent_cap_pct !== undefined) {
    patch.wind_caution_vent_cap_pct = calib.vent_calibration.wind_caution_vent_cap_pct;
  }
  if (calib.vent_calibration?.high_wind_threshold_ms !== undefined) {
    patch.wind_interlock_threshold_ms = calib.vent_calibration.high_wind_threshold_ms;
  }
  if (calib.safety_and_policy?.allow_mechanical_cooling !== undefined) {
    patch.allow_mechanical_cooling = calib.safety_and_policy.allow_mechanical_cooling;
  }
  return patch;
}
