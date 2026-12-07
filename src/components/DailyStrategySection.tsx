import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  Trash2,
  RotateCcw,
  Link2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  DailyStrategyConfig,
  DailyTrajectoryPoint,
  NightRhSafetyStatus,
  PERIOD_TO_ZONE,
  STRATEGY_ZONES,
  StrategyTab,
  StrategyZoneId,
  ZoneAdjustments,
  computeDailyChartTimeline,
  computeDailyTrajectory,
  formatHourToHHMM,
} from '../engine/dailyStrategy';
import { STAGES_9S } from '../engine/enthalpyEngine';

interface DailyStrategySectionProps {
  selectedStageId: string;
  selectedPeriodId: string;
  altitudeM: number;
  currentTIn?: number;
  currentRhIn?: number;
  strategy: DailyStrategyConfig;
  savedStrategies: DailyStrategyConfig[];
  strategyLinked: boolean;
  nightRhSafety: NightRhSafetyStatus;
  nightRhInterlockReverted: boolean;
  onToggleStrategyLinked: () => void;
  onSelectStrategy: (strategyId: string) => void;
  onUpdateStrategy: (next: DailyStrategyConfig) => void;
  onSaveStrategy: (name: string) => void;
  onDeleteStrategy: (strategyId: string) => void;
  onResetStrategyToBaseline: () => void;
  onSelectPeriod: (periodId: string) => void;
}

const CHART_W = 660;
const CHART_H = 236;
const PAD_L = 44;
const PAD_R = 44;
const PAD_T = 22;
const PAD_B = 34;

const mapHourX = (hour: number) =>
  PAD_L + (Math.max(0, Math.min(24, hour)) / 24) * (CHART_W - PAD_L - PAD_R);

const mapValY = (val: number, min: number, max: number) => {
  const ratio = (val - min) / Math.max(1e-6, max - min);
  return CHART_H - PAD_B - Math.max(0, Math.min(1, ratio)) * (CHART_H - PAD_T - PAD_B);
};

export const DailyStrategySection: React.FC<DailyStrategySectionProps> = ({
  selectedStageId,
  selectedPeriodId,
  altitudeM,
  currentTIn,
  currentRhIn,
  strategy,
  savedStrategies,
  strategyLinked,
  nightRhSafety,
  nightRhInterlockReverted,
  onToggleStrategyLinked,
  onSelectStrategy,
  onUpdateStrategy,
  onSaveStrategy,
  onDeleteStrategy,
  onResetStrategyToBaseline,
  onSelectPeriod,
}) => {
  const [activeTab, setActiveTab] = useState<StrategyTab>('temp_rh');
  const [draftName, setDraftName] = useState<string>('');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [showDetails, setShowDetails] = useState<boolean>(false);

  const stageMeta = STAGES_9S.find((s) => s.id === selectedStageId) ?? STAGES_9S[7];
  const activeZoneId = PERIOD_TO_ZONE[selectedPeriodId] ?? 'Z2';

  const trajectory: DailyTrajectoryPoint[] = useMemo(
    () =>
      computeDailyTrajectory(selectedStageId, strategy, altitudeM, {
        nightRhInterlockActive: nightRhInterlockReverted,
      }),
    [selectedStageId, strategy, altitudeM, nightRhInterlockReverted]
  );

  const chartTimeline = useMemo(
    () =>
      computeDailyChartTimeline(selectedStageId, strategy, altitudeM, {
        nightRhInterlockActive: nightRhInterlockReverted,
      }),
    [selectedStageId, strategy, altitudeM, nightRhInterlockReverted]
  );

  const activePoint =
    trajectory.find((p) => p.periodId === selectedPeriodId) ?? trajectory[4];
  const cautionCount = trajectory.filter((p) => p.condensation_caution).length;

  const updateZoneField = (
    zoneId: StrategyZoneId,
    field: keyof ZoneAdjustments,
    value: number
  ) => {
    onUpdateStrategy({
      ...strategy,
      zones: {
        ...strategy.zones,
        [zoneId]: {
          ...strategy.zones[zoneId],
          [field]: value,
        },
      },
    });
  };

  const handleSaveClick = () => {
    const clean = draftName.trim() || `${stageMeta.code} 맞춤 전략`;
    onSaveStrategy(clean);
    setDraftName('');
  };

  // 그래프 Y축 스케일 및 SVG 경로 생성
  const chartData = useMemo(() => {
    const timelinePts = chartTimeline.points;
    const buildPath = (vals: number[], min: number, max: number) =>
      timelinePts
        .map(
          (pt, idx) =>
            `${idx === 0 ? 'M' : 'L'} ${mapHourX(pt.hour).toFixed(1)},${mapValY(vals[idx], min, max).toFixed(1)}`
        )
        .join(' ');

    if (activeTab === 'temp_rh') {
      const tMin = 12;
      const tMax = 34;
      const rhMin = 35;
      const rhMax = 95;
      return {
        primaryMin: tMin,
        primaryMax: tMax,
        primaryTicks: [14, 18, 22, 26, 30, 34],
        primaryUnit: '°C',
        secondaryMin: rhMin,
        secondaryMax: rhMax,
        secondaryTicks: [40, 55, 70, 85],
        secondaryUnit: '%',
        basePrimaryPath: buildPath(timelinePts.map((p) => p.t_base), tMin, tMax),
        stratPrimaryPath: buildPath(timelinePts.map((p) => p.t_target), tMin, tMax),
        baseSecondaryPath: buildPath(timelinePts.map((p) => p.rh_base), rhMin, rhMax),
        stratSecondaryPath: buildPath(timelinePts.map((p) => p.rh_target), rhMin, rhMax),
      };
    }

    if (activeTab === 'light') {
      const lMin = 0;
      const lMax = 1600;
      return {
        primaryMin: lMin,
        primaryMax: lMax,
        primaryTicks: [0, 400, 800, 1200, 1600],
        primaryUnit: 'μmol',
        basePrimaryPath: buildPath(timelinePts.map((p) => p.light_base), lMin, lMax),
        stratPrimaryPath: buildPath(timelinePts.map((p) => p.light_target), lMin, lMax),
      };
    }

    const cMin = 350;
    const cMax = 1250;
    return {
      primaryMin: cMin,
      primaryMax: cMax,
      primaryTicks: [400, 600, 800, 1000, 1200],
      primaryUnit: 'ppm',
      basePrimaryPath: buildPath(timelinePts.map((p) => p.co2_base), cMin, cMax),
      stratPrimaryPath: buildPath(timelinePts.map((p) => p.co2_target), cMin, cMax),
    };
  }, [activeTab, chartTimeline]);

  const hoveredPoint = hoveredIdx !== null ? trajectory[hoveredIdx] ?? null : null;

  const sunriseOptions = [5.0, 5.5, 6.0, 6.5, 7.0, 7.5, 8.0];
  const sunsetOptions = [16.5, 17.0, 17.5, 18.0, 18.5, 19.0, 19.5, 20.0, 20.5];

  return (
    <div className="mt-5 pt-5 border-t border-slate-200 space-y-4">
      {/* 섹션 헤더 + 연동·저장 컨트롤 */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            오늘 하루 목표 시나리오 · 9P 기준선 상대 5구간 에너지 전략
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            전략: <span className="font-semibold text-slate-700">{strategy.name}</span> · 기준:{' '}
            {stageMeta.label} · 일출 {formatHourToHHMM(strategy.sunriseHour)} / 일몰{' '}
            {formatHourToHHMM(strategy.sunsetHour)}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
            {currentTIn !== undefined && currentRhIn !== undefined && (
              <>
                <span className="inline-flex items-baseline gap-1">
                  <span className="text-[11px] font-medium text-slate-500">현재 실내</span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {currentTIn.toFixed(1)}°C / {currentRhIn.toFixed(0)}%
                  </span>
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
              </>
            )}
            <span className="inline-flex items-baseline gap-1">
              <span className="text-[11px] font-medium text-slate-500">
                {activePoint.periodId} 목표
              </span>
              <span className="font-mono font-bold text-blue-700 tabular-nums">
                {activePoint.t_target.toFixed(1)}°C / {activePoint.rh_target.toFixed(0)}%
              </span>
            </span>
            {currentTIn !== undefined && currentRhIn !== undefined && (() => {
              const dt = currentTIn - activePoint.t_target;
              const drh = currentRhIn - activePoint.rh_target;
              const nearTarget = Math.abs(dt) <= 1.0 && Math.abs(drh) <= 5.0;
              return (
                <span
                  className={`font-mono text-[11px] font-semibold tabular-nums ${
                    nearTarget ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  (편차 {dt >= 0 ? '+' : ''}{dt.toFixed(1)}°C / {drh >= 0 ? '+' : ''}{drh.toFixed(0)}%p
                  {nearTarget ? ' · 목표 근접' : ''})
                </span>
              );
            })()}
            <span className="font-mono text-[11px] text-slate-500 tabular-nums">
              · VPD {activePoint.vpd_target.toFixed(2)} kPa · h_target {activePoint.h_target.toFixed(1)} kJ/kg
            </span>
          </div>
          {nightRhInterlockReverted && (
            <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded px-2.5 py-1">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              <span>결로/과습 안전 인터락으로 목표 습도 정상 복귀</span>
              <span className="font-mono text-[11px] font-normal text-rose-700">
                (
                {nightRhSafety.condensationRisk
                  ? `결로여유 ${nightRhSafety.dewMarginC.toFixed(2)}°C < 1.5°C`
                  : '실내 RH ≥ 85%'}
                )
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleStrategyLinked}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              strategyLinked
                ? 'bg-blue-600 border-blue-600 text-white hover:bg-blue-700'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            {strategyLinked ? '시뮬레이터 연동 ON' : '시뮬레이터 연동 OFF'}
          </button>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2 py-1">
            <span>일출</span>
            <select
              aria-label="일출 시각"
              value={strategy.sunriseHour}
              onChange={(e) =>
                onUpdateStrategy({ ...strategy, sunriseHour: parseFloat(e.target.value) })
              }
              className="font-mono text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
            >
              {sunriseOptions.map((h) => (
                <option key={h} value={h}>
                  {formatHourToHHMM(h)}
                </option>
              ))}
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2 py-1">
            <span>일몰</span>
            <select
              aria-label="일몰 시각"
              value={strategy.sunsetHour}
              onChange={(e) =>
                onUpdateStrategy({ ...strategy, sunsetHour: parseFloat(e.target.value) })
              }
              className="font-mono text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
            >
              {sunsetOptions.map((h) => (
                <option key={h} value={h}>
                  {formatHourToHHMM(h)}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            aria-expanded={showDetails}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            {showDetails ? (
              <>
                전략 상세 접기
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                전략 상세 펼치기
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {/* 탭 바 (1. 온·습도 -> 2. 광량(보광·차광) -> 3. CO2) + 전략 저장/불러오기/삭제 (펼침 시 표시) */}
      {showDetails && (
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="목표 시나리오 지표 탭"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'temp_rh'}
            onClick={() => setActiveTab('temp_rh')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'temp_rh'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            1. 온·습도
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'light'}
            onClick={() => setActiveTab('light')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'light'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            2. 광량(보광·차광)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'co2'}
            onClick={() => setActiveTab('co2')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'co2'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            3. CO2
          </button>
        </div>

        {/* 전략 불러오기 / 저장 / 삭제 */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="저장된 일일 전략 선택"
            value={strategy.id}
            onChange={(e) => onSelectStrategy(e.target.value)}
            className="text-xs font-medium text-slate-900 bg-slate-50 border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
          >
            {savedStrategies.map((st) => (
              <option key={st.id} value={st.id}>
                {st.isBuiltin ? `[기본] ${st.name}` : `[저장] ${st.name}`}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="새 전략 이름 입력..."
            aria-label="저장할 전략 이름"
            className="w-40 text-xs text-slate-900 bg-white border border-slate-300 rounded-md px-2.5 py-1.5 focus:outline-none focus:border-blue-600"
          />

          <button
            type="button"
            onClick={handleSaveClick}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <BookmarkCheck className="w-3.5 h-3.5" />
            전략 저장
          </button>

          {!strategy.isBuiltin && (
            <button
              type="button"
              onClick={() => onDeleteStrategy(strategy.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              title="현재 선택된 사용자 저장 전략 삭제"
            >
              <Trash2 className="w-3.5 h-3.5" />
              삭제
            </button>
          )}

          <button
            type="button"
            onClick={onResetStrategyToBaseline}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            title="5구간 상대 조정값을 9P 기준선(0 / 100%)으로 초기화"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            상대값 0
          </button>
        </div>
      </div>
      )}

      {/* 결로 안전 인터락 주의 안내 (기준선 대비 과습/저온 조정 시 경고) */}
      {showDetails && cautionCount > 0 && (
        <div className="flex items-center gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            일부 구간({cautionCount}개)의 목표 온·습도가 이슬점 여유 1.5°C 미만입니다. 실제 운전 시{' '}
            <strong className="font-semibold">결로 위험 안전 인터락(t_leaf - t_dew &lt; 1.5°C)</strong>이
            전략 목표보다 우선 작동해 Mode C 배습·난방으로 보호합니다.
          </span>
        </div>
      )}

      {/* 좌측: 24시간 목표 궤적 그래프 / 우측: 5구간 상대 조정 컨트롤 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* 24시간 목표 궤적 그래프 */}
        <div
          className={`bg-slate-50 border border-slate-200 rounded-md p-3 ${
            showDetails ? 'xl:col-span-7' : 'xl:col-span-12'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-xs">
            <span className="font-semibold text-slate-800">
              {activeTab === 'temp_rh'
                ? '시간대별 목표 온도(°C) 및 상대습도(%) 궤적'
                : activeTab === 'light'
                  ? '시간대별 목표 광량(PPFD, μmol/m²/s) 궤적'
                  : '시간대별 목표 CO2 농도(ppm) 궤적'}
            </span>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 border-t-2 border-dashed border-slate-500 inline-block" />
                표준 9P 기준선
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-4 border-t-2 inline-block ${
                    activeTab === 'temp_rh'
                      ? 'border-blue-600'
                      : activeTab === 'light'
                        ? 'border-amber-600'
                        : 'border-emerald-600'
                  }`}
                />
                {activeTab === 'temp_rh'
                  ? '전략 온도'
                  : activeTab === 'light'
                    ? '전략 광량'
                    : '전략 CO2'}
              </span>
              {activeTab === 'temp_rh' && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 border-t-2 border-cyan-600 inline-block" />
                  전략 습도(%)
                </span>
              )}
            </div>
          </div>

          <div className={`relative ${showDetails ? '' : 'max-w-4xl mx-auto'}`}>
            <svg
              viewBox={`0 0 ${CHART_W} ${CHART_H}`}
              className={`w-full h-auto select-none block ${showDetails ? '' : 'max-h-[250px]'}`}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              {/* 5구간 배경 밴드 */}
              {trajectory.map((pt, idx) => {
                const x1 = mapHourX(pt.startHour);
                const x2 = mapHourX(pt.endHour);
                const isSelected = pt.periodId === selectedPeriodId;
                const fill = isSelected
                  ? 'rgba(37, 99, 235, 0.09)'
                  : pt.isNight
                    ? 'rgba(15, 23, 42, 0.04)'
                    : 'rgba(255, 255, 255, 0.55)';
                return (
                  <g key={`band-${pt.periodId}`}>
                    <rect
                      x={x1}
                      y={PAD_T}
                      width={Math.max(1, x2 - x1)}
                      height={CHART_H - PAD_T - PAD_B}
                      fill={fill}
                    />
                    <text
                      x={(x1 + x2) / 2}
                      y={PAD_T + 11}
                      textAnchor="middle"
                      className={`font-mono text-[9px] ${
                        isSelected ? 'fill-blue-700 font-bold' : 'fill-slate-400'
                      }`}
                    >
                      {pt.periodId}
                    </text>
                    {idx > 0 && (
                      <line
                        x1={x1}
                        y1={PAD_T}
                        x2={x1}
                        y2={CHART_H - PAD_B}
                        stroke="#e2e8f0"
                        strokeWidth="0.7"
                      />
                    )}
                  </g>
                );
              })}

              {/* 일출·일몰 기준선 */}
              {[
                { label: '일출', h: strategy.sunriseHour },
                { label: '일몰', h: strategy.sunsetHour },
              ].map((mark) => (
                <g key={mark.label}>
                  <line
                    x1={mapHourX(mark.h)}
                    y1={PAD_T}
                    x2={mapHourX(mark.h)}
                    y2={CHART_H - PAD_B}
                    stroke="#f59e0b"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={mapHourX(mark.h)}
                    y={CHART_H - PAD_B + 24}
                    textAnchor="middle"
                    className="fill-amber-700 font-mono text-[9px] font-semibold"
                  >
                    {mark.label} {formatHourToHHMM(mark.h)}
                  </text>
                </g>
              ))}

              {/* 야간 습도 상향 허용 구간(P1 심야) 음영 및 종료 시각 기준선 */}
              {activeTab === 'temp_rh' && chartTimeline.nightRhCutoffHour !== null && (
                <g>
                  <rect
                    x={mapHourX(0)}
                    y={PAD_T}
                    width={Math.max(2, mapHourX(chartTimeline.nightRhCutoffHour) - mapHourX(0))}
                    height={CHART_H - PAD_T - PAD_B}
                    fill="rgba(8, 145, 178, 0.11)"
                  />
                  <line
                    x1={mapHourX(chartTimeline.nightRhCutoffHour)}
                    y1={PAD_T}
                    x2={mapHourX(chartTimeline.nightRhCutoffHour)}
                    y2={CHART_H - PAD_B}
                    stroke="#0891b2"
                    strokeWidth="1.2"
                    strokeDasharray="2 2"
                  />
                  <text
                    x={mapHourX(chartTimeline.nightRhCutoffHour) + 3}
                    y={PAD_T + 22}
                    textAnchor="start"
                    className="fill-cyan-700 font-mono text-[8.5px] font-semibold"
                  >
                    P1 상향종료 {formatHourToHHMM(chartTimeline.nightRhCutoffHour)}
                  </text>
                </g>
              )}

              {/* Y축 눈금 (좌측 기본) */}
              {chartData.primaryTicks.map((tick) => {
                const y = mapValY(tick, chartData.primaryMin, chartData.primaryMax);
                return (
                  <g key={`y1-${tick}`}>
                    <line
                      x1={PAD_L}
                      y1={y}
                      x2={CHART_W - PAD_R}
                      y2={y}
                      stroke="#e2e8f0"
                      strokeWidth="0.8"
                    />
                    <text
                      x={PAD_L - 6}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-500 font-mono text-[10px]"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {/* Y축 눈금 (우측 습도, Tab 1 전용) */}
              {activeTab === 'temp_rh' &&
                chartData.secondaryTicks?.map((tick) => {
                  const y = mapValY(
                    tick,
                    chartData.secondaryMin ?? 35,
                    chartData.secondaryMax ?? 95
                  );
                  return (
                    <text
                      key={`y2-${tick}`}
                      x={CHART_W - PAD_R + 6}
                      y={y + 3}
                      textAnchor="start"
                      className="fill-cyan-700 font-mono text-[10px]"
                    >
                      {tick}%
                    </text>
                  );
                })}

              {/* X축 시각 눈금 */}
              {[0, 4, 8, 12, 16, 20, 24].map((hr) => (
                <text
                  key={`x-${hr}`}
                  x={mapHourX(hr)}
                  y={CHART_H - PAD_B + 13}
                  textAnchor="middle"
                  className="fill-slate-500 font-mono text-[10px]"
                >
                  {String(hr).padStart(2, '0')}:00
                </text>
              ))}

              {/* Tab 1 보조 시리즈(습도: 기준선 + 전략) */}
              {activeTab === 'temp_rh' && chartData.baseSecondaryPath && (
                <>
                  <path
                    d={chartData.baseSecondaryPath}
                    fill="none"
                    stroke="#0891b2"
                    strokeWidth="1.2"
                    strokeOpacity="0.45"
                    strokeDasharray="4 3"
                  />
                  <path
                    d={chartData.stratSecondaryPath}
                    fill="none"
                    stroke="#0891b2"
                    strokeWidth="2"
                  />
                </>
              )}

              {/* 주 시리즈: 표준 기준선 & 전략 목표 궤적 */}
              <path
                d={chartData.basePrimaryPath}
                fill="none"
                stroke="#64748b"
                strokeWidth="1.6"
                strokeDasharray="5 3"
              />
              <path
                d={chartData.stratPrimaryPath}
                fill="none"
                stroke={
                  activeTab === 'temp_rh'
                    ? '#2563eb'
                    : activeTab === 'light'
                      ? '#d97706'
                      : '#059669'
                }
                strokeWidth="2.4"
              />

              {/* 데이터 포인트 & 인터랙티브 히트 영역 */}
              {trajectory.map((pt, idx) => {
                const cx = mapHourX(pt.midHour);
                const valPrimary =
                  activeTab === 'temp_rh'
                    ? pt.t_target
                    : activeTab === 'light'
                      ? pt.light_target
                      : pt.co2_target;
                const cy = mapValY(valPrimary, chartData.primaryMin, chartData.primaryMax);
                const isSelected = pt.periodId === selectedPeriodId;
                const isHovered = hoveredIdx === idx;
                const accent =
                  activeTab === 'temp_rh'
                    ? '#2563eb'
                    : activeTab === 'light'
                      ? '#d97706'
                      : '#059669';

                return (
                  <g key={`pt-${pt.periodId}`}>
                    {activeTab === 'temp_rh' && (
                      <circle
                        cx={cx}
                        cy={mapValY(
                          pt.rh_target,
                          chartData.secondaryMin ?? 35,
                          chartData.secondaryMax ?? 95
                        )}
                        r={isSelected || isHovered ? 4 : 2.8}
                        fill="#0891b2"
                        stroke="#fff"
                        strokeWidth="1"
                      />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isSelected || isHovered ? 5 : 3.5}
                      fill={accent}
                      stroke="#fff"
                      strokeWidth="1.5"
                    />
                    <rect
                      x={mapHourX(pt.startHour)}
                      y={PAD_T}
                      width={Math.max(4, mapHourX(pt.endHour) - mapHourX(pt.startHour))}
                      height={CHART_H - PAD_T - PAD_B}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onClick={() => onSelectPeriod(pt.periodId)}
                    />
                  </g>
                );
              })}

              {/* 플롯 테두리 */}
              <rect
                x={PAD_L}
                y={PAD_T}
                width={CHART_W - PAD_L - PAD_R}
                height={CHART_H - PAD_T - PAD_B}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth="1"
              />
            </svg>

            {/* 궤적 그래프 호버 툴팁 */}
            {hoveredPoint && (
              <div
                className="pointer-events-none absolute z-20 rounded-md bg-slate-900/95 text-white px-2.5 py-1.5 shadow-lg border border-slate-700 text-[11px] leading-tight whitespace-nowrap"
                style={{
                  left: `${(mapHourX(hoveredPoint.midHour) / CHART_W) * 100}%`,
                  top: '14%',
                  transform: `translateX(${
                    hoveredPoint.midHour > 13.5 ? 'calc(-100% - 10px)' : '10px'
                  })`,
                }}
              >
                <div className="font-semibold text-sky-300 mb-1">
                  {hoveredPoint.periodLabel} ({hoveredPoint.timeRangeLabel}) · {hoveredPoint.zoneId}
                </div>
                <div className="font-mono tabular-nums space-y-0.5">
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-400">온도 (기준→전략)</span>
                    <span>
                      {hoveredPoint.t_base.toFixed(1)} →{' '}
                      <strong className="text-white">{hoveredPoint.t_target.toFixed(1)}°C</strong>
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-400">습도 (기준→전략)</span>
                    <span>
                      {hoveredPoint.rh_base.toFixed(0)} →{' '}
                      <strong className="text-cyan-300">{hoveredPoint.rh_target.toFixed(0)}%</strong>
                      {hoveredPoint.rh_reverted_by_interlock
                        ? ' (안전인터락 복귀)'
                        : hoveredPoint.rh_reverted_by_time_limit
                          ? ' (시간제한 복귀)'
                          : ''}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-400">광량 / CO2</span>
                    <span>
                      {hoveredPoint.light_target} μmol · {hoveredPoint.co2_target} ppm
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-400">목표 엔탈피 h</span>
                    <span className="text-emerald-300">{hoveredPoint.h_target.toFixed(1)} kJ/kg</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
            <span>그래프의 P1~P9 구간을 클릭하면 해당 시간대 목표가 시뮬레이터에 즉시 반영됩니다.</span>
            <span className="font-mono">
              활성 구간: {activePoint.periodId} ({activePoint.zoneId})
            </span>
          </div>
        </div>

        {/* 우측: 5구간 에너지 전략 상대 조정 패널 (펼침 시 표시) */}
        {showDetails && (
        <div className="xl:col-span-5 border border-slate-200 rounded-md divide-y divide-slate-200 bg-white">
          {STRATEGY_ZONES.map((zone) => {
            const adj = strategy.zones[zone.id];
            const isZoneActive = zone.id === activeZoneId;
            const zonePts = trajectory.filter((p) => p.zoneId === zone.id);
            const rep =
              zonePts.find((p) => p.periodId === selectedPeriodId) ??
              zonePts[0];
            const hasCaution = zonePts.some((p) => p.condensation_caution);

            return (
              <div
                key={zone.id}
                className={`p-3 space-y-2 transition-colors ${
                  isZoneActive ? 'bg-blue-50/40' : 'bg-white'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {zone.name}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{zone.subtitle}</div>
                  </div>
                  {rep && (
                    <div className="font-mono text-[11px] font-semibold text-slate-700 shrink-0 tabular-nums">
                      {activeTab === 'temp_rh' && (
                        <span className={hasCaution ? 'text-amber-700' : 'text-slate-700'}>
                          {rep.t_target.toFixed(1)}°C / {rep.rh_target.toFixed(0)}%
                          {hasCaution ? ' (결로주의)' : ''}
                        </span>
                      )}
                      {activeTab === 'light' && (
                        <span>
                          {Math.round(adj.light_scale * 100)}% (LSP {rep.dynamic_lsp_target})
                        </span>
                      )}
                      {activeTab === 'co2' && (
                        <span>
                          {Math.round(adj.co2_scale * 100)}% ({rep.co2_target} ppm)
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {activeTab === 'temp_rh' && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-600">온도 조정 ΔT</span>
                          <span className="font-mono font-semibold text-blue-700 tabular-nums">
                            {adj.delta_t_c >= 0 ? '+' : ''}
                            {adj.delta_t_c.toFixed(1)}°C
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-3}
                          max={3}
                          step={0.5}
                          value={adj.delta_t_c}
                          aria-label={`${zone.name} 온도 조정`}
                          onChange={(e) =>
                            updateZoneField(zone.id, 'delta_t_c', parseFloat(e.target.value))
                          }
                          className="w-full h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-600">습도 조정 ΔRH</span>
                          <span className="font-mono font-semibold text-cyan-700 tabular-nums">
                            {adj.delta_rh_pct >= 0 ? '+' : ''}
                            {adj.delta_rh_pct.toFixed(0)}%p
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={1}
                          value={adj.delta_rh_pct}
                          aria-label={`${zone.name} 습도 조정`}
                          onChange={(e) =>
                            updateZoneField(zone.id, 'delta_rh_pct', parseFloat(e.target.value))
                          }
                          className="w-full h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                        />
                      </div>
                    </div>

                    {zone.id === 'Z5' && (
                      <div className="pt-2 border-t border-slate-100 space-y-1.5 text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={strategy.nightRhLimitEnabled}
                              onChange={(e) =>
                                onUpdateStrategy({
                                  ...strategy,
                                  nightRhLimitEnabled: e.target.checked,
                                })
                              }
                              className="rounded border-slate-300 text-blue-600"
                            />
                            <span>야간 습도 상향 시간 제한</span>
                          </label>

                          <div
                            className={`flex items-center gap-1.5 ${
                              strategy.nightRhLimitEnabled ? 'opacity-100' : 'opacity-50'
                            }`}
                          >
                            <span className="text-slate-500">최대 허용</span>
                            <div className="inline-flex border border-slate-200 rounded overflow-hidden">
                              {[2, 3].map((hr) => (
                                <button
                                  key={hr}
                                  type="button"
                                  disabled={!strategy.nightRhLimitEnabled}
                                  onClick={() =>
                                    onUpdateStrategy({
                                      ...strategy,
                                      nightRhMaxHours: hr,
                                    })
                                  }
                                  className={`px-1.5 py-0.5 font-mono text-[11px] cursor-pointer disabled:cursor-not-allowed ${
                                    strategy.nightRhMaxHours === hr
                                      ? 'bg-blue-600 text-white font-semibold'
                                      : 'bg-white text-slate-600 hover:bg-slate-50'
                                  }`}
                                >
                                  {hr}시간
                                </button>
                              ))}
                            </div>
                            <input
                              type="number"
                              min={1}
                              max={6}
                              step={0.5}
                              disabled={!strategy.nightRhLimitEnabled}
                              value={strategy.nightRhMaxHours}
                              aria-label="야간 습도 상향 최대 허용 시간"
                              onChange={(e) => {
                                const parsed = parseFloat(e.target.value);
                                if (!Number.isNaN(parsed)) {
                                  onUpdateStrategy({
                                    ...strategy,
                                    nightRhMaxHours: Math.max(1, Math.min(6, parsed)),
                                  });
                                }
                              }}
                              className="w-12 text-right font-mono text-[11px] font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded px-1 py-0.5 tabular-nums focus:outline-none focus:border-blue-600 disabled:cursor-not-allowed"
                            />
                            <span className="text-slate-500">시간</span>
                          </div>
                        </div>
                        {strategy.nightRhLimitEnabled && (
                          <div className="text-[10px] text-cyan-800 font-mono">
                            P1 과습 허용(00:00~{formatHourToHHMM(chartTimeline.nightRhCutoffHour ?? 3)},{' '}
                            {adj.delta_rh_pct > 0
                              ? `+${adj.delta_rh_pct}%p`
                              : adj.delta_rh_pct === 0
                                ? '기본 +3%p'
                                : `음수 ${adj.delta_rh_pct}%p → +3%p 상향 보정`}
                            {rep ? ` · 목표 ${rep.rh_target.toFixed(0)}%` : ''}) · 이후 기준선 복귀 · 인터락 미적용
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'light' && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-600">
                        광량 배율 (100% 미만 차광 · 100% 초과 보광)
                      </span>
                      <span className="font-mono font-semibold text-amber-700 tabular-nums">
                        {Math.round(adj.light_scale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={1.5}
                      step={0.05}
                      value={adj.light_scale}
                      aria-label={`${zone.name} 광량 배율`}
                      onChange={(e) =>
                        updateZoneField(zone.id, 'light_scale', parseFloat(e.target.value))
                      }
                      className="w-full h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                    />
                  </div>
                )}

                {activeTab === 'co2' && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-600">CO2 목표 배율 (기준선 대비)</span>
                      <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                        {Math.round(adj.co2_scale * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.6}
                      max={1.5}
                      step={0.05}
                      value={adj.co2_scale}
                      aria-label={`${zone.name} CO2 배율`}
                      onChange={(e) =>
                        updateZoneField(zone.id, 'co2_scale', parseFloat(e.target.value))
                      }
                      className="w-full h-1.5 bg-slate-200 rounded-lg cursor-pointer"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        )}
      </div>
    </div>
  );
};
