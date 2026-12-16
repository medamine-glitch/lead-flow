import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Select } from '@/components/ui/input';
import { todayKey } from '@/lib/format';
import { useI18n, type TKey } from '@/lib/i18n';

export type Preset = '7d' | '30d' | 'month' | 'lastMonth' | '90d' | 'year' | 'all';
const PRESETS: { id: Preset; label: TKey }[] = [
  { id: '7d', label: 'range.7d' },
  { id: '30d', label: 'range.30d' },
  { id: 'month', label: 'range.month' },
  { id: 'lastMonth', label: 'range.lastMonth' },
  { id: '90d', label: 'range.90d' },
  { id: 'year', label: 'range.year' },
  { id: 'all', label: 'range.all' },
];

function shift(day: string, n: number): string {
  return new Date(Date.parse(day + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
}

export function presetRange(p: Preset): { from: string; to: string } {
  const today = todayKey();
  switch (p) {
    case '7d':
      return { from: shift(today, -6), to: today };
    case '90d':
      return { from: shift(today, -89), to: today };
    case 'year':
      return { from: today.slice(0, 4) + '-01-01', to: today };
    case 'all':
      return { from: '2000-01-01', to: today };
    case 'month':
      return { from: today.slice(0, 8) + '01', to: today };
    case 'lastMonth': {
      const first = today.slice(0, 8) + '01';
      const end = shift(first, -1);
      return { from: end.slice(0, 8) + '01', to: end };
    }
    default:
      return { from: shift(today, -29), to: today };
  }
}

export function useRange() {
  const [params, setParams] = useSearchParams();
  const preset = (params.get('r') as Preset) || '30d';
  const range = useMemo(() => presetRange(preset), [preset]);
  const setPreset = (p: Preset) => {
    const n = new URLSearchParams(params);
    n.set('r', p);
    setParams(n, { replace: true });
  };
  return { preset, range, setPreset };
}

export function RangePicker({ preset, onChange }: { preset: Preset; onChange: (p: Preset) => void }) {
  const { t } = useI18n();
  return (
    <Select value={preset} onChange={(e) => onChange(e.target.value as Preset)} className="w-44" aria-label="Date range">
      {PRESETS.map((p) => (
        <option key={p.id} value={p.id}>
          {t(p.label)}
        </option>
      ))}
    </Select>
  );
}
