import { useEffect, useMemo, useState, useCallback, useRef, type MouseEvent } from 'react';
import {
  DEFAULT_DELTA_T_FOG_C,
  DynamicLspBreakdown,
  EnvInput,
  OperatingFlagKey,
  OperatingFlagOverrideMap,
  OperatingFlagStatusMap,
  PERIODS_9P,
  SCENARIO_PRESETS,
  STAGE_LSP_FACTORS,
  STAGES_9S,
  calcDefaultPpfdTarget,
  calcDynamicLsp,
  calcNaturalAndTotalPpfd,
  calcPollenViabilityIndex,
  resolveNextCoolingLatch,
  simulateStep,
  solveRhFromVpdKpa,
  solveVpdFromTempRhKpa,
  syncOperatingFlags,
  toggleOperatingFlag,
} from './engine/enthalpyEngine';
import { TopControlPanel } from './components/TopControlPanel';
import { PsychrometricPanel } from './components/PsychrometricPanel';
import { CycleLogEntry, DecisionLogPanel } from './components/DecisionLogPanel';
import { GreenhouseCrossSection } from './components/GreenhouseCrossSection';
import {
  BUILTIN_STRATEGIES,
  DailyStrategyConfig,
  cloneZones,
  computeDailyTrajectory,
  derivePviThermalInputs,
  evaluateNightRhSafetyInterlock,
  loadSavedStrategies,
  persistSavedStrategies,
} from './engine/dailyStrategy';

const DEFAULT_SCENARIO = SCENARIO_PRESETS[0];

const getPeriodIsNight = (periodId: string): boolean =>
  Boolean(PERIODS_9P.find((p) => p.id === periodId)?.is_night);

interface SimState {
  activeScenarioId: string;
  selectedStageId: string;
  selectedPeriodId: string;
  customBaseLsp: number | null;
  input: EnvInput;
  flagOverrides: OperatingFlagOverrideMap;
  flagStatuses: OperatingFlagStatusMap;
  cycleMinute: number;
  history: CycleLogEntry[];
}

function getStrategyBaseLsp(
  stageId: string,
  periodId: string,
  strategy: DailyStrategyConfig,
  inp: EnvInput
): number | null {
  const safety = evaluateNightRhSafetyInterlock(inp);
  const trajectory = computeDailyTrajectory(stageId, strategy, inp.altitude_m, {
    nightRhInterlockActive: safety.interlockTriggered,
  });
  const pt = trajectory.find((p) => p.periodId === periodId);
  return pt ? pt.dynamic_lsp_target : null;
}

function withAutoDynamicLsp(
  inp: EnvInput,
  stageId: string,
  periodId: string,
  options?: { strategyBaseLsp?: number | null; customBaseLsp?: number | null }
): EnvInput {
  const breakdown = calcDynamicLsp(inp, stageId, periodId, options);
  return {
    ...inp,
    dynamic_lsp: breakdown.dynamicLsp,
  };
}

function withAutoSyncedPpfd(
  inp: EnvInput,
  stageId?: string,
  periodId?: string
): EnvInput {
  const baseBreakdown = calcNaturalAndTotalPpfd(inp, 0, 0);
  const prelim = simulateStep(
    { ...inp, ppfd: baseBreakdown.totalPpfd },
    { stageId, periodId }
  );
  const finalBreakdown = calcNaturalAndTotalPpfd(
    inp,
    prelim.layer3.screen1_pct,
    prelim.layer3.screen2_pct
  );
  return {
    ...inp,
    ppfd: finalBreakdown.totalPpfd,
  };
}

function syncTargetRhVpd(nextInput: EnvInput, patch: Partial<EnvInput>): EnvInput {
  if (patch.rh_target !== undefined && patch.vpd_target === undefined) {
    const clampedRh = Number(Math.max(20, Math.min(98, patch.rh_target)).toFixed(1));
    const syncedVpd = solveVpdFromTempRhKpa(nextInput.t_target, clampedRh);
    return {
      ...nextInput,
      rh_target: clampedRh,
      vpd_target: syncedVpd,
    };
  }
  if (patch.vpd_target !== undefined || patch.t_target !== undefined) {
    const clampedVpd = Number(Math.max(0.2, Math.min(2.5, nextInput.vpd_target)).toFixed(2));
    const syncedRh = Number(solveRhFromVpdKpa(nextInput.t_target, clampedVpd).toFixed(1));
    return {
      ...nextInput,
      vpd_target: clampedVpd,
      rh_target: syncedRh,
    };
  }
  return nextInput;
}

function buildInitialSimState(scenario = DEFAULT_SCENARIO): SimState {
  const resolvedRhTarget =
    scenario.input.rh_target ??
    Number(solveRhFromVpdKpa(scenario.input.t_target, scenario.input.vpd_target).toFixed(1));
  const resolvedPpfdTarget =
    scenario.input.ppfd_target ?? calcDefaultPpfdTarget(scenario.stageId, scenario.periodId);

  const withDefaults: EnvInput = {
    zone_id: 'Z-TX-01',
    week_no: 14,
    cladding_type: 'venlo_glass',
    supplemental_light_on: false,
    supplemental_light_ppfd: 150,
    delta_t_fog: DEFAULT_DELTA_T_FOG_C,
    cooling_stage_off_latch: false,
    rh_target: resolvedRhTarget,
    ppfd_target: resolvedPpfdTarget,
    ...scenario.input,
  };
  const withLsp = withAutoDynamicLsp(
    withDefaults,
    scenario.stageId,
    scenario.periodId
  );
  const isNight = getPeriodIsNight(scenario.periodId);
  const preSynced = syncOperatingFlags(withLsp, isNight, {});
  const withPpfd = withAutoSyncedPpfd(
    preSynced.nextInput,
    scenario.stageId,
    scenario.periodId
  );
  const synced = syncOperatingFlags(withPpfd, isNight, {});
  return {
    activeScenarioId: scenario.id,
    selectedStageId: scenario.stageId,
    selectedPeriodId: scenario.periodId,
    customBaseLsp: null,
    input: synced.nextInput,
    flagOverrides: synced.nextOverrides,
    flagStatuses: synced.statuses,
    cycleMinute: 0,
    history: [],
  };
}

function applyStrategyTargetToInput(
  inp: EnvInput,
  stageId: string,
  periodId: string,
  strategy: DailyStrategyConfig,
  customBaseLsp: number | null = null
): EnvInput {
  const safety = evaluateNightRhSafetyInterlock(inp);
  const trajectory = computeDailyTrajectory(stageId, strategy, inp.altitude_m, {
    nightRhInterlockActive: safety.interlockTriggered,
  });
  const pt = trajectory.find((p) => p.periodId === periodId);
  if (!pt) {
    return withAutoDynamicLsp(inp, stageId, periodId, { customBaseLsp });
  }
  const stageFactor = STAGE_LSP_FACTORS[stageId] ?? 1.0;
  const strategyPpfdTarget =
    Math.round(Math.max(0, Math.min(1800, pt.light_target * stageFactor)) / 10) * 10;
  const nextBaseInput: EnvInput = {
    ...inp,
    t_target: pt.t_target,
    vpd_target: pt.vpd_target,
    rh_target: pt.rh_target,
    ppfd_target: strategyPpfdTarget,
    co2_in: pt.co2_target,
  };
  return withAutoDynamicLsp(nextBaseInput, stageId, periodId, {
    strategyBaseLsp: pt.dynamic_lsp_target,
    customBaseLsp,
  });
}

export default function App() {
  const [sim, setSim] = useState<SimState>(() => buildInitialSimState(DEFAULT_SCENARIO));
  const [isAutoRunning, setIsAutoRunning] = useState<boolean>(false);
  const [savedStrategies, setSavedStrategies] = useState<DailyStrategyConfig[]>(() => [
    ...BUILTIN_STRATEGIES,
    ...loadSavedStrategies(),
  ]);
  const [activeStrategy, setActiveStrategy] = useState<DailyStrategyConfig>(BUILTIN_STRATEGIES[0]);
  const [strategyLinked, setStrategyLinked] = useState<boolean>(false);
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

  const nightRhSafety = useMemo(
    () => evaluateNightRhSafetyInterlock(sim.input),
    [sim.input]
  );
  const dailyTrajectory = useMemo(
    () =>
      computeDailyTrajectory(
        sim.selectedStageId,
        activeStrategy,
        sim.input.altitude_m,
        { nightRhInterlockActive: nightRhSafety.interlockTriggered }
      ),
    [
      sim.selectedStageId,
      sim.input.altitude_m,
      activeStrategy,
      nightRhSafety.interlockTriggered,
    ]
  );
  const pviSummary = useMemo(() => {
    const pviIn = derivePviThermalInputs(dailyTrajectory, sim.input, sim.selectedPeriodId);
    const pviRes = calcPollenViabilityIndex(pviIn);
    const dayMaxVpd = dailyTrajectory.reduce(
      (acc, p) => Math.max(acc, p.vpd_target),
      sim.input.vpd_target
    );
    return {
      tMeanC: pviIn.t24AvgC,
      highTempHours10d: pviIn.peakOver32Hours,
      pviScore: pviRes.score,
      vpdMaxKpa: dayMaxVpd,
    };
  }, [dailyTrajectory, sim.input, sim.selectedPeriodId]);
  const result = useMemo(
    () =>
      simulateStep(sim.input, {
        zoneId: sim.input.zone_id ?? 'Z-TX-01',
        weekNo: sim.input.week_no ?? 14,
        stageId: sim.selectedStageId,
        periodId: sim.selectedPeriodId,
        tMeanC: pviSummary.tMeanC,
        vpdMaxKpa: pviSummary.vpdMaxKpa,
        pviScore: pviSummary.pviScore,
        highTempHours10d: pviSummary.highTempHours10d,
        hvacManualForced: sim.flagStatuses.hvac_cooling_active === 'manual_forced',
      }),
    [sim.input, sim.selectedStageId, sim.selectedPeriodId, sim.flagStatuses.hvac_cooling_active, pviSummary]
  );
  const activeTrajectoryPoint = useMemo(
    () => dailyTrajectory.find((p) => p.periodId === sim.selectedPeriodId),
    [dailyTrajectory, sim.selectedPeriodId]
  );
  const nightRhInterlockReverted = Boolean(
    strategyLinked && activeTrajectoryPoint?.rh_reverted_by_interlock
  );

  const dynamicLspBreakdown: DynamicLspBreakdown = useMemo(
    () =>
      calcDynamicLsp(sim.input, sim.selectedStageId, sim.selectedPeriodId, {
        strategyBaseLsp: strategyLinked ? activeTrajectoryPoint?.dynamic_lsp_target ?? null : null,
        customBaseLsp: sim.customBaseLsp,
      }),
    [
      sim.input,
      sim.selectedStageId,
      sim.selectedPeriodId,
      sim.customBaseLsp,
      strategyLinked,
      activeTrajectoryPoint?.dynamic_lsp_target,
    ]
  );

  const handleSelectScenario = (scenarioId: string) => {
    const found = SCENARIO_PRESETS.find((s) => s.id === scenarioId);
    if (!found) return;
    setIsAutoRunning(false);
    setStrategyLinked(false);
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
    const nextTargetRh = Number(
      solveRhFromVpdKpa(nextTargetTemp, nextTargetVpd).toFixed(1)
    );
    const nextTargetPpfd = calcDefaultPpfdTarget(stageId, periodId);

    setSim((prev) => {
      const basePatched: EnvInput = {
        ...prev.input,
        t_target: nextTargetTemp,
        vpd_target: nextTargetVpd,
        rh_target: nextTargetRh,
        ppfd_target: nextTargetPpfd,
      };
      const patchedRaw = strategyLinked
        ? applyStrategyTargetToInput(basePatched, stageId, periodId, activeStrategy, null)
        : withAutoDynamicLsp(basePatched, stageId, periodId, { customBaseLsp: null });
      const patched: EnvInput = {
        ...patchedRaw,
        cooling_stage_off_latch: resolveNextCoolingLatch(prev.input, patchedRaw),
      };
      const preSynced = syncOperatingFlags(patched, period.is_night, prev.flagOverrides);
      const withPpfd = withAutoSyncedPpfd(preSynced.nextInput, stageId, periodId);
      const synced = syncOperatingFlags(withPpfd, period.is_night, prev.flagOverrides);
      return {
        ...prev,
        selectedStageId: stageId,
        selectedPeriodId: periodId,
        activeScenarioId: 'custom',
        customBaseLsp: null,
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  };

  const applyStrategyAndSync = useCallback(
    (nextStrategy: DailyStrategyConfig, shouldLink = true) => {
      setActiveStrategy(nextStrategy);
      if (shouldLink) {
        setStrategyLinked(true);
      }
      if (!shouldLink) return;

      setSim((prev) => {
        const patched = applyStrategyTargetToInput(
          prev.input,
          prev.selectedStageId,
          prev.selectedPeriodId,
          nextStrategy,
          null
        );
        const isNight = getPeriodIsNight(prev.selectedPeriodId);
        const preSynced = syncOperatingFlags(patched, isNight, prev.flagOverrides);
        const withPpfd = withAutoSyncedPpfd(
          preSynced.nextInput,
          prev.selectedStageId,
          prev.selectedPeriodId
        );
        const synced = syncOperatingFlags(withPpfd, isNight, prev.flagOverrides);
        return {
          ...prev,
          activeScenarioId: 'custom',
          customBaseLsp: null,
          input: synced.nextInput,
          flagOverrides: synced.nextOverrides,
          flagStatuses: synced.statuses,
        };
      });
    },
    []
  );

  const handleToggleStrategyLinked = () => {
    const nextLinked = !strategyLinked;
    setStrategyLinked(nextLinked);
    if (nextLinked) {
      applyStrategyAndSync(activeStrategy, true);
    }
  };

  const handleSelectStrategy = (strategyId: string) => {
    const found = savedStrategies.find((s) => s.id === strategyId);
    if (!found) return;
    const cloned: DailyStrategyConfig = {
      ...found,
      zones: cloneZones(found.zones),
    };
    applyStrategyAndSync(cloned, true);
  };

  const handleUpdateStrategy = (nextStrategy: DailyStrategyConfig) => {
    applyStrategyAndSync(nextStrategy, true);
  };

  const handleSaveStrategy = (name: string) => {
    const existingCustom = savedStrategies.find(
      (s) => !s.isBuiltin && s.name.trim() === name.trim()
    );
    const savedItem: DailyStrategyConfig = {
      id: existingCustom ? existingCustom.id : `custom_${Date.now()}`,
      name: name.trim(),
      isBuiltin: false,
      sunriseHour: activeStrategy.sunriseHour,
      sunsetHour: activeStrategy.sunsetHour,
      nightRhLimitEnabled: activeStrategy.nightRhLimitEnabled,
      nightRhMaxHours: activeStrategy.nightRhMaxHours,
      zones: cloneZones(activeStrategy.zones),
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    const nextList = existingCustom
      ? savedStrategies.map((s) => (s.id === existingCustom.id ? savedItem : s))
      : [...savedStrategies, savedItem];

    setSavedStrategies(nextList);
    persistSavedStrategies(nextList);
    applyStrategyAndSync(savedItem, true);
  };

  const handleDeleteStrategy = (strategyId: string) => {
    const target = savedStrategies.find((s) => s.id === strategyId);
    if (!target || target.isBuiltin) return;
    const nextList = savedStrategies.filter((s) => s.id !== strategyId);
    setSavedStrategies(nextList);
    persistSavedStrategies(nextList);
    applyStrategyAndSync({ ...BUILTIN_STRATEGIES[0], zones: cloneZones() }, true);
  };

  const handleResetStrategyToBaseline = () => {
    const resetCfg: DailyStrategyConfig = {
      ...activeStrategy,
      nightRhLimitEnabled: true,
      nightRhMaxHours: 3,
      zones: cloneZones(),
    };
    applyStrategyAndSync(resetCfg, true);
  };

  const handleChangeInput = (patch: Partial<EnvInput>) => {
    setSim((prev) => {
      const rawMerged = syncTargetRhVpd({ ...prev.input, ...patch }, patch);
      const isDirectTargetOverride =
        patch.t_target !== undefined ||
        patch.vpd_target !== undefined ||
        patch.rh_target !== undefined ||
        patch.ppfd_target !== undefined ||
        patch.dynamic_lsp !== undefined ||
        patch.co2_in !== undefined;

      const withTargetsRaw =
        strategyLinked && !isDirectTargetOverride
          ? applyStrategyTargetToInput(
              rawMerged,
              prev.selectedStageId,
              prev.selectedPeriodId,
              activeStrategy,
              prev.customBaseLsp
            )
          : withAutoDynamicLsp(rawMerged, prev.selectedStageId, prev.selectedPeriodId, {
              strategyBaseLsp: strategyLinked
                ? getStrategyBaseLsp(
                    prev.selectedStageId,
                    prev.selectedPeriodId,
                    activeStrategy,
                    rawMerged
                  )
                : null,
              customBaseLsp: prev.customBaseLsp,
            });
      const withTargets: EnvInput = {
        ...withTargetsRaw,
        cooling_stage_off_latch: resolveNextCoolingLatch(prev.input, withTargetsRaw),
      };

      let nextOverrides = prev.flagOverrides;
      if (patch.rainfall_mm !== undefined) {
        if (
          (patch.rainfall_mm > 0 && prev.flagOverrides.is_raining === 'released') ||
          (patch.rainfall_mm === 0 && prev.flagOverrides.is_raining === 'forced')
        ) {
          nextOverrides = { ...prev.flagOverrides };
          delete nextOverrides.is_raining;
        }
      }

      const isNight = getPeriodIsNight(prev.selectedPeriodId);
      const preSynced = syncOperatingFlags(withTargets, isNight, nextOverrides);
      const finalInput =
        patch.ppfd !== undefined
          ? preSynced.nextInput
          : withAutoSyncedPpfd(
              preSynced.nextInput,
              prev.selectedStageId,
              prev.selectedPeriodId
            );
      const synced =
        patch.ppfd !== undefined
          ? preSynced
          : syncOperatingFlags(finalInput, isNight, nextOverrides);
      return {
        ...prev,
        activeScenarioId: 'custom',
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  };

  const handleChangeBaseLsp = (nextBaseLsp: number | null) => {
    setSim((prev) => {
      const strategyBaseLsp = strategyLinked
        ? getStrategyBaseLsp(
            prev.selectedStageId,
            prev.selectedPeriodId,
            activeStrategy,
            prev.input
          )
        : null;
      const updatedInput = withAutoDynamicLsp(
        prev.input,
        prev.selectedStageId,
        prev.selectedPeriodId,
        {
          strategyBaseLsp,
          customBaseLsp: nextBaseLsp,
        }
      );
      const isNight = getPeriodIsNight(prev.selectedPeriodId);
      const preSynced = syncOperatingFlags(updatedInput, isNight, prev.flagOverrides);
      const withPpfd = withAutoSyncedPpfd(
        preSynced.nextInput,
        prev.selectedStageId,
        prev.selectedPeriodId
      );
      const synced = syncOperatingFlags(withPpfd, isNight, prev.flagOverrides);
      return {
        ...prev,
        activeScenarioId: 'custom',
        customBaseLsp: nextBaseLsp,
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  };

  const handleToggleFlag = (flag: OperatingFlagKey, checked: boolean) => {
    setSim((prev) => {
      const isNight = getPeriodIsNight(prev.selectedPeriodId);
      const preSynced = toggleOperatingFlag(
        prev.input,
        isNight,
        prev.flagOverrides,
        flag,
        checked
      );
      const withPpfd = withAutoSyncedPpfd(
        preSynced.nextInput,
        prev.selectedStageId,
        prev.selectedPeriodId
      );
      const synced = syncOperatingFlags(withPpfd, isNight, preSynced.nextOverrides);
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
      const stepRes = simulateStep(prev.input, {
        stageId: prev.selectedStageId,
        periodId: prev.selectedPeriodId,
        hvacManualForced: prev.flagStatuses.hvac_cooling_active === 'manual_forced',
      });
      const nextMinute = prev.cycleMinute + 1;

      // 1분 주기 물리 응답: 천창·설비 동작에 따른 실내 온습도 점진 변화 및 직전 개도율 갱신
      const ventRatio = stepRes.layer3.roof_vent_pct / 100;
      let dt = 0;
      let drh = 0;

      if (stepRes.layer2.mode_code === 'Mode A') {
        dt = (prev.input.t_out - prev.input.t_in) * 0.08 * ventRatio;
        drh = (prev.input.rh_out - prev.input.rh_in) * 0.08 * ventRatio;
      } else if (stepRes.layer2.boiler_on && stepRes.layer2.heat_pump_on) {
        dt =
          stepRes.layer2.heat_pump_mode === 'HEATING'
            ? 0.45
            : prev.input.t_in < prev.input.t_target
              ? 0.3
              : 0.05;
        drh = stepRes.layer2.heat_pump_mode === 'HEATING' ? -0.6 : -1.5;
      } else if (stepRes.layer2.boiler_on) {
        dt = 0.35;
        drh = -0.8;
      } else if (stepRes.layer2.heat_pump_on) {
        dt = stepRes.layer2.heat_pump_mode === 'HEATING' ? 0.3 : -0.35;
        drh = stepRes.layer2.heat_pump_mode === 'HEATING' ? -0.5 : -1.2;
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

      const rawSteppedInput: EnvInput = {
        ...prev.input,
        t_in: nextTIn,
        rh_in: nextRhIn,
        t_leaf: nextTLeaf,
        prev_vent_pct: stepRes.layer3.roof_vent_pct,
      };
      const steppedInputRaw = strategyLinked
        ? applyStrategyTargetToInput(
            rawSteppedInput,
            prev.selectedStageId,
            prev.selectedPeriodId,
            activeStrategy,
            prev.customBaseLsp
          )
        : withAutoDynamicLsp(rawSteppedInput, prev.selectedStageId, prev.selectedPeriodId, {
            customBaseLsp: prev.customBaseLsp,
          });
      const steppedInput: EnvInput = {
        ...steppedInputRaw,
        cooling_stage_off_latch: resolveNextCoolingLatch(prev.input, steppedInputRaw),
      };
      const isNight = getPeriodIsNight(prev.selectedPeriodId);
      const preSynced = syncOperatingFlags(steppedInput, isNight, prev.flagOverrides);
      const withPpfd = withAutoSyncedPpfd(
        preSynced.nextInput,
        prev.selectedStageId,
        prev.selectedPeriodId
      );
      const synced = syncOperatingFlags(withPpfd, isNight, prev.flagOverrides);

      return {
        ...prev,
        cycleMinute: nextMinute,
        history: [entry, ...prev.history.slice(0, 29)],
        input: synced.nextInput,
        flagOverrides: synced.nextOverrides,
        flagStatuses: synced.statuses,
      };
    });
  }, [strategyLinked, activeStrategy]);

  useEffect(() => {
    if (!isAutoRunning) return;
    const timer = window.setInterval(() => {
      handleStepMinute();
    }, 900);
    return () => window.clearInterval(timer);
  }, [isAutoRunning, handleStepMinute]);

  const handleApplyMasterPatch = useCallback(
    (patch: Partial<EnvInput>, stageId?: string, periodId?: string) => {
      setSim((prev) => {
        const nextStage =
          stageId && STAGES_9S.some((s) => s.id === stageId) ? stageId : prev.selectedStageId;
        const nextPeriod =
          periodId && PERIODS_9P.some((p) => p.id === periodId)
            ? periodId
            : prev.selectedPeriodId;
        const merged = syncTargetRhVpd({ ...prev.input, ...patch }, patch);
        const withLspRaw = withAutoDynamicLsp(merged, nextStage, nextPeriod, {
          strategyBaseLsp: strategyLinked
            ? getStrategyBaseLsp(nextStage, nextPeriod, activeStrategy, merged)
            : null,
          customBaseLsp: prev.customBaseLsp,
        });
        const withLsp: EnvInput = {
          ...withLspRaw,
          cooling_stage_off_latch: resolveNextCoolingLatch(prev.input, withLspRaw),
        };
        const isNight = getPeriodIsNight(nextPeriod);
        const preSynced = syncOperatingFlags(withLsp, isNight, prev.flagOverrides);
        const finalInput =
          patch.ppfd !== undefined
            ? preSynced.nextInput
            : withAutoSyncedPpfd(preSynced.nextInput, nextStage, nextPeriod);
        const synced =
          patch.ppfd !== undefined
            ? preSynced
            : syncOperatingFlags(finalInput, isNight, prev.flagOverrides);
        return {
          ...prev,
          activeScenarioId: 'custom',
          selectedStageId: nextStage,
          selectedPeriodId: nextPeriod,
          input: synced.nextInput,
          flagOverrides: synced.nextOverrides,
          flagStatuses: synced.statuses,
        };
      });
    },
    [strategyLinked, activeStrategy]
  );

  const handleReset = () => {
    setIsAutoRunning(false);
    setStrategyLinked(false);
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
          dynamicLspBreakdown={dynamicLspBreakdown}
          ppfdBreakdown={result.report.ppfd_breakdown}
          effectivePpfd={result.report.effective_ppfd}
          ppfdTarget={result.report.ppfd_target}
          lightJudgmentLabel={result.report.light_judgment_label}
          lightTargetStatus={result.report.light_target_status}
          coolingStage={result.report.cooling_stage}
          coolingStageLabel={result.report.cooling_stage_label}
          customBaseLsp={sim.customBaseLsp}
          flagStatuses={sim.flagStatuses}
          selectedStageId={sim.selectedStageId}
          selectedPeriodId={sim.selectedPeriodId}
          activeScenarioId={sim.activeScenarioId}
          isAutoRunning={isAutoRunning}
          cycleMinute={sim.cycleMinute}
          strategy={activeStrategy}
          savedStrategies={savedStrategies}
          strategyLinked={strategyLinked}
          nightRhSafety={nightRhSafety}
          nightRhInterlockReverted={nightRhInterlockReverted}
          onSelectScenario={handleSelectScenario}
          onSelectStagePeriod={handleSelectStagePeriod}
          onChangeInput={handleChangeInput}
          onChangeBaseLsp={handleChangeBaseLsp}
          onToggleFlag={handleToggleFlag}
          onStepMinute={handleStepMinute}
          onToggleAutoRun={() => setIsAutoRunning((v) => !v)}
          onReset={handleReset}
          onToggleStrategyLinked={handleToggleStrategyLinked}
          onSelectStrategy={handleSelectStrategy}
          onUpdateStrategy={handleUpdateStrategy}
          onSaveStrategy={handleSaveStrategy}
          onDeleteStrategy={handleDeleteStrategy}
          onResetStrategyToBaseline={handleResetStrategyToBaseline}
        />

        {/* 하단 3열 패널: 좌측(습공기선도·현열/잠열) · 중앙(Layer 1→2→3 판정) · 우측(온실 단면) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-4">
            <PsychrometricPanel
              input={sim.input}
              result={result}
              dailyTrajectory={dailyTrajectory}
              selectedPeriodId={sim.selectedPeriodId}
            />
          </div>
          <div className="lg:col-span-4">
            <DecisionLogPanel
              input={sim.input}
              result={result}
              history={sim.history}
              selectedStageId={sim.selectedStageId}
              selectedPeriodId={sim.selectedPeriodId}
              nightRhInterlockReverted={nightRhInterlockReverted}
              nightRhSafety={nightRhSafety}
              onApplyMasterPatch={handleApplyMasterPatch}
            />
          </div>
          <div className="lg:col-span-4">
            <GreenhouseCrossSection input={sim.input} result={result} />
          </div>
        </div>
      </main>
    </div>
  );
}
