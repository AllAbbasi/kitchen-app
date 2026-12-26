import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { label, t } from './language';
import type { AddToList } from './types';

/** One line: type a product, press Enter, keep typing the next one. With `group`, everything goes there. */
export function ShoppingAdd({ addToList, categories, group: fixed }: { addToList: AddToList; categories: string[]; group?: string }) {
  const [added, setAdded] = useState<string[]>([]);
  const [text, setText] = useState('');
  // Names still to add. The first one needs a category.
  const [unknown, setUnknown] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  async function add(names: string[], group?: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    const queue = [...names];
    try {
      while (queue.length) {
        const result = await addToList(queue[0], group ?? fixed);
        if (result === 'category') break;
        if (result === 'failed') {
          setText(queue.join('، '));
          queue.length = 0;
          break;
        }
        const name = queue.shift()!;
        setAdded(previous => [...previous, name]);
        group = undefined;
      }
    } finally {
      saving.current = false;
      setBusy(false);
      setUnknown(queue);
      input.current?.focus();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const names = text.split(/[،,\n]/u).map(name => name.trim()).filter(Boolean);
    if (!names.length || saving.current) return;
    setText('');
    void add(names);
  }

  return (
    <div className="shopping-add">
      <form onSubmit={submit}>
        <input ref={input} autoFocus={Boolean(fixed)} value={text} onChange={event => setText(event.target.value)} maxLength={400} dir="auto" enterKeyHint="done"
          aria-label={t('نام کالا', 'Item name')} placeholder={fixed ? t('نام کالا', 'Item name') : t('نام کالا، مثلاً شیر، نان', 'Item name, e.g. milk, bread')} />
        <button type="submit" className="button button--primary" disabled={busy || !text.trim()}><Plus size={19} aria-hidden="true" />{t('افزودن', 'Add')}</button>
      </form>
      {fixed && added.length > 0 && <p className="shopping-add-done" role="status">{t('اضافه شد: ', 'Added: ')}<bdi>{added.join(t('، ', ', '))}</bdi></p>}
      {unknown.length > 0 && (
        <div className="shopping-add-category" role="group" aria-label={t('دستهٔ قلم جدید', 'Category for the new item')}>
          <p>{t(`«${unknown[0]}» جزو کدام دسته است؟`, `Which category is “${unknown[0]}”?`)}</p>
          {categories.map(title => (
            <button type="button" key={title} disabled={busy} onClick={() => void add(unknown, title)}>{label(title)}</button>
          ))}
        </div>
      )}
    </div>
  );
}
