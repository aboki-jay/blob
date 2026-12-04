import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import dashboard from '@/assets/icons/layout-dashboard.svg?raw';
import divider from '@/assets/icons/history-menu-divider.svg?raw';
import resolved from '@/assets/icons/refresh-ccw-dot.svg?raw';
import windowIcon from '@/assets/icons/app-window.svg?raw';
import { Icon, icons } from './ui';

const choices = [
  { value: 'all', label: 'All', icon: dashboard },
  { value: 'resolved', label: 'Resolved', icon: resolved },
  { value: 'website', label: 'Website', icon: windowIcon },
] as const;

export type HistoryTab = typeof choices[number]['value'];

export function HistoryFilter({ value, onChange }: { value: HistoryTab; onChange: (value: HistoryTab) => void }) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const selected = choices.find(choice => choice.value === value)!;

  useEffect(() => {
    if (!open) return;
    const filter = container.current!;
    filter.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!event.composedPath().includes(filter)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
    const index = items.indexOf(event.target as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      case 'ArrowDown': next = (index + 1) % items.length; break;
      case 'ArrowUp': next = (index + items.length - 1) % items.length; break;
      default: return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  function option(choice: typeof choices[number]) {
    return <button type="button" key={choice.value} role="menuitemradio" aria-checked={value === choice.value}
      tabIndex={-1} onClick={() => { onChange(choice.value); close(); }}>
      <Icon svg={choice.icon} />{choice.label}
    </button>;
  }

  return <div ref={container} className="history-filter"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
    <button type="button" className="filter-button" ref={trigger} aria-haspopup="menu" aria-expanded={open}
      aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); }
      }}>
      <Icon svg={icons.filter} />{value === 'all' ? 'Filter' : selected.label}
    </button>
    {open && <div id={menuId} role="menu" aria-label="History filter" className="history-filter-menu" onKeyDown={moveFocus}>
      <div className="history-filter-group" role="none">
        <span className="history-filter-label" aria-hidden="true">Filter</span>
        {option(choices[0])}
      </div>
      <Icon svg={divider} className="history-filter-divider" />
      <div className="history-filter-group" role="none">
        {choices.slice(1).map(option)}
      </div>
    </div>}
  </div>;
}
