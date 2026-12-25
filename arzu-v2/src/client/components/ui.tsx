import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { NumberError, parseCount, parseScaled, scaledToInput } from '../../shared/numbers';
import { STATUS_LABEL, type ReportStatus } from '../../shared/types';
import { Icon, type IconName } from './Icon';

export function StatusBadge({ status }: { status: ReportStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>;
}

export function Banner({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`banner banner-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <div className="banner-text">{children}</div>
      {action && <div className="banner-action">{action}</div>}
    </div>
  );
}

/** An empty section: what will be here and, when the person can, the first step as a button. */
export function Empty({ title, children, icon, action }: { title: string; children?: ReactNode; icon?: IconName; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <span className="empty-icon"><Icon name={icon} /></span>}
      <p className="empty-title">{title}</p>
      {children && <div className="empty-text">{children}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

/** Grey outline of what is loading, in place of "Загружаем…": the page keeps its shape. */
export function Skeleton({ kind }: { kind: 'overview' | 'list' | 'form' }) {
  const card = (key: number) => (
    <div className="sk-card" key={key}><span className="sk-line sk-40" /><span className="sk-line sk-big" /><span className="sk-line sk-60" /></div>
  );
  return (
    <div className={`skeleton skeleton-${kind}`} role="status" aria-live="polite">
      <span className="sr-only">Загружаем…</span>
      {kind === 'overview' && (
        <>
          <div className="sk-row">{[0, 1, 2].map(card)}</div>
          <div className="sk-charts">{[0, 1, 2, 3].map(i => <div className="sk-card sk-chart" key={i}><span className="sk-line sk-60" /><span className="sk-block" /></div>)}</div>
        </>
      )}
      {kind === 'list' && [0, 1, 2, 3].map(i => (
        <div className="sk-item" key={i}><span className="sk-dot" /><span className="sk-line sk-60" /><span className="sk-line sk-30" /></div>
      ))}
      {kind === 'form' && (
        <>
          <div className="sk-card"><span className="sk-line sk-40" /><span className="sk-input" /><span className="sk-input" /></div>
          <div className="sk-card"><span className="sk-line sk-40" /><span className="sk-input" /></div>
        </>
      )}
    </div>
  );
}

export function Field({ label, hint, error, children, htmlFor, hideLabel }: {
  label: string; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string; hideLabel?: boolean;
}) {
  const message = error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null;
  if (!htmlFor) {
    // No explicit id: wrap the control so the label is still associated with it.
    return (
      <label className={`field${error ? ' field-invalid' : ''}`}>
        <span className="field-label">{label}</span>
        {children}
        {message}
      </label>
    );
  }
  return (
    <div className={`field${error ? ' field-invalid' : ''}`}>
      <label className={hideLabel ? 'sr-only' : 'field-label'} htmlFor={htmlFor}>{label}</label>
      {children}
      {message}
    </div>
  );
}

/**
 * Text input for exact decimals. Keeps what the person typed ("45," while typing)
 * and reports a value only when it parses. Empty = unknown (null), not zero.
 */
export function NumberInput({ value, onChange, scale = 0, label, hint, suffix, disabled, placeholder, stepper, step = 1, zero, hideLabel }: {
  value: number | null; onChange: (v: number | null) => void; scale?: number; label: string; hint?: ReactNode;
  suffix?: string; disabled?: boolean; placeholder?: string;
  /** Big − and + buttons around the field (counting on a phone). */
  stepper?: boolean;
  /** How much one tap changes, in the stored units (grams for kilograms with scale 3). */
  step?: number;
  /** − stops at an explicit 0 (no defects) instead of an empty field (not filled in). */
  zero?: boolean;
  /** The name of the field is already written next to it: keep it for screen readers only. */
  hideLabel?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(scaledToInput(value, scale));
  const [error, setError] = useState<string | null>(null);
  const parse = (t: string) => (scale === 0 ? parseCount(t, label) : parseScaled(t, scale, label));
  useEffect(() => {
    // Follow external changes without clobbering what is being typed.
    let current: number | null = null;
    try { current = parse(text); } catch { current = NaN as unknown as number; }
    if (current !== value) setText(scaledToInput(value, scale));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const nudge = (by: number) => {
    const sum = (value ?? 0) + by;
    const next = sum > 0 ? sum : zero ? 0 : null;
    setError(null); setText(scaledToInput(next, scale)); onChange(next);
  };
  return (
    <Field label={label} hint={hint} error={error} htmlFor={id} hideLabel={hideLabel}>
      <div className={stepper ? 'stepper' : undefined}>
      {stepper && (
        <button type="button" className="stepper-btn" disabled={disabled || (zero ? value === 0 : !value)} aria-label={`Меньше: ${label}`} onClick={() => nudge(-step)}>−</button>
      )}
      <div className="input-suffix">
        <input
          id={id} inputMode={scale ? 'decimal' : 'numeric'} autoComplete="off" value={text} disabled={disabled}
          placeholder={placeholder}
          onChange={e => {
            setText(e.target.value);
            try {
              const v = parse(e.target.value);
              setError(null);
              onChange(v);
            } catch (err) {
              setError(err instanceof NumberError ? err.message : 'Неверное число.');
            }
          }}
        />
        {suffix && <span className="suffix">{suffix}</span>}
      </div>
      {stepper && (
        <button type="button" className="stepper-btn" disabled={disabled} aria-label={`Больше: ${label}`} onClick={() => nudge(step)}>+</button>
      )}
      </div>
    </Field>
  );
}

export function Modal({ title, onClose, children, footer, wide, full }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean;
  /** Almost the whole screen: an expanded chart. */
  full?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not(.modal-close)');
    (first ?? ref.current)?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('modal-open');
      previous?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal${wide ? ' modal-wide' : ''}${full ? ' modal-full' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1}>
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Закрыть">×</button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Confirm({ title, text, reasonLabel, confirmLabel, danger, onConfirm, onClose }: {
  title: string; text?: ReactNode; reasonLabel?: string; confirmLabel: string; danger?: boolean;
  onConfirm: (reason: string) => Promise<void>; onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  return (
    <Modal title={title} onClose={onClose} footer={
      <>
        <button type="button" className="btn" onClick={onClose}>Отмена</button>
        <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || (!!reasonLabel && reason.trim().length < 3)}
          onClick={async () => {
            setBusy(true); setError(null);
            try { await onConfirm(reason.trim()); onClose(); } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка'); setBusy(false); }
          }}>{busy ? 'Подождите…' : confirmLabel}</button>
      </>
    }>
      {text && <div className="modal-text">{text}</div>}
      {reasonLabel && (
        <Field label={reasonLabel} htmlFor={id} error={error}>
          <textarea id={id} rows={3} value={reason} onChange={e => setReason(e.target.value)} maxLength={500} />
        </Field>
      )}
      {!reasonLabel && error && <Banner tone="error">{error}</Banner>}
    </Modal>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  // The mark slides to the chosen option; it is measured, because options differ in width and may wrap.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const place = () => {
      const on = box.querySelector<HTMLElement>('button.active');
      setMark(m => {
        if (!on || !on.offsetWidth) return null;
        const next = { left: on.offsetLeft, top: on.offsetTop, width: on.offsetWidth, height: on.offsetHeight };
        return m && m.left === next.left && m.top === next.top && m.width === next.width && m.height === next.height ? m : next;
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(box);
    return () => observer.disconnect();
  }, [value, options.length]);
  return (
    <div className="segmented" role="radiogroup" aria-label={label} ref={ref}>
      {mark && <i className="segmented-mark" style={{ width: mark.width, height: mark.height, transform: `translate(${mark.left}px, ${mark.top}px)` }} aria-hidden="true" />}
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value}
          className={o.value === value ? 'active' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/** A "?" next to a page title: a short explanation in plain words, opened on demand. */
export function Help({ children, label = 'Что здесь и как этим пользоваться' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="help">
      <button type="button" className="help-toggle" aria-expanded={open} aria-controls={id} aria-label={label} title={label} onClick={() => setOpen(o => !o)}>?</button>
      {open && (
        <div className="help-panel" id={id} role="note">
          {children}
          <button type="button" className="btn btn-small" onClick={() => setOpen(false)}>Понятно</button>
        </div>
      )}
    </div>
  );
}

