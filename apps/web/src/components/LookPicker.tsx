import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { currentLook, setLook, type Look } from '../lib/theme';

const LOOKS: { look: Look; label: string }[] = [
  { look: 'warm', label: 'theme.lookWarm' },
  { look: 'cool', label: 'theme.lookCool' },
];

/** The colour style of this device: warm cream or cool grey. Applies at once, in light and dark. */
export function LookPicker() {
  const { t } = useTranslation();
  const [look, setCurrent] = useState<Look>(currentLook);
  return (
    <div role="radiogroup" aria-label={t('theme.look')} className="inline-flex shrink-0 gap-1 rounded-lg border border-border bg-soft p-1">
      {LOOKS.map((x) => (
        <button
          key={x.look}
          type="button"
          role="radio"
          aria-checked={x.look === look}
          onClick={() => {
            setLook(x.look);
            setCurrent(x.look);
          }}
          className={`h-10 rounded-md px-3.5 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${x.look === look ? 'bg-accent-fill text-on-accent' : 'text-ink2 hover:text-foreground'}`}
        >
          {t(x.label)}
        </button>
      ))}
    </div>
  );
}
