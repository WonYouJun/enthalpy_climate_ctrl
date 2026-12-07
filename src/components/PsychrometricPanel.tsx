import React, { useMemo, useState } from 'react';
import {
  EnvInput,
  PAI_OPTIMAL_RANGES,
  SimulationOutput,
  calcEnthalpyKjKg,
  calcHumidityRatio,
  calcPollinationActivityIndex,
  calcPollenViabilityIndex,
} from '../engine/enthalpyEngine';
import {
  DailyTrajectoryPoint,
  derivePviThermalInputs,
} from '../engine/dailyStrategy';

interface PsychrometricPanelProps {
  input: EnvInput;
  result: SimulationOutput;
  dailyTrajectory?: DailyTrajectoryPoint[];
  selectedPeriodId?: string;
}

const CHART_W = 440;
const CHART_H = 245;
const PAD_L = 42;
const PAD_R = 14;
const PAD_T = 14;
const PAD_B = 28;

const T_MIN = 0;
const T_MAX = 45;
const X_MIN_G = 0;   // g/kgDA
const X_MAX_G = 35;  // g/kgDA

function mapT(t: number): number {
  const ratio = (t - T_MIN) / (T_MAX - T_MIN);
  return PAD_L + Math.max(0, Math.min(1, ratio)) * (CHART_W - PAD_L - PAD_R);
}

function mapX(xKg: number): number {
  const xG = xKg * 1000;
  const ratio = (xG - X_MIN_G) / (X_MAX_G - X_MIN_G);
  return CHART_H - PAD_B - Math.max(0, Math.min(1, ratio)) * (CHART_H - PAD_T - PAD_B);
}

interface HoverInfo {
  t: number;
  xG: number;
  h: number;
  svgX: number;
  svgY: number;
  pointLabel?: string;
  pointColorClass?: string;
}

export const PsychrometricPanel: React.FC<PsychrometricPanelProps> = ({
  input,
  result,
  dailyTrajectory,
  selectedPeriodId,
}) => {
  const { layer1 } = result;
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [showPviDetails, setShowPviDetails] = useState(false);
  const [pviManualMode, setPviManualMode] = useState(false);
  const [manualT24, setManualT24] = useState(21.5);
  const [manualTNight, setManualTNight] = useState(18.0);
  const [manualPeakH, setManualPeakH] = useState(0);

  // 상대습도 곡선 (20%, 40%, 60%, 80%, 100%)
  const rhCurves = useMemo(() => {
    const levels = [20, 40, 60, 80, 100];
    return levels.map((rh) => {
      const pts: string[] = [];
      for (let t = T_MIN; t <= T_MAX; t += 1) {
        const { x } = calcHumidityRatio(rh, t, layer1.p_local_hpa);
        if (x * 1000 <= X_MAX_G + 2) {
          pts.push(`${mapT(t).toFixed(1)},${mapX(x).toFixed(1)}`);
        }
      }
      return { rh, d: pts.length > 1 ? `M ${pts.join(' L ')}` : '' };
    });
  }, [layer1.p_local_hpa]);

  // 등엔탈피선 (20, 40, 60, 80, 100, 120 kJ/kgDA)
  const enthalpyLines = useMemo(() => {
    const levels = [20, 40, 60, 80, 100, 120];
    return levels.map((hVal) => {
      // h = 1.006*t + x*(2501 + 1.84*t) => x = (h - 1.006*t)/(2501 + 1.84*t)
      const p1T = T_MIN;
      const p1X = (hVal - 1.006 * p1T) / (2501 + 1.84 * p1T);
      const p2T = hVal / 1.006;
      const p2X = 0;
      return {
        hVal,
        x1: mapT(p1T),
        y1: mapX(p1X),
        x2: mapT(Math.min(T_MAX, p2T)),
        y2: mapX(p2T > T_MAX ? (hVal - 1.006 * T_MAX) / (2501 + 1.84 * T_MAX) : p2X),
      };
    });
  }, []);

  const ptIn = { cx: mapT(input.t_in), cy: mapX(layer1.x_in) };
  const ptOut = { cx: mapT(input.t_out), cy: mapX(layer1.x_out) };
  const ptTarget = { cx: mapT(input.t_target), cy: mapX(layer1.x_target) };
  const ptDew = { cx: mapT(layer1.t_dew_in_c), cy: mapX(layer1.x_in) };

  const handleSvgMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * CHART_W;
    const svgY = ((e.clientY - rect.top) / rect.height) * CHART_H;
    if (svgX < PAD_L || svgX > CHART_W - PAD_R || svgY < PAD_T || svgY > CHART_H - PAD_B) {
      setHoverInfo(null);
      return;
    }

    // 주요 포인트(IN, OUT, TGT) 근접 시 해당 포인트에 스냅하여 정확한 상태값 표시
    const keyPoints = [
      {
        label: '실내 (IN)',
        colorClass: 'text-amber-300',
        cx: ptIn.cx,
        cy: ptIn.cy,
        t: input.t_in,
        xG: layer1.x_in * 1000,
        h: layer1.h_in,
      },
      {
        label: '외기 (OUT)',
        colorClass: 'text-emerald-300',
        cx: ptOut.cx,
        cy: ptOut.cy,
        t: input.t_out,
        xG: layer1.x_out * 1000,
        h: layer1.h_out,
      },
      {
        label: '목표 (TGT)',
        colorClass: 'text-sky-300',
        cx: ptTarget.cx,
        cy: ptTarget.cy,
        t: input.t_target,
        xG: layer1.x_target * 1000,
        h: layer1.h_target,
      },
    ];

    let nearest: (typeof keyPoints)[number] | null = null;
    let bestDist = 13;
    for (const kp of keyPoints) {
      const dist = Math.hypot(svgX - kp.cx, svgY - kp.cy);
      if (dist <= bestDist) {
        bestDist = dist;
        nearest = kp;
      }
    }

    if (nearest) {
      setHoverInfo({
        t: nearest.t,
        xG: nearest.xG,
        h: nearest.h,
        svgX,
        svgY,
        pointLabel: nearest.label,
        pointColorClass: nearest.colorClass,
      });
      return;
    }

    const t = T_MIN + ((svgX - PAD_L) / (CHART_W - PAD_L - PAD_R)) * (T_MAX - T_MIN);
    const xG = X_MIN_G + ((CHART_H - PAD_B - svgY) / (CHART_H - PAD_T - PAD_B)) * (X_MAX_G - X_MIN_G);
    const { total } = calcEnthalpyKjKg(t, xG / 1000);
    setHoverInfo({ t, xG, h: total, svgX, svgY });
  };

  const deltaDir = layer1.delta_h > 0.2 ? '에너지 투입(가열/가습)' : layer1.delta_h < -0.2 ? '에너지 배출(냉각/제습)' : '목표 균형';

  return (
    <section
      id="panel-psychrometric"
      className="@container scroll-mt-16 bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col gap-2.5 min-w-0 overflow-hidden"
      aria-label="습공기선도 및 현열·잠열 게이지 패널"
    >
      {/* 헤더 */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-200 min-w-0">
        <div>
          <div className="text-[11px] font-medium text-slate-500">
            패널 2 · 엔탈피·습공기·결로 물리 진단
          </div>
          <h2 className="text-sm font-bold text-slate-900 mt-0.5">
            습공기선도 및 결로·엔탈피 진단
          </h2>
        </div>
        <div className="text-right font-mono text-xs text-slate-600 tabular-nums">
          <div>P_local {layer1.p_local_hpa.toFixed(2)} hPa</div>
          <div className="text-[11px] text-slate-400">고도 {input.altitude_m}m 보정</div>
        </div>
      </div>

      {/* 습공기선도 SVG */}
      <div className="bg-slate-50 border border-slate-200 rounded-md p-1.5">
        <div className="relative">
          <svg
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            className="w-full h-auto cursor-crosshair select-none block"
            onMouseMove={handleSvgMove}
            onMouseLeave={() => setHoverInfo(null)}
          >
            <defs>
              <clipPath id="psychro-clip">
                <rect
                  x={PAD_L}
                  y={PAD_T}
                  width={CHART_W - PAD_L - PAD_R}
                  height={CHART_H - PAD_T - PAD_B}
                />
              </clipPath>
              <marker id="arrow-target" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb" />
              </marker>
            </defs>

            {/* 배경 그리드 */}
            {[0, 10, 20, 30, 40].map((tTick) => (
              <g key={`t-${tTick}`}>
                <line
                  x1={mapT(tTick)}
                  y1={PAD_T}
                  x2={mapT(tTick)}
                  y2={CHART_H - PAD_B}
                  stroke="#e2e8f0"
                  strokeWidth="1"
                />
                <text
                  x={mapT(tTick)}
                  y={CHART_H - PAD_B + 14}
                  textAnchor="middle"
                  className="fill-slate-500 font-mono text-[10px]"
                >
                  {tTick}°C
                </text>
              </g>
            ))}
            {[0, 10, 20, 30].map((xTick) => (
              <g key={`x-${xTick}`}>
                <line
                  x1={PAD_L}
                  y1={mapX(xTick / 1000)}
                  x2={CHART_W - PAD_R}
                  y2={mapX(xTick / 1000)}
                  stroke="#e2e8f0"
                  strokeWidth="1"
                />
                <text
                  x={PAD_L - 6}
                  y={mapX(xTick / 1000) + 3}
                  textAnchor="end"
                  className="fill-slate-500 font-mono text-[10px]"
                >
                  {xTick}
                </text>
              </g>
            ))}

            {/* 축 제목 */}
            <text x={(PAD_L + CHART_W - PAD_R) / 2} y={CHART_H - 4} textAnchor="middle" className="fill-slate-600 text-[10px] font-medium">
              건구온도 t (°C)
            </text>
            <text
              x={12}
              y={(PAD_T + CHART_H - PAD_B) / 2}
              textAnchor="middle"
              transform={`rotate(-90, 12, ${(PAD_T + CHART_H - PAD_B) / 2})`}
              className="fill-slate-600 text-[10px] font-medium"
            >
              절대습도비 x (g/kgDA)
            </text>

            <g clipPath="url(#psychro-clip)">
              {/* 등엔탈피선 */}
              {enthalpyLines.map((line) => (
                <line
                  key={`h-${line.hVal}`}
                  x1={line.x1}
                  y1={line.y1}
                  x2={line.x2}
                  y2={line.y2}
                  stroke="#cbd5e1"
                  strokeWidth="0.8"
                  strokeDasharray="3 3"
                />
              ))}

              {/* 상대습도 곡선 */}
              {rhCurves.map((c) => (
                <path
                  key={`rh-${c.rh}`}
                  d={c.d}
                  fill="none"
                  stroke={c.rh === 100 ? '#0284c7' : '#94a3b8'}
                  strokeWidth={c.rh === 100 ? 1.5 : 0.9}
                  strokeOpacity={c.rh === 100 ? 0.9 : 0.6}
                />
              ))}

              {/* 실내 -> 목표 엔탈피 벡터 */}
              <line
                x1={ptIn.cx}
                y1={ptIn.cy}
                x2={ptTarget.cx}
                y2={ptTarget.cy}
                stroke="#2563eb"
                strokeWidth="1.5"
                strokeDasharray="4 2"
                markerEnd="url(#arrow-target)"
              />

              {/* 실내 -> 이슬점 수평선 */}
              <line
                x1={ptIn.cx}
                y1={ptIn.cy}
                x2={ptDew.cx}
                y2={ptDew.cy}
                stroke="#0891b2"
                strokeWidth="1"
                strokeDasharray="2 2"
              />
              <circle cx={ptDew.cx} cy={ptDew.cy} r="3.5" fill="#fff" stroke="#0891b2" strokeWidth="1.5" />

              {/* 외기(OUT) 상태점 */}
              <circle cx={ptOut.cx} cy={ptOut.cy} r="5.5" fill="#059669" stroke="#fff" strokeWidth="1.5" />
              <text x={ptOut.cx + 8} y={ptOut.cy - 6} className="fill-emerald-800 font-mono text-[10px] font-bold">
                OUT ({layer1.h_out.toFixed(1)})
              </text>

              {/* 목표(TARGET) 상태점 */}
              <rect
                x={ptTarget.cx - 4.5}
                y={ptTarget.cy - 4.5}
                width="9"
                height="9"
                fill="#2563eb"
                stroke="#fff"
                strokeWidth="1.5"
              />
              <text x={ptTarget.cx + 8} y={ptTarget.cy + 11} className="fill-blue-800 font-mono text-[10px] font-bold">
                TGT ({layer1.h_target.toFixed(1)})
              </text>

              {/* 실내(IN) 상태점 */}
              <circle cx={ptIn.cx} cy={ptIn.cy} r="6" fill="#d97706" stroke="#fff" strokeWidth="1.5" />
              <text x={ptIn.cx + 8} y={ptIn.cy + 3} className="fill-amber-900 font-mono text-[10px] font-bold">
                IN ({layer1.h_in.toFixed(1)})
              </text>

              {/* 마우스 호버 크로스헤어 및 포인트 하이라이트 */}
              {hoverInfo && (
                <g>
                  <line
                    x1={mapT(hoverInfo.t)}
                    y1={PAD_T}
                    x2={mapT(hoverInfo.t)}
                    y2={CHART_H - PAD_B}
                    stroke="#64748b"
                    strokeWidth="0.7"
                    strokeDasharray="2 2"
                  />
                  <line
                    x1={PAD_L}
                    y1={mapX(hoverInfo.xG / 1000)}
                    x2={CHART_W - PAD_R}
                    y2={mapX(hoverInfo.xG / 1000)}
                    stroke="#64748b"
                    strokeWidth="0.7"
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={mapT(hoverInfo.t)}
                    cy={mapX(hoverInfo.xG / 1000)}
                    r={hoverInfo.pointLabel ? 9 : 3}
                    fill={hoverInfo.pointLabel ? 'none' : '#0f172a'}
                    stroke={hoverInfo.pointLabel ? '#0f172a' : '#fff'}
                    strokeWidth={hoverInfo.pointLabel ? 1.5 : 1}
                    strokeOpacity={hoverInfo.pointLabel ? 0.55 : 1}
                  />
                </g>
              )}
            </g>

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

          {/* 마우스 커서 추적 툴팁 */}
          {hoverInfo && (
            <div
              className="pointer-events-none absolute z-20 rounded-md bg-slate-900/95 text-white px-2.5 py-1.5 shadow-lg border border-slate-700 text-[11px] leading-tight whitespace-nowrap"
              style={{
                left: `${(hoverInfo.svgX / CHART_W) * 100}%`,
                top: `${(hoverInfo.svgY / CHART_H) * 100}%`,
                transform: `translate(${hoverInfo.svgX > CHART_W * 0.56 ? 'calc(-100% - 10px)' : '10px'}, ${hoverInfo.svgY > CHART_H * 0.62 ? 'calc(-100% - 10px)' : '10px'})`,
              }}
            >
              <div className={`font-semibold mb-1 ${hoverInfo.pointColorClass ?? 'text-slate-300'}`}>
                {hoverInfo.pointLabel ?? '커서 좌표'}
              </div>
              <div className="font-mono tabular-nums space-y-0.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">X (온도 t)</span>
                  <span className="font-semibold text-white">{hoverInfo.t.toFixed(1)} °C</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">Y (습도비 x)</span>
                  <span className="font-semibold text-white">{hoverInfo.xG.toFixed(2)} g/kgDA</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">엔탈피 h</span>
                  <span className="font-semibold text-cyan-300">{hoverInfo.h.toFixed(1)} kJ/kg</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 선도 하단 범례 및 호버 좌표 */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-[11px] text-slate-600">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="w-2 h-2 rounded-full bg-amber-600 inline-block" /> 실내(IN)
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-600 inline-block" /> 외기(OUT)
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="w-2 h-2 bg-blue-600 inline-block" /> 목표(TGT)
            </span>
          </div>
          <div className="font-mono text-[10.5px] text-slate-500 tabular-nums">
            {hoverInfo
              ? `${hoverInfo.t.toFixed(1)}°C · x=${hoverInfo.xG.toFixed(2)}g/kgDA · h=${hoverInfo.h.toFixed(1)}kJ/kg`
              : `이슬점 t_dew ${layer1.t_dew_in_c.toFixed(1)}°C`}
          </div>
        </div>
      </div>

      {/* 3대 엔탈피 비교 카드 */}
      <div className="grid grid-cols-1 @[300px]:grid-cols-3 gap-1.5">
        <div className="bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 min-w-0">
          <div className="text-[10.5px] text-slate-500 whitespace-nowrap">실내 h_in</div>
          <div className="font-mono text-base font-bold text-amber-700 tabular-nums leading-tight">
            {layer1.h_in.toFixed(2)}
            <span className="text-[10px] font-normal text-slate-500 ml-0.5">kJ/kg</span>
          </div>
          <div className="font-mono text-[10.5px] text-slate-500 tabular-nums truncate">
            x={(layer1.x_in * 1000).toFixed(2)} g/kg
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 min-w-0">
          <div className="text-[10.5px] text-slate-500 whitespace-nowrap">외기 h_out</div>
          <div className="font-mono text-base font-bold text-emerald-700 tabular-nums leading-tight">
            {layer1.h_out.toFixed(2)}
            <span className="text-[10px] font-normal text-slate-500 ml-0.5">kJ/kg</span>
          </div>
          <div className="font-mono text-[10.5px] text-slate-500 tabular-nums truncate">
            x={(layer1.x_out * 1000).toFixed(2)} g/kg
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 min-w-0">
          <div className="text-[10.5px] text-slate-500 whitespace-nowrap">목표 h_target</div>
          <div className="font-mono text-base font-bold text-blue-700 tabular-nums leading-tight">
            {layer1.h_target.toFixed(2)}
            <span className="text-[10px] font-normal text-slate-500 ml-0.5">kJ/kg</span>
          </div>
          <div className="font-mono text-[10.5px] text-slate-500 tabular-nums truncate">
            RH목표 {layer1.rh_target.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* 현열(ΔQ_s) / 잠열(ΔQ_l) 부하 분리 게이지 */}
      {(() => {
        const diffRep = layer1.enthalpy_diff_report;
        const sPct = layer1.sensible_share_pct;
        const lPct = layer1.latent_share_pct;

        const diffBadge =
          diffRep > 0.2
            ? {
                text: '실내 초과(배출 필요)',
                cls: 'text-amber-800 bg-amber-50 border-amber-200',
              }
            : diffRep < -0.2
              ? {
                  text: '실내 부족(투입 필요)',
                  cls: 'text-sky-800 bg-sky-50 border-sky-200',
                }
              : {
                  text: '목표 균형',
                  cls: 'text-emerald-800 bg-emerald-50 border-emerald-200',
                };

        const energyPart =
          diffRep > 0.2
            ? `목표 대비 에너지가 +${diffRep.toFixed(2)} kJ/kg 초과되어 배출이 필요하며`
            : diffRep < -0.2
              ? `목표 대비 에너지가 ${diffRep.toFixed(2)} kJ/kg 부족하여 보충(가온·가습)이 필요하며`
              : '실내와 목표 엔탈피가 균형을 이루고 있으며';

        const sharePart =
          lPct - sPct > 15
            ? `수증기(잠열) 비중(${lPct.toFixed(1)}%)이 온도(현열, ${sPct.toFixed(1)}%)보다 훨씬 큽니다.`
            : lPct - sPct > 3
              ? `수증기(잠열) 비중(${lPct.toFixed(1)}%)이 온도(현열, ${sPct.toFixed(1)}%)보다 높습니다.`
              : sPct - lPct > 15
                ? `온도(현열) 비중(${sPct.toFixed(1)}%)이 수증기(잠열, ${lPct.toFixed(1)}%)보다 훨씬 큽니다.`
                : sPct - lPct > 3
                  ? `온도(현열) 비중(${sPct.toFixed(1)}%)이 수증기(잠열, ${lPct.toFixed(1)}%)보다 높습니다.`
                  : `온도(현열 ${sPct.toFixed(1)}%)와 수증기(잠열 ${lPct.toFixed(1)}%) 비중이 비슷합니다.`;

        return (
          <div className="border border-slate-200 rounded-md px-2.5 py-2 space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-[11.5px] font-semibold text-slate-800">
                총 엔탈피 차 Δh 및 현열·잠열 부하 비중
              </span>
              <span className="font-mono text-[11.5px] font-bold text-slate-900 tabular-nums whitespace-nowrap">
                Δh = {layer1.delta_h >= 0 ? '+' : ''}{layer1.delta_h.toFixed(2)} kJ/kg
              </span>
            </div>

            <div className="text-[10.5px] text-slate-500 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span>방향: {deltaDir}</span>
              <span className="inline-flex flex-wrap items-center gap-1 font-mono tabular-nums">
                <span>
                  h_in - h_tgt = {diffRep >= 0 ? '+' : ''}{diffRep.toFixed(2)}
                </span>
                <span
                  className={`font-sans text-[10px] font-semibold px-1.5 py-0 rounded border whitespace-nowrap ${diffBadge.cls}`}
                >
                  {diffBadge.text}
                </span>
              </span>
            </div>

            {/* 쉬운 말 한 줄 요약 배너 */}
            <div className="text-[10.5px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1 break-words leading-snug">
              {energyPart}, {sharePart}
            </div>

            {/* 비중 스택 바 */}
            <div className="w-full h-2.5 bg-slate-100 rounded overflow-hidden flex border border-slate-200">
              <div
                style={{ width: `${sPct}%` }}
                className="bg-amber-500 h-full transition-all duration-200"
                title={`현열 부하 비중 ${sPct}%`}
              />
              <div
                style={{ width: `${lPct}%` }}
                className="bg-cyan-600 h-full transition-all duration-200"
                title={`잠열 부하 비중 ${lPct}%`}
              />
            </div>

            <div className="grid grid-cols-1 @[340px]:grid-cols-2 gap-1.5 text-[11px] min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                <span className="inline-flex items-center gap-1 text-slate-700 whitespace-nowrap">
                  <span className="w-2 h-2 bg-amber-500 rounded-xs inline-block shrink-0" />
                  현열 ΔQ_s (온도/열기)
                </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                  {layer1.delta_qs >= 0 ? '+' : ''}{layer1.delta_qs.toFixed(2)} ({sPct.toFixed(1)}%)
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                <span className="inline-flex items-center gap-1 text-slate-700 whitespace-nowrap">
                  <span className="w-2 h-2 bg-cyan-600 rounded-xs inline-block shrink-0" />
                  잠열 ΔQ_l (습도/수증기)
                </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                  {layer1.delta_ql >= 0 ? '+' : ''}{layer1.delta_ql.toFixed(2)} ({lPct.toFixed(1)}%)
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 추가 습공기 정밀 지표 카드 (실내 VPD / 목표 & 이슬점 / 결로여유) */}
      {(() => {
        const vpdDiff = layer1.vpd_in_kpa - input.vpd_target;
        const isVpdLow = vpdDiff < -0.2 || layer1.vpd_in_kpa < 0.45;
        const isVpdHigh = !isVpdLow && (vpdDiff > 0.25 || layer1.vpd_in_kpa > 1.5);
        const vpdStatus = isVpdLow
          ? {
              label: '과습 (저VPD)',
              cardClass: 'bg-sky-50/75 border-sky-300',
              badgeClass: 'bg-sky-100 text-sky-800 border-sky-300',
              valueClass: 'text-sky-700',
            }
          : isVpdHigh
            ? {
                label: '과건조 (고VPD)',
                cardClass: 'bg-amber-50/80 border-amber-300',
                badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
                valueClass: 'text-amber-700',
              }
            : {
                label: '적정 VPD',
                cardClass: 'bg-emerald-50/50 border-emerald-200',
                badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
                valueClass: 'text-emerald-700',
              };

        const isCondRisk = layer1.condensation_risk || layer1.dew_margin_c < 1.5;
        const dewStatus = isCondRisk
          ? {
              label: '결로 위험 (<1.5°C)',
              cardClass: 'bg-rose-50/90 border-rose-300',
              badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
              valueClass: 'text-rose-700',
              driverClass: 'bg-rose-100/70 border-rose-200 text-rose-900',
            }
          : {
              label: '결로 안정 (≥1.5°C)',
              cardClass: 'bg-emerald-50/55 border-emerald-200',
              badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
              valueClass: 'text-emerald-700',
              driverClass: 'bg-white/80 border-emerald-200 text-slate-700',
            };

        const leafDropC = input.t_in - layer1.t_leaf_c;
        const condDrivers: string[] = [];
        if (input.rh_in >= 85) {
          condDrivers.push(`실내 고습(RH ${input.rh_in.toFixed(0)}%)`);
        } else if (input.rh_in >= 78 && isCondRisk) {
          condDrivers.push(`고습(RH ${input.rh_in.toFixed(0)}%)`);
        }
        if (input.is_night && leafDropC >= 0.8) {
          condDrivers.push(`야간 엽온저하(-${leafDropC.toFixed(1)}°C)`);
        } else if (leafDropC >= 1.2) {
          condDrivers.push(`엽온저하(-${leafDropC.toFixed(1)}°C)`);
        }
        if (input.t_in <= 16.5 && input.rh_in >= 75) {
          condDrivers.push(`저온다습(${input.t_in.toFixed(1)}°C)`);
        }
        if (isCondRisk && condDrivers.length === 0) {
          condDrivers.push(`이슬점 근접(엽온 ${layer1.t_leaf_c.toFixed(1)}°C)`);
        }

        const condDriverSummary = isCondRisk
          ? `요인: ${condDrivers.join(' + ')}`
          : condDrivers.length > 0
            ? `잠재: ${condDrivers.join(' · ')}`
            : `요인 없음 · 엽온 +${layer1.dew_margin_c.toFixed(2)}°C`;

        return (
          <div className="grid grid-cols-1 @[420px]:grid-cols-2 gap-2 border-t border-slate-200 pt-2.5 min-w-0">
            {/* 카드 1: 실내 VPD / 목표 */}
            <div className={`border rounded-md px-2.5 py-2 flex flex-col justify-between gap-1 min-w-0 overflow-hidden ${vpdStatus.cardClass}`}>
              <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                <span className="text-[11.5px] font-bold text-slate-800 whitespace-nowrap">실내 VPD / 목표</span>
                <span
                  className={`text-[10.5px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${vpdStatus.badgeClass}`}
                >
                  {vpdStatus.label}
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
                <span className={`font-mono text-xl font-extrabold tabular-nums leading-tight whitespace-nowrap ${vpdStatus.valueClass}`}>
                  {layer1.vpd_in_kpa.toFixed(2)}
                  <span className="text-[11px] font-semibold text-slate-600 ml-0.5">kPa</span>
                </span>
                <span className="font-mono text-xs font-bold text-slate-700 tabular-nums whitespace-nowrap">
                  / 목표 {input.vpd_target.toFixed(2)}
                </span>
              </div>
              <div className="font-mono text-[10.5px] text-slate-600 tabular-nums border-t border-slate-200/70 pt-1 break-words">
                목표 편차 {vpdDiff >= 0 ? '+' : ''}{vpdDiff.toFixed(2)} kPa
              </div>
            </div>

            {/* 카드 2: 이슬점 / 결로 여유 (ΔT_dew = t_leaf - t_dew) */}
            <div className={`border rounded-md px-2.5 py-2 flex flex-col justify-between gap-1 min-w-0 overflow-hidden ${dewStatus.cardClass}`}>
              <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                <span className="text-[11.5px] font-bold text-slate-800 whitespace-nowrap">이슬점 · 결로 여유</span>
                <span
                  className={`text-[10.5px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${dewStatus.badgeClass}`}
                >
                  {dewStatus.label}
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
                <div className="flex items-baseline gap-1 min-w-0">
                  <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">ΔT_dew</span>
                  <span className={`font-mono text-xl font-extrabold tabular-nums leading-tight whitespace-nowrap ${dewStatus.valueClass}`}>
                    {layer1.dew_margin_c.toFixed(2)}°C
                  </span>
                </div>
                <div className="flex items-baseline gap-1 min-w-0">
                  <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">t_dew</span>
                  <span className="font-mono text-base font-extrabold text-slate-900 tabular-nums leading-tight whitespace-nowrap">
                    {layer1.t_dew_in_c.toFixed(1)}°C
                  </span>
                </div>
              </div>
              <div className={`text-[10.5px] font-medium px-1.5 py-0.5 rounded border break-words leading-snug ${dewStatus.driverClass}`}>
                {condDriverSummary} · 엽온 {layer1.t_leaf_c.toFixed(1)}°C
              </div>
            </div>
          </div>
        );
      })()}

      {/* 수정벌 활동률 (PAI) & 화분 활력 지수 (PVI) 컴팩트 소카드 */}
      {(() => {
        const pai = calcPollinationActivityIndex(
          input.t_in,
          input.rh_in,
          layer1.vpd_in_kpa,
          input.is_night
        );
        const paiStyle =
          pai.level === 'optimal'
            ? {
                cardClass: 'bg-emerald-50/55 border-emerald-200',
                badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
                valueClass: 'text-emerald-700',
                barClass: 'bg-emerald-600',
                summaryClass: 'bg-white/85 border-emerald-200 text-slate-700',
              }
            : pai.level === 'moderate'
              ? {
                  cardClass: 'bg-amber-50/75 border-amber-300',
                  badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
                  valueClass: 'text-amber-700',
                  barClass: 'bg-amber-500',
                  summaryClass: 'bg-amber-100/60 border-amber-200 text-amber-900',
                }
              : {
                  cardClass: 'bg-rose-50/85 border-rose-300',
                  badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
                  valueClass: 'text-rose-700',
                  barClass: 'bg-rose-600',
                  summaryClass: 'bg-rose-100/70 border-rose-200 text-rose-900',
                };

        const derivedPviInput = derivePviThermalInputs(
          dailyTrajectory,
          input,
          selectedPeriodId
        );
        const activePviInput = pviManualMode
          ? {
              t24AvgC: manualT24,
              tNightMinC: manualTNight,
              peakOver32Hours: manualPeakH,
            }
          : derivedPviInput;
        const pvi = calcPollenViabilityIndex(activePviInput);

        const factors = [
          {
            key: 'temp',
            label: '온도(30%)',
            rangeText: `적정 ${PAI_OPTIMAL_RANGES.tempMinC}~${PAI_OPTIMAL_RANGES.tempMaxC}°C`,
            score: pai.tempScore,
            sharePct: pai.tempPenaltySharePct,
          },
          {
            key: 'rh',
            label: '습도(30%)',
            rangeText: `적정 ${PAI_OPTIMAL_RANGES.rhMinPct}~${PAI_OPTIMAL_RANGES.rhMaxPct}%`,
            score: pai.rhScore,
            sharePct: pai.rhPenaltySharePct,
          },
          {
            key: 'vpd',
            label: 'VPD(40%)',
            rangeText: `적정 ${PAI_OPTIMAL_RANGES.vpdMinKpa}~${PAI_OPTIMAL_RANGES.vpdMaxKpa} kPa`,
            score: pai.vpdScore,
            sharePct: pai.vpdPenaltySharePct,
          },
        ];

        const handleTogglePviMode = () => {
          if (!pviManualMode) {
            setManualT24(derivedPviInput.t24AvgC);
            setManualTNight(derivedPviInput.tNightMinC);
            setManualPeakH(derivedPviInput.peakOver32Hours);
          }
          setPviManualMode((v) => !v);
        };

        return (
          <div className={`border rounded-md px-2.5 py-2 space-y-1.5 min-w-0 overflow-hidden ${paiStyle.cardClass}`}>
            {/* 1행: 헤더 + 운영 지수 안내 + 등급 배지 */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
                <span className="text-[11.5px] font-bold text-slate-900 whitespace-nowrap">
                  수정벌 활동률 (PAI)
                </span>
                <span className="text-[10px] text-slate-500 whitespace-nowrap">
                  온습도·VPD 운영 지수
                </span>
              </div>
              <span
                className={`text-[10.5px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${paiStyle.badgeClass}`}
              >
                {pai.statusLabel} ({pai.level === 'optimal' ? '≥90%' : pai.level === 'moderate' ? '70~89%' : '<70%'})
              </span>
            </div>

            {/* 2행: PAI 점수(좌) + 항목별 적합도 가로 분해(우) */}
            <div className="flex flex-col @[370px]:flex-row @[370px]:items-stretch gap-2 min-w-0">
              <div className="bg-white/85 border border-slate-200/90 rounded px-2 py-1.5 shrink-0 min-w-[82px] flex flex-col justify-center">
                <div className={`font-mono text-xl font-extrabold tabular-nums leading-tight ${paiStyle.valueClass}`}>
                  {pai.score.toFixed(1)}%
                </div>
                <div className="w-full h-1 bg-slate-100 rounded overflow-hidden mt-1">
                  <div
                    className={`h-full transition-all duration-200 ${paiStyle.barClass}`}
                    style={{ width: `${pai.score}%` }}
                  />
                </div>
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-[10px] font-semibold text-slate-600 leading-none">
                  항목별 적합도
                </div>
                <div className="grid grid-cols-1 @[240px]:grid-cols-3 gap-1 min-w-0">
                  {factors.map((f) => (
                    <div
                      key={f.key}
                      className="bg-white/85 border border-slate-200/90 rounded px-1.5 py-1 flex flex-col justify-between gap-0.5 min-w-0"
                    >
                      <div className="text-[9.5px] text-slate-500 truncate">{f.label}</div>
                      <div className="flex flex-wrap items-baseline justify-between gap-x-1 min-w-0">
                        <span className="font-mono text-[11px] font-extrabold text-slate-900 tabular-nums whitespace-nowrap">
                          {f.score.toFixed(0)}%
                        </span>
                        <span
                          className={`font-mono text-[9.5px] font-semibold tabular-nums whitespace-nowrap ${
                            f.sharePct > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {f.sharePct > 0 ? `-${f.sharePct}%` : '충족'}
                        </span>
                      </div>
                      <div className="font-mono text-[9px] text-slate-400 tabular-nums break-words leading-tight">
                        {f.rangeText}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 3행: 상태 해석 + 주요 제한 요인 한 줄 요약 */}
            <div
              className={`text-[10.5px] font-medium px-2 py-1 rounded border break-words leading-snug ${paiStyle.summaryClass}`}
            >
              {pai.statusDescription} · {pai.summary}
            </div>

            {/* 4행: 화분 활력 지수 (PVI) 한 줄 요약 + 접이식 상세/입력 토글 */}
            <div className="border-t border-slate-200/80 pt-1.5 space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="font-bold text-slate-800 whitespace-nowrap">화분 활력(PVI)</span>
                  <span
                    className={`font-mono font-extrabold tabular-nums whitespace-nowrap ${
                      pvi.isLowViability ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {pvi.score.toFixed(1)}%
                  </span>
                  <span
                    className={`text-[9.5px] font-bold px-1.5 py-0 rounded border whitespace-nowrap ${
                      pvi.isLowViability
                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {pvi.statusLabel}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 whitespace-nowrap hidden @[360px]:inline">
                    T24 {activePviInput.t24AvgC.toFixed(1)}° · 야 {activePviInput.tNightMinC.toFixed(1)}°
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPviDetails((v) => !v)}
                  className="text-[10px] font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded px-1.5 py-0.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {showPviDetails ? 'PVI 접기' : 'PVI 상세'}
                </button>
              </div>

              {pvi.isLowViability && !showPviDetails && (
                <div className="text-[10px] font-medium px-2 py-0.5 rounded border bg-rose-50 border-rose-200 text-rose-900 break-words leading-snug">
                  {pvi.guidance}
                </div>
              )}

              {showPviDetails && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span>최근 10일 기준 T24(≤22°C)·야간최저(≤20°C)·고온(&gt;32°C) 반영</span>
                    <button
                      type="button"
                      onClick={handleTogglePviMode}
                      className="text-[10px] font-semibold text-slate-700 bg-white border border-slate-300 rounded px-1.5 py-0.5 whitespace-nowrap cursor-pointer"
                    >
                      {pviManualMode ? '9P 자동 연동' : '10일 이력 입력'}
                    </button>
                  </div>

                  {pviManualMode ? (
                    <div className="grid grid-cols-3 gap-1.5 bg-white/85 border border-slate-200 rounded p-1.5 text-[10px]">
                      <label className="flex flex-col gap-0.5">
                        <span className="text-slate-500">10일 T24 (°C)</span>
                        <input
                          type="number"
                          step={0.5}
                          min={10}
                          max={35}
                          value={manualT24}
                          onChange={(e) => setManualT24(Number(e.target.value) || 0)}
                          className="font-mono text-xs font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5 w-full"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="text-slate-500">야간최저 (°C)</span>
                        <input
                          type="number"
                          step={0.5}
                          min={8}
                          max={30}
                          value={manualTNight}
                          onChange={(e) => setManualTNight(Number(e.target.value) || 0)}
                          className="font-mono text-xs font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5 w-full"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="text-slate-500">&gt;32°C 노출 (h)</span>
                        <input
                          type="number"
                          step={0.5}
                          min={0}
                          max={10}
                          value={manualPeakH}
                          onChange={(e) => setManualPeakH(Number(e.target.value) || 0)}
                          className="font-mono text-xs font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded px-1.5 py-0.5 w-full"
                        />
                      </label>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px] text-slate-600 tabular-nums">
                      <div className="bg-white/75 border border-slate-200/80 rounded px-1.5 py-0.5 flex items-center justify-between">
                        <span>T24</span>
                        <span className="font-bold text-slate-900">{activePviInput.t24AvgC.toFixed(1)}°C</span>
                      </div>
                      <div className="bg-white/75 border border-slate-200/80 rounded px-1.5 py-0.5 flex items-center justify-between">
                        <span>야간최저</span>
                        <span className="font-bold text-slate-900">{activePviInput.tNightMinC.toFixed(1)}°C</span>
                      </div>
                      <div className="bg-white/75 border border-slate-200/80 rounded px-1.5 py-0.5 flex items-center justify-between">
                        <span>&gt;32°C</span>
                        <span className="font-bold text-slate-900">{activePviInput.peakOver32Hours.toFixed(1)}h</span>
                      </div>
                    </div>
                  )}

                  <div
                    className={`text-[10px] font-medium px-2 py-1 rounded border ${
                      pvi.isLowViability
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : 'bg-white/75 border-slate-200 text-slate-600'
                    }`}
                  >
                    {pvi.guidance}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* 광환경 · 실측 PPFD / 목표 PPFD / 동적 광포화점(LSP) 연동 요약 */}
      {(() => {
        const ppfdVal = result.report.effective_ppfd;
        const ppfdTarget = result.report.ppfd_target;
        const satPct = Math.round((ppfdVal / Math.max(1, input.dynamic_lsp)) * 100);
        const pb = result.report.ppfd_breakdown;
        const statusTone =
          result.report.light_target_status === 'OVER_LSP'
            ? 'text-amber-700'
            : result.report.light_target_status === 'DEFICIT'
              ? 'text-rose-700'
              : 'text-emerald-700';
        return (
          <div className="border border-slate-200 bg-slate-50/75 rounded-md px-2.5 py-1.5 space-y-0.5 text-[10.5px]">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-center gap-1.5 text-slate-700">
                <span className="font-bold text-slate-900">광환경 · PPFD</span>
                <span className="font-mono font-bold text-blue-700 tabular-nums">
                  {ppfdVal.toLocaleString()} / 목표 {ppfdTarget.toLocaleString()} μmol
                </span>
                <span className="font-mono text-slate-500 tabular-nums">
                  (자연 {pb.naturalPpfd}
                  {pb.supplementalOn ? ` + 보광 ${pb.supplementalPpfd}` : ''})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-slate-600">
                <span>
                  LSP {input.dynamic_lsp.toLocaleString()} ({satPct}%)
                </span>
                <span>·</span>
                <span>DLI {result.data_dictionary.dli_daily.toFixed(1)} mol</span>
              </div>
            </div>
            <div className={`text-[10px] font-medium ${statusTone}`}>
              광 판정: {result.report.light_judgment_label}
            </div>
          </div>
        );
      })()}
    </section>
  );
};
