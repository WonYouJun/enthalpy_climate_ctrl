import React, { useMemo, useState } from 'react';
import {
  EnvInput,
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
const CHART_H = 310;
const PAD_L = 44;
const PAD_R = 16;
const PAD_T = 18;
const PAD_B = 34;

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
      className="scroll-mt-16 bg-white border border-slate-200 rounded-lg p-4 flex flex-col gap-4"
      aria-label="습공기선도 및 현열·잠열 게이지 패널"
    >
      {/* 헤더 */}
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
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
      <div className="bg-slate-50 border border-slate-200 rounded-md p-2">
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
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1.5 text-[11px] text-slate-600">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" /> 실내(IN)
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" /> 외기(OUT)
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="w-2.5 h-2.5 bg-blue-600 inline-block" /> 목표(TGT)
            </span>
          </div>
          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
            {hoverInfo
              ? `${hoverInfo.t.toFixed(1)}°C · x=${hoverInfo.xG.toFixed(2)}g/kgDA · h=${hoverInfo.h.toFixed(1)}kJ/kg`
              : `이슬점 t_dew ${layer1.t_dew_in_c.toFixed(1)}°C`}
          </div>
        </div>
      </div>

      {/* 3대 엔탈피 비교 카드 */}
      <div className="grid grid-cols-3 gap-2">
        <div className="bg-slate-50 border border-slate-200 rounded-md p-2.5">
          <div className="text-[11px] text-slate-500">실내 h_in</div>
          <div className="font-mono text-lg font-bold text-amber-700 tabular-nums mt-0.5">
            {layer1.h_in.toFixed(2)}
            <span className="text-[10px] font-normal text-slate-500 ml-1">kJ/kg</span>
          </div>
          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
            x={(layer1.x_in * 1000).toFixed(2)} g/kg
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-2.5">
          <div className="text-[11px] text-slate-500">외기 h_out</div>
          <div className="font-mono text-lg font-bold text-emerald-700 tabular-nums mt-0.5">
            {layer1.h_out.toFixed(2)}
            <span className="text-[10px] font-normal text-slate-500 ml-1">kJ/kg</span>
          </div>
          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
            x={(layer1.x_out * 1000).toFixed(2)} g/kg
          </div>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-2.5">
          <div className="text-[11px] text-slate-500">목표 h_target</div>
          <div className="font-mono text-lg font-bold text-blue-700 tabular-nums mt-0.5">
            {layer1.h_target.toFixed(2)}
            <span className="text-[10px] font-normal text-slate-500 ml-1">kJ/kg</span>
          </div>
          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
            RH목표 {layer1.rh_target.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* 현열(ΔQ_s) / 잠열(ΔQ_l) 부하 분리 게이지 */}
      <div className="border border-slate-200 rounded-md p-3 space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">
            총 엔탈피 차 Δh 및 현열·잠열 부하 비중
          </span>
          <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
            Δh = {layer1.delta_h >= 0 ? '+' : ''}{layer1.delta_h.toFixed(2)} kJ/kg
          </span>
        </div>

        <div className="text-[11px] text-slate-500 flex items-center justify-between">
          <span>방향: {deltaDir}</span>
          <span className="font-mono tabular-nums">
            (보고서 h_in - h_target = {layer1.enthalpy_diff_report >= 0 ? '+' : ''}{layer1.enthalpy_diff_report.toFixed(2)})
          </span>
        </div>

        {/* 비중 스택 바 */}
        <div className="w-full h-4 bg-slate-100 rounded overflow-hidden flex border border-slate-200">
          <div
            style={{ width: `${layer1.sensible_share_pct}%` }}
            className="bg-amber-500 h-full transition-all duration-200"
            title={`현열 부하 비중 ${layer1.sensible_share_pct}%`}
          />
          <div
            style={{ width: `${layer1.latent_share_pct}%` }}
            className="bg-cyan-600 h-full transition-all duration-200"
            title={`잠열 부하 비중 ${layer1.latent_share_pct}%`}
          />
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs pt-0.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span className="w-2.5 h-2.5 bg-amber-500 rounded-xs inline-block" />
              현열 ΔQ_s
            </span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {layer1.delta_qs >= 0 ? '+' : ''}{layer1.delta_qs.toFixed(2)} ({layer1.sensible_share_pct.toFixed(1)}%)
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span className="w-2.5 h-2.5 bg-cyan-600 rounded-xs inline-block" />
              잠열 ΔQ_l
            </span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {layer1.delta_ql >= 0 ? '+' : ''}{layer1.delta_ql.toFixed(2)} ({layer1.latent_share_pct.toFixed(1)}%)
            </span>
          </div>
        </div>
      </div>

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
          condDrivers.push(`높은 상대습도(RH ${input.rh_in.toFixed(0)}%)`);
        }
        if (input.is_night && leafDropC >= 0.8) {
          condDrivers.push(`야간 복사냉각·엽온 저하(-${leafDropC.toFixed(1)}°C)`);
        } else if (leafDropC >= 1.2) {
          condDrivers.push(`엽온 저하(실내 대비 -${leafDropC.toFixed(1)}°C)`);
        }
        if (input.t_in <= 16.5 && input.rh_in >= 75) {
          condDrivers.push(`저온 다습(${input.t_in.toFixed(1)}°C)`);
        }
        if (isCondRisk && condDrivers.length === 0) {
          condDrivers.push(`이슬점 근접(엽온 ${layer1.t_leaf_c.toFixed(1)}°C ≈ t_dew ${layer1.t_dew_in_c.toFixed(1)}°C)`);
        }

        const condDriverSummary = isCondRisk
          ? `유발 요인: ${condDrivers.join(' + ')}`
          : condDrivers.length > 0
            ? `잠재 요인: ${condDrivers.join(' · ')} (안전 여유 확보)`
            : `결로 요인 없음 · 엽온(${layer1.t_leaf_c.toFixed(1)}°C)이 이슬점 대비 +${layer1.dew_margin_c.toFixed(2)}°C`;

        return (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-200 pt-3.5">
            {/* 카드 1: 실내 VPD / 목표 */}
            <div className={`border rounded-md p-3 flex flex-col justify-between gap-2 ${vpdStatus.cardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">실내 VPD / 목표</span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded border whitespace-nowrap ${vpdStatus.badgeClass}`}
                >
                  {vpdStatus.label}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span className={`font-mono text-2xl font-extrabold tabular-nums ${vpdStatus.valueClass}`}>
                  {layer1.vpd_in_kpa.toFixed(2)}
                  <span className="text-xs font-semibold text-slate-600 ml-1">kPa</span>
                </span>
                <span className="font-mono text-sm font-bold text-slate-700 tabular-nums">
                  / 목표 {input.vpd_target.toFixed(2)}
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-600 tabular-nums border-t border-slate-200/70 pt-1.5">
                목표 편차 {vpdDiff >= 0 ? '+' : ''}
                {vpdDiff.toFixed(2)} kPa (포차 기준)
              </div>
            </div>

            {/* 카드 2: 이슬점 / 결로 여유 (ΔT_dew = t_leaf - t_dew) */}
            <div className={`border rounded-md p-3 flex flex-col justify-between gap-2 ${dewStatus.cardClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">이슬점 · 결로 여유</span>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded border whitespace-nowrap ${dewStatus.badgeClass}`}
                >
                  {dewStatus.label}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 items-end">
                <div>
                  <div className="text-[10px] font-semibold text-slate-500">결로 여유 (ΔT_dew)</div>
                  <div className={`font-mono text-2xl font-extrabold tabular-nums leading-tight ${dewStatus.valueClass}`}>
                    {layer1.dew_margin_c.toFixed(2)}°C
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-semibold text-slate-500">이슬점 (t_dew)</div>
                  <div className="font-mono text-xl font-extrabold text-slate-900 tabular-nums leading-tight">
                    {layer1.t_dew_in_c.toFixed(1)}°C
                  </div>
                </div>
              </div>
              <div className="space-y-1 border-t border-slate-200/70 pt-1.5">
                <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                  t_leaf({layer1.t_leaf_c.toFixed(1)}°C) - t_dew({layer1.t_dew_in_c.toFixed(1)}°C) · 기준 ≥ 1.50°C
                </div>
                <div className={`text-[11px] font-medium px-2 py-1 rounded border ${dewStatus.driverClass}`}>
                  {condDriverSummary}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 수정벌 활동률 (PAI) & 화분 활력 지수 (PVI) 소카드 (보고서 4.3.1절) */}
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
            label: '온도 충족률 (30%)',
            score: pai.tempScore,
            sharePct: pai.tempPenaltySharePct,
            loss: pai.tempWeightedLoss,
          },
          {
            key: 'rh',
            label: '습도 충족률 (30%)',
            score: pai.rhScore,
            sharePct: pai.rhPenaltySharePct,
            loss: pai.rhWeightedLoss,
          },
          {
            key: 'vpd',
            label: 'VPD 충족률 (40%)',
            score: pai.vpdScore,
            sharePct: pai.vpdPenaltySharePct,
            loss: pai.vpdWeightedLoss,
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
          <div className={`border rounded-md p-3 space-y-2.5 ${paiStyle.cardClass}`}>
            {/* 헤더 및 등급 배지 */}
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900">수정벌 활동률 (PAI)</span>
                  <span className="text-[10px] font-medium text-slate-500">
                    당일 뒤영벌 활동 지수
                  </span>
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  직접 측정값이 아닌 온습도·VPD 기반 운영용 평가 지수
                </div>
              </div>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded border whitespace-nowrap shrink-0 ${paiStyle.badgeClass}`}
              >
                {pai.statusLabel} ({pai.level === 'optimal' ? '≥90%' : pai.level === 'moderate' ? '70~89%' : '<70%'})
              </span>
            </div>

            {/* 종합 PAI 점수 및 등급별 해석 */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white/75 border border-slate-200/80 rounded px-2.5 py-2">
              <div className="flex items-center gap-3">
                <div className={`font-mono text-2xl font-extrabold tabular-nums leading-none ${paiStyle.valueClass}`}>
                  {pai.score.toFixed(1)}%
                </div>
                <div className="w-20 h-2 bg-slate-100 border border-slate-200 rounded overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${paiStyle.barClass}`}
                    style={{ width: `${pai.score}%` }}
                  />
                </div>
              </div>
              <div className="text-[11px] font-semibold text-slate-700 text-right">
                {pai.statusDescription}
              </div>
            </div>

            {/* 부족 지표 분해 (Factor Breakdown) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-semibold text-slate-600">
                <span>부족 지표 분해 (Factor Breakdown)</span>
                <span className="font-mono tabular-nums">
                  {pai.score < 99.9
                    ? `총 감점 -${(100 - pai.score).toFixed(1)}%p`
                    : '감점 없음 (100% 충족)'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {factors.map((f) => {
                  const barTone =
                    f.score >= 90
                      ? 'bg-emerald-500'
                      : f.score >= 70
                        ? 'bg-amber-500'
                        : 'bg-rose-500';
                  return (
                    <div
                      key={f.key}
                      className="bg-white/85 border border-slate-200/90 rounded px-2 py-1.5 space-y-1"
                    >
                      <div className="text-[10px] text-slate-500 truncate">{f.label}</div>
                      <div className="flex items-baseline justify-between gap-1">
                        <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">
                          {f.score.toFixed(0)}%
                        </span>
                        <span
                          className={`font-mono text-[10px] font-semibold tabular-nums ${
                            f.sharePct > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {f.sharePct > 0 ? `원인 ${f.sharePct}%` : '충족'}
                        </span>
                      </div>
                      <div className="w-full h-1 bg-slate-100 rounded overflow-hidden">
                        <div className={`h-full ${barTone}`} style={{ width: `${f.score}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 주요 제한 요인 한 줄 요약 */}
            <div className={`text-[11px] font-medium px-2 py-1 rounded border ${paiStyle.summaryClass}`}>
              주요 제한 요인: {pai.summary}
            </div>

            {/* 보조 연계: PVI (개화 화방 화분 활력 지수) */}
            <div className="border-t border-slate-200/80 pt-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-bold text-slate-800 whitespace-nowrap">
                    화분 활력 지수 (PVI)
                  </span>
                  <span
                    className={`font-mono text-xs font-extrabold tabular-nums ${
                      pvi.isLowViability ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {pvi.score.toFixed(1)}%
                  </span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap ${
                      pvi.isLowViability
                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {pvi.statusLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleTogglePviMode}
                  className="text-[10px] font-semibold text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded px-1.5 py-0.5 whitespace-nowrap cursor-pointer"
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
                  <div className="bg-white/70 border border-slate-200/80 rounded px-1.5 py-1 flex items-center justify-between">
                    <span>T24</span>
                    <span className="font-bold text-slate-900">{activePviInput.t24AvgC.toFixed(1)}°C</span>
                  </div>
                  <div className="bg-white/70 border border-slate-200/80 rounded px-1.5 py-1 flex items-center justify-between">
                    <span>야간최저</span>
                    <span className="font-bold text-slate-900">{activePviInput.tNightMinC.toFixed(1)}°C</span>
                  </div>
                  <div className="bg-white/70 border border-slate-200/80 rounded px-1.5 py-1 flex items-center justify-between">
                    <span>&gt;32°C</span>
                    <span className="font-bold text-slate-900">{activePviInput.peakOver32Hours.toFixed(1)}h</span>
                  </div>
                </div>
              )}

              <div
                className={`text-[10.5px] font-medium px-2 py-1 rounded border ${
                  pvi.isLowViability
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : 'bg-white/75 border-slate-200 text-slate-600'
                }`}
              >
                {pvi.guidance}
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
};
