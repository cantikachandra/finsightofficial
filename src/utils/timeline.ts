import { TimelineFilter, Transaction } from '../types';

export const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const INDONESIAN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatIndonesianDateShort(isoDate?: string): string {
  if (!isoDate) return '-';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return isoDate;
  const [y, m, d] = parts;
  return `${d} ${INDONESIAN_MONTHS_SHORT[m - 1] || ''} ${y}`;
}

export function createPresetTimeline(
  preset: '7d' | '1m' | '3m' | '6m' | '1y' | 'all'
): TimelineFilter {
  const today = new Date();
  const endDate = toLocalIsoDate(today);

  if (preset === 'all') {
    return {
      mode: 'preset',
      preset: 'all',
      label: 'Semua Waktu',
    };
  }

  const daysMap: Record<Exclude<typeof preset, 'all'>, { days: number; label: string }> = {
    '7d': { days: 7, label: '7 Hari Terakhir' },
    '1m': { days: 30, label: '1 Bulan Terakhir (30 Hari)' },
    '3m': { days: 90, label: 'Triwulan (3 Bulan)' },
    '6m': { days: 180, label: 'Setengah Tahun (6 Bulan)' },
    '1y': { days: 365, label: '1 Tahun (12 Bulan)' },
  };

  const info = daysMap[preset];
  const start = new Date(today);
  start.setDate(start.getDate() - info.days);

  return {
    mode: 'preset',
    preset,
    startDate: toLocalIsoDate(start),
    endDate,
    label: info.label,
  };
}

export function createMonthTimeline(year: number, month1To12: number): TimelineFilter {
  const start = new Date(year, month1To12 - 1, 1);
  const end = new Date(year, month1To12, 0);
  const monthName = INDONESIAN_MONTHS[month1To12 - 1] || `Bulan ${month1To12}`;

  return {
    mode: 'month',
    year,
    month: month1To12,
    startDate: toLocalIsoDate(start),
    endDate: toLocalIsoDate(end),
    label: `${monthName} ${year}`,
  };
}

export function createYearTimeline(year: number): TimelineFilter {
  return {
    mode: 'custom',
    year,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    label: `Tahun ${year}`,
  };
}

export function createCustomTimeline(startDate: string, endDate: string): TimelineFilter {
  const normalizedStart = startDate <= endDate ? startDate : endDate;
  const normalizedEnd = startDate <= endDate ? endDate : startDate;

  const label =
    normalizedStart === normalizedEnd
      ? formatIndonesianDateShort(normalizedStart)
      : `${formatIndonesianDateShort(normalizedStart)} - ${formatIndonesianDateShort(normalizedEnd)}`;

  return {
    mode: 'custom',
    startDate: normalizedStart,
    endDate: normalizedEnd,
    label,
  };
}

export function extractTxIsoDate(tx: Pick<Transaction, 'date' | 'createdAt'>): string {
  const raw = (tx.date || tx.createdAt || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return toLocalIsoDate(parsed);
  }
  return '';
}

export function filterTransactionsByTimeline(
  transactions: Transaction[],
  timeline: TimelineFilter
): Transaction[] {
  if (timeline.mode === 'preset' && timeline.preset === 'all') {
    return transactions;
  }

  const start = timeline.startDate;
  const end = timeline.endDate;
  if (!start && !end) return transactions;

  return transactions.filter((t) => {
    const txDate = extractTxIsoDate(t);
    if (!txDate) return false;
    if (start && txDate < start) return false;
    if (end && txDate > end) return false;
    return true;
  });
}

export function getTimelinePeriodDays(timeline: TimelineFilter): number {
  if (timeline.startDate && timeline.endDate) {
    const s = new Date(timeline.startDate).getTime();
    const e = new Date(timeline.endDate).getTime();
    if (!isNaN(s) && !isNaN(e)) {
      return Math.max(1, Math.round(Math.abs(e - s) / (1000 * 60 * 60 * 24)) + 1);
    }
  }
  switch (timeline.preset) {
    case '7d':
      return 7;
    case '3m':
      return 90;
    case '6m':
      return 180;
    case '1y':
      return 365;
    case 'all':
      return 365;
    case '1m':
    default:
      return 30;
  }
}

export function buildSummaryQueryFromTimeline(userId: string, timeline: TimelineFilter): string {
  const params = new URLSearchParams();
  params.set('userId', userId);
  if (timeline.mode === 'preset' && timeline.preset) {
    params.set('period', timeline.preset);
  } else {
    params.set('period', 'custom');
  }
  if (timeline.startDate) params.set('startDate', timeline.startDate);
  if (timeline.endDate) params.set('endDate', timeline.endDate);
  if (timeline.label) params.set('label', timeline.label);
  return `/api/reports/summary?${params.toString()}`;
}
