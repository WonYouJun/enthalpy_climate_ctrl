import { useEffect, useMemo, useState, useCallback, useRef, type MouseEvent } from 'react';
import {
  EnvInput,
  OperatingFlagKey,
  OperatingFlagOverrideMap,
  OperatingFlagStatusMap,
  PERIODS_9P,
  SCENARIO_PRESETS,
  STAGES_9S,
  simulateStep,
  syncOperatingFlags,
  toggleOperatingFlag,
} from './engine/enthalpyEngine';
import { TopControlPanel } from './components/TopControlPanel';
import { PsychrometricPanel } from './components/PsychrometricPanel';
import { CycleLogEntry, DecisionLogPanel } from './components/DecisionLogPanel';
import { GreenhouseCrossSection } from './components/GreenhouseCrossSection';

const DEFAULT_SCENARIO = SCENARIO_PRESETS[0];

const getPeriodIsNight = (periodId: string): boolean =>
  Boolean(PERIODS_9P.find((p) => p.id === periodId)?.is_night);

interface SimState {
  activeScenarioId: string;
  selectedStageId: string;
  selectedPeriodId: string;
  input: EnvInput;
  flagOverrides: OperatingFlagOverrideMap;
  flagStatuses: OperatingFlagStatusMap;
  cycleMinute: number;
  history: CycleLogEntry[];
}

function buildInitialSimState(scenario = DEFAULT_SCENARIO): SimState {
  const synced = syncOperatingFlags(
    { ...scenario.input },
    getPeriodIsNight(scenario.periodId),
    {}
  );
  return {
    activeScenarioId: scenario.id,
    selectedStageId: scenario.stageId,
    selectedPeriodId: scenario.periodId,
    input: synced.nextInput,
    flagOverrides: synced.nextOverrides,
    flagStatuses: synced.statuses,
    cycleMinute: 0,
    history: [],
  };
}

export default function App() {
  const [sim, setSim] = useState<SimState>(() => buildInitialSimState(DEFAULT_SCENARIO));
  const [isAutoRunning, setIsAutoRunning] = useState<boolean>(false);
  const headerRef = useRef<HTMLElement | null>(null);

  const scrollToPanel = useCallback((e: MouseEvent<HTMLAnchorElement>, panelId: string) => {
    e.preventDefault();
    const target = document.getElementById(panelId);
    if (!target) return;

    const headerHeight = headerRef.current?.getBoundingClientRect().height ?? 52;
    const offset = headerHeight + 12;

    // 내부 스크롤 컨테이너가 있는 경우 해당 컨테이너 기준으로 스크롤 이동
    let scrollParent: HTMLElement | null = target.parentElement;
    while (scrollParent && scrollParent !== document.body && scrollParent !== document.documentElement) {
      const style = window.getComputedStyle(scrollParent);
      const canScrollY =
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        scrollParent.scrollHeight > scrollParent.clientHeight;
      if (canScrollY) {
        const parentRect = scrollParent.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const nextTop = scrollParent.scrollTop + (targetRect.top - parentRect.top) - offset;
        scrollParent.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
        return;
      }
      scrollParent = scrollParent.parentElement;
    }

    const targetTop = target.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, []);

  const result = useMemo(() => simulateStep(sim.input), [sim.input]);

  const handleSelectScenario = (scenarioId: string) => {
    const found = SCENARIO_PRESETS.find((s) => s.id === scenarioId);
    if (!found) return;
    setIsAutoRunning(false);
    setSim(buildInitialSimState(found));
  };

  const handleSelectStagePeriod = (stageId: string, periodId: string) => {
    const stage = STAGES_9S.find((s) => s.id === stageId);
    const period = PERIODS_9P.find((p) => p.id === periodId);
    if (!stage || !period) return;

    const nextTargetTemp = Number((period.t_base + stage.t_offset).toFixed(1));
    const nextTargetVpd = Number(
      Math.max(0.4, Math.min(1.6, stage.vpd_target + period.vpd_offset)).toFixed(2)
    );

    setSim((prev) => {
      const patched: EnvInput = {
        ...prev.input,
        t_target: nextTargetTemp,
        vpd_target: nextTargetVpd,
        dynamic_lsp: period.dynamic_lsp,
      };
      const synced = syncOperatingFlags(patched, period.is_night, prev.flagOverrides);
      return {
        ...prev,
        selectedStageId: stageId,
        selectedPeriodId: periodId,
        activeScenarioId: 'custom',
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  };

  const handleChangeInput = (patch: Partial<EnvInput>) => {
    setSim((prev) => {
      const merged: EnvInput = { ...prev.input, ...patch };
      const synced = syncOperatingFlags(
        merged,
        getPeriodIsNight(prev.selectedPeriodId),
        prev.flagOverrides
      );
      return {
        ...prev,
        activeScenarioId: 'custom',
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  };

  const handleToggleFlag = (flag: OperatingFlagKey, checked: boolean) => {
    setSim((prev) => {
      const synced = toggleOperatingFlag(
        prev.input,
        getPeriodIsNight(prev.selectedPeriodId),
        prev.flagOverrides,
        flag,
        checked
      );
      return {
        ...prev,
        activeScenarioId: 'custom',
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  };

  const handleStepMinute = useCallback(() => {
    setSim((prev) => {
      const stepRes = simulateStep(prev.input);
      const nextMinute = prev.cycleMinute + 1;

      // 1분 주기 물리 응답: 천창·설비 동작에 따른 실내 온습도 점진 변화 및 직전 개도율 갱신
      const ventRatio = stepRes.layer3.roof_vent_pct / 100;
      let dt = 0;
      let drh = 0;

      if (stepRes.layer2.mode_code === 'Mode A') {
        dt = (prev.input.t_out - prev.input.t_in) * 0.08 * ventRatio;
        drh = (prev.input.rh_out - prev.input.rh_in) * 0.08 * ventRatio;
      } else if (stepRes.layer2.heat_pump_on) {
        dt = -0.35;
        drh = -1.2;
      } else if (stepRes.layer2.boiler_on) {
        dt = 0.3;
        drh = -0.8;
      }

      if (stepRes.report.fog_active) {
        dt -= 0.25;
        drh += 1.8;
      }

      const nextTIn = Number(Math.max(5, Math.min(45, prev.input.t_in + dt)).toFixed(2));
      const nextRhIn = Number(Math.max(15, Math.min(99, prev.input.rh_in + drh)).toFixed(1));
      const nextTLeaf =
        prev.input.t_leaf !== null ? Number((prev.input.t_leaf + dt * 0.85).toFixed(2)) : null;

      const entry: CycleLogEntry = {
        minute: nextMinute,
        modeCode: stepRes.layer2.mode_code,
        systemCode: `${stepRes.report.layer1_code}-${stepRes.report.layer2_code}-${stepRes.report.layer3_code}`,
        hIn: stepRes.layer1.h_in,
        hOut: stepRes.layer1.h_out,
        ventPct: stepRes.layer3.roof_vent_pct,
        screen1Pct: stepRes.layer3.screen1_pct,
        screen2Pct: stepRes.layer3.screen2_pct,
        heatPumpOn: stepRes.layer2.heat_pump_on,
        boilerOn: stepRes.layer2.boiler_on,
      };

      const steppedInput: EnvInput = {
        ...prev.input,
        t_in: nextTIn,
        rh_in: nextRhIn,
        t_leaf: nextTLeaf,
        prev_vent_pct: stepRes.layer3.roof_vent_pct,
      };
      const synced = syncOperatingFlags(
        steppedInput,
        getPeriodIsNight(prev.selectedPeriodId),
        prev.flagOverrides
      );

      return {
        ...prev,
        cycleMinute: nextMinute,
        history: [entry, ...prev.history.slice(0, 29)],
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  }, []);

  useEffect(() => {
    if (!isAutoRunning) return;
    const timer = window.setInterval(() => {
      handleStepMinute();
    }, 900);
    return () => window.clearInterval(timer);
  }, [isAutoRunning, handleStepMinute]);

  const handleReset = () => {
    setIsAutoRunning(false);
    const base =
      SCENARIO_PRESETS.find((s) => s.id === sim.activeScenarioId) ?? DEFAULT_SCENARIO;
    setSim(buildInitialSimState(base));
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* 상단 네비게이션 바 */}
      <header
        ref={headerRef}
        className="bg-white border-b border-slate-200 px-4 md:px-6 py-3 flex items-center justify-between gap-4 sm:gap-8 sticky top-0 z-30"
      >
        <a
          href="#panel-inputs"
          onClick={(e) => scrollToPanel(e, 'panel-inputs')}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          엔탈피 공조 시뮬레이터
        </a>

        <nav className="flex items-center gap-3 sm:gap-6 text-xs font-medium text-slate-600 overflow-x-auto">
          <a
            href="#panel-inputs"
            onClick={(e) => scrollToPanel(e, 'panel-inputs')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            입력·9S9P
          </a>
          <a
            href="#panel-psychrometric"
            onClick={(e) => scrollToPanel(e, 'panel-psychrometric')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            습공기선도
          </a>
          <a
            href="#panel-decision"
            onClick={(e) => scrollToPanel(e, 'panel-decision')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Layer1~3 판정
          </a>
          <a
            href="#panel-cross-section"
            onClick={(e) => scrollToPanel(e, 'panel-cross-section')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            온실 단면
          </a>
        </nav>
      </header>

      {/* 4패널 대시보드 메인 */}
      <main className="w-full max-w-[1440px] mx-auto px-4 md:px-6 py-4 flex flex-col gap-4 flex-1">
        {/* 패널 1 (상단): 입력 / 9S-9P 프리셋 및 슬라이더 */}
        <TopControlPanel
          input={sim.input}
          flagStatuses={sim.flagStatuses}
          selectedStageId={sim.selectedStageId}
          selectedPeriodId={sim.selectedPeriodId}
          activeScenarioId={sim.activeScenarioId}
          isAutoRunning={isAutoRunning}
          cycleMinute={sim.cycleMinute}
          onSelectScenario={handleSelectScenario}
          onSelectStagePeriod={handleSelectStagePeriod}
          onChangeInput={handleChangeInput}
          onToggleFlag={handleToggleFlag}
          onStepMinute={handleStepMinute}
          onToggleAutoRun={() => setIsAutoRunning((v) => !v)}
          onReset={handleReset}
        />

        {/* 하단 3열 패널: 좌측(습공기선도·현열/잠열) · 중앙(Layer 1→2→3 판정) · 우측(온실 단면) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4">
            <PsychrometricPanel input={sim.input} result={result} />
          </div>
          <div className="lg:col-span-4">
            <DecisionLogPanel input={sim.input} result={result} history={sim.history} />
          </div>
          <div className="lg:col-span-4">
            <GreenhouseCrossSection input={sim.input} result={result} />
          </div>
        </div>
      </main>
    </div>
  );
}
