export const PYTHON_ENGINE_CODE = `"""
enthalpy_ventilation_engine.py
---------------------------------------------------------------------------
[엔탈피_보고서.pdf & 1분 주기 스마트 온실 공조 엔진 통합 구현]
- Layer 1: 습공기 물성(고도 보정 P_local, e_s, e, x) 및 엔탈피(h = 현열 + 잠열) 진단
           + AC-01~AC-14 열역학 코어 상태 판정
- Layer 2: 최우선 안전 인터락 분리(강우 R: 천창 0% 긴급 전폐 > 강풍 W: 천창 15% 상한)
           + 결로 위험·야간 과습 Mode C 우선 분기 + P1~P4 금지 조합 강제 치환(Inhibit & Promote)
- Layer 3: 스크린 1·2 개도율(강풍 텐션 유지, 야간 Micro-gap 포함), 천창 개도율(Rate Limit + 미세 배습),
           등엔탈피 고압 포그(AC-03/04/11/13), 6대 구동기 요약(actuators), 보고서(report) 및 통합 Data Dictionary 반환
"""

from dataclasses import dataclass
import math


@dataclass
class EnvInput:
    t_in: float          # 실내 건구온도 (°C) -> env_temp_dry
    rh_in: float         # 실내 상대습도 (%) -> env_rh
    t_out: float         # 외기 건구온도 (°C)
    rh_out: float        # 외기 상대습도 (%)
    rad: float           # 외부 일사량 (W/m^2) -> solar_rad_out
    wind_speed: float    # 외기 풍속 (m/s)
    is_raining: bool     # 강우 여부 (Layer 3 코드 R -> 천창 0% 긴급 전폐)
    t_target: float      # 9S-9P 목표 온도 (°C)
    vpd_target: float    # 9S-9P 목표 VPD (kPa)
    t_leaf: float | None = None        # 엽온 (°C, 미입력 시 t_in - 1.0 추정) -> env_crop_temp
    ppfd: float | None = None          # 실측 PPFD (umol/m^2/s)
    dynamic_lsp: float = 1200.0        # 동적 광포화점 (umol/m^2/s)
    is_night: bool = False             # 야간/보온 시간대(P8~P9 / P9~P3) 여부
    latent_excess: bool = False        # 실내 절대습도(x_in) 상한 초과 여부
    hvac_cooling_active: bool = False  # 히트펌프 냉방/제습 수동·외부 가동 여부
    altitude_m: float = 36.0           # 온실 고도 (텍사스 실리 약 36m)
    prev_vent_pct: float = 0.0         # 직전 천창 개도율 (%)
    max_vent_step_pct: float = 10.0    # 1주기당 천창 최대 변화율 (%p)
    # [보고서 확장 매핑 필드]
    leeward_wind: bool = False         # 맞바람 감지 여부 (Layer 3 코드 L)
    rad_spike: bool = False            # 일사 급증 감지 여부 (Layer 3 코드 S)
    co2_in: float = 600.0              # 실내 CO2 농도 (ppm)
    p_band_h: float = 10.0             # 엔탈피 비례대 폭 (kJ/kgDA)
    vent_max_angle: float = 40.0       # 천창 물리 최대 개도 각도 (°deg)
    dli_daily: float | None = None     # 일일 누적광량 (mol/m^2/d)
    allow_mechanical_cooling: bool = False  # 실리 기본값 False(비상/수동 허용 시 가동)


def calc_local_pressure_hpa(altitude_m: float) -> float:
    """고도 보정 국소 대기압 (hPa): P_local = 1013.25 * (1 - 0.0065*alt / 288.15)^5.255"""
    return 1013.25 * ((1.0 - (0.0065 * altitude_m) / 288.15) ** 5.255)


def calc_svp_hpa(temp_c: float) -> float:
    """Tetens/Magnus 기반 포화수증기압 (hPa): e_s = 6.1078 * exp((17.27*t)/(t+237.3))"""
    return 6.1078 * math.exp((17.27 * temp_c) / (temp_c + 237.3))


def calc_dew_point_c(vp_hpa: float) -> float:
    """실제 수증기압(hPa) 기반 이슬점 온도 (°C)"""
    safe_vp = max(vp_hpa, 1e-6)
    gamma = math.log(safe_vp / 6.1078)
    return (237.3 * gamma) / (17.27 - gamma)


def calc_humidity_ratio(rh_pct: float, temp_c: float, p_local_hpa: float) -> tuple[float, float, float, float]:
    """절대습도비 x (kg/kgDA), VPD (kPa), 이슬점 (°C), 실제 수증기압 e (hPa) 산출"""
    rh_clamped = max(1.0, min(100.0, rh_pct))
    es_hpa = calc_svp_hpa(temp_c)
    e_hpa = es_hpa * (rh_clamped / 100.0)
    x = 0.622 * (e_hpa / max(p_local_hpa - e_hpa, 1.0))
    vpd_kpa = max(0.0, (es_hpa - e_hpa) / 10.0)
    t_dew = calc_dew_point_c(e_hpa)
    return x, vpd_kpa, t_dew, e_hpa


def calc_enthalpy_kj_kg(temp_c: float, x_kg_kgda: float) -> tuple[float, float, float]:
    """습공기 엔탈피 h = 1.006*t + x*(2501 + 1.84*t) 및 현열/잠열 성분 반환"""
    sensible = 1.006 * temp_c
    latent = x_kg_kgda * (2501.0 + 1.84 * temp_c)
    return sensible + latent, sensible, latent


def solve_rh_from_vpd_kpa(temp_c: float, vpd_target_kpa: float) -> float:
    """목표 온도와 목표 VPD로부터 목표 상대습도(%) 역산"""
    svp_kpa = calc_svp_hpa(temp_c) / 10.0
    if svp_kpa <= 1e-6:
        return 80.0
    rh = (1.0 - (vpd_target_kpa / svp_kpa)) * 100.0
    return max(20.0, min(98.0, rh))


def apply_rate_limit(target_pct: float, prev_pct: float, max_step: float) -> float:
    """천창 개도율 변화율 제한(Rate Limit) 적용"""
    delta = target_pct - prev_pct
    if abs(delta) <= max_step:
        return round(target_pct, 1)
    return round(prev_pct + math.copysign(max_step, delta), 1)


def resolve_report_layer1(
    inp: EnvInput,
    h_in: float,
    h_out: float,
    h_target: float,
    x_in: float,
    x_target: float,
    enthalpy_favorable: bool,
    can_dehumidify: bool,
    condensation_risk: bool,
    severe_weather: bool,
    vpd_in: float,
) -> tuple[str, str]:
    """보고서 Layer 1 열역학 코어 상태 코드(AC-01 ~ AC-14) 정밀 분류"""
    high_temp = inp.t_in > (inp.t_target + 0.5)
    low_temp = inp.t_in < (inp.t_target - 0.5)
    high_hum = (x_in > x_target * 1.03) or inp.latent_excess
    low_hum = (x_in < x_target * 0.95) or (vpd_in > max(1.2, inp.vpd_target + 0.15))

    # 1) 저온·다습 분기 (AC-10, AC-14, AC-09) — AC-14 도달 가능하도록 왜곡 조건 선행
    if low_temp and high_hum and severe_weather:
        return "AC-10", "저온·다습 혹한악천후 (폭설/비)"
    if low_temp and high_hum and (not condensation_risk) and abs(h_in - h_target) <= 4.0:
        return "AC-14", "저온·과습 왜곡 (등엔탈피 배습)"
    if condensation_risk or (low_temp and high_hum):
        return "AC-09", "저온·다습 (결로 방어 H&V)"

    # 2) 저온·건조 분기 (AC-07, AC-08)
    if low_temp and low_hum:
        if (not severe_weather) and (inp.t_out > inp.t_in) and (h_out > h_in):
            return "AC-07", "저온·건조 (자연 승온 환기)"
        return "AC-08", "저온·건조 혹한 (보온 난방)"

    # 3) 고온·고습 분기 (AC-01, AC-02)
    if high_temp and high_hum:
        if (not severe_weather) and enthalpy_favorable and can_dehumidify:
            return "AC-01", "고온·고습 (자연환기 가능)"
        return "AC-02", "고온·고습 피크 (기계냉방)"

    # 4) 고온·건조 분기 (AC-04, AC-13, AC-03) — 외기 악성(h_out >= h_in) 또는 악천후 시 AC-04 우선
    if high_temp and low_hum:
        if (not enthalpy_favorable) or severe_weather:
            return "AC-04", "고온·건조 악성 (밀폐 복합)"
        if abs(h_in - h_target) <= 4.0 and vpd_in > (inp.vpd_target + 0.25):
            return "AC-13", "고온·건조 왜곡 (등엔탈피 치환)"
        return "AC-03", "고온·건조 (등엔탈피 포그)"

    # 5) 적온·과습 / 적온·건조 (AC-05, AC-06, AC-11)
    if (not high_temp) and (not low_temp) and high_hum:
        if can_dehumidify and (not inp.is_raining):
            return "AC-05", "적온·과습 (자연 패시브 배습)"
        return "AC-06", "적온·과습 침투 (밀폐 제습)"
    if (not high_temp) and (not low_temp) and low_hum:
        return "AC-11", "적온·건조 (순수 포그 가습)"

    # 6) 단순 저온/고온 보완 및 이상 균형(AC-12)
    if low_temp:
        return "AC-08", "저온·건조 혹한 (보온 난방)"
    if high_temp:
        if (not severe_weather) and enthalpy_favorable:
            return "AC-01", "고온·고습 (자연환기 가능)"
        return "AC-02", "고온·고습 피크 (기계냉방)"

    return "AC-12", "완전 이상 균형 (대기 Standby)"


def resolve_report_layer2(screen1_pct: float, screen2_pct: float) -> str:
    """스크린 1·2 상태에 따른 보고서 Layer 2 포지션 코드(P1~P4) 매핑"""
    s1_on = screen1_pct > 0.0
    s2_on = screen2_pct > 0.0
    if s1_on and s2_on:
        return "P4"
    if s1_on and not s2_on:
        return "P3"
    if not s1_on and s2_on:
        return "P2"
    return "P1"


def resolve_report_layer2_label(layer2_code: str) -> str:
    """보고서 Layer 2 포지션 코드 설명 라벨 반환"""
    labels = {
        "P4": "P4 [S1 / S2] 태양광 차단 및 이중 보온",
        "P3": "P3 [S1 / 0] 태양광 50% 차단 · 상부 배습",
        "P2": "P2 [0 / S2] 산광 분산 및 보온·투습",
        "P1": "P1 [0 / 0] 자연광 투과 상태",
    }
    return labels.get(layer2_code, "P1 [0 / 0] 자연광 투과 상태")


def resolve_report_layer3(inp: EnvInput) -> str:
    """외부 기상 인터락 코드(N, R, W, L, S 조합)"""
    r = inp.is_raining
    w = inp.wind_speed >= 15.0
    l = inp.leeward_wind
    s = inp.rad_spike or (inp.rad > 900.0)
    if not (r or w or l or s):
        return "N"
    if (not r) and (not w) and l and s:
        return "S/L"
    code = ""
    if r:
        code += "R"
    if w:
        code += "W"
    if l and not w:
        code += "L"
    if s:
        code += "S"
    return code or "N"


def resolve_report_layer3_label(inp: EnvInput, layer3_code: str) -> str:
    """보고서 Layer 3 기상 인터락 설명 라벨 반환"""
    if inp.is_raining:
        return f"{layer3_code} (R 최우선: 강우 천창 0% 긴급 전폐)"
    if inp.wind_speed >= 15.0:
        return f"{layer3_code} (W 우선: 강풍 15% 상한 및 텐션 유지)"
    if layer3_code == "S/L":
        return "S/L (맞바람 풍하측 배기 + 차광 동시)"
    if layer3_code == "L":
        return "L (Leeward: 풍상측 폐쇄·풍하측 벤츄리 배기)"
    if layer3_code == "S":
        return "S (Spike: 일사 급증 피드포워드 차광)"
    return "N (Normal) 정상 기상"


def simulate_step(inp: EnvInput) -> dict:
    p_local = calc_local_pressure_hpa(inp.altitude_m)

    # ── Layer 1: 상태 및 현열·잠열 에너지 진단 ──────────────────────────────────
    x_in, vpd_in, t_dew_in, e_in_hpa = calc_humidity_ratio(inp.rh_in, inp.t_in, p_local)
    x_out, vpd_out, _, _ = calc_humidity_ratio(inp.rh_out, inp.t_out, p_local)
    rh_target = solve_rh_from_vpd_kpa(inp.t_target, inp.vpd_target)
    x_target, _, _, _ = calc_humidity_ratio(rh_target, inp.t_target, p_local)

    h_in, h_in_s, h_in_l = calc_enthalpy_kj_kg(inp.t_in, x_in)
    h_out, h_out_s, h_out_l = calc_enthalpy_kj_kg(inp.t_out, x_out)
    h_target, h_target_s, h_target_l = calc_enthalpy_kj_kg(inp.t_target, x_target)

    # delta_h = h_target - h_in (양수: 가열/가습 투입, 음수: 냉각/제습 배출)
    # env_enthalpy_diff = h_in - h_target (보고서 표준 Data Dictionary 기준, 부호 반대)
    delta_h = h_target - h_in
    env_enthalpy_diff = h_in - h_target
    delta_qs = h_target_s - h_in_s
    delta_ql = h_target_l - h_in_l

    total_abs = abs(delta_qs) + abs(delta_ql)
    sensible_share_pct = round((abs(delta_qs) / total_abs) * 100.0, 1) if total_abs > 1e-6 else 50.0
    latent_share_pct = round(100.0 - sensible_share_pct, 1)

    can_cool_by_temp = inp.t_out < inp.t_in
    can_dehumidify = x_out < x_in
    enthalpy_favorable = h_out < h_in

    t_leaf = inp.t_leaf if inp.t_leaf is not None else (inp.t_in - 1.0)
    dew_margin_c = t_leaf - t_dew_in
    condensation_risk = dew_margin_c < 1.5
    high_wind = inp.wind_speed >= 15.0
    severe_weather = inp.is_raining or high_wind

    layer1_code, layer1_label = resolve_report_layer1(
        inp, h_in, h_out, h_target, x_in, x_target,
        enthalpy_favorable, can_dehumidify, condensation_risk, severe_weather, vpd_in
    )

    # ── Layer 2: 최우선 안전 인터락 분리 및 공조 모드(A~D) 분기 ─────────────────
    safety_overrides = []
    if inp.is_raining:
        safety_overrides.append("RAIN_EMERGENCY_CLOSE_0PCT")
    if high_wind:
        safety_overrides.append("HIGH_WIND_CAP_15PCT")
    if condensation_risk:
        safety_overrides.append("CONDENSATION_RISK_DEHUM_HEAT")

    night_over_humid = inp.is_night and ((x_in > x_target) or inp.latent_excess)
    need_cooling_or_dehum = (inp.t_in > inp.t_target) or (x_in > x_target)
    mech_cool_allowed = bool(inp.hvac_cooling_active or inp.allow_mechanical_cooling)

    if condensation_risk or (inp.t_in < inp.t_target and x_in > x_target) or night_over_humid:
        mode = "Mode C (저온·고습 제습 난방)"
        mode_code = "Mode C"
        heat_pump_on = inp.is_raining or (not can_dehumidify)
        boiler_on = True
    elif inp.is_night:
        mode = "Mode D (야간 보온·에너지 보존)"
        mode_code = "Mode D"
        heat_pump_on = False
        boiler_on = inp.t_in < (inp.t_target - 1.0)
    elif (not severe_weather) and enthalpy_favorable and can_dehumidify and need_cooling_or_dehum:
        mode = "Mode A (자연환기 냉각·제습)"
        mode_code = "Mode A"
        heat_pump_on = False
        boiler_on = False
    else:
        mode = "Mode B (고온다습/Muggy 공조 냉방·응축 제습)"
        mode_code = "Mode B"
        heat_pump_on = need_cooling_or_dehum and mech_cool_allowed
        boiler_on = False

    # ── Layer 3: 스크린 1·2 (강풍 텐션 유지 + P1~P4 금지 조합 치환) 및 천창 개도율 ─
    high_light = (inp.rad > 700.0) or (inp.ppfd is not None and inp.ppfd > inp.dynamic_lsp) or inp.rad_spike
    if high_light:
        screen1_pct = 100.0 if inp.t_in >= 35.0 else 45.0
    elif inp.is_night and inp.t_out <= 5.0:
        screen1_pct = 100.0
    elif high_wind:
        screen1_pct = 15.0  # 강풍 시 스크린 진동 방지 최소 텐션 유지
    else:
        screen1_pct = 0.0

    need_micro_gap = inp.latent_excess or condensation_risk or (x_in > x_target)
    if inp.is_night:
        screen2_pct = 98.5 if need_micro_gap else 100.0
    elif 500.0 <= inp.rad <= 700.0:
        screen2_pct = 100.0
    elif high_wind:
        screen2_pct = 15.0  # 강풍 시 진동 방지 최소 텐션 유지
    else:
        screen2_pct = 0.0

    # Layer 2 금지 조합 강제 치환 (Inhibit & Promote/Demote)
    screen_arbitration_note: str | None = None
    if layer1_code == "AC-01":
        # AC-01: P1[0/0] 및 P4[S1/S2] 금지 -> P3[S1/0] 승격
        changed_s1 = screen1_pct < 45.0
        changed_s2 = screen2_pct > 0.0
        if changed_s1 or changed_s2:
            screen1_pct = max(screen1_pct, 45.0)
            screen2_pct = 0.0
            screen_arbitration_note = "AC-01 중재: P1·P4 금지 → P3[S1/0] 승격 (알루미늄 차광 + 상부 배습 통로 확보)"
    elif layer1_code in ("AC-09", "AC-14"):
        # AC-09, AC-14: P4[S1/S2] 이중 밀폐 금지 -> P2[0/S2] 배습 포지션 조향
        changed_s1 = screen1_pct > 0.0
        changed_s2 = screen2_pct < 98.5
        if changed_s1 or changed_s2:
            screen1_pct = 0.0
            screen2_pct = 98.5 if need_micro_gap else max(screen2_pct, 98.5)
            s2_fmt = str(int(screen2_pct)) if screen2_pct == int(screen2_pct) else str(screen2_pct)
            screen_arbitration_note = f"{layer1_code} 중재: P4 이중 밀폐 금지 → P2[0/S2] 배습 포지션 조향 (S1=0%, S2={s2_fmt}%)"

    # 천창 개도율 산출
    sensible_req_pct = max(0.0, min(100.0, (inp.t_in - inp.t_target) * 20.0)) if can_cool_by_temp else 0.0
    latent_req_pct = max(0.0, min(100.0, max(0.0, (x_in - x_target) * 10000.0))) if can_dehumidify else 0.0
    if mode_code == "Mode C" and can_dehumidify and (not inp.is_raining) and (condensation_risk or night_over_humid):
        latent_req_pct = max(latent_req_pct, 3.0)

    raw_vent_pct = max(sensible_req_pct, latent_req_pct)

    # 최우선 안전 상한 가드: 강우(R) 0.0% > Mode D 0.0% > 강풍(W) 15.0% > 기계공조 5.0% > Mode C 5.0%
    if inp.is_raining:
        safety_cap = 0.0
        raw_vent_pct = 0.0
    elif mode_code == "Mode D":
        safety_cap = 0.0
        raw_vent_pct = 0.0
    elif high_wind:
        safety_cap = 5.0 if (heat_pump_on or inp.hvac_cooling_active) else 15.0
    elif heat_pump_on or inp.hvac_cooling_active:
        safety_cap = 5.0
    elif mode_code == "Mode C":
        safety_cap = 5.0 if can_dehumidify else 0.0
    else:
        safety_cap = 100.0

    clamped_vent_pct = min(safety_cap, raw_vent_pct)
    is_micro_dehum = (
        (layer1_code == "AC-05")
        or ((not can_cool_by_temp) and can_dehumidify)
        or (inp.t_in <= inp.t_target + 0.5 and x_in > x_target)
    )
    if mode_code == "Mode A" and clamped_vent_pct > 0.0:
        floor_pct = 1.0 if is_micro_dehum else 10.0
        clamped_vent_pct = max(floor_pct, min(safety_cap, clamped_vent_pct))

    # 강우 시 Rate Limit과 무관하게 즉시 0.0% 긴급 전폐
    if inp.is_raining:
        final_vent_pct = 0.0
    else:
        final_vent_pct = apply_rate_limit(clamped_vent_pct, inp.prev_vent_pct, inp.max_vent_step_pct)
        if high_wind:
            final_vent_pct = min(safety_cap, final_vent_pct)

    layer2_code = resolve_report_layer2(screen1_pct, screen2_pct)
    layer2_label = resolve_report_layer2_label(layer2_code)
    layer3_code = resolve_report_layer3(inp)
    layer3_label = resolve_report_layer3_label(inp, layer3_code)

    dry_or_high_vpd = (vpd_in > max(1.2, inp.vpd_target + 0.15)) or (x_in < x_target * 0.95)
    fog_eligible = (layer1_code in ("AC-03", "AC-04", "AC-11", "AC-13")) or (vpd_in > 1.2)
    fog_active = (
        (not inp.is_night)
        and (not condensation_risk)
        and (not inp.is_raining)
        and (inp.rh_in < 80.0)
        and dry_or_high_vpd
        and fog_eligible
    )

    if heat_pump_on or inp.hvac_cooling_active:
        actuator_priority = 5
        actuator_priority_label = "5순위: 기계식 냉방/제습 (최후 수단)"
    elif fog_active:
        actuator_priority = 4
        actuator_priority_label = "4순위: 고압 포그 등엔탈피 단열냉각"
    elif screen2_pct > 0.0 and screen1_pct == 0.0:
        actuator_priority = 3
        actuator_priority_label = "3순위: 스크린 2 산광·보온 및 Micro-gap"
    elif screen1_pct > 0.0:
        actuator_priority = 1
        actuator_priority_label = "1순위: 스크린 1 복사열 사전 차단 (Passive First)"
    else:
        actuator_priority = 2
        actuator_priority_label = "2순위: 천창 자연환기 (Free Cooling)"

    vent_base_pct = (
        round(max(0.0, min(100.0, ((h_in - h_target) / max(inp.p_band_h, 0.5)) * 100.0)), 1)
        if (not severe_weather) and enthalpy_favorable and (h_in > h_target)
        else 0.0
    )

    vent_target_angle = 0.0 if inp.is_raining else round((final_vent_pct / 100.0) * inp.vent_max_angle, 1)
    vent_leeward_pos = 0.0 if inp.is_raining else final_vent_pct
    vent_windward_pos = (
        0.0 if inp.is_raining
        else round(final_vent_pct * 0.35, 1) if high_wind
        else round(final_vent_pct * 0.25, 1) if inp.leeward_wind
        else final_vent_pct
    )
    ach = 0.0 if inp.is_raining else round((final_vent_pct / 100.0) * (6.0 + inp.wind_speed * 2.4), 1)
    est_ppfd = inp.ppfd if inp.ppfd is not None else (inp.rad * 1.75)
    env_dli = round(inp.dli_daily, 2) if inp.dli_daily is not None else round((est_ppfd * 36000.0) / 1_000_000.0, 2)
    circulation_fan_on = (mode_code == "Mode A") or (mode_code == "Mode C") or boiler_on

    if heat_pump_on:
        cooling_dehumidify_mode = "HEAT_PUMP_DEHUMIDIFY" if mode_code == "Mode C" else "CHILLER_COOL_DEHUMIDIFY"
    elif boiler_on and final_vent_pct > 0.0:
        cooling_dehumidify_mode = "HEATING_AND_VENTING_DEHUMIDIFY"
    elif boiler_on:
        cooling_dehumidify_mode = "BOILER_WARM_PASSIVE_SINK"
    elif fog_active:
        cooling_dehumidify_mode = "ADIABATIC_FOG_COOLING"
    elif final_vent_pct > 0.0:
        cooling_dehumidify_mode = "NATURAL_VENT_LEEWARD_ONLY" if inp.leeward_wind else "NATURAL_VENT_EXHAUST"
    elif mode_code == "Mode B" and need_cooling_or_dehum and (not mech_cool_allowed):
        cooling_dehumidify_mode = "VENT_FIRST_DEFER_CHILLER"
    else:
        cooling_dehumidify_mode = "STANDBY_0W"

    advisory_message = (
        f"[권고:{layer1_code}-{layer2_code}-{layer3_code}] "
        f"천창 {final_vent_pct:.1f}% (풍하 {vent_leeward_pos:.1f}%/풍상 {vent_windward_pos:.1f}%), "
        f"스크린1 {screen1_pct:.0f}% / 스크린2 {screen2_pct:.1f}%, "
        f"포그={'ON' if fog_active else 'OFF'}, 보일러={'ON' if boiler_on else 'OFF'}, "
        f"냉방/제습={'ON' if heat_pump_on else 'OFF'}({cooling_dehumidify_mode})"
    )

    return {
        "layer1": {
            "p_local_hpa": round(p_local, 2),
            "h_in": round(h_in, 2),
            "h_out": round(h_out, 2),
            "h_target": round(h_target, 2),
            "delta_h": round(delta_h, 2),
            "delta_qs": round(delta_qs, 2),
            "delta_ql": round(delta_ql, 2),
            "sensible_share_pct": sensible_share_pct,
            "latent_share_pct": latent_share_pct,
            "x_in": round(x_in, 5),
            "x_out": round(x_out, 5),
            "x_target": round(x_target, 5),
            "vpd_in_kpa": round(vpd_in, 2),
            "t_dew_in_c": round(t_dew_in, 2),
            "e_in_hpa": round(e_in_hpa, 2),
            "can_cool_by_temp": can_cool_by_temp,
            "can_dehumidify": can_dehumidify,
            "enthalpy_favorable": enthalpy_favorable,
            "condensation_risk": condensation_risk,
        },
        "layer2": {
            "mode": mode,
            "mode_code": mode_code,
            "safety_overrides": safety_overrides,
            "heat_pump_on": heat_pump_on,
            "boiler_on": boiler_on,
        },
        "layer3": {
            "screen1_pct": screen1_pct,
            "screen2_pct": screen2_pct,
            "roof_vent_pct": final_vent_pct,
            "vent_safety_cap_pct": safety_cap,
            "vent_target_angle": vent_target_angle,
            "vent_leeward_pos": vent_leeward_pos,
            "vent_windward_pos": vent_windward_pos,
            "fog_active": fog_active,
        },
        "actuators": {
            "vent_open_pct": final_vent_pct,
            "screen1_pct": screen1_pct,
            "screen2_pct": screen2_pct,
            "fog_pulse": fog_active,
            "boiler_heating": boiler_on,
            "cooling_dehumidify": heat_pump_on,
            "cooling_dehumidify_mode": cooling_dehumidify_mode,
            "advisory_message": advisory_message,
        },
        "report": {
            "layer1_code": layer1_code,
            "layer1_label": layer1_label,
            "layer2_code": layer2_code,
            "layer2_label": layer2_label,
            "layer3_code": layer3_code,
            "layer3_label": layer3_label,
            "actuator_priority": actuator_priority,
            "actuator_priority_label": actuator_priority_label,
            "vent_base_pct": vent_base_pct,
            "vent_target_angle": vent_target_angle,
            "vent_leeward_pos": vent_leeward_pos,
            "vent_windward_pos": vent_windward_pos,
            "ach": ach,
            "fog_active": fog_active,
            "circulation_fan_on": circulation_fan_on,
            "screen_arbitration_note": screen_arbitration_note,
            "advisory_message": advisory_message,
        },
        "data_dictionary": {
            "env_enthalpy_in": round(h_in, 2),
            "env_enthalpy_out": round(h_out, 2),
            "env_enthalpy_target": round(h_target, 2),
            "env_enthalpy_diff": round(env_enthalpy_diff, 2),
            "env_temp_dry": round(inp.t_in, 2),
            "env_rh": round(inp.rh_in, 1),
            "env_vpd": round(vpd_in, 2),
            "env_crop_temp": round(t_leaf, 2),
            "env_dli": env_dli,
            "env_ach": ach,
            "env_humidity_abs_in": round(x_in, 5),
            "env_humidity_abs_out": round(x_out, 5),
            "env_humidity_abs_target": round(x_target, 5),
            "env_pressure_local": round(p_local, 2),
            "env_vapor_pressure_kpa": round(e_in_hpa / 10.0, 3),
            "ctrl_layer1_code": layer1_code,
            "ctrl_layer2_code": layer2_code,
            "ctrl_layer3_code": layer3_code,
            "ctrl_screen1_pos": screen1_pct,
            "ctrl_screen2_pos": screen2_pct,
            "ctrl_actuator_priority": actuator_priority,
        },
    }
`;
