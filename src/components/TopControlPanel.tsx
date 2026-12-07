import React, { useState } from 'react';
import { Play, Pause, StepForward, RotateCcw, SlidersHorizontal, ChevronDown, ChevronUp } from 'lucide-react';
import {
  CladdingTypeId,
  CoolingStageStatus,
  DEFAULT_DELTA_T_FOG_C,
  DynamicLspBreakdown,
  EnvInput,
  FlagControlStatus,
  GREENHOUSE_CLADDING_PROFILES,
  LightTargetStatus,
  OperatingFlagKey,
  OperatingFlagStatusMap,
  PpfdBreakdown,
  SCENARIO_PRESETS,
  STAGES_9S,
  PERIODS_9P,
  calcDefaultPpfdTarget,
  resolveWindThresholds,
  solveRhFromVpdKpa,
} from '../engine/enthalpyEngine';
import { DailyStrategyConfig, NightRhSafetyStatus } from '../engine/dailyStrategy';
import { DailyStrategySection } from './DailyStrategySection';
import { CladdingWindHelpButton } from './CladdingWindHelpButton';

interface TopControlPanelProps {
  input: EnvInput;
  dynamicLspBreakdown: DynamicLspBreakdown;
  ppfdBreakdown: PpfdBreakdown;
  effectivePpfd: number;
  ppfdTarget: number;
  lightJudgmentLabel: string;
  lightTargetStatus: LightTargetStatus;
  coolingStage: CoolingStageStatus;
  coolingStageLabel: string;
  customBaseLsp: number | null;
  flagStatuses: OperatingFlagStatusMap;
  selectedStageId: string;
  selectedPeriodId: string;
  activeScenarioId: string;
  isAutoRunning: boolean;
  cycleMinute: number;
  strategy: DailyStrategyConfig;
  savedStrategies: DailyStrategyConfig[];
  strategyLinked: boolean;
  nightRhSafety: NightRhSafetyStatus;
  nightRhInterlockReverted: boolean;
  onSelectScenario: (scenarioId: string) => void;
  onSelectStagePeriod: (stageId: string, periodId: string) => void;
  onChangeInput: (patch: Partial<EnvInput>) => void;
  onChangeBaseLsp: (nextBaseLsp: number | null) => void;
  onToggleFlag: (flag: OperatingFlagKey, checked: boolean) => void;
  onStepMinute: () => void;
  onToggleAutoRun: () => void;
  onReset: () => void;
  onToggleStrategyLinked: () => void;
  onSelectStrategy: (strategyId: string) => void;
  onUpdateStrategy: (next: DailyStrategyConfig) => void;
  onSaveStrategy: (name: string) => void;
  onDeleteStrategy: (strategyId: string) => void;
  onResetStrategyToBaseline: () => void;
}

interface SliderRowProps {
  label: string;
  code: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (val: number) => void;
}

function SliderControl({ label, code, value, min, max, step, unit, onChange }: SliderRowProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label className="text-xs font-medium text-slate-700 truncate">
          {label} <span className="font-mono text-[11px] text-slate-400">{code}</span>
        </label>
        <div className="flex items-baseline gap-1 shrink-0">
          <input
            type="number"
            value={value}
            min={min}
            max={max}
            step={step}
            onChange={(e) => {
              const parsed = parseFloat(e.target.value);
              if (!Number.isNaN(parsed)) {
                onChange(Math.max(min, Math.min(max, parsed)));
              }
            }}
            aria-label={label}
            className="w-16 text-right font-mono text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5 focus:outline-none focus:border-blue-600 tabular-nums"
          />
          <span className="font-mono text-[11px] text-slate-500 w-9">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-1.5 bg-slate-200 rounded-lg cursor-pointer"
      />
    </div>
  );
}

interface FlagCheckboxProps {
  label: string;
  checked: boolean;
  status: FlagControlStatus;
  onToggle: (checked: boolean) => void;
}

function FlagCheckbox({ label, checked, status, onToggle }: FlagCheckboxProps) {
  const isReleased = status === 'manual_released';
  const isForced = status === 'manual_forced';

  const containerClass = isReleased
    ? 'bg-amber-50/80 border-amber-300 text-amber-900 hover:bg-amber-100/70'
    : isForced
      ? 'bg-indigo-50/70 border-indigo-300 text-indigo-950 hover:bg-indigo-100/70'
      : checked
        ? 'bg-blue-50/70 border-blue-200 text-slate-900 hover:bg-blue-100/60'
        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100';

  const badgeText = isReleased ? '[수동 해제]' : isForced ? '[수동]' : '[자동]';
  const badgeClass = isReleased
    ? 'text-amber-700 font-semibold'
    : isForced
      ? 'text-indigo-700 font-semibold'
      : checked
        ? 'text-blue-700 font-semibold'
        : 'text-slate-400 font-medium';

  return (
    <label
      className={`flex items-center justify-between gap-2 text-xs border rounded px-2.5 py-1.5 cursor-pointer transition-colors ${containerClass}`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggle(e.target.checked)}
          className="rounded border-slate-300 text-blue-600 shrink-0"
        />
        <span className="truncate font-medium">{label}</span>
      </span>
      <span className={`text-[11px] whitespace-nowrap shrink-0 ${badgeClass}`}>
        {badgeText}
      </span>
    </label>
  );
}

export const TopControlPanel: React.FC<TopControlPanelProps> = ({
  input,
  dynamicLspBreakdown,
  ppfdBreakdown,
  effectivePpfd,
  ppfdTarget,
  lightJudgmentLabel,
  lightTargetStatus,
  coolingStage,
  coolingStageLabel,
  customBaseLsp,
  flagStatuses,
  selectedStageId,
  selectedPeriodId,
  activeScenarioId,
  isAutoRunning,
  cycleMinute,
  strategy,
  savedStrategies,
  strategyLinked,
  nightRhSafety,
  nightRhInterlockReverted,
  onSelectScenario,
  onSelectStagePeriod,
  onChangeInput,
  onChangeBaseLsp,
  onToggleFlag,
  onStepMinute,
  onToggleAutoRun,
  onReset,
  onToggleStrategyLinked,
  onSelectStrategy,
  onUpdateStrategy,
  onSaveStrategy,
  onDeleteStrategy,
  onResetStrategyToBaseline,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const currentStage = STAGES_9S.find((s) => s.id === selectedStageId) ?? STAGES_9S[7];
  const currentPeriod = PERIODS_9P.find((p) => p.id === selectedPeriodId) ?? PERIODS_9P[4];
  const wt = resolveWindThresholds(input);
  const isWindInterlock = input.wind_speed >= wt.windInterlockThresholdMs;
  const isWindCaution = !isWindInterlock && input.wind_speed >= wt.windCautionThresholdMs;
  const isLeewardActive =
    !isWindInterlock && (input.leeward_wind || input.wind_speed >= wt.leewardThresholdMs);
  const suppLightOn = Boolean(input.supplemental_light_on);
  const suppLightPpfd =
    input.supplemental_light_ppfd !== undefined && Number.isFinite(input.supplemental_light_ppfd)
      ? Math.max(0, Math.min(600, Math.round(input.supplemental_light_ppfd)))
      : 150;
  const resolvedRhTarget =
    input.rh_target !== undefined && Number.isFinite(input.rh_target)
      ? Number(Math.max(20, Math.min(98, input.rh_target)).toFixed(1))
      : Number(solveRhFromVpdKpa(input.t_target, input.vpd_target).toFixed(1));
  const resolvedPpfdTarget =
    input.ppfd_target !== undefined && Number.isFinite(input.ppfd_target)
      ? Math.round(Math.max(0, Math.min(1800, input.ppfd_target)))
      : ppfdTarget ?? calcDefaultPpfdTarget(selectedStageId, selectedPeriodId);
  const resolvedDeltaTFog = Number(
    Math.max(0.5, Math.min(6.0, input.delta_t_fog ?? DEFAULT_DELTA_T_FOG_C)).toFixed(1)
  );
  const currentDeltaT = Number((input.t_in - input.t_target).toFixed(1));

  const handleSelectCladding = (claddingId: CladdingTypeId) => {
    const profile = GREENHOUSE_CLADDING_PROFILES[claddingId];
    onChangeInput({
      cladding_type: claddingId,
      leeward_wind_threshold_ms: profile.leewardThresholdMs,
      wind_caution_threshold_ms: profile.windCautionThresholdMs,
      wind_caution_vent_cap_pct: profile.windCautionVentCapPct,
      wind_interlock_threshold_ms: profile.windInterlockThresholdMs,
    });
  };

  const handleResetWindThresholds = () => {
    const profile = GREENHOUSE_CLADDING_PROFILES[wt.id];
    onChangeInput({
      leeward_wind_threshold_ms: profile.leewardThresholdMs,
      wind_caution_threshold_ms: profile.windCautionThresholdMs,
      wind_caution_vent_cap_pct: profile.windCautionVentCapPct,
      wind_interlock_threshold_ms: profile.windInterlockThresholdMs,
    });
  };

  return (
    <section
      id="panel-inputs"
      className="scroll-mt-16 bg-white border border-slate-200 rounded-lg p-4 md:p-5"
      aria-label="입력 및 9S-9P 프리셋 제어 패널"
    >
      {/* 상단 1행: 시나리오 프리셋 & 9S-9P 선택기 & 1분 주기 실행 컨트롤 */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <div className="text-[11px] font-medium text-slate-500 tracking-wide">
              패널 1 · 1분 주기 센서 입력 및 9S-9P 목표 설정
            </div>
            <h2 className="text-base font-bold text-slate-900 mt-0.5">
              운전 시나리오 및 실시간 환경 입력
            </h2>
          </div>

          <div className="h-7 w-px bg-slate-200 hidden sm:block" />

          {/* 대표 시나리오 드롭다운 */}
          <div className="flex flex-col gap-0.5">
            <label htmlFor="scenario-select" className="text-[11px] text-slate-500">
              표준 운전 시나리오 프리셋
            </label>
            <select
              id="scenario-select"
              value={activeScenarioId}
              onChange={(e) => onSelectScenario(e.target.value)}
              className="text-xs font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
            >
              {SCENARIO_PRESETS.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.name}
                </option>
              ))}
              {activeScenarioId === 'custom' && (
                <option value="custom">사용자 수동 조정 (Custom)</option>
              )}
            </select>
          </div>

          {/* 9S 생육 단계 */}
          <div className="flex flex-col gap-0.5">
            <label htmlFor="stage-select" className="text-[11px] text-slate-500">
              9S 생육 단계
            </label>
            <select
              id="stage-select"
              value={selectedStageId}
              onChange={(e) => onSelectStagePeriod(e.target.value, selectedPeriodId)}
              className="text-xs font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
            >
              {STAGES_9S.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>

          {/* 9P 일주기 시간대 */}
          <div className="flex flex-col gap-0.5">
            <label htmlFor="period-select" className="text-[11px] text-slate-500">
              9P 일주기 구간
            </label>
            <select
              id="period-select"
              value={selectedPeriodId}
              onChange={(e) => onSelectStagePeriod(selectedStageId, e.target.value)}
              className="text-xs font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
            >
              {PERIODS_9P.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.label} ({pr.timeRange})
                </option>
              ))}
            </select>
          </div>

          {/* 온실 피복재 선택 */}
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-1">
              <label htmlFor="cladding-type-select" className="text-[11px] text-slate-500">
                온실 피복재
              </label>
              <CladdingWindHelpButton selectedCladdingId={wt.id} />
            </div>
            <select
              id="cladding-type-select"
              value={wt.id}
              onChange={(e) => handleSelectCladding(e.target.value as CladdingTypeId)}
              className="text-xs font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
            >
              {Object.values(GREENHOUSE_CLADDING_PROFILES).map((prof) => (
                <option key={prof.id} value={prof.id}>
                  {prof.label}
                </option>
              ))}
            </select>
          </div>

          {/* v4.8.1 공통 조인 키: zone_id · week_no */}
          <div className="flex items-end gap-2">
            <div className="flex flex-col gap-0.5">
              <label htmlFor="zone-id-select" className="text-[11px] text-slate-500">
                구역 <span className="font-mono">zone_id</span>
              </label>
              <select
                id="zone-id-select"
                value={input.zone_id ?? 'Z-TX-01'}
                onChange={(e) => onChangeInput({ zone_id: e.target.value })}
                className="font-mono text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-md px-2 py-1.5 focus:outline-none focus:border-blue-600"
              >
                <option value="Z-TX-01">Z-TX-01 (동1)</option>
                <option value="Z-TX-02">Z-TX-02 (동2)</option>
                <option value="Z-TX-03">Z-TX-03 (동3)</option>
                <option value="Z-TX-04">Z-TX-04 (육묘)</option>
              </select>
            </div>
            <div className="flex flex-col gap-0.5">
              <label htmlFor="week-no-input" className="text-[11px] text-slate-500">
                주차 <span className="font-mono">week_no</span>
              </label>
              <input
                id="week-no-input"
                type="number"
                min={1}
                max={52}
                step={1}
                value={input.week_no ?? 14}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (!Number.isNaN(v)) {
                    onChangeInput({ week_no: Math.max(1, Math.min(52, v)) });
                  }
                }}
                className="w-14 text-right font-mono text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-md px-2 py-1.5 focus:outline-none focus:border-blue-600 tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* 우측: 1분 주기 시뮬레이션 실행 버튼 그룹 */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="text-xs text-slate-600 font-mono tabular-nums px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md">
            주기 T+{String(cycleMinute).padStart(3, '0')} min · {currentStage.code}-{currentPeriod.code}
          </div>
          <button
            type="button"
            onClick={onStepMinute}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <StepForward className="w-3.5 h-3.5" />
            1분 스텝 진행
          </button>
          <button
            type="button"
            onClick={onToggleAutoRun}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isAutoRunning
                ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {isAutoRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isAutoRunning ? '자동 정지' : '자동 운전'}
          </button>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="초기 상태로 복원"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            초기화
          </button>
        </div>
      </div>

      {/* 9S-9P 요약 메타 행 (Zero-pill plain text) */}
      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs text-slate-500 border-b border-slate-100">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-700">9S-9P 기준선:</span>
          <span>{currentStage.label} ({currentStage.description})</span>
          <span aria-hidden="true">·</span>
          <span>{currentPeriod.label} ({currentPeriod.timeRange})</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-slate-700">
            {input.zone_id ?? 'Z-TX-01'} / W{input.week_no ?? 14} / 목표 {input.t_target.toFixed(1)}°C · {resolvedRhTarget.toFixed(1)}% · VPD {input.vpd_target.toFixed(2)} kPa · PPFD {resolvedPpfdTarget} / LSP {input.dynamic_lsp} μmol
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-slate-600">
            피복재 {wt.shortLabel} (L {wt.leewardThresholdMs.toFixed(1)} · 주의 {wt.windCautionThresholdMs.toFixed(1)}[≤{wt.windCautionVentCapPct}%] · 인터락 {wt.windInterlockThresholdMs.toFixed(1)} m/s)
            {wt.isCustomized && (
              <span className="ml-1.5 px-1 py-0.5 text-[10px] font-sans font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded">
                사용자 보정됨
              </span>
            )}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          고급 물리·보정 파라미터 {showAdvanced ? '접기' : '펼치기'}
          {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* 메인 센서 및 목표치 슬라이더 4열 그리드 */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 pt-4">
        {/* 그룹 1: 실내 백엽상 센서 */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-800 pb-1 border-b border-slate-200">
            실내 백엽상 및 작물 센서
          </div>
          <SliderControl
            label="실내 건구온도"
            code="t_in"
            value={input.t_in}
            min={5}
            max={45}
            step={0.5}
            unit="°C"
            onChange={(v) => onChangeInput({ t_in: v })}
          />
          <SliderControl
            label="실내 상대습도"
            code="rh_in"
            value={input.rh_in}
            min={15}
            max={99}
            step={1}
            unit="%"
            onChange={(v) => onChangeInput({ rh_in: v })}
          />
          <SliderControl
            label="실시간 엽온"
            code="t_leaf"
            value={input.t_leaf ?? Number((input.t_in - 1.0).toFixed(1))}
            min={4}
            max={46}
            step={0.5}
            unit="°C"
            onChange={(v) => onChangeInput({ t_leaf: v })}
          />

          {/* 보광등 제어 (ON/OFF 체크박스 + 보광 광량 입력·슬라이더 + 실측 PPFD 합산) */}
          <div
            className={`border rounded-md p-2.5 space-y-2 transition-colors ${
              suppLightOn
                ? 'bg-amber-50/75 border-amber-300'
                : 'bg-slate-50/80 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={suppLightOn}
                  onChange={(e) =>
                    onChangeInput({
                      supplemental_light_on: e.target.checked,
                      supplemental_light_ppfd: suppLightPpfd,
                    })
                  }
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span>보광등</span>
                <span className="font-mono text-[10.5px] font-normal text-slate-500">
                  supp_light
                </span>
              </label>
              <span
                className={`font-mono text-[11px] font-bold tabular-nums ${
                  suppLightOn ? 'text-amber-800' : 'text-slate-400'
                }`}
              >
                {suppLightOn ? `ON (+${suppLightPpfd})` : 'OFF'}
              </span>
            </div>

            <div className={`flex flex-col gap-1.5 ${suppLightOn ? '' : 'opacity-75'}`}>
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="supp-light-ppfd-input"
                  className="text-[11px] font-medium text-slate-700 truncate"
                >
                  보광 광량
                </label>
                <div className="flex items-baseline gap-1 shrink-0">
                  <input
                    id="supp-light-ppfd-input"
                    type="number"
                    value={suppLightPpfd}
                    min={0}
                    max={600}
                    step={10}
                    onChange={(e) => {
                      const parsed = parseFloat(e.target.value);
                      if (!Number.isNaN(parsed)) {
                        onChangeInput({
                          supplemental_light_ppfd: Math.round(
                            Math.max(0, Math.min(600, parsed))
                          ),
                        });
                      }
                    }}
                    aria-label="보광등 광량 (μmol/m²/s)"
                    className="w-16 text-right font-mono text-xs font-semibold text-slate-900 bg-white border border-slate-200 rounded px-1.5 py-0.5 focus:outline-none focus:border-amber-600 tabular-nums"
                  />
                  <span className="font-mono text-[10.5px] text-slate-500 w-9">μmol</span>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={600}
                step={10}
                value={suppLightPpfd}
                onChange={(e) =>
                  onChangeInput({
                    supplemental_light_ppfd: parseFloat(e.target.value),
                  })
                }
                aria-label="보광등 광량 슬라이더"
                className="w-full h-1.5 bg-slate-200 rounded-lg cursor-pointer"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 pt-1 border-t border-slate-200/80 text-[10.5px] font-mono tabular-nums text-slate-600">
              <span>
                자연광 {ppfdBreakdown.naturalPpfd}
                {suppLightOn ? ` + 보광 ${ppfdBreakdown.supplementalPpfd}` : ''}
              </span>
              <span className="font-bold text-slate-900">
                실측 PPFD {effectivePpfd.toLocaleString()} μmol
              </span>
            </div>
          </div>
        </div>

        {/* 그룹 2: 외부 기상대 센서 */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-800 pb-1 border-b border-slate-200">
            외부 기상대 센서
          </div>
          <SliderControl
            label="외기 건구온도"
            code="t_out"
            value={input.t_out}
            min={-5}
            max={45}
            step={0.5}
            unit="°C"
            onChange={(v) => onChangeInput({ t_out: v })}
          />
          <SliderControl
            label="외기 상대습도"
            code="rh_out"
            value={input.rh_out}
            min={10}
            max={99}
            step={1}
            unit="%"
            onChange={(v) => onChangeInput({ rh_out: v })}
          />
          <SliderControl
            label="외부 일사량"
            code="rad"
            value={input.rad}
            min={0}
            max={1200}
            step={10}
            unit="W/m²"
            onChange={(v) => onChangeInput({ rad: v })}
          />
          <SliderControl
            label="현재 풍속"
            code="wind_speed"
            value={input.wind_speed}
            min={0}
            max={25}
            step={0.5}
            unit="m/s"
            onChange={(v) => onChangeInput({ wind_speed: v })}
          />
          <div className="flex items-center justify-between gap-2 text-[11px] -mt-1.5">
            <span className="text-slate-500 shrink-0">풍속 상태 ({wt.shortLabel})</span>
            <span
              className={`font-mono font-semibold tabular-nums text-right ${
                isWindInterlock
                  ? 'text-rose-700'
                  : isWindCaution
                    ? 'text-amber-700'
                    : isLeewardActive
                      ? 'text-sky-700'
                      : 'text-slate-600'
              }`}
            >
              {isWindInterlock
                ? `강풍 인터락 W (≥${wt.windInterlockThresholdMs.toFixed(1)} · 천창 0%)`
                : isWindCaution
                  ? `강풍 1단계 주의 (≥${wt.windCautionThresholdMs.toFixed(1)} · ≤${wt.windCautionVentCapPct}%)`
                  : isLeewardActive
                    ? `맞바람 전환 L (≥${wt.leewardThresholdMs.toFixed(1)} m/s)`
                    : `정상 기류 (<${wt.leewardThresholdMs.toFixed(1)} m/s)`}
            </span>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 truncate">
                강우량 <span className="font-mono text-[11px] text-slate-400">rainfall_mm</span>
              </label>
              <div className="flex items-baseline gap-1 shrink-0">
                <input
                  type="number"
                  value={Number((input.rainfall_mm ?? 0).toFixed(1))}
                  min={0}
                  max={30}
                  step={0.5}
                  onChange={(e) => {
                    const parsed = parseFloat(e.target.value);
                    if (!Number.isNaN(parsed)) {
                      onChangeInput({
                        rainfall_mm: Number(Math.max(0, Math.min(30, parsed)).toFixed(1)),
                      });
                    }
                  }}
                  aria-label="강우량 (mm)"
                  className="w-16 text-right font-mono text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5 focus:outline-none focus:border-blue-600 tabular-nums"
                />
                <span className="font-mono text-[11px] text-slate-500 w-9">mm</span>
              </div>
            </div>
            <input
              type="range"
              min={0}
              max={30}
              step={0.5}
              value={input.rainfall_mm ?? 0}
              onChange={(e) => onChangeInput({ rainfall_mm: parseFloat(e.target.value) })}
              aria-label="강우량 슬라이더"
              className="w-full h-1.5 bg-slate-200 rounded-lg cursor-pointer"
            />
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500">강우 상태 (R 연동)</span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  input.is_raining ? 'text-blue-700' : 'text-slate-600'
                }`}
              >
                {input.is_raining
                  ? (input.rainfall_mm ?? 0) > 0
                    ? `강우 감지 (${(input.rainfall_mm ?? 0).toFixed(1)} mm · 천창 0%)`
                    : flagStatuses.is_raining === 'manual_forced'
                      ? '강우 수동 적용 (R · 0.0 mm)'
                      : '강우 감지 (고습·저일사 · R)'
                  : flagStatuses.is_raining === 'manual_released'
                    ? '강우 해제 (0.0 mm · 수동)'
                    : '강우 없음 (0.0 mm)'}
              </span>
            </div>
          </div>
        </div>

        {/* 그룹 3: 9S-9P 목표 설정 */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-800 pb-1 border-b border-slate-200">
            9S-9P 목표 설정
          </div>
          <SliderControl
            label="목표 온도"
            code="t_target"
            value={input.t_target}
            min={12}
            max={35}
            step={0.5}
            unit="°C"
            onChange={(v) => onChangeInput({ t_target: v })}
          />
          <SliderControl
            label="목표 VPD"
            code="vpd_target"
            value={input.vpd_target}
            min={0.2}
            max={2.5}
            step={0.05}
            unit="kPa"
            onChange={(v) => onChangeInput({ vpd_target: v })}
          />
          <SliderControl
            label="목표 습도"
            code="rh_target"
            value={resolvedRhTarget}
            min={20}
            max={98}
            step={0.5}
            unit="%"
            onChange={(v) => onChangeInput({ rh_target: v })}
          />
          <SliderControl
            label="목표 PPFD"
            code="ppfd_target"
            value={resolvedPpfdTarget}
            min={0}
            max={1800}
            step={10}
            unit="μmol"
            onChange={(v) => onChangeInput({ ppfd_target: v })}
          />
          <div className="bg-slate-50 border border-slate-200 rounded px-2.5 py-2 space-y-1 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">적용 기준 · 습도/VPD</span>
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                {selectedStageId}·{selectedPeriodId} · {resolvedRhTarget.toFixed(1)}% / {input.vpd_target.toFixed(2)} kPa
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">실측 / 목표 PPFD</span>
              <span
                className={`font-mono font-bold tabular-nums ${
                  lightTargetStatus === 'OVER_LSP'
                    ? 'text-amber-700'
                    : lightTargetStatus === 'DEFICIT'
                      ? 'text-rose-700'
                      : 'text-emerald-700'
                }`}
              >
                {effectivePpfd.toLocaleString()} / {resolvedPpfdTarget.toLocaleString()} μmol
                {resolvedPpfdTarget > 0
                  ? ` (${Math.round((effectivePpfd / resolvedPpfdTarget) * 100)}%)`
                  : ''}
              </span>
            </div>
            <div className="text-[10.5px] font-medium text-slate-600 pt-0.5 border-t border-slate-200/80 truncate" title={lightJudgmentLabel}>
              {resolvedPpfdTarget > input.dynamic_lsp
                ? `주의: 목표 PPFD(${resolvedPpfdTarget}) > 동적 LSP(${input.dynamic_lsp})`
                : lightJudgmentLabel}
            </div>
          </div>
        </div>

        {/* 그룹 4: 상태 플래그 & 직전 천창 개도율 */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-800 pb-1 border-b border-slate-200">
            운전 조건 플래그 및 변화율 기준
          </div>
          <SliderControl
            label="직전 천창 개도율"
            code="prev_vent_pct"
            value={input.prev_vent_pct}
            min={0}
            max={100}
            step={1}
            unit="%"
            onChange={(v) => onChangeInput({ prev_vent_pct: v })}
          />
          <div className="space-y-1.5 pt-0.5">
            <FlagCheckbox
              label="강우 (R)"
              checked={input.is_raining}
              status={flagStatuses.is_raining}
              onToggle={(checked) => onToggleFlag('is_raining', checked)}
            />
            <div
              className={`flex items-center justify-between gap-2 text-xs border rounded px-2.5 py-1.5 ${
                isWindInterlock
                  ? 'bg-rose-50/80 border-rose-300 text-rose-900'
                  : isWindCaution
                    ? 'bg-amber-50/80 border-amber-300 text-amber-900'
                    : isLeewardActive
                      ? 'bg-sky-50/70 border-sky-300 text-sky-900'
                      : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
              title={`${wt.label} · 맞바람 ${wt.leewardThresholdMs.toFixed(1)} / 강풍 주의 ${wt.windCautionThresholdMs.toFixed(1)} (≤${wt.windCautionVentCapPct}%) / 강풍 인터락 ${wt.windInterlockThresholdMs.toFixed(1)} m/s`}
            >
              <span className="font-medium truncate">
                강풍 인터락 (W ≥{wt.windInterlockThresholdMs.toFixed(1)} · {wt.shortLabel})
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums shrink-0">
                {isWindInterlock
                  ? `전폐 0% W (${input.wind_speed.toFixed(1)} m/s)`
                  : isWindCaution
                    ? `주의 ≤${wt.windCautionVentCapPct}% (${input.wind_speed.toFixed(1)} m/s)`
                    : isLeewardActive
                      ? `맞바람 L (${input.wind_speed.toFixed(1)} m/s)`
                      : `정상 (${input.wind_speed.toFixed(1)} m/s)`}
              </span>
            </div>
            <FlagCheckbox
              label="야간 (P8~P3)"
              checked={input.is_night}
              status={flagStatuses.is_night}
              onToggle={(checked) => onToggleFlag('is_night', checked)}
            />
            <FlagCheckbox
              label="잠열 상한 초과"
              checked={input.latent_excess}
              status={flagStatuses.latent_excess}
              onToggle={(checked) => onToggleFlag('latent_excess', checked)}
            />
            <FlagCheckbox
              label="기계공조 강제"
              checked={input.hvac_cooling_active}
              status={flagStatuses.hvac_cooling_active}
              onToggle={(checked) => onToggleFlag('hvac_cooling_active', checked)}
            />
          </div>
        </div>
      </div>

      {/* 실시간 동적 광포화점 (Dynamic LSP) 자동 산출 요약 & 근거 */}
      <div className="mt-4 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
          <span className="font-semibold text-slate-800 whitespace-nowrap">
            동적 광포화점 <span className="font-mono text-[11px] text-slate-500">dynamic_lsp</span>
          </span>
          <span className="font-mono text-sm font-bold text-blue-700 tabular-nums whitespace-nowrap">
            {input.dynamic_lsp.toLocaleString()} μmol/m²/s
          </span>
          <span className="text-[11px] text-slate-500 whitespace-nowrap">
            · 실측 PPFD <strong className="font-mono text-slate-800">{effectivePpfd.toLocaleString()}</strong> / 목표 <strong className="font-mono text-slate-800">{resolvedPpfdTarget.toLocaleString()}</strong> (LSP {Math.round((effectivePpfd / Math.max(1, input.dynamic_lsp)) * 100)}%
            {suppLightOn ? ` · 보광 +${ppfdBreakdown.supplementalPpfd}` : ''}) · {dynamicLspBreakdown.baseSourceLabel}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-slate-600 tabular-nums">
          <span>
            Base_LSP <strong className="text-slate-900">{dynamicLspBreakdown.baseLsp}</strong>
          </span>
          <span aria-hidden="true" className="text-slate-400">×</span>
          <span>
            K_temp <strong className="text-slate-900">{dynamicLspBreakdown.kTemp.toFixed(3)}</strong>
            <span className="text-slate-400 ml-0.5">({dynamicLspBreakdown.tIn.toFixed(1)}°C)</span>
          </span>
          <span aria-hidden="true" className="text-slate-400">×</span>
          <span>
            K_co2 <strong className="text-slate-900">{dynamicLspBreakdown.kCo2.toFixed(3)}</strong>
            <span className="text-slate-400 ml-0.5">({dynamicLspBreakdown.co2Ppm}ppm)</span>
          </span>
          <span aria-hidden="true" className="text-slate-400">×</span>
          <span>
            K_vpd <strong className="text-slate-900">{dynamicLspBreakdown.kVpd.toFixed(3)}</strong>
            <span className="text-slate-400 ml-0.5">({dynamicLspBreakdown.vpdKpa.toFixed(2)}kPa)</span>
          </span>
        </div>
      </div>

      {/* 접이식 고급 물리 및 보고서 확장 파라미터 */}
      {showAdvanced && (
        <div className="mt-4 pt-4 border-t border-slate-200 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SliderControl
              label="설치 고도 (해발)"
              code="altitude_m"
              value={input.altitude_m}
              min={0}
              max={2500}
              step={10}
              unit="m"
              onChange={(v) => onChangeInput({ altitude_m: v })}
            />
            <SliderControl
              label="실측 PPFD"
              code="ppfd"
              value={input.ppfd ?? ppfdBreakdown.totalPpfd}
              min={0}
              max={2500}
              step={10}
              unit="μmol"
              onChange={(v) => onChangeInput({ ppfd: v })}
            />
            <SliderControl
              label="실내 CO₂ 농도"
              code="co2_in"
              value={input.co2_in > 0 ? input.co2_in : 400}
              min={300}
              max={1300}
              step={10}
              unit="ppm"
              onChange={(v) => onChangeInput({ co2_in: v })}
            />
            <div className="flex flex-col gap-1">
              <SliderControl
                label="기준 광포화점"
                code="Base_LSP"
                value={dynamicLspBreakdown.baseLsp}
                min={400}
                max={1800}
                step={50}
                unit="μmol"
                onChange={(v) => onChangeBaseLsp(v)}
              />
              {customBaseLsp !== null && (
                <button
                  type="button"
                  onClick={() => onChangeBaseLsp(null)}
                  className="self-end text-[10.5px] font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  9S·9P 기준값 복원
                </button>
              )}
            </div>
            <SliderControl
              label="천창 변화율 제한"
              code="max_vent_step"
              value={input.max_vent_step_pct}
              min={1}
              max={30}
              step={1}
              unit="%p"
              onChange={(v) => onChangeInput({ max_vent_step_pct: v })}
            />
            <div className="flex flex-col gap-1">
              <SliderControl
                label="포그 전담 온도차"
                code="ΔT_fog"
                value={resolvedDeltaTFog}
                min={0.5}
                max={6.0}
                step={0.5}
                unit="°C"
                onChange={(v) => onChangeInput({ delta_t_fog: v })}
              />
              <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                <span>복귀 히스테리시스 +0.5°C (재가동 ≥ {(resolvedDeltaTFog + 0.5).toFixed(1)}°C)</span>
                {resolvedDeltaTFog !== DEFAULT_DELTA_T_FOG_C && (
                  <button
                    type="button"
                    onClick={() => onChangeInput({ delta_t_fog: DEFAULT_DELTA_T_FOG_C })}
                    className="font-medium text-blue-600 hover:text-blue-700 cursor-pointer shrink-0 ml-1"
                  >
                    기본 2.0°C
                  </button>
                )}
              </div>
            </div>
            <div
              className={`border rounded-md px-2.5 py-2 flex flex-col justify-between gap-1 text-[11px] ${
                coolingStage === 'STAGE2_HEATPUMP_AND_FOG'
                  ? 'bg-blue-50/80 border-blue-200 text-blue-950'
                  : coolingStage === 'FREE_COOLING'
                    ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                    : coolingStage === 'STAGE1_FOG_PRIORITY' || coolingStage === 'STAGE1_HYSTERESIS_HOLD'
                      ? 'bg-cyan-50/80 border-cyan-200 text-cyan-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold">2단계 냉각 판정</span>
                <span className="font-mono font-bold tabular-nums">
                  ΔT {currentDeltaT >= 0 ? '+' : ''}{currentDeltaT.toFixed(1)}°C / {resolvedDeltaTFog.toFixed(1)}°C
                </span>
              </div>
              <div className="text-[10.5px] font-medium truncate" title={coolingStageLabel}>
                {coolingStageLabel}
              </div>
            </div>
            <div className="flex flex-col justify-between gap-2">
              <FlagCheckbox
                label="맞바람 비대칭 환기 (L)"
                checked={input.leeward_wind}
                status={flagStatuses.leeward_wind}
                onToggle={(checked) => onToggleFlag('leeward_wind', checked)}
              />
              <FlagCheckbox
                label="일사 급증 스파이크 (S)"
                checked={input.rad_spike}
                status={flagStatuses.rad_spike}
                onToggle={(checked) => onToggleFlag('rad_spike', checked)}
              />
            </div>
          </div>

          {/* 피복재 표준 3단계 풍속 임계값 수기 보정 영역 */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-800">
                  피복재 풍속 제어 임계값 ({wt.label})
                </span>
                {wt.isCustomized ? (
                  <span className="px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded">
                    사용자 보정됨
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    표준 기준값 적용 중 (주의 상한 ≤{wt.windCautionVentCapPct}%)
                  </span>
                )}
              </div>
              {wt.isCustomized && (
                <button
                  type="button"
                  onClick={handleResetWindThresholds}
                  className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 bg-white border border-blue-200 hover:border-blue-300 rounded px-2 py-0.5 cursor-pointer"
                >
                  피복재 표준 복원
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <SliderControl
                label="맞바람 전환 풍속 (L)"
                code="v_leeward"
                value={wt.leewardThresholdMs}
                min={1}
                max={12}
                step={0.5}
                unit="m/s"
                onChange={(v) => onChangeInput({ leeward_wind_threshold_ms: v })}
              />
              <SliderControl
                label={`강풍 1단계 주의 (상한 ${wt.windCautionVentCapPct}%)`}
                code="v_caution"
                value={wt.windCautionThresholdMs}
                min={2}
                max={18}
                step={0.5}
                unit="m/s"
                onChange={(v) => onChangeInput({ wind_caution_threshold_ms: v })}
              />
              <SliderControl
                label="강풍 인터락 풍속 (0% 전폐)"
                code="v_interlock"
                value={wt.windInterlockThresholdMs}
                min={4}
                max={25}
                step={0.5}
                unit="m/s"
                onChange={(v) => onChangeInput({ wind_interlock_threshold_ms: v })}
              />
            </div>
          </div>
        </div>
      )}

      {/* 오늘 하루 목표 시나리오 궤적 그래프 & 5구간 에너지 전략 설정 */}
      <DailyStrategySection
        selectedStageId={selectedStageId}
        selectedPeriodId={selectedPeriodId}
        altitudeM={input.altitude_m}
        currentTIn={input.t_in}
        currentRhIn={input.rh_in}
        strategy={strategy}
        savedStrategies={savedStrategies}
        strategyLinked={strategyLinked}
        nightRhSafety={nightRhSafety}
        nightRhInterlockReverted={nightRhInterlockReverted}
        onToggleStrategyLinked={onToggleStrategyLinked}
        onSelectStrategy={onSelectStrategy}
        onUpdateStrategy={onUpdateStrategy}
        onSaveStrategy={onSaveStrategy}
        onDeleteStrategy={onDeleteStrategy}
        onResetStrategyToBaseline={onResetStrategyToBaseline}
        onSelectPeriod={(periodId) => onSelectStagePeriod(selectedStageId, periodId)}
      />
    </section>
  );
};
