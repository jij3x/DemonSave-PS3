import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Catalog, Character, Edit } from '../backend/generated';

export type EditorProps = {
  data: Catalog;
  model: Character;
  original: Character;
  edit: (action: Edit | Edit[]) => Promise<boolean>;
  draft: (changed: boolean, group?: number) => void;
};
type Tab = { id: string; label: string; dirty: boolean; panel: ReactNode };

export function Tabs({
  tabs,
  name,
  id,
  top = false,
  active,
  select,
}: {
  tabs: Tab[];
  name: string;
  id: string;
  top?: boolean;
  active: string;
  select: (s: string) => void;
}) {
  return (
    <div id={id} className={'tab-group' + (top ? ' top-level' : '')}>
      <div className="tabs" role="tablist" aria-label={name}>
        {tabs.map((tab, i) => (
          <button
            type="button"
            role="tab"
            key={tab.id}
            className={'tab' + (active === tab.id ? ' active' : '') + (tab.dirty ? ' dirty' : '')}
            data-tab={tab.id}
            id={id + '-tab-' + tab.id}
            aria-controls={id + '-panel-' + tab.id}
            aria-selected={active === tab.id}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => select(tab.id)}
            onKeyDown={(e) => {
              const next = (i + 1) % tabs.length,
                prev = (i + tabs.length - 1) % tabs.length;
              const n: number | undefined = (
                {
                  ArrowDown: next,
                  ArrowRight: next,
                  ArrowUp: prev,
                  ArrowLeft: prev,
                  Home: 0,
                  End: tabs.length - 1,
                } as Record<string, number>
              )[e.key];
              if (n !== undefined) {
                e.preventDefault();
                select(tabs[n]!.id);
                (e.currentTarget.parentElement!.children[n] as HTMLElement).focus();
              }
            }}
          >
            {tab.label}
            <span className="dirty-dot" />
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          className="tab-content"
          role="tabpanel"
          data-tab={tab.id}
          hidden={tab.id !== active}
          id={id + '-panel-' + tab.id}
          aria-labelledby={id + '-tab-' + tab.id}
        >
          {tab.id === active && tab.panel}
        </div>
      ))}
    </div>
  );
}

type InputProps = {
  value: number | string;
  baseline?: number | string;
  change: (v: string) => Promise<boolean>;
  draft: (changed: boolean) => void;
  preview?: (v?: string) => void;
  label: string;
  id?: string;
  className?: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  clampOnInput?: boolean;
};

// Keep partial numbers local until commit. An older reply must not clear a newer draft.
export function Input({
  label,
  value,
  baseline,
  change,
  draft,
  preview,
  clampOnInput,
  className = '',
  ...props
}: InputProps) {
  const [text, setText] = useState<string>();
  const serial = useRef(0);
  const pending = useRef(0);
  const numeric = typeof value === 'number';
  const differs = (s: string, initial: string | number) =>
    numeric ? Number(s) !== initial : s !== initial;
  const dirty = baseline !== undefined && differs(text ?? String(value), baseline);
  function clamp(s: string) {
    return String(Math.max(props.min ?? -Infinity, Math.min(props.max ?? Infinity, Number(s))));
  }
  function update(s?: string) {
    serial.current++;
    setText(s);
    preview?.(s);
    draft(s !== undefined && !(numeric && s === '') && differs(s, value));
  }
  return (
    <input
      {...props}
      aria-label={label}
      className={className + (dirty ? ' dirty' : '')}
      type={numeric ? 'number' : 'text'}
      value={text ?? value}
      onChange={(e) =>
        update(clampOnInput && e.target.value !== '' ? clamp(e.target.value) : e.target.value)
      }
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') update();
      }}
      onBlur={async () => {
        if (text === undefined) return;
        draft(false);
        const rev = serial.current;
        // An empty or incomplete number is a cancelled draft, never implicit zero.
        if (!numeric || text !== '') {
          const next = numeric ? clamp(text) : text;
          // The rendered value can predate a queued edit to this same input.
          if (pending.current || differs(next, value)) {
            pending.current++;
            try {
              await change(next);
            } finally {
              pending.current--;
            }
          }
        }
        if (rev === serial.current) {
          setText(undefined);
          preview?.();
        }
      }}
    />
  );
}

const paths = {
  open: ['M3 7v10a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H12L10 6H4a1 1 0 0 0-1 1z'],
  save: [
    'M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
    'M8 3v5h7V3',
    'M8 14h8v6H8z',
  ],
  download: ['M12 3v12', 'M7 11l5 4 5-4', 'M5 19h14'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  plus: ['M12 5v14', 'M5 12h14'],
  trash: [
    'M4 7h16',
    'M10 11v6',
    'M14 11v6',
    'M5 7l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13',
    'M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3',
  ],
  restore: ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v4h4'],
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <span className="icon">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {paths[name].map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    </span>
  );
}

export type Dialog = {
  title: string;
  text: string;
  confirm: string;
  files?: string[];
  action?: (files: string[]) => void;
  danger?: boolean;
};
export function Modal({ dialog, close }: { dialog: Dialog; close: () => void }) {
  const { title, text, confirm, action, danger } = dialog;
  const [included, setIncluded] = useState<string[]>([]);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    primary.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <div
      className="modal-overlay"
      onClick={() => {
        if (!action) close();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
          if (e.key === 'Tab') {
            e.preventDefault();
            const controls = Array.from(
              e.currentTarget.querySelectorAll<HTMLElement>('button,input'),
            );
            const i = controls.indexOf(e.target as HTMLElement);
            controls[(i + (e.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus();
          }
        }}
      >
        <div className="modal-title" id="modal-title">
          {title}
        </div>
        <div className="modal-message">{text}</div>
        {!!dialog.files?.length && (
          <fieldset className="export-files">
            <legend>Optional files</legend>
            {dialog.files.map((name) => (
              <label key={name}>
                <input
                  type="checkbox"
                  checked={included.includes(name)}
                  onChange={(e) =>
                    setIncluded(
                      e.target.checked ? [...included, name] : included.filter((n) => n !== name),
                    )
                  }
                />
                <bdi>{name}</bdi>
              </label>
            ))}
          </fieldset>
        )}
        <div className="modal-actions">
          {action && (
            <button className="modal-btn-secondary" onClick={close}>
              Cancel
            </button>
          )}
          <button
            ref={primary}
            className={'modal-btn-primary' + (danger ? ' modal-btn-danger' : '')}
            onClick={() => {
              close();
              action?.(included);
            }}
          >
            {confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

// Keep the tooltip outside #app, whose backdrop filter creates a containing block.
export function useTooltips() {
  useEffect(() => {
    const tip = document.createElement('div');
    tip.id = 'custom-tooltip';
    tip.className = 'custom-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.style.position = 'fixed';
    let timer: number;
    let linked: HTMLElement | undefined;
    function hide() {
      clearTimeout(timer);
      linked?.removeAttribute('aria-describedby');
      linked = undefined;
      tip.remove();
    }
    function enter(e: MouseEvent) {
      const target = (e.target as Element).closest<HTMLElement>('[data-tooltip]');
      if (!target) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        hide();
        if (
          !target.isConnected ||
          !target.dataset.tooltip ||
          (target.dataset.tooltipIfTruncated && target.scrollWidth <= target.clientWidth)
        )
          return;
        linked = target;
        target.setAttribute('aria-describedby', tip.id);
        tip.textContent = target.dataset.tooltip;
        tip.style.left = tip.style.top = '0px';
        document.body.appendChild(tip);
        const box = (document.getElementById('app') ?? document.body).getBoundingClientRect();
        let rect = target.getBoundingClientRect();
        if (!rect.width)
          rect = target.querySelector('input,select,button')?.getBoundingClientRect() ?? rect;
        const { width, height } = tip.getBoundingClientRect();
        const below = box.bottom - rect.bottom;
        const y =
          below >= height + 8 || below >= rect.top - box.top
            ? rect.bottom + 8
            : rect.top - height - 8;
        tip.style.top =
          Math.round(Math.max(box.top + 12, Math.min(box.bottom - 12 - height, y))) + 'px';
        tip.style.left =
          Math.round(
            Math.max(
              box.left + 12,
              Math.min(box.right - 12 - width, rect.left + (rect.width - width) / 2),
            ),
          ) + 'px';
      }, 400);
    }
    function leave(e: MouseEvent) {
      const target = (e.target as Element).closest('[data-tooltip]');
      if (!target || (e.relatedTarget instanceof Node && target.contains(e.relatedTarget))) return;
      clearTimeout(timer);
      timer = window.setTimeout(hide, 100);
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') hide();
    }
    document.addEventListener('mouseover', enter);
    document.addEventListener('mouseout', leave);
    document.addEventListener('mousedown', hide);
    document.addEventListener('keydown', key);
    document.addEventListener('scroll', hide, true);
    return () => {
      hide();
      document.removeEventListener('mouseover', enter);
      document.removeEventListener('mouseout', leave);
      document.removeEventListener('mousedown', hide);
      document.removeEventListener('keydown', key);
      document.removeEventListener('scroll', hide, true);
    };
  }, []);
}
