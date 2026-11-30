import React, { useState } from 'react';
import { X, Copy, Check, Download } from 'lucide-react';
import { PYTHON_ENGINE_CODE } from '../engine/pythonReferenceCode';

interface PythonCodeModalProps {
  open: boolean;
  onClose: () => void;
}

export const PythonCodeModal: React.FC<PythonCodeModalProps> = ({ open, onClose }) => {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(PYTHON_ENGINE_CODE);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([PYTHON_ENGINE_CODE], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'enthalpy_ventilation_engine.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Python 시뮬레이션 엔진 코드"
    >
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              enthalpy_ventilation_engine.py (보고서 변수 매핑 및 주석 포함)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              첨부된 기존 Python 코어 엔진과 엔탈피 보고서 Layer 1~3 변수를 통합한 실행 가능 코드
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '복사됨' : '코드 복사'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              .py 다운로드
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
              aria-label="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto bg-slate-950 p-4">
          <pre className="font-mono text-xs text-slate-100 leading-relaxed whitespace-pre">
            <code>{PYTHON_ENGINE_CODE}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
