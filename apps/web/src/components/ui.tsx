import type { InputHTMLAttributes, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { fmtDate } from '../lib/dates';

/** Small building blocks shared by the screens (design: icon chips, outline icons). */
export function Icon({ d, size = 20, sw = 1.8 }: { d: string; size?: number; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Rounded icon tile; `tone` is a bg + text colour pair such as `bg-warn-bg text-warn`. */
export function Chip({ tone, d, size = 36, iconSize = 20 }: { tone: string; d: string; size?: number; iconSize?: number }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-lg ${tone}`} style={{ width: size, height: size }}>
      <Icon d={d} size={iconSize} />
    </span>
  );
}

/**
 * Back arrow for pages opened from another page. Goes back to wherever the member came from; when the
 * page was opened first (a push, a typed address) there is no history, so it goes to `fallback`.
 */
export function BackButton({ fallback }: { fallback: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <Link
      to={fallback}
      onClick={(e) => {
        if (location.key !== 'default') {
          e.preventDefault();
          void navigate(-1);
        }
      }}
      aria-label={t('common.back')}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-border bg-card text-foreground"
    >
      <Icon d="M15 5l-7 7 7 7" size={22} sw={2} />
    </Link>
  );
}

/** Page heading used at the top of every member tab (design: 24px title + muted subtitle). */
export function PageHeader({ title, subtitle, action, back }: { title: string; subtitle?: string; action?: ReactNode; back?: string }) {
  const text = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h1 className="text-2xl font-bold">{title}</h1>
        {action}
      </div>
      {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
    </>
  );
  if (!back) return <header className="px-4 pb-2 pt-4">{text}</header>;
  // A sub-page: the back arrow sits left of the title, the subtitle under the title.
  return (
    <header className="flex items-start gap-3 px-4 pb-2 pt-4">
      <BackButton fallback={back} />
      <div className="min-w-0 flex-1">{text}</div>
    </header>
  );
}

/** The muted "(ঐচ্ছিক)" after an optional field's label. Required fields carry no mark. */
export function Optional() {
  const { t } = useTranslation();
  return <span className="field-optional"> ({t('common.optional')})</span>;
}

// Classes that place the field in its row stay on the wrapper; the look stays on the input.
const LAYOUT_CLASS = /^(?:[a-z]+:)?(?:w-|flex-|m[trblxy]?-|col-span-|min-w-|max-w-|self-|grow|shrink)/;

/**
 * A date field that reads "২২ অক্টো ২০২৬" whatever the phone's region is. The browser's own date
 * input stays underneath for its picker, with its text hidden (it would show "10/22/2026" on most
 * phones); tapping anywhere on the field opens the picker. The value is still YYYY-MM-DD.
 */
export function DateInput({ className = 'field w-full', value, onClick, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value'> & { value: string }) {
  const { t } = useTranslation();
  const classes = className.split(/\s+/).filter(Boolean);
  const outer = classes.filter((c) => LAYOUT_CLASS.test(c) && c !== 'w-full');
  const inner = classes.filter((c) => !outer.includes(c));
  const large = inner.includes('field-lg');
  return (
    <span className={`relative block ${outer.join(' ')}`}>
      <input
        {...rest}
        type="date"
        value={value}
        className={`${inner.join(' ')} date-cover w-full text-transparent caret-transparent`}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker();
          } catch {
            // Older browsers: their own tap behaviour still opens the picker.
          }
          onClick?.(e);
        }}
      />
      {/* Stops short of the calendar icon on the right, so a narrow box cuts the text instead of covering the icon. */}
      <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 left-0 right-10 flex items-center overflow-hidden pl-3.5 ${large ? 'text-lead' : 'text-body'} ${value ? '' : 'text-muted'}`}>
        <span className="truncate">{value ? fmtDate(value) : t('common.pickDate')}</span>
      </span>
      {/* Our own calendar icon: the browser's one is hidden or missing on some phones. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-muted">
        <Icon d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" size={18} />
      </span>
    </span>
  );
}

/** On/off switch for a settings row. The visible label sits beside it; pass the same text as `label`. */
export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${checked ? 'bg-accent' : 'bg-input'}`}
    >
      <span aria-hidden="true" className={`absolute top-0.5 h-6 w-6 rounded-full shadow-card transition-[left] ${checked ? 'left-[1.375rem] bg-card' : 'left-0.5 bg-white'}`} />
    </button>
  );
}
