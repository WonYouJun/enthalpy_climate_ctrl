import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Wind, X } from 'lucide-react';
import { CladdingTypeId } from '../engine/enthalpyEngine';

interface CladdingStandardRow {
  id: CladdingTypeId;
  name: string;
  leewardSpec: string;
  cautionSpec: string;
  interlockSpec: string;
  rationale: string;
}

const CLADDING_STANDARD_ROWS: CladdingStandardRow[] = [
  {
    id: 'venlo_glass',
    name: '고투과 투명유리 (Venlo 표준)',
    leewardSpec: '2.0 m/s 초과 (뒷바람 전환 5.0 m/s)',
    cautionSpec: '8.0~10.0 m/s (개도율 20% 이하 제한)',
    interlockSpec: '12.0 m/s 이상 (허리케인·고강도 설계 시 최대 14.0 m/s 조정 가능)',
    rationale: 'Venlo 골조 + 저철분 유리의 구조 강도 반영',
  },
  {
    id: 'po_pe_film',
    name: '연동 비닐온실 (PO/PE 필름)',
    leewardSpec: '1.5 m/s 초과 (뒷바람 전환 4.0 m/s)',
    cautionSpec: '6.0~8.0 m/s (개도율 15% 이하 제한)',
    interlockSpec: '9.0 m/s 이상 (8.0~10.0 m/s 범위 조정 가능)',
    rationale: '필름 펄럭임 및 파이프 구조 풍압 한계 반영',
  },
  {
    id: 'pc_lightweight',
    name: '폴리카보네이트 / 경량 온실',
    leewardSpec: '1.5 m/s 초과 (뒷바람 전환 4.5 m/s)',
    cautionSpec: '7.0~8.5 m/s (개도율 15~20% 제한)',
    interlockSpec: '10.0 m/s 이상 (9.0~11.0 m/s 범위 조정 가능)',
    rationale: '경량 피복재 랙·피니언 보호 기준 반영',
  },
];

interface CladdingWindHelpButtonProps {
  selectedCladdingId: CladdingTypeId;
}

export const CladdingWindHelpButton: React.FC<CladdingWindHelpButtonProps> = ({
  selectedCladdingId,
}) => {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 8,
    width: 720,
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
    }, 140);
  }, [clearCloseTimer]);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const popWidth = Math.min(760, vw - margin * 2);
    const popHeight = popoverRef.current?.offsetHeight ?? 270;

    let left = rect.left - 24;
    if (left + popWidth > vw - margin) {
      left = Math.max(margin, vw - popWidth - margin);
    }
    if (left < margin) {
      left = margin;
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
  }, [isOpen, updatePosition, selectedCladdingId]);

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
        aria-label="온실 피복재별 풍속 제어 기준 표 보기"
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
            aria-label="피복재별 풍속 제어 표준 기준 표"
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
                <Wind className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                <span>온실 피복재별 풍속 제어 표준 기준 (Priva · Hoogendoorn 기준)</span>
              </div>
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

            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left border-collapse text-[11px] leading-snug">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-1.5 px-2 font-semibold whitespace-nowrap">피복재 구분</th>
                    <th className="py-1.5 px-2 font-semibold whitespace-nowrap">맞바람 제한·전환 (L)</th>
                    <th className="py-1.5 px-2 font-semibold whitespace-nowrap">강풍 1단계 주의 (W1)</th>
                    <th className="py-1.5 px-2 font-semibold whitespace-nowrap">강풍 인터락 (W · 전폐 0%)</th>
                    <th className="py-1.5 px-2 font-semibold whitespace-nowrap">적용 근거</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {CLADDING_STANDARD_ROWS.map((row) => {
                    const isSelected = row.id === selectedCladdingId;
                    return (
                      <tr
                        key={row.id}
                        className={
                          isSelected
                            ? 'bg-blue-50/75 text-slate-900'
                            : 'bg-white text-slate-700 hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-2 px-2 font-semibold align-top whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span>{row.name}</span>
                            {isSelected && (
                              <span className="text-[10px] font-bold text-blue-700">
                                (선택)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-2 align-top break-keep">{row.leewardSpec}</td>
                        <td className="py-2 px-2 align-top break-keep">{row.cautionSpec}</td>
                        <td className="py-2 px-2 align-top break-keep">{row.interlockSpec}</td>
                        <td className="py-2 px-2 align-top text-slate-600 break-keep">{row.rationale}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="text-[10.5px] text-slate-500">
              피복재 선택 시 표준 임계값이 자동 세팅되며, ‘고급 물리·보정 파라미터’에서 현장 조건에 맞게 수기 조정할 수 있습니다.
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
