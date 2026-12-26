import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { SortOrder } from '../catalogue/sort.mjs';
import { t } from './language';

const key = 'kitchen.sort';

/** The chosen order of items, shared by the pantry and the shopping list and remembered on this device. */
export function useSortOrder() {
  const [order, setOrder] = useState<SortOrder>(() => {
    try {
      return localStorage.getItem(key) === 'name' ? 'name' : 'recent';
    } catch {
      return 'recent';
    }
  });
  function choose(next: SortOrder) {
    setOrder(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Private browsing can refuse storage; the choice then lasts for this visit.
    }
  }
  return [order, choose] as const;
}

export function SortSelect({ value, onChange }: { value: SortOrder; onChange: (order: SortOrder) => void }) {
  return (
    <label className="workbench-select">
      <select aria-label={t('ترتیب قلم‌ها', 'Order of items')} value={value} onChange={event => onChange(event.target.value === 'name' ? 'name' : 'recent')}>
        <option value="recent">{t('جدیدترین', 'Newest')}</option>
        <option value="name">{t('الفبایی', 'A to Z')}</option>
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </label>
  );
}
