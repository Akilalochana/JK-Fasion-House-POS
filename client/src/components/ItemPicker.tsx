import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Search, ScanBarcode } from 'lucide-react';
import { api, ApiError } from '../lib/api.ts';
import { formatMoney, formatQty } from '../lib/format.ts';
import { cx } from './ui.tsx';

export interface VariantRow {
  id: number;
  product_id: number;
  sku: string;
  barcode: string | null;
  size: string | null;
  color: string | null;
  cost_price: number;
  sell_price: number;
  reorder_level: number;
  stock_qty: number;
  active: number;
  name: string;
  name_si: string | null;
  brand: string | null;
  max_discount_pct: number | null;
  category: string | null;
  supplier: string | null;
}

export interface ItemPickerHandle {
  focus: () => void;
}

/**
 * One box for both barcode scanners and typing:
 *  - a scanner types the code and presses Enter -> exact barcode/SKU match is added at once
 *  - typing words shows a live list (name, Sinhala name, size, colour, SKU); arrows + Enter to pick
 */
export const ItemPicker = forwardRef<ItemPickerHandle, { onPick: (v: VariantRow) => void; onError?: (msg: string) => void; placeholder?: string; showCost?: boolean; includeInactive?: boolean; className?: string }>(
  function ItemPicker({ onPick, onError, placeholder, showCost, includeInactive, className }, ref) {
    const [q, setQ] = useState('');
    const [results, setResults] = useState<VariantRow[]>([]);
    const [open, setOpen] = useState(false);
    const [hi, setHi] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const seq = useRef(0);
    useImperativeHandle(ref, () => ({ focus: () => input.current?.focus() }));

    useEffect(() => {
      const term = q.trim();
      if (term.length < 2) {
        setResults([]);
        return;
      }
      const my = ++seq.current;
      const t = setTimeout(async () => {
        try {
          const rows = await api.get<VariantRow[]>('/variants/search', { q: term, all: includeInactive ? 1 : undefined });
          if (my === seq.current) {
            setResults(rows);
            setHi(0);
            setOpen(true);
          }
        } catch {
          /* ignore search errors while typing */
        }
      }, 180);
      return () => clearTimeout(t);
    }, [q, includeInactive]);

    const pick = (v: VariantRow) => {
      onPick(v);
      setQ('');
      setResults([]);
      setOpen(false);
      input.current?.focus();
    };

    const enter = async () => {
      const term = q.trim();
      if (!term) return;
      if (open && results[hi] && !/^\S+$/.test(term)) return pick(results[hi]);
      // looks like a code: try exact match first (scanner)
      try {
        const v = await api.get<VariantRow>('/variants/lookup', { code: term });
        return pick(v);
      } catch (e) {
        if (open && results[hi]) return pick(results[hi]);
        if (results.length === 1) return pick(results[0]!);
        onError?.(e instanceof ApiError && e.status === 404 ? `No item with code "${term}"` : String((e as Error).message));
        setQ('');
      }
    };

    return (
      <div className={cx('relative', className)}>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => results.length && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                enter();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setHi((h) => Math.min(h + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setHi((h) => Math.max(h - 1, 0));
              } else if (e.key === 'Escape') {
                setOpen(false);
                setQ('');
              }
            }}
            placeholder={placeholder ?? 'Scan barcode or type item name, size, colour…'}
            className="w-full rounded-xl border-2 border-slate-300 bg-white py-3 pl-10 pr-10 text-base outline-none focus:border-indigo-500"
            autoComplete="off"
          />
          <ScanBarcode className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-300" />
        </div>
        {open && results.length > 0 && (
          <div className="absolute z-40 mt-1 max-h-96 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
            {results.map((v, i) => (
              <button
                key={v.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(v)}
                onMouseEnter={() => setHi(i)}
                className={cx('flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm', i === hi ? 'bg-indigo-50' : 'hover:bg-slate-50')}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {v.name}
                    {(v.size || v.color) && <span className="ml-2 text-slate-500">{[v.size, v.color].filter(Boolean).join(' / ')}</span>}
                    {!v.active && <span className="ml-2 text-xs text-rose-600">(inactive)</span>}
                  </div>
                  <div className="text-xs text-slate-500">
                    {v.sku}
                    {v.barcode && v.barcode !== v.sku ? ` · ${v.barcode}` : ''} {v.name_si ? ` · ${v.name_si}` : ''}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-semibold tabular-nums">{formatMoney(showCost ? v.cost_price : v.sell_price)}</div>
                  <div className={cx('text-xs tabular-nums', v.stock_qty <= 0 ? 'text-rose-600' : 'text-slate-500')}>Stock {formatQty(v.stock_qty)}</div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  },
);
