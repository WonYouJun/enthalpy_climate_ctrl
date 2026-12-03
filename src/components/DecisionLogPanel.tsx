import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Wind,
  Droplets,
  Flame,
  Snowflake,
  Fan,
  CloudFog,
  Database,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { EnvInput, SimulationOutput } from '../engine/enthalpyEngine';
import { NightRhSafetyStatus } from '../engine/dailyStrategy';

export interface CycleLogEntry {
  minute: number;
  modeCode: string;
  systemCode: string;
  hIn: number;
  hOut: number;
  ventPct: number;
  screen1Pct: number;
  screen2Pct: number;
  heatPumpOn: boolean;
  boilerOn: boolean;
}

interface DecisionLogPanelProps {
  input: EnvInput;
  result: SimulationOutput;
  history: CycleLogEntry[];
  nightRhInterlockReverted?: boolean;
  nightRhSafety?: NightRhSafetyStatus;
}

function ConditionRow({
  label,
  formula,
  tone,
  statusText,
  detail,
}: {
  label: string;
  formula: string;
  tone: 'good' | 'warn' | 'danger';
  statusText: string;
  detail: string;
}) {
  const Icon = tone === 'good' ? CheckCircle2 : AlertTriangle;
  const iconClass =
    tone === 'danger'
      ? 'text-rose-600'
      : tone === 'warn'
        ? 'text-amber-600'
        : 'text-emerald-600';
  const badgeClass =
    tone === 'danger'
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : tone === 'warn'
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-emerald-50 text-emerald-700 border-emerald-200';
  const detailClass =
    tone === 'danger'
      ? 'text-rose-700'
      : tone === 'warn'
        ? 'text-amber-800'
        : 'text-emerald-800';

  return (
    <div className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 last:border-b-0 text-xs">
      <div className="flex items-center gap-1.5 min-w-0">
        <Icon className={`w-3.5 h-3.5 shrink-0 ${iconClass}`} />
        <span className="font-medium text-slate-800 truncate">{label}</span>
        <span className="font-mono text-[11px] text-slate-400 hidden sm:inline truncate">
          {formula}
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <span
          className={`text-[11px] font-semibold px-1.5 py-0.5 rounded border whitespace-nowrap ${badgeClass}`}
        >
          {statusText}
        </span>
        <span className={`font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap ${detailClass}`}>
          {detail}
        </span>
      </div>
    </div>
  );
}

export const DecisionLogPanel: React.FC<DecisionLogPanelProps> = ({
  input,
  result,
  history,
  nightRhInterlockReverted = false,
  nightRhSafety,
}) => {
  const [showDict, setShowDict] = useState(false);
  const { layer1, layer2, layer3, report, data_dictionary } = result;
  const fullSystemCode = `${report.layer1_code}-${report.layer2_code}-${report.layer3_code}`;

  const modeTone =
    layer2.mode_code === 'Mode A'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : layer2.mode_code === 'Mode B'
        ? 'bg-blue-50 border-blue-200 text-blue-900'
        : layer2.mode_code === 'Mode C'
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-slate-100 border-slate-300 text-slate-900';

  return (
    <section
      id="panel-decision"
      className="@container scroll-mt-16 bg-white border border-slate-200 rounded-lg p-4 flex flex-col gap-3.5 min-w-0 overflow-hidden"
      aria-label="Layer 1-2-3 판정 로그 및 설비 상태 패널"
    >
      {/* 헤더 */}
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
        <div>
          <div className="text-[11px] font-medium text-slate-500">
            패널 3 · 3-Layer 제어 판단 및 구동기 목표
          </div>
          <h2 className="text-sm font-bold text-slate-900 mt-0.5">
            Layer 1 → Layer 2 → Layer 3 제어 판정 로그
          </h2>
        </div>
        <div className="text-right">
          <div className="text-[10px] text-slate-400">통합 호출 코드</div>
          <div className="font-mono text-xs font-bold text-slate-900 tabular-nums">
            {fullSystemCode}
          </div>
        </div>
      </div>

      {/* 최우선 안전 인터락 배너 (강우 0% 전폐 > 강풍 15% 상한 > 결로 Mode C 분리 표기) */}
      {layer2.safety_overrides.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-md p-2.5 text-xs text-rose-900 space-y-1">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            최우선 안전 인터락 발동 ({layer2.safety_overrides.join(' · ')})
          </div>
          <div className="text-[11px] text-rose-800 space-y-0.5 pl-5">
            {input.is_raining && (
              <div>
                • 강우(R) 최우선 가드 → 천창 개도 상한 0.0% 긴급 전폐(Rate Limit 무시 즉시 폐쇄) 및 기계식 제습 연동
              </div>
            )}
            {layer1.high_wind && (
              <div>
                • 강풍(W, {input.wind_speed.toFixed(1)} m/s ≥ 15 m/s) → 천창 상한 {layer3.vent_safety_cap_pct.toFixed(0)}% 제한 및 스크린 진동 방지 텐션(15%)·보온 유지
              </div>
            )}
            {layer1.condensation_risk && (
              <div>
                • 결로 위험(t_leaf - t_dew = {layer1.dew_margin_c.toFixed(2)}°C &lt; 1.5°C) → Mode C 제습·가온 우선 전환
              </div>
            )}
          </div>
        </div>
      )}

      {nightRhInterlockReverted && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-2.5 py-2 text-xs text-rose-900 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            결로/과습 안전 인터락으로 목표 습도 정상 복귀
          </span>
          <span className="font-mono text-[11px] text-rose-700 tabular-nums shrink-0">
            {nightRhSafety?.condensationRisk
              ? `여유 ${nightRhSafety.dewMarginC.toFixed(2)}°C < 1.5°C`
              : `RH ${input.rh_in.toFixed(1)}% ≥ 85%`}
          </span>
        </div>
      )}

      {/* Layer 1: 제어 판단 플래그 (패널 2 진단 기반) */}
      <div className="border border-slate-200 rounded-md p-3">
        <div className="flex items-center justify-between gap-2 pb-2 mb-1.5 border-b border-slate-100">
          <span className="text-xs font-bold text-slate-900">
            Layer 1 · 제어 판정 플래그 (패널 2 진단 연계)
          </span>
          <span className="font-mono text-[11px] font-semibold text-blue-700">
            {report.layer1_code} · {report.layer1_label}
          </span>
        </div>

        <ConditionRow
          label="엔탈피 환기 판정"
          formula="h_out < h_in"
          tone={layer1.enthalpy_favorable ? 'good' : 'warn'}
          statusText={layer1.enthalpy_favorable ? '환기 유리' : '환기 불리'}
          detail={layer1.enthalpy_favorable ? 'h_out < h_in' : 'h_out ≥ h_in'}
        />
        <ConditionRow
          label="환기 제습 판정"
          formula="x_out < x_in"
          tone={layer1.can_dehumidify ? 'good' : 'warn'}
          statusText={layer1.can_dehumidify ? '제습 가능' : '제습 불리'}
          detail={layer1.can_dehumidify ? 'x_out < x_in' : 'x_out ≥ x_in'}
        />
        <ConditionRow
          label="외기 냉각 판정"
          formula="t_out < t_in"
          tone={layer1.can_cool_by_temp ? 'good' : 'warn'}
          statusText={layer1.can_cool_by_temp ? '냉각 가능' : '냉각 불리'}
          detail={`${input.t_out.toFixed(1)} vs ${input.t_in.toFixed(1)}°C`}
        />
        <ConditionRow
          label="결로 경보 여부"
          formula="기준 1.5°C"
          tone={layer1.condensation_risk ? 'danger' : 'good'}
          statusText={layer1.condensation_risk ? '결로 경보 발동' : '경보 해제 (정상)'}
          detail={`여유 ${layer1.dew_margin_c.toFixed(2)}°C`}
        />

        {layer1.enthalpy_favorable && !layer1.can_dehumidify && (
          <div className="mt-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
            주의: h_out &lt; h_in 이나 x_out ≥ x_in 이므로 환기 제습 시 외기 수분 유입 위험 → 자연환기 제습 제한
          </div>
        )}
      </div>

      {/* Layer 2: 공조 모드 A~D 분기 & 설비 가동 상태 */}
      <div className="border border-slate-200 rounded-md p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-900">
            Layer 2 · 공조 모드 분기 및 설비 매트릭스
          </span>
          <span className="font-mono text-[11px] text-slate-500">
            {report.layer2_code}
          </span>
        </div>

        <div className={`border rounded-md p-2.5 ${modeTone}`}>
          <div className="text-xs font-bold">{layer2.mode}</div>
          <div className="text-[11px] mt-1 leading-relaxed opacity-90">{layer2.mode_reason}</div>
        </div>

        {/* 4대 공조 설비 상태 */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div
            className={`border rounded p-2 text-xs ${
              layer2.heat_pump_on
                ? 'bg-blue-50 border-blue-300 text-blue-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px]">히트펌프</span>
              <Snowflake className="w-3.5 h-3.5" />
            </div>
            <div className="font-mono font-bold mt-0.5">
              {layer2.heat_pump_on ? 'ON (가동)' : 'OFF'}
            </div>
          </div>

          <div
            className={`border rounded p-2 text-xs ${
              layer2.boiler_on
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px]">온수 난방</span>
              <Flame className="w-3.5 h-3.5" />
            </div>
            <div className="font-mono font-bold mt-0.5">
              {layer2.boiler_on ? 'ON (가온)' : 'OFF'}
            </div>
          </div>

          <div
            className={`border rounded p-2 text-xs ${
              report.fog_active
                ? 'bg-cyan-50 border-cyan-300 text-cyan-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px]">고압 포그</span>
              <CloudFog className="w-3.5 h-3.5" />
            </div>
            <div className="font-mono font-bold mt-0.5">
              {report.fog_active ? 'ON (기화)' : 'OFF'}
            </div>
          </div>

          <div
            className={`border rounded p-2 text-xs ${
              report.circulation_fan_on
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px]">순환 팬</span>
              <Fan className="w-3.5 h-3.5" />
            </div>
            <div className="font-mono font-bold mt-0.5">
              {report.circulation_fan_on ? 'ON (교반)' : 'OFF'}
            </div>
          </div>
        </div>
      </div>

      {/* Layer 3: 스크린 1·2 및 천창 개도율 산출 Trace */}
      <div className="border border-slate-200 rounded-md p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-900">
            Layer 3 · 스크린 1·2 및 천창 개도율 산출
          </span>
          <span className="font-mono text-[11px] font-semibold text-slate-600">
            기상 인터락 {report.layer3_code}
          </span>
        </div>

        {/* 스크린 1 & 2 */}
        <div className="grid grid-cols-1 @[400px]:grid-cols-2 gap-2 text-xs min-w-0">
          <div className="bg-slate-50 border border-slate-200 rounded p-2 min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
              <span className="font-semibold text-slate-700 whitespace-nowrap">
                스크린1(알루미늄 50%)
              </span>
              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap">
                {Number.isInteger(layer3.screen1_pct)
                  ? layer3.screen1_pct.toFixed(0)
                  : layer3.screen1_pct.toFixed(1)}%
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1 break-keep">{layer3.screen1_reason}</div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded p-2 min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
              <span className="font-semibold text-slate-700 whitespace-nowrap">
                스크린 2(고투습 산광 · 보온)
              </span>
              <span className="font-mono text-sm font-bold text-slate-900 tabular-nums whitespace-nowrap">
                {layer3.screen2_pct.toFixed(1)}%
              </span>
            </div>
            <div className="text-[11px] text-slate-500 mt-1 break-keep">{layer3.screen2_reason}</div>
          </div>
        </div>

        {report.screen_arbitration_note && (
          <div className="text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-2.5 py-1.5">
            {report.screen_arbitration_note}
          </div>
        )}

        {/* 천창 개도율 산출 파이프라인 */}
        <div className="bg-slate-50 border border-slate-200 rounded p-2.5 space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
              <Wind className="w-3.5 h-3.5 text-emerald-600" />
              최종 천창 개도율 (Rate Limit 적용)
            </span>
            <span className="font-mono text-base font-bold text-emerald-700 tabular-nums">
              {layer3.roof_vent_pct.toFixed(1)}%
              <span className="text-[11px] font-normal text-slate-500 ml-1">
                ({report.vent_target_angle.toFixed(1)}° / {report.ach.toFixed(1)} ACH)
              </span>
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[11px] text-slate-600 tabular-nums pt-1 border-t border-slate-200">
            <div>현열요구 {layer3.sensible_req_pct.toFixed(1)}%</div>
            <div>잠열요구 {layer3.latent_req_pct.toFixed(1)}%</div>
            <div>안전상한 {layer3.vent_safety_cap_pct.toFixed(1)}%</div>
            <div>직전→최종 {input.prev_vent_pct.toFixed(0)}→{layer3.roof_vent_pct.toFixed(1)}%</div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-slate-500 pt-0.5">
            <span>
              풍상측 {report.vent_windward_pos.toFixed(1)}% · 풍하측 {report.vent_leeward_pos.toFixed(1)}%
            </span>
            <span>
              {layer3.rate_limited
                ? `변화율 제한(±${input.max_vent_step_pct}%p) 작동`
                : report.actuator_priority_label}
            </span>
          </div>

          {(() => {
            const step = Number.isInteger(input.max_vent_step_pct)
              ? input.max_vent_step_pct.toFixed(0)
              : input.max_vent_step_pct.toFixed(1);
            const prevStr = Number.isInteger(input.prev_vent_pct)
              ? input.prev_vent_pct.toFixed(0)
              : input.prev_vent_pct.toFixed(1);
            const finalStr = Number.isInteger(layer3.roof_vent_pct)
              ? layer3.roof_vent_pct.toFixed(0)
              : layer3.roof_vent_pct.toFixed(1);
            const isOpening = layer3.clamped_vent_pct > input.prev_vent_pct + 0.05;
            const isClosing = layer3.clamped_vent_pct < input.prev_vent_pct - 0.05;

            const rateDesc = input.is_raining
              ? `현재 강우(R) 긴급 안전 인터락 발동으로 변화율 제한(±${step}%p) 없이 0.0% 안전 위치로 즉시 전폐 중입니다.`
              : isOpening
                ? `구동기 보호를 위해 1스텝(1분)당 최대 +${step}%p씩 단계적으로 열며, 목표 개도율이나 상한에 도달하면 유지합니다(${prevStr}% → ${finalStr}%${layer3.rate_limited ? ' → …' : ''}).`
                : isClosing
                  ? `구동기 보호를 위해 1스텝(1분)당 최대 -${step}%p씩 단계적으로 닫으며, 목표 개도율이나 상한에 도달하면 유지합니다(${prevStr}% → ${finalStr}%${layer3.rate_limited ? ' → …' : ''}).`
                  : `구동기 보호를 위해 1스텝(1분)당 최대 ±${step}%p씩 단계적으로 여닫으며, 목표 개도율이나 상한에 도달하면 현재 값을 유지합니다.`;

            const interlockNote = input.is_raining
              ? `평소에는 1스텝(1분)당 최대 ±${step}%p씩 단계적으로 이동합니다.`
              : '단, 강우(R) 등 긴급 안전 인터락 발동 시에는 변화율 제한 없이 즉시 안전 위치로 이동합니다.';

            return (
              <div className="pt-1.5 border-t border-slate-200/80 text-[10.5px] text-slate-500 leading-snug break-words">
                {rateDesc} {interlockNote}
              </div>
            );
          })()}
        </div>
      </div>

      {/* 1분 주기 시뮬레이션 실행 이력 */}
      <div className="border border-slate-200 rounded-md overflow-hidden">
        <div className="bg-slate-50 px-3 py-1.5 border-b border-slate-200 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1">
            <Droplets className="w-3 h-3 text-blue-600" />
            1분 주기 연산 이력 (최근 {history.length}스텝)
          </span>
          <span className="font-mono text-[10px] text-slate-400">
            1-Min Cycle Trace
          </span>
        </div>
        <div className="max-h-36 overflow-y-auto">
          <table className="w-full text-left border-collapse text-[11px]">
            <thead className="bg-white sticky top-0 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-1 px-2 font-medium">T+</th>
                <th className="py-1 px-2 font-medium">모드 / 코드</th>
                <th className="py-1 px-2 font-medium text-right">h_in / h_out</th>
                <th className="py-1 px-2 font-medium text-right">천창</th>
                <th className="py-1 px-2 font-medium text-right">S1 / S2</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-3 text-center font-sans text-slate-400">
                    상단의 ‘1분 스텝 진행’ 또는 ‘자동 운전’을 누르면 주기별 로그가 기록됩니다.
                  </td>
                </tr>
              ) : (
                history.map((row) => (
                  <tr key={row.minute} className="hover:bg-slate-50">
                    <td className="py-1 px-2 text-slate-600">{row.minute}m</td>
                    <td className="py-1 px-2 text-slate-800">
                      {row.modeCode} · {row.systemCode}
                    </td>
                    <td className="py-1 px-2 text-right text-slate-700">
                      {row.hIn.toFixed(1)}/{row.hOut.toFixed(1)}
                    </td>
                    <td className="py-1 px-2 text-right font-semibold text-emerald-700">
                      {row.ventPct.toFixed(1)}%
                    </td>
                    <td className="py-1 px-2 text-right text-slate-600">
                      {row.screen1Pct.toFixed(0)}/{row.screen2Pct.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 보고서 통합 Data Dictionary 표준 변수 매핑 */}
      <div className="border border-slate-200 rounded-md overflow-hidden">
        <button
          type="button"
          onClick={() => setShowDict((v) => !v)}
          className="w-full bg-slate-50 hover:bg-slate-100 px-3 py-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-700 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-slate-600" />
            보고서 표준 Data Dictionary (env_* · ctrl_*)
          </span>
          {showDict ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
        {showDict && (
          <div className="p-2.5 bg-white border-t border-slate-200 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10px] tabular-nums">
            <div className="flex justify-between"><span className="text-slate-500">env_enthalpy_in</span><span className="text-slate-900">{data_dictionary.env_enthalpy_in.toFixed(2)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_enthalpy_out</span><span className="text-slate-900">{data_dictionary.env_enthalpy_out.toFixed(2)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_enthalpy_target</span><span className="text-slate-900">{data_dictionary.env_enthalpy_target.toFixed(2)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_enthalpy_diff</span><span className="text-slate-900">{data_dictionary.env_enthalpy_diff >= 0 ? '+' : ''}{data_dictionary.env_enthalpy_diff.toFixed(2)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_temp_dry</span><span className="text-slate-900">{data_dictionary.env_temp_dry.toFixed(1)}°C</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_rh</span><span className="text-slate-900">{data_dictionary.env_rh.toFixed(1)}%</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_vpd</span><span className="text-slate-900">{data_dictionary.env_vpd.toFixed(2)} kPa</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_crop_temp</span><span className="text-slate-900">{data_dictionary.env_crop_temp.toFixed(1)}°C</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_dli</span><span className="text-slate-900">{data_dictionary.env_dli.toFixed(2)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_ach</span><span className="text-slate-900">{data_dictionary.env_ach.toFixed(1)} h⁻¹</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_humidity_abs_in</span><span className="text-slate-900">{data_dictionary.env_humidity_abs_in.toFixed(5)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_humidity_abs_out</span><span className="text-slate-900">{data_dictionary.env_humidity_abs_out.toFixed(5)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_humidity_abs_tgt</span><span className="text-slate-900">{data_dictionary.env_humidity_abs_target.toFixed(5)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_pressure_local</span><span className="text-slate-900">{data_dictionary.env_pressure_local.toFixed(2)} hPa</span></div>
            <div className="flex justify-between"><span className="text-slate-500">env_vapor_pressure_kpa</span><span className="text-slate-900">{data_dictionary.env_vapor_pressure_kpa.toFixed(3)} kPa</span></div>
            <div className="flex justify-between"><span className="text-slate-500">ctrl_layer1_code</span><span className="text-blue-700 font-bold">{data_dictionary.ctrl_layer1_code}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">ctrl_layer2_code</span><span className="text-blue-700 font-bold">{data_dictionary.ctrl_layer2_code}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">ctrl_layer3_code</span><span className="text-blue-700 font-bold">{data_dictionary.ctrl_layer3_code}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">ctrl_screen1_pos</span><span className="text-slate-900">{data_dictionary.ctrl_screen1_pos.toFixed(1)}%</span></div>
            <div className="flex justify-between"><span className="text-slate-500">ctrl_screen2_pos</span><span className="text-slate-900">{data_dictionary.ctrl_screen2_pos.toFixed(1)}%</span></div>
            <div className="flex justify-between col-span-2 pt-1 border-t border-slate-100"><span className="text-slate-500">ctrl_actuator_priority</span><span className="text-slate-900 font-bold">{data_dictionary.ctrl_actuator_priority}순위</span></div>
          </div>
        )}
      </div>
    </section>
  );
};
