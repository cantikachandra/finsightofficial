import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Check,
} from 'lucide-react';
import { TimelineFilter } from '../types';
import {
  INDONESIAN_MONTHS,
  INDONESIAN_MONTHS_SHORT,
  createCustomTimeline,
  createMonthTimeline,
  createPresetTimeline,
  createYearTimeline,
  formatIndonesianDateShort,
  toLocalIsoDate,
} from '../utils/timeline';

interface TimelineCalendarPickerProps {
  value: TimelineFilter;
  onChange: (timeline: TimelineFilter) => void;
  disabled?: boolean;
  compact?: boolean;
  align?: 'left' | 'right';
}

const PRESETS: Array<{
  key: '7d' | '1m' | '3m' | '6m' | '1y' | 'all';
  label: string;
  sub: string;
}> = [
  { key: '7d', label: '7 Hari', sub: 'Mingguan' },
  { key: '1m', label: '1 Bulan', sub: '30 Hari' },
  { key: '3m', label: 'Triwulan', sub: '3 Bulan' },
  { key: '6m', label: '6 Bulan', sub: 'Semester' },
  { key: '1y', label: '1 Tahun', sub: '12 Bulan' },
  { key: 'all', label: 'Semua', sub: 'Keseluruhan' },
];

const WEEKDAY_HEADERS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

export const TimelineCalendarPicker: React.FC<TimelineCalendarPickerProps> = ({
  value,
  onChange,
  disabled = false,
  compact = false,
  align = 'right',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeModeTab, setActiveModeTab] = useState<'preset' | 'month' | 'calendar'>(
    value.mode === 'month' ? 'month' : value.mode === 'custom' ? 'calendar' : 'calendar'
  );

  const now = new Date();
  const initialDate = value.startDate ? new Date(value.startDate) : now;
  const [viewYear, setViewYear] = useState<number>(
    !isNaN(initialDate.getTime()) ? initialDate.getFullYear() : now.getFullYear()
  );
  const [viewMonth, setViewMonth] = useState<number>(
    !isNaN(initialDate.getTime()) ? initialDate.getMonth() + 1 : now.getMonth() + 1
  );
  const [monthPickerYear, setMonthPickerYear] = useState<number>(
    value.year || now.getFullYear()
  );

  const [draftStart, setDraftStart] = useState<string>(value.startDate || toLocalIsoDate(now));
  const [draftEnd, setDraftEnd] = useState<string>(value.endDate || toLocalIsoDate(now));
  const [selectingSecond, setSelectingSecond] = useState(false);

  useEffect(() => {
    if (value.startDate) setDraftStart(value.startDate);
    if (value.endDate) setDraftEnd(value.endDate);
    if (value.year) setMonthPickerYear(value.year);
  }, [value]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const calendarDays = useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth - 1, 1);
    const startWeekday = firstDayOfMonth.getDay(); // 0=Min .. 6=Sab
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < startWeekday; i++) {
      cells.push({ iso: null, day: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mStr = String(viewMonth).padStart(2, '0');
      const dStr = String(d).padStart(2, '0');
      cells.push({ iso: `${viewYear}-${mStr}-${dStr}`, day: d });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const yearChoices = useMemo(() => {
    const currentY = new Date().getFullYear();
    const years: number[] = [];
    for (let y = currentY - 6; y <= currentY + 2; y++) {
      years.push(y);
    }
    return years;
  }, []);

  const handleStepMonth = (delta: number) => {
    let nextM = viewMonth + delta;
    let nextY = viewYear;
    if (nextM < 1) {
      nextM = 12;
      nextY -= 1;
    } else if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    setViewMonth(nextM);
    setViewYear(nextY);
  };

  const handleCalendarDayClick = (iso: string) => {
    if (!selectingSecond) {
      setDraftStart(iso);
      setDraftEnd(iso);
      setSelectingSecond(true);
    } else {
      if (iso < draftStart) {
        setDraftEnd(draftStart);
        setDraftStart(iso);
      } else {
        setDraftEnd(iso);
      }
      setSelectingSecond(false);
    }
  };

  const handleApplyCustomRange = () => {
    if (!draftStart || !draftEnd) return;
    onChange(createCustomTimeline(draftStart, draftEnd));
    setSelectingSecond(false);
    setIsOpen(false);
  };

  const rangeBadge =
    value.startDate && value.endDate
      ? `${formatIndonesianDateShort(value.startDate)} - ${formatIndonesianDateShort(value.endDate)}`
      : 'Semua data tercatat';

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`inline-flex items-center gap-2 rounded-xl border font-bold transition-all cursor-pointer disabled:opacity-60 ${
          compact ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
        } ${
          isOpen
            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-100 border-slate-300 dark:border-slate-700 hover:border-blue-500'
        }`}
      >
        <Calendar className={`w-3.5 h-3.5 shrink-0 ${isOpen ? 'text-white' : 'text-blue-600 dark:text-blue-400'}`} />
        <span className="truncate max-w-[200px] sm:max-w-none">{value.label}</span>
        {!compact && value.mode !== 'preset' && (
          <span
            className={`hidden md:inline text-[10px] font-mono font-normal ${
              isOpen ? 'text-blue-100' : 'text-slate-400'
            }`}
          >
            ({rangeBadge})
          </span>
        )}
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div
          className={`absolute z-50 mt-2 w-[320px] sm:w-[360px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {/* Mode Tabs */}
          <div className="p-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 grid grid-cols-3 gap-1 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setActiveModeTab('calendar')}
              className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                activeModeTab === 'calendar'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              }`}
            >
              Kalender Tanggal
            </button>
            <button
              type="button"
              onClick={() => setActiveModeTab('month')}
              className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                activeModeTab === 'month'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              }`}
            >
              Bulan &amp; Tahun
            </button>
            <button
              type="button"
              onClick={() => setActiveModeTab('preset')}
              className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                activeModeTab === 'preset'
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
              }`}
            >
              Preset Cepat
            </button>
          </div>

          {/* TAB 1: PRESET CEPAT */}
          {activeModeTab === 'preset' && (
            <div className="p-3 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 px-1">
                <Clock className="w-3.5 h-3.5 text-blue-600" />
                Pilih Rentang Waktu Instan
              </div>
              <div className="grid grid-cols-2 gap-2">
                {PRESETS.map((p) => {
                  const isActive = value.mode === 'preset' && value.preset === p.key;
                  return (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => {
                        onChange(createPresetTimeline(p.key));
                        setIsOpen(false);
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                        isActive
                          ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-600 text-blue-800 dark:text-blue-200'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-blue-400 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-bold">{p.label}</div>
                        <div className="text-[10px] text-slate-400">{p.sub}</div>
                      </div>
                      {isActive && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: BULAN & TAHUN */}
          {activeModeTab === 'month' && (
            <div className="p-3 space-y-3">
              <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setMonthPickerYear((y) => y - 1)}
                  className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-black font-mono text-slate-900 dark:text-white">
                    {monthPickerYear}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(createYearTimeline(monthPickerYear));
                      setIsOpen(false);
                    }}
                    className="px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 text-[10px] font-bold hover:bg-blue-200 cursor-pointer"
                  >
                    1 Tahun Penuh
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setMonthPickerYear((y) => y + 1)}
                  className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {INDONESIAN_MONTHS_SHORT.map((mName, idx) => {
                  const mNum = idx + 1;
                  const isActive =
                    value.mode === 'month' && value.year === monthPickerYear && value.month === mNum;
                  return (
                    <button
                      key={mName}
                      type="button"
                      onClick={() => {
                        onChange(createMonthTimeline(monthPickerYear, mNum));
                        setIsOpen(false);
                      }}
                      className={`py-2 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        isActive
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-blue-400 hover:bg-blue-50/50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {mName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: KALENDER RENTANG TANGGAL */}
          {activeModeTab === 'calendar' && (
            <div className="p-3 space-y-3">
              {/* Calendar Month/Year Header */}
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={() => handleStepMonth(-1)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex items-center gap-1.5">
                  <select
                    value={viewMonth}
                    onChange={(e) => setViewMonth(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                  >
                    {INDONESIAN_MONTHS.map((m, idx) => (
                      <option key={m} value={idx + 1}>
                        {m}
                      </option>
                    ))}
                  </select>

                  <select
                    value={viewYear}
                    onChange={(e) => setViewYear(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold font-mono text-slate-800 dark:text-slate-100 cursor-pointer"
                  >
                    {yearChoices.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => handleStepMonth(1)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Weekday Headers */}
              <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-400">
                {WEEKDAY_HEADERS.map((d) => (
                  <div key={d} className="py-1">
                    {d}
                  </div>
                ))}
              </div>

              {/* Calendar Date Grid */}
              <div className="grid grid-cols-7 gap-1 text-center text-xs">
                {calendarDays.map((cell, idx) => {
                  if (!cell.iso || !cell.day) {
                    return <div key={`empty-${idx}`} className="h-8" />;
                  }
                  const isStart = cell.iso === draftStart;
                  const isEnd = cell.iso === draftEnd;
                  const isEdge = isStart || isEnd;
                  const isInRange =
                    draftStart && draftEnd && cell.iso >= draftStart && cell.iso <= draftEnd;
                  const isToday = cell.iso === toLocalIsoDate(now);

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => handleCalendarDayClick(cell.iso!)}
                      className={`h-8 rounded-lg font-mono text-xs transition-all cursor-pointer flex items-center justify-center ${
                        isEdge
                          ? 'bg-blue-600 text-white font-bold shadow-xs'
                          : isInRange
                          ? 'bg-blue-100 dark:bg-blue-900/50 text-blue-900 dark:text-blue-200 font-semibold'
                          : isToday
                          ? 'border border-blue-400 text-blue-700 dark:text-blue-300 font-bold hover:bg-slate-100 dark:hover:bg-slate-800'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>

              {/* Direct Start / End Date Inputs */}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-700 text-[11px]">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                    Dari Tanggal
                  </label>
                  <input
                    type="date"
                    value={draftStart}
                    onChange={(e) => {
                      setDraftStart(e.target.value);
                      setSelectingSecond(false);
                    }}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                    Sampai Tanggal
                  </label>
                  <input
                    type="date"
                    value={draftEnd}
                    onChange={(e) => {
                      setDraftEnd(e.target.value);
                      setSelectingSecond(false);
                    }}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-slate-400">
                  {selectingSecond
                    ? 'Klik tanggal akhir di kalender'
                    : 'Klik tanggal mulai & akhir'}
                </span>
                <button
                  type="button"
                  onClick={handleApplyCustomRange}
                  className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  Terapkan Timeline
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
