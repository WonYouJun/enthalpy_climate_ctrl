import React from 'react';
import { EnvInput, SimulationOutput } from '../engine/enthalpyEngine';
import { CirculationFanHelpButton } from './CirculationFanHelpButton';

interface GreenhouseCrossSectionProps {
  input: EnvInput;
  result: SimulationOutput;
}

export const GreenhouseCrossSection: React.FC<GreenhouseCrossSectionProps> = ({
  input,
  result,
}) => {
  const { layer1, layer2, layer3, report } = result;

  // 천창 개도 각도 시각화: 최대 40도 기준 회전 각도
  const windwardDeg = (report.vent_windward_pos / 100) * input.vent_max_angle;
  const leewardDeg = (report.vent_leeward_pos / 100) * input.vent_max_angle;

  // 스크린 1, 2 전개 길이 (온실 내부 폭 x=76 ~ x=384, 총 폭 308, 중앙 230)
  // 양쪽에서 중앙으로 전개되는 양개형 스크린 표현
  const halfSpan = 152;
  const s1Len = (layer3.screen1_pct / 100) * halfSpan;
  const s2Len = (layer3.screen2_pct / 100) * halfSpan;
  const hasMicroGap = layer3.screen2_pct > 97.5 && layer3.screen2_pct < 100;

  // 일사광 투명도
  const sunOpacity = Math.min(1, Math.max(0.15, input.rad / 900));

  return (
    <section
      id="panel-cross-section"
      className="scroll-mt-16 bg-white border border-slate-200 rounded-lg p-4 flex flex-col gap-3.5"
      aria-label="온실 단면 스크린 및 천창 개도율 시각화 패널"
    >
      {/* 헤더 */}
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
        <div>
          <div className="text-[11px] font-medium text-slate-500">
            패널 4 · 벤로(Venlo) 온실 단면 및 설비·구동기 상태
          </div>
          <h2 className="text-sm font-bold text-slate-900 mt-0.5">
            천창 · 스크린 1·2 · 설비 가동 단면도
          </h2>
        </div>
        <div className="text-right font-mono text-xs text-slate-600 tabular-nums">
          <div>각도 {report.vent_target_angle.toFixed(1)}° / {input.vent_max_angle}°</div>
          <div className="text-[11px] text-slate-500">
            {input.is_night ? '야간(보온)' : `일사 ${input.rad} W/m²`} · PPFD {report.effective_ppfd}/{report.ppfd_target}
            {report.ppfd_breakdown.supplementalOn ? ` (+보광 ${report.ppfd_breakdown.supplementalPpfd})` : ''}
          </div>
        </div>
      </div>

      {/* 인터랙티브 온실 단면 SVG */}
      <div className="relative border border-slate-200 rounded-md overflow-hidden bg-slate-50">
        <svg
          viewBox="0 0 460 355"
          shapeRendering="geometricPrecision"
          textRendering="geometricPrecision"
          className="w-full h-auto block select-none"
        >
          <defs>
            <linearGradient id="sky-day" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#e0f2fe" />
              <stop offset="100%" stopColor="#f8fafc" />
            </linearGradient>
            <linearGradient id="sky-night" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#1e293b" />
            </linearGradient>
            <linearGradient id="sky-storm" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#94a3b8" />
              <stop offset="100%" stopColor="#e2e8f0" />
            </linearGradient>
            <marker id="flow-out" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#059669" />
            </marker>
            <marker id="flow-vapor" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0891b2" />
            </marker>
          </defs>

          {/* 하늘 배경 */}
          <rect
            x="0"
            y="0"
            width="460"
            height="305"
            fill={
              layer1.severe_weather
                ? 'url(#sky-storm)'
                : input.is_night
                  ? 'url(#sky-night)'
                  : 'url(#sky-day)'
            }
          />

          {/* 태양 또는 달 */}
          {!input.is_night && input.rad > 30 && (
            <g opacity={sunOpacity}>
              <circle cx="56" cy="44" r="18" fill="#f59e0b" />
              <line x1="80" y1="48" x2="174" y2="106" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="4 4" />
              <line x1="78" y1="58" x2="162" y2="122" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="4 4" />
            </g>
          )}
          {input.is_night && (
            <g>
              <circle cx="56" cy="44" r="13" fill="#fde68a" />
              <circle cx="62" cy="40" r="11" fill={layer1.severe_weather ? '#94a3b8' : '#0f172a'} />
            </g>
          )}

          {/* 강우 표현 */}
          {input.is_raining && (
            <g stroke="#2563eb" strokeWidth="1.3" opacity="0.7">
              {[40, 85, 130, 175, 220, 265, 310, 355, 400, 435].map((rx, idx) => (
                <g key={`rain-${rx}`}>
                  <line x1={rx} y1={14 + (idx % 3) * 18} x2={rx - 7} y2={32 + (idx % 3) * 18} />
                  <line x1={rx + 18} y1={52 + (idx % 2) * 20} x2={rx + 11} y2={70 + (idx % 2) * 20} />
                </g>
              ))}
            </g>
          )}

          {/* 외기 풍향/풍속 유선 및 텍스트 (stroke 상속 방지를 위해 텍스트와 유선 분리) */}
          {input.wind_speed >= 2.0 && (() => {
            const wt = report.wind_thresholds;
            const isInterlockWind = layer1.high_wind || input.wind_speed >= wt.windInterlockThresholdMs;
            const isCautionWind =
              layer1.wind_caution || (!isInterlockWind && input.wind_speed >= wt.windCautionThresholdMs);
            const isLeewardLabel =
              !isInterlockWind && (input.leeward_wind || input.wind_speed >= wt.leewardThresholdMs);
            const hasSubLabel = isInterlockWind || isCautionWind || isLeewardLabel;
            const subLabelText = isInterlockWind
              ? '(강풍 전폐 W)'
              : isCautionWind
                ? `(주의 ≤${wt.windCautionVentCapPct}% · L)`
                : '(맞바람 L)';
            const textFill = isInterlockWind
              ? input.is_night
                ? '#fca5a5'
                : '#b91c1c'
              : isCautionWind
                ? input.is_night
                  ? '#fde68a'
                  : '#b45309'
                : input.is_night
                  ? '#e0f2fe'
                  : layer1.severe_weather
                    ? '#0c4a6e'
                    : '#0369a1';
            const waveStroke = isInterlockWind ? '#dc2626' : isCautionWind ? '#d97706' : '#0284c7';

            return (
              <g>
                <text
                  x="12"
                  y="92"
                  stroke="none"
                  textRendering="geometricPrecision"
                  style={{
                    fontFamily: '"Plus Jakarta Sans", "Noto Sans KR", -apple-system, BlinkMacSystemFont, sans-serif',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                  fontSize="12"
                  fontWeight="700"
                  fill={textFill}
                >
                  풍속 {input.wind_speed.toFixed(1)} m/s
                  {hasSubLabel && (
                    <tspan x="12" dy="14" fontSize="10.5" fontWeight="700">
                      {subLabelText}
                    </tspan>
                  )}
                </text>
                <g
                  stroke={waveStroke}
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  fill="none"
                  opacity="0.8"
                >
                  <path
                    d={
                      hasSubLabel
                        ? 'M 12 120 Q 34 114 56 120'
                        : 'M 12 108 Q 34 102 56 108'
                    }
                  />
                  <path
                    d={
                      hasSubLabel
                        ? 'M 10 133 Q 36 127 62 133'
                        : 'M 10 122 Q 36 116 62 122'
                    }
                  />
                </g>
              </g>
            );
          })()}

          {/* 지반 */}
          <rect x="0" y="305" width="460" height="50" fill="#cbd5e1" />
          <line x1="0" y1="305" x2="460" y2="305" stroke="#64748b" strokeWidth="1.5" />

          {/* 온실 내부 배경 */}
          <polygon
            points="72,305 72,140 230,68 388,140 388,305"
            fill={input.is_night ? '#1e293b' : '#ffffff'}
            fillOpacity={input.is_night ? 0.85 : 0.92}
          />

          {/* 온실 구조 프레임 (벤로 고측고) */}
          <line x1="72" y1="305" x2="72" y2="140" stroke="#334155" strokeWidth="3" />
          <line x1="388" y1="305" x2="388" y2="140" stroke="#334155" strokeWidth="3" />
          {/* 지붕 트러스 (천창 구간 제외) */}
          <line x1="72" y1="140" x2="165" y2="97.5" stroke="#475569" strokeWidth="2.5" />
          <line x1="388" y1="140" x2="295" y2="97.5" stroke="#475569" strokeWidth="2.5" />
          {/* 천창 힌지(용마루 x=230, y=68) 고정점 */}
          <circle cx="230" cy="68" r="3.5" fill="#0f172a" />

          {/* 좌측(풍상측) 천창 패널: 용마루(230,68)에서 (165,97.5)까지, 개도 시 위로 회전 */}
          <g transform={`rotate(${windwardDeg}, 230, 68)`}>
            <line
              x1="230"
              y1="68"
              x2="165"
              y2="97.5"
              stroke={report.vent_windward_pos > 0 ? '#059669' : '#334155'}
              strokeWidth="4"
              strokeLinecap="round"
            />
          </g>

          {/* 우측(풍하측) 천창 패널: 용마루(230,68)에서 (295,97.5)까지, 개도 시 위로 회전 */}
          <g transform={`rotate(${-leewardDeg}, 230, 68)`}>
            <line
              x1="230"
              y1="68"
              x2="295"
              y2="97.5"
              stroke={report.vent_leeward_pos > 0 ? '#059669' : '#334155'}
              strokeWidth="4"
              strokeLinecap="round"
            />
          </g>

          {/* 천창 자연환기 배출 화살표 */}
          {layer3.roof_vent_pct > 2 && (
            <g>
              {report.vent_leeward_pos > 2 && (
                <path
                  d="M 255 126 Q 272 95 292 64"
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2"
                  strokeDasharray="4 2"
                  markerEnd="url(#flow-out)"
                />
              )}
              {report.vent_windward_pos > 2 && (
                <path
                  d="M 205 126 Q 188 95 168 64"
                  fill="none"
                  stroke="#059669"
                  strokeWidth="2"
                  strokeDasharray="4 2"
                  markerEnd="url(#flow-out)"
                />
              )}
            </g>
          )}

          {/* 스크린 1 레일 (y=142) - 상부 알루미늄 50% 차광/보온 */}
          <line x1="76" y1="142" x2="384" y2="142" stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 3" />
          {s1Len > 0 && (
            <g>
              <rect x={78} y={139} width={s1Len} height={5} fill="#94a3b8" stroke="#475569" strokeWidth="0.8" />
              <rect x={382 - s1Len} y={139} width={s1Len} height={5} fill="#94a3b8" stroke="#475569" strokeWidth="0.8" />
              {/* 복사열 반사 화살표 */}
              {!input.is_night && input.rad > 500 && (
                <path d="M 120 112 L 136 136 L 152 110" fill="none" stroke="#f59e0b" strokeWidth="1.5" />
              )}
            </g>
          )}
          <text x="82" y="135" className="font-mono text-[10px] font-semibold" fill={input.is_night ? '#cbd5e1' : '#334155'}>
            S1 알루미늄 {layer3.screen1_pct.toFixed(0)}%
          </text>

          {/* 스크린 2 레일 (y=166) - 하부 고투습 산광·보온 + 1~2% Micro-gap */}
          <line x1="76" y1="166" x2="384" y2="166" stroke="#cbd5e1" strokeWidth="1" strokeDasharray="3 3" />
          {s2Len > 0 && (
            <g>
              <rect x={78} y={163} width={s2Len} height={4.5} fill="#38bdf8" fillOpacity="0.65" stroke="#0284c7" strokeWidth="0.8" />
              <rect x={382 - s2Len} y={163} width={s2Len} height={4.5} fill="#38bdf8" fillOpacity="0.65" stroke="#0284c7" strokeWidth="0.8" />
            </g>
          )}
          <text x="82" y="180" className="font-mono text-[10px] font-semibold" fill={input.is_night ? '#7dd3fc' : '#0369a1'}>
            S2 산광·보온 {layer3.screen2_pct.toFixed(1)}% {hasMicroGap ? '(Micro-gap 1.5%)' : ''}
          </text>

          {/* Micro-gap 수증기 상부 배출 화살표 */}
          {hasMicroGap && (
            <g>
              <line
                x1="230"
                y1="205"
                x2="230"
                y2="122"
                stroke="#0891b2"
                strokeWidth="2"
                strokeDasharray="3 2"
                markerEnd="url(#flow-vapor)"
              />
              <text x="236" y="156" className="font-mono text-[9px] font-bold" fill="#0891b2">
                미세 배습 1.5%
              </text>
            </g>
          )}

          {/* 보광등 (스크린 하부 y=181 ~ 작물 상부 조사) */}
          {report.ppfd_breakdown.supplementalOn && report.ppfd_breakdown.supplementalPpfd > 0 && (
            <g>
              {[125, 230, 335].map((lx) => (
                <g key={`supp-light-${lx}`}>
                  <polygon
                    points={`${lx - 11},185 ${lx + 11},185 ${lx + 26},228 ${lx - 26},228`}
                    fill="#fbbf24"
                    fillOpacity="0.22"
                  />
                  <rect
                    x={lx - 13}
                    y={180}
                    width="26"
                    height="5"
                    rx="1"
                    fill="#f59e0b"
                    stroke="#b45309"
                    strokeWidth="0.9"
                  />
                </g>
              ))}
              <text x="348" y="186" className="font-mono text-[8.5px] font-bold" fill="#b45309">
                보광 +{report.ppfd_breakdown.supplementalPpfd}
              </text>
            </g>
          )}

          {/* 고압 포그 노즐 (y=192) */}
          <line x1="115" y1="192" x2="345" y2="192" stroke="#94a3b8" strokeWidth="1" />
          {report.fog_active && (
            <g fill="#06b6d4" opacity="0.65">
              {[135, 185, 230, 275, 325].map((fx) => (
                <g key={`fog-${fx}`}>
                  <polygon points={`${fx},192 ${fx - 12},224 ${fx + 12},224`} fill="#22d3ee" fillOpacity="0.28" />
                  <circle cx={fx} cy={204} r="1.5" />
                  <circle cx={fx - 4} cy={214} r="1.2" />
                  <circle cx={fx + 4} cy={216} r="1.2" />
                </g>
              ))}
            </g>
          )}

          {/* 작물 (토마토 재배 베드 3줄) */}
          {[125, 230, 335].map((cx) => (
            <g key={`crop-${cx}`}>
              {/* 베드/배지 */}
              <rect x={cx - 28} y="286" width="56" height="14" rx="2" fill="#e2e8f0" stroke="#64748b" strokeWidth="1" />
              {/* 줄기 */}
              <line x1={cx} y1="286" x2={cx} y2="225" stroke="#15803d" strokeWidth="2.5" />
              {/* 잎 군락 */}
              <ellipse cx={cx - 12} cy="264" rx="14" ry="7" fill="#22c55e" fillOpacity="0.85" />
              <ellipse cx={cx + 12} cy="256" rx="14" ry="7" fill="#16a34a" fillOpacity="0.85" />
              <ellipse cx={cx - 10} cy="242" rx="12" ry="6.5" fill="#22c55e" fillOpacity="0.85" />
              <ellipse cx={cx + 10} cy="234" rx="11" ry="6" fill="#4ade80" fillOpacity="0.85" />
              {/* 토마토 과실 */}
              <circle cx={cx - 6} cy="271" r="3.5" fill="#ef4444" />
              <circle cx={cx + 7} cy="249" r="3.5" fill="#ef4444" />
            </g>
          ))}

          {/* 온수 난방 레일 (작물 하부) */}
          <g>
            {[168, 292].map((px) => (
              <circle
                key={`pipe-${px}`}
                cx={px}
                cy="296"
                r="5"
                fill={layer2.boiler_on ? '#f97316' : '#94a3b8'}
                stroke={layer2.boiler_on ? '#c2410c' : '#475569'}
                strokeWidth="1.2"
              />
            ))}
          </g>

          {/* 기계식 히트펌프 (우측 벽면 실내기) */}
          {(() => {
            const hpHeating =
              layer2.heat_pump_on &&
              (layer2.heat_pump_mode === 'HEATING' || layer2.heat_pump_mode === 'HEATING_DEHUMIDIFY');
            const hpFill = !layer2.heat_pump_on ? '#f1f5f9' : hpHeating ? '#ffedd5' : '#dbeafe';
            const hpStroke = !layer2.heat_pump_on ? '#64748b' : hpHeating ? '#ea580c' : '#2563eb';
            const hpText = !layer2.heat_pump_on ? '#64748b' : hpHeating ? '#c2410c' : '#2563eb';
            return (
              <g>
                <rect
                  x="356"
                  y="222"
                  width="28"
                  height="48"
                  rx="2"
                  fill={hpFill}
                  stroke={hpStroke}
                  strokeWidth="1.5"
                />
                <text x="370" y="242" textAnchor="middle" className="font-mono text-[8px] font-bold" fill="#1e293b">
                  HP
                </text>
                <text
                  x="370"
                  y="255"
                  textAnchor="middle"
                  className="font-mono text-[8px] font-bold"
                  fill={hpText}
                >
                  {layer2.heat_pump_on ? (hpHeating ? 'HEAT' : 'ON') : 'OFF'}
                </text>
                {layer2.heat_pump_on && (
                  <path d="M 354 246 L 330 246" stroke={hpStroke} strokeWidth="2" strokeDasharray="3 2" />
                )}
              </g>
            );
          })()}

          {/* 순환 팬 (좌측 상부 공기 교반) */}
          <g>
            <rect
              x="76"
              y="196"
              width="28"
              height="24"
              rx="2"
              fill={report.circulation_fan_on ? '#d1fae5' : '#f1f5f9'}
              stroke={report.circulation_fan_on ? '#059669' : '#64748b'}
              strokeWidth="1.2"
            />
            <text x="90" y="206" textAnchor="middle" className="font-mono text-[7.5px] font-bold" fill="#0f172a">
              FAN
            </text>
            <text
              x="90"
              y="216"
              textAnchor="middle"
              className="font-mono text-[7.5px] font-bold"
              fill={report.circulation_fan_on ? '#047857' : '#64748b'}
            >
              {report.circulation_fan_on ? 'ON' : 'OFF'}
            </text>
            {report.circulation_fan_on && (
              <path
                d="M 106 208 Q 145 202 185 208"
                fill="none"
                stroke="#059669"
                strokeWidth="1.6"
                strokeDasharray="3 2"
                markerEnd="url(#flow-out)"
              />
            )}
          </g>

          {/* 천창 개도율 HUD 라벨 */}
          <g>
            <text
              x="162"
              y="62"
              textAnchor="middle"
              className="font-mono text-[10px] font-bold"
              fill={input.is_night ? '#e2e8f0' : '#0f172a'}
            >
              풍상 {report.vent_windward_pos.toFixed(1)}%
            </text>
            <text
              x="298"
              y="62"
              textAnchor="middle"
              className="font-mono text-[10px] font-bold"
              fill={input.is_night ? '#e2e8f0' : '#0f172a'}
            >
              풍하 {report.vent_leeward_pos.toFixed(1)}%
            </text>
          </g>

          {/* 하단 지반 텍스트 */}
          <text x="16" y="328" className="font-mono text-[10px] font-semibold" fill="#1e293b">
            실내 {input.t_in.toFixed(1)}°C / {input.rh_in.toFixed(0)}% · 외기 {input.t_out.toFixed(1)}°C / {input.rh_out.toFixed(0)}%
          </text>
          <text x="444" y="328" textAnchor="end" className="font-mono text-[10px] font-semibold" fill="#1e293b">
            모드 {layer2.mode_code} · 환기 {report.ach.toFixed(1)} ACH
          </text>
          <text x="16" y="344" className="font-mono text-[10px]" fill="#475569">
            난방: {layer2.boiler_on ? 'ON' : 'OFF'} · HP: {layer2.heat_pump_on ? 'ON' : 'OFF'} · 포그: {report.fog_active ? 'ON' : 'OFF'} · 팬: {report.circulation_fan_on ? 'ON' : 'OFF'} · 보광: {report.ppfd_breakdown.supplementalOn ? 'ON' : 'OFF'}
          </text>
          <text x="444" y="344" textAnchor="end" className="font-mono text-[10px]" fill="#475569">
            천창 {layer3.roof_vent_pct.toFixed(1)}% ({report.vent_target_angle.toFixed(1)}°)
          </text>
        </svg>
      </div>

      {/* 구동기 개도율 요약 막대 3종 */}
      <div className="space-y-2.5 pt-1">
        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="font-medium text-slate-700">천창 최종 개도율 (안전상한 {layer3.vent_safety_cap_pct}%)</span>
            <span className="font-mono font-bold text-emerald-700 tabular-nums">
              {layer3.roof_vent_pct.toFixed(1)}%
            </span>
          </div>
          <div className="w-full h-2 bg-slate-100 border border-slate-200 rounded overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all duration-200"
              style={{ width: `${layer3.roof_vent_pct}%` }}
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="font-medium text-slate-700">스크린 1 (상부 알루미늄 50% 차광/보온)</span>
            <span className="font-mono font-bold text-slate-800 tabular-nums">
              {layer3.screen1_pct.toFixed(1)}%
            </span>
          </div>
          <div className="w-full h-2 bg-slate-100 border border-slate-200 rounded overflow-hidden">
            <div
              className="h-full bg-slate-600 transition-all duration-200"
              style={{ width: `${layer3.screen1_pct}%` }}
            />
          </div>
        </div>

        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="font-medium text-slate-700">스크린 2 (하부 고투습 산광·보온)</span>
            <span className="font-mono font-bold text-sky-700 tabular-nums">
              {layer3.screen2_pct.toFixed(1)}%
            </span>
          </div>
          <div className="w-full h-2 bg-slate-100 border border-slate-200 rounded overflow-hidden">
            <div
              className="h-full bg-sky-500 transition-all duration-200"
              style={{ width: `${layer3.screen2_pct}%` }}
            />
          </div>
        </div>
      </div>

      {/* 설비 가동 상태 요약 4종 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200 text-xs">
        <div
          className={`border rounded px-2.5 py-1.5 flex items-center justify-between ${
            layer2.heat_pump_on
              ? layer2.heat_pump_mode === 'HEATING' || layer2.heat_pump_mode === 'HEATING_DEHUMIDIFY'
                ? 'bg-orange-50 border-orange-200 text-orange-900'
                : 'bg-blue-50 border-blue-200 text-blue-900'
              : 'bg-slate-50 border-slate-200 text-slate-500'
          }`}
        >
          <span className="font-medium">히트펌프</span>
          <span className="font-mono font-bold">
            {!layer2.heat_pump_on
              ? 'OFF'
              : layer2.heat_pump_mode === 'HEATING'
                ? 'ON(난방)'
                : layer2.heat_pump_mode === 'HEATING_DEHUMIDIFY'
                  ? 'ON(난방·제습)'
                  : 'ON'}
          </span>
        </div>
        <div
          className={`border rounded px-2.5 py-1.5 flex items-center justify-between ${
            layer2.boiler_on
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-slate-50 border-slate-200 text-slate-500'
          }`}
        >
          <span className="font-medium">온수 난방</span>
          <span className="font-mono font-bold">{layer2.boiler_on ? 'ON' : 'OFF'}</span>
        </div>
        <div
          className={`border rounded px-2.5 py-1.5 flex items-center justify-between ${
            report.fog_active
              ? 'bg-cyan-50 border-cyan-200 text-cyan-900'
              : 'bg-slate-50 border-slate-200 text-slate-500'
          }`}
        >
          <span className="font-medium">고압 포그</span>
          <span className="font-mono font-bold">{report.fog_active ? 'ON' : 'OFF'}</span>
        </div>
        <div
          className={`border rounded px-2.5 py-1.5 flex items-center justify-between gap-1 ${
            report.circulation_fan_on
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-slate-50 border-slate-200 text-slate-500'
          }`}
        >
          <span className="inline-flex items-center gap-1 font-medium">
            <span>순환 팬</span>
            <CirculationFanHelpButton
              fanOn={report.circulation_fan_on}
              fanMode={report.circulation_fan_mode}
              fanReason={report.circulation_fan_reason}
            />
          </span>
          <span className="font-mono font-bold">{report.circulation_fan_on ? 'ON' : 'OFF'}</span>
        </div>
      </div>
      {(report.delta_t > 0 || report.fog_active || report.cooling_stage !== 'IDLE') && (
        <div
          className={`text-[11px] rounded px-2.5 py-1.5 border break-keep ${
            report.cooling_stage === 'STAGE2_HEATPUMP_AND_FOG'
              ? 'bg-blue-50/75 border-blue-200 text-blue-950'
              : report.cooling_stage === 'FREE_COOLING'
                ? 'bg-emerald-50/75 border-emerald-200 text-emerald-950'
                : report.cooling_stage === 'STAGE1_FOG_PRIORITY' ||
                    report.cooling_stage === 'STAGE1_HYSTERESIS_HOLD'
                  ? 'bg-cyan-50/75 border-cyan-200 text-cyan-950'
                  : 'bg-slate-50 border-slate-200 text-slate-600'
          }`}
        >
          <span className="font-semibold">
            2단계 냉각 (ΔT {report.delta_t >= 0 ? '+' : ''}
            {report.delta_t.toFixed(1)}°C / ΔT_fog {report.delta_t_fog.toFixed(1)}°C):
          </span>{' '}
          {report.cooling_stage_reason}
        </div>
      )}
      <div
        className={`text-[11px] rounded px-2.5 py-1.5 border break-keep ${
          report.circulation_fan_on
            ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
            : 'bg-slate-50 border-slate-200 text-slate-600'
        }`}
      >
        <span className="font-semibold">
          순환팬 {report.circulation_fan_on ? 'ON' : 'OFF'} 사유:
        </span>{' '}
        {report.circulation_fan_reason}
      </div>
      {report.interlock_control_note && (
        <div className="text-[11px] rounded px-2.5 py-1.5 border bg-indigo-50/80 border-indigo-200 text-indigo-950 break-keep">
          <span className="font-semibold">인터락 연동 로그:</span>{' '}
          {report.interlock_control_note}
        </div>
      )}
    </section>
  );
};
