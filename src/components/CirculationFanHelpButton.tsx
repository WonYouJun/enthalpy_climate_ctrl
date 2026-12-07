import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Fan, X } from 'lucide-react';

interface CirculationFanHelpButtonProps {
  fanOn: boolean;
  fanMode: string;
  fanReason: string;
}

export const CirculationFanHelpButton: React.FC<CirculationFanHelpButtonProps> = ({
  fanOn,
  fanMode,
  fanReason,
}) => {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 8,
    width: 320,
  });

  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const isOpen = hovered || pinned;

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleHoverClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setHovered(false);
    }, 120);
  }, [clearCloseTimer]);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const popWidth = Math.min(328, vw - margin * 2);
    const popHeight = popoverRef.current?.offsetHeight ?? 235;

    let left = rect.right - popWidth;
    if (left < margin) {
      left = Math.max(margin, rect.left);
    }
    if (left + popWidth > vw - margin) {
      left = Math.max(margin, vw - popWidth - margin);
    }

    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    let top = rect.bottom + 6;
    if (spaceBelow < popHeight && spaceAbove > spaceBelow) {
      top = Math.max(margin, rect.top - popHeight - 6);
    } else if (top + popHeight > vh - margin) {
      top = Math.max(margin, vh - popHeight - margin);
    }

    setCoords({ top, left, width: popWidth });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, updatePosition, fanReason]);

  useEffect(() => {
    if (!isOpen) return;

    const handleReposition = () => updatePosition();
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (buttonRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setPinned(false);
      setHovered(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHovered(false);
      }
    };

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, updatePosition]);

  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="순환팬 제어 기준 도움말"
        aria-expanded={isOpen}
        onMouseEnter={() => {
          clearCloseTimer();
          setHovered(true);
        }}
        onMouseLeave={scheduleHoverClose}
        onFocus={() => {
          clearCloseTimer();
          setHovered(true);
        }}
        onBlur={() => {
          if (!pinned) scheduleHoverClose();
        }}
        onClick={(e) => {
          e.stopPropagation();
          clearCloseTimer();
          setPinned((prev) => {
            const next = !prev;
            if (!next) setHovered(false);
            return next;
          });
        }}
        className={`inline-flex items-center justify-center w-4 h-4 rounded-full border text-[10px] font-bold leading-none transition-colors cursor-pointer shrink-0 ${
          isOpen
            ? 'bg-slate-800 border-slate-800 text-white'
            : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        ?
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="순환팬(교반기) 운영 조건 설명"
            onMouseEnter={clearCloseTimer}
            onMouseLeave={() => {
              if (!pinned) scheduleHoverClose();
            }}
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              zIndex: 9999,
            }}
            className="bg-white border border-slate-300 rounded-lg shadow-xl p-3 text-xs text-slate-700 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <Fan className={`w-3.5 h-3.5 ${fanOn ? 'text-emerald-600' : 'text-slate-400'}`} />
                <span>순환팬(교반기) 운영 기준</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded border ${
                    fanOn
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-slate-100 border-slate-200 text-slate-600'
                  }`}
                >
                  {fanMode}
                </span>
                {pinned && (
                  <button
                    type="button"
                    aria-label="도움말 닫기"
                    onClick={() => {
                      setPinned(false);
                      setHovered(false);
                    }}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1.5 text-[11px] leading-relaxed">
              <div>
                <span className="font-bold text-emerald-800">[작동 ON]</span>{' '}
                <span className="text-slate-600">
                  밀폐·보온 시간대 및 난방·제습 연동 시 온·습도 편차 완화, 고습(≥82%)·결로 우려 시 공기 정체 완화, 광합성·CO₂ 시비 시간대 엽면 경계층 저항 완화
                </span>
              </div>
              <div>
                <span className="font-bold text-rose-700">[정지 OFF]</span>{' '}
                <span className="text-slate-600">
                  환기창 대개방(≥35%)·강제 배기 시 기류 충돌 및 에너지 낭비 방지, 고온·건조(고VPD) 조건에서 과도한 증산(위조·팁번) 스트레스 방지
                </span>
              </div>
              <div>
                <span className="font-bold text-slate-800">[제어]</span>{' '}
                <span className="text-slate-600">
                  시간대·환경·설비 조건에 따른 자동 ON/OFF 및 천창·환기량 연동
                </span>
              </div>
            </div>

            <div className="pt-1.5 border-t border-slate-100 text-[11px] text-slate-700 bg-slate-50 rounded px-2 py-1.5 break-keep">
              <span className="font-semibold text-slate-900">현재 판정:</span> {fanReason}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
