import React, { useRef, useState } from 'react';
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
  Download,
  Upload,
} from 'lucide-react';
import { EnvInput, SimulationOutput } from '../engine/enthalpyEngine';
import { NightRhSafetyStatus } from '../engine/dailyStrategy';
import { CirculationFanHelpButton } from './CirculationFanHelpButton';
import {
  HvacActuatorCalibJson,
  MASTER_SCHEMA_VERSION,
  buildHvacActuatorCalibJson,
  buildHvacStateJson,
  buildStandardBaselineRow,
  exportColdStartStandardsCsv,
  exportMasterDataCsv,
  extractEnvPatchFromCalibJson,
  extractEnvPatchFromMasterRecord,
  parseAndNormalizeMasterCsv,
} from '../engine/masterSchema';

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
  selectedStageId?: string;
  selectedPeriodId?: string;
  nightRhInterlockReverted?: boolean;
  nightRhSafety?: NightRhSafetyStatus;
  onApplyMasterPatch?: (patch: Partial<EnvInput>, stageId?: string, periodId?: string) => void;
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
  selectedStageId = 'S8',
  selectedPeriodId = 'P5',
  nightRhInterlockReverted = false,
  nightRhSafety,
  onApplyMasterPatch,
}) => {
  const [showDict, setShowDict] = useState(false);
  const [ioNotice, setIoNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { layer1, layer2, layer3, report, data_dictionary } = result;
  const fullSystemCode = `${report.layer1_code}-${report.layer2_code}-${report.layer3_code}`;

  const triggerDownload = (filename: string, content: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleImportSchemaFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed['calib_module'] === 'hvac_actuator_calib' || parsed['vent_calibration']) {
          const patch = extractEnvPatchFromCalibJson(parsed as unknown as Partial<HvacActuatorCalibJson>);
          onApplyMasterPatch?.(patch);
          setIoNotice(`${file.name} (캘리브레이션 v${String(parsed['schema_version'] ?? MASTER_SCHEMA_VERSION)}) 적용 완료`);
          return;
        }
        const extracted = extractEnvPatchFromMasterRecord(parsed);
        onApplyMasterPatch?.(extracted.patch, extracted.stageId, extracted.periodId);
        const aliasMsg =
          extracted.normalizedAliases.length > 0
            ? ` · 레거시 정규화 ${extracted.normalizedAliases.slice(0, 3).map((a) => `${a.from}→${a.to}`).join(', ')}`
            : '';
        setIoNotice(`${file.name} 반영 완료${aliasMsg}`);
        return;
      }

      const csvParsed = parseAndNormalizeMasterCsv(text);
      if (csvParsed.rows.length === 0) {
        setIoNotice(`${file.name}: 유효한 데이터 행을 찾지 못했습니다.`);
        return;
      }
      const targetRow =
        csvParsed.rows.find(
          (r) =>
            String(r['stage_id'] ?? '') === selectedStageId &&
            String(r['period_id'] ?? '') === selectedPeriodId
        ) ?? csvParsed.rows[0];
      const extracted = extractEnvPatchFromMasterRecord(targetRow);
      onApplyMasterPatch?.(extracted.patch, extracted.stageId, extracted.periodId);
      const aliasList = csvParsed.normalizedAliases
        .filter((a, idx, arr) => arr.findIndex((x) => x.from === a.from) === idx)
        .slice(0, 4)
        .map((a) => `${a.from}→${a.to}`);
      setIoNotice(
        `${file.name} (${csvParsed.rows.length}행) 반영 완료` +
          (aliasList.length > 0 ? ` · 레거시 정규화: ${aliasList.join(', ')}` : '')
      );
    } catch {
      setIoNotice(`${file.name}: CSV/JSON 형식을 해석할 수 없습니다.`);
    }
  };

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
                • 강우(R) 최우선 가드 → 천창 개도 상한 0.0% 긴급 전폐(자연환기 분리 · 히트펌프/온수난방·스크린2 인터락 능동 제어 전환)
              </div>
            )}
            {layer1.high_wind && (
              <div>
                • 강풍 인터락(W, {input.wind_speed.toFixed(1)} m/s ≥ {report.wind_thresholds.windInterlockThresholdMs.toFixed(1)} m/s · {report.wind_thresholds.shortLabel}) → 천창 개도 0.0% 긴급 전폐 및 스크린 진동 방지 텐션(15%)·능동 설비 연동
              </div>
            )}
            {layer1.wind_caution && (
              <div>
                • 강풍 1단계 주의(W1, {input.wind_speed.toFixed(1)} m/s ≥ {report.wind_thresholds.windCautionThresholdMs.toFixed(1)} m/s · {report.wind_thresholds.shortLabel}) → 최대 천창 개도 상한 {report.wind_thresholds.windCautionVentCapPct}% 제한 및 풍하측 우선 환기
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
                ? layer2.heat_pump_mode === 'HEATING' || layer2.heat_pump_mode === 'HEATING_DEHUMIDIFY'
                  ? 'bg-orange-50 border-orange-300 text-orange-900'
                  : 'bg-blue-50 border-blue-300 text-blue-900'
                : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px]">히트펌프</span>
              {layer2.heat_pump_on &&
              (layer2.heat_pump_mode === 'HEATING' || layer2.heat_pump_mode === 'HEATING_DEHUMIDIFY') ? (
                <Flame className="w-3.5 h-3.5" />
              ) : (
                <Snowflake className="w-3.5 h-3.5" />
              )}
            </div>
            <div className="font-mono font-bold mt-0.5">
              {!layer2.heat_pump_on
                ? 'OFF'
                : layer2.heat_pump_mode === 'HEATING'
                  ? 'ON (난방)'
                  : layer2.heat_pump_mode === 'HEATING_DEHUMIDIFY'
                    ? 'ON (난방·제습)'
                    : layer2.heat_pump_mode === 'DEHUMIDIFY'
                      ? 'ON (제습)'
                      : 'ON (냉각/제습)'}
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
            <div className="flex items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1 text-[11px]">
                <span>순환 팬</span>
                <CirculationFanHelpButton
                  fanOn={report.circulation_fan_on}
                  fanMode={report.circulation_fan_mode}
                  fanReason={report.circulation_fan_reason}
                />
              </span>
              <Fan className="w-3.5 h-3.5 shrink-0" />
            </div>
            <div className="font-mono font-bold mt-0.5">
              {report.circulation_fan_on ? 'ON (교반)' : 'OFF'}
            </div>
          </div>
        </div>

        <div
          className={`text-[11px] rounded px-2.5 py-2 border space-y-1 break-keep ${
            report.cooling_stage === 'STAGE2_HEATPUMP_AND_FOG'
              ? 'bg-blue-50/75 border-blue-200 text-blue-950'
              : report.cooling_stage === 'FREE_COOLING'
                ? 'bg-emerald-50/75 border-emerald-200 text-emerald-950'
                : report.cooling_stage === 'STAGE1_FOG_PRIORITY' ||
                    report.cooling_stage === 'STAGE1_HYSTERESIS_HOLD'
                  ? 'bg-cyan-50/75 border-cyan-200 text-cyan-950'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="font-semibold">
              2단계 냉각 분담 ({report.cooling_stage_label})
            </span>
            <span className="font-mono font-bold tabular-nums">
              ΔT {report.delta_t >= 0 ? '+' : ''}
              {report.delta_t.toFixed(1)}°C · ΔT_fog {report.delta_t_fog.toFixed(1)}°C (복귀 +
              {report.cooling_hysteresis_c.toFixed(1)}°C)
            </span>
          </div>
          <div>{report.cooling_stage_reason}</div>
          <div className="pt-0.5 border-t border-current/15 text-[10.5px] opacity-90">
            <strong className="font-semibold">고압 포그 {report.fog_active ? 'ON' : 'OFF'}:</strong>{' '}
            {report.fog_status_reason}
          </div>
        </div>

        <div
          className={`text-[11px] rounded px-2.5 py-1.5 border flex items-start gap-1.5 break-keep ${
            report.circulation_fan_on
              ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
              : 'bg-slate-50 border-slate-200 text-slate-600'
          }`}
        >
          <Fan
            className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
              report.circulation_fan_on ? 'text-emerald-600' : 'text-slate-400'
            }`}
          />
          <span>
            <strong className="font-semibold">
              순환팬 {report.circulation_fan_on ? 'ON' : 'OFF'}:
            </strong>{' '}
            {report.circulation_fan_reason}
          </span>
        </div>

        {report.interlock_control_note && (
          <div className="text-[11px] rounded px-2.5 py-1.5 border bg-indigo-50/80 border-indigo-200 text-indigo-950 flex items-start gap-1.5 break-keep">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 text-indigo-600 shrink-0" />
            <span>
              <strong className="font-semibold">천창 인터락 능동 제어:</strong>{' '}
              {report.interlock_control_note}
            </span>
          </div>
        )}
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

        <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 space-y-0.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-slate-600 tabular-nums">
            <span>
              실측 PPFD <strong className="text-slate-900">{report.effective_ppfd}</strong> / 목표 <strong className="text-slate-900">{report.ppfd_target}</strong> μmol
              <span className="text-slate-400 ml-1">
                (자연 {report.ppfd_breakdown.naturalPpfd}
                {report.ppfd_breakdown.supplementalOn ? ` + 보광 ${report.ppfd_breakdown.supplementalPpfd}` : ''})
              </span>
            </span>
            <span>
              LSP {input.dynamic_lsp} ({Math.round((report.effective_ppfd / Math.max(1, input.dynamic_lsp)) * 100)}%) · DLI {data_dictionary.dli_daily.toFixed(1)}
            </span>
          </div>
          <div
            className={`text-[10.5px] font-medium ${
              report.light_target_status === 'OVER_LSP'
                ? 'text-amber-700'
                : report.light_target_status === 'DEFICIT'
                  ? 'text-rose-700'
                  : 'text-emerald-700'
            }`}
          >
            광·보광 판정: {report.light_judgment_label}
          </div>
        </div>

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

            const emergencyInterlock = input.is_raining || layer1.high_wind;
            const emergencyCause =
              input.is_raining && layer1.high_wind
                ? `강우(R)·강풍 인터락(W ≥${report.wind_thresholds.windInterlockThresholdMs.toFixed(1)} m/s)`
                : input.is_raining
                  ? '강우(R)'
                  : `강풍 인터락(W ≥${report.wind_thresholds.windInterlockThresholdMs.toFixed(1)} m/s)`;

            const rateDesc = emergencyInterlock
              ? `현재 ${emergencyCause} 긴급 안전 인터락 발동으로 변화율 제한(±${step}%p) 없이 0.0% 안전 위치로 즉시 전폐 중입니다.`
              : isOpening
                ? `구동기 보호를 위해 1스텝(1분)당 최대 +${step}%p씩 단계적으로 열며, 목표 개도율이나 상한에 도달하면 유지합니다(${prevStr}% → ${finalStr}%${layer3.rate_limited ? ' → …' : ''}).`
                : isClosing
                  ? `구동기 보호를 위해 1스텝(1분)당 최대 -${step}%p씩 단계적으로 닫으며, 목표 개도율이나 상한에 도달하면 유지합니다(${prevStr}% → ${finalStr}%${layer3.rate_limited ? ' → …' : ''}).`
                  : `구동기 보호를 위해 1스텝(1분)당 최대 ±${step}%p씩 단계적으로 여닫으며, 목표 개도율이나 상한에 도달하면 현재 값을 유지합니다.`;

            const interlockNote = emergencyInterlock
              ? `평소에는 1스텝(1분)당 최대 ±${step}%p씩 단계적으로 이동합니다.`
              : '단, 강우(R)·강풍 인터락(W) 등 긴급 안전 인터락 발동 시에는 변화율 제한 없이 즉시 0.0% 안전 위치로 이동합니다.';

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

      {/* 마스터 변수코드 v4.8.1 통합 Data Dictionary 및 CSV·JSON 교환 */}
      <div className="border border-slate-200 rounded-md overflow-hidden">
        <button
          type="button"
          onClick={() => setShowDict((v) => !v)}
          className="w-full bg-slate-50 hover:bg-slate-100 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
            <Database className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span className="truncate">
              마스터 Data Dictionary (v{MASTER_SCHEMA_VERSION} · {data_dictionary.zone_id} · W{data_dictionary.week_no})
            </span>
          </span>
          {showDict ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
        </button>
        {showDict && (() => {
          const stRow = buildStandardBaselineRow(
            selectedStageId,
            selectedPeriodId,
            data_dictionary.zone_id,
            data_dictionary.week_no,
            input.altitude_m
          );
          const ddPairs: Array<{ key: string; val: string; stVal: string }> = [
            { key: 'enthalpy_in', val: data_dictionary.enthalpy_in.toFixed(2), stVal: stRow.st_enthalpy_in.toFixed(2) },
            { key: 'enthalpy_out', val: data_dictionary.enthalpy_out.toFixed(2), stVal: stRow.st_enthalpy_out.toFixed(2) },
            { key: 'enthalpy_target', val: data_dictionary.enthalpy_target.toFixed(2), stVal: stRow.st_enthalpy_target.toFixed(2) },
            {
              key: 'enthalpy_diff',
              val: `${data_dictionary.enthalpy_diff >= 0 ? '+' : ''}${data_dictionary.enthalpy_diff.toFixed(2)}`,
              stVal: stRow.st_enthalpy_diff.toFixed(2),
            },
            { key: 'humidity_abs_in', val: data_dictionary.humidity_abs_in.toFixed(5), stVal: stRow.st_humidity_abs_in.toFixed(5) },
            { key: 'humidity_abs_out', val: data_dictionary.humidity_abs_out.toFixed(5), stVal: stRow.st_humidity_abs_out.toFixed(5) },
            { key: 't_dry', val: `${data_dictionary.t_dry.toFixed(1)}°C`, stVal: `${stRow.st_t_dry.toFixed(1)}°C` },
            { key: 't_mean', val: `${data_dictionary.t_mean.toFixed(1)}°C`, stVal: `${stRow.st_t_mean.toFixed(1)}°C` },
            { key: 't_leaf', val: `${data_dictionary.t_leaf.toFixed(1)}°C`, stVal: `${stRow.st_t_leaf.toFixed(1)}°C` },
            { key: 'rh_mean', val: `${data_dictionary.rh_mean.toFixed(1)}%`, stVal: `${stRow.st_rh_mean.toFixed(1)}%` },
            { key: 'vpd_mean', val: `${data_dictionary.vpd_mean.toFixed(2)} kPa`, stVal: `${stRow.st_vpd_mean.toFixed(2)} kPa` },
            { key: 'vpd_max', val: `${data_dictionary.vpd_max.toFixed(2)} kPa`, stVal: `${stRow.st_vpd_max.toFixed(2)} kPa` },
            { key: 'vpd_out', val: `${data_dictionary.vpd_out.toFixed(2)} kPa`, stVal: `${stRow.st_vpd_out.toFixed(2)} kPa` },
            { key: 'cwsi', val: data_dictionary.cwsi.toFixed(3), stVal: stRow.st_cwsi.toFixed(3) },
            { key: 'dew_point', val: `${data_dictionary.dew_point.toFixed(2)}°C`, stVal: `${stRow.st_dew_point.toFixed(2)}°C` },
            { key: 'dew_margin', val: `${data_dictionary.dew_margin.toFixed(2)}°C`, stVal: `${stRow.st_dew_margin.toFixed(2)}°C` },
            { key: 'condensation_risk', val: String(data_dictionary.condensation_risk), stVal: String(stRow.st_condensation_risk) },
            { key: 'dli_daily', val: data_dictionary.dli_daily.toFixed(2), stVal: stRow.st_dli_daily.toFixed(2) },
            { key: 'co2_in', val: `${data_dictionary.co2_in} ppm`, stVal: `${stRow.st_co2_in} ppm` },
            { key: 'solar_rad_out', val: `${data_dictionary.solar_rad_out.toFixed(0)} W`, stVal: `${stRow.st_solar_rad_out.toFixed(0)} W` },
            { key: 'layer1_code', val: data_dictionary.layer1_code, stVal: stRow.st_layer1_code },
            { key: 'layer2_code', val: data_dictionary.layer2_code, stVal: stRow.st_layer2_code },
            { key: 'layer3_code', val: data_dictionary.layer3_code, stVal: stRow.st_layer3_code },
            { key: 'screen1_pos', val: `${data_dictionary.screen1_pos.toFixed(1)}%`, stVal: `${stRow.st_screen1_pos.toFixed(1)}%` },
            { key: 'screen2_pos', val: `${data_dictionary.screen2_pos.toFixed(1)}%`, stVal: `${stRow.st_screen2_pos.toFixed(1)}%` },
            { key: 'vent_base_pct', val: `${data_dictionary.vent_base_pct.toFixed(1)}%`, stVal: `${stRow.st_vent_base_pct.toFixed(1)}%` },
            { key: 'vent_target_pct', val: `${data_dictionary.vent_target_pct.toFixed(1)}%`, stVal: `${stRow.st_vent_target_pct.toFixed(1)}%` },
            { key: 'vent_target_angle', val: `${data_dictionary.vent_target_angle.toFixed(1)}°`, stVal: `${stRow.st_vent_target_angle.toFixed(1)}°` },
            { key: 'vent_leeward_pos', val: `${data_dictionary.vent_leeward_pos.toFixed(1)}%`, stVal: `${stRow.st_vent_leeward_pos.toFixed(1)}%` },
            { key: 'vent_windward_pos', val: `${data_dictionary.vent_windward_pos.toFixed(1)}%`, stVal: `${stRow.st_vent_windward_pos.toFixed(1)}%` },
            { key: 'p_band_h', val: `${data_dictionary.p_band_h.toFixed(1)}`, stVal: `${stRow.st_p_band_h.toFixed(1)}` },
            { key: 'vent_max_angle', val: `${data_dictionary.vent_max_angle.toFixed(0)}°`, stVal: `${stRow.st_vent_max_angle.toFixed(0)}°` },
            { key: 'pai_score', val: `${data_dictionary.pai_score.toFixed(1)}%`, stVal: `${stRow.st_pai_score.toFixed(1)}%` },
            { key: 'pai_temp_fit', val: `${data_dictionary.pai_temp_fit.toFixed(0)}%`, stVal: `${stRow.st_pai_temp_fit.toFixed(0)}%` },
            { key: 'pai_rh_fit', val: `${data_dictionary.pai_rh_fit.toFixed(0)}%`, stVal: `${stRow.st_pai_rh_fit.toFixed(0)}%` },
            { key: 'pai_vpd_fit', val: `${data_dictionary.pai_vpd_fit.toFixed(0)}%`, stVal: `${stRow.st_pai_vpd_fit.toFixed(0)}%` },
            { key: 'pvi_score', val: `${data_dictionary.pvi_score.toFixed(1)}%`, stVal: `${stRow.st_pvi_score.toFixed(1)}%` },
            { key: 'high_temp_hours_10d', val: `${data_dictionary.high_temp_hours_10d.toFixed(1)}h`, stVal: `${stRow.st_high_temp_hours_10d.toFixed(1)}h` },
            { key: 'tr_index', val: data_dictionary.tr_index.toFixed(3), stVal: stRow.st_tr_index.toFixed(3) },
            { key: 'cum_pn_8w', val: data_dictionary.cum_pn_8w.toFixed(1), stVal: stRow.st_cum_pn_8w.toFixed(1) },
          ];

          return (
            <div className="p-2.5 bg-white border-t border-slate-200 space-y-2.5">
              {/* CSV · JSON 교환 입출력 바 */}
              <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    const stateJson = buildHvacStateJson(input, result, selectedStageId, selectedPeriodId);
                    triggerDownload('hvac_state.json', JSON.stringify(stateJson, null, 2), 'application/json');
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  hvac_state.json
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const calibJson = buildHvacActuatorCalibJson(input, data_dictionary.timestamp);
                    triggerDownload('hvac_actuator_calib.json', JSON.stringify(calibJson, null, 2), 'application/json');
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  hvac_actuator_calib.json
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const csv = exportColdStartStandardsCsv(data_dictionary.zone_id, input.altitude_m);
                    triggerDownload('cold_start_standards.csv', csv, 'text/csv;charset=utf-8');
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  cold_start_standards.csv
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const csv = exportMasterDataCsv(input, result, selectedStageId, selectedPeriodId);
                    triggerDownload(
                      `hvac_master_${data_dictionary.zone_id}_W${data_dictionary.week_no}.csv`,
                      csv,
                      'text/csv;charset=utf-8'
                    );
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  데이터 CSV
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3 h-3" />
                  CSV/JSON 불러오기
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.json"
                  onChange={handleImportSchemaFile}
                  className="hidden"
                />
              </div>

              {ioNotice && (
                <div className="text-[10.5px] font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-2 py-1 break-words">
                  {ioNotice}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 font-mono text-[10px] tabular-nums max-h-60 overflow-y-auto pr-1">
                {ddPairs.map((item) => (
                  <div key={item.key} className="flex items-center justify-between gap-1 border-b border-slate-100 py-0.5">
                    <span className="text-slate-500 truncate" title={`${item.key} / st_${item.key}`}>
                      {item.key}
                    </span>
                    <span className="text-slate-900 whitespace-nowrap">
                      {item.val}{' '}
                      <span className="text-slate-400 text-[9.5px]" title={`st_${item.key}`}>
                        (st {item.stVal})
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </div>
    </section>
  );
};
