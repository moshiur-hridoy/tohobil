import { FingerprintIcon } from '@phosphor-icons/react';
import { useTranslation } from 'react-i18next';
import { useSavedAccounts, type SavedAccount } from '../lib/accounts';

/** The round mark with the first letter of a name, as on the member's own card. */
export function Initial({ name, className = '' }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full bg-accent-fill text-base font-bold text-on-accent ${className}`}>
      {name.trim().charAt(0)}
    </span>
  );
}

/**
 * The IDs that have signed in on this phone, as buttons on the sign-in screen. One with a parked
 * session opens with the fingerprint and no PIN (lib/accounts.ts); the others only fill in the ID
 * and the PIN pad opens. No secret is shown or sent from here.
 */
export function SavedAccountChips({ exclude, title, busy, onPick }: { exclude?: string | null; title: string; busy: boolean; onPick: (account: SavedAccount) => void }) {
  const { t } = useTranslation();
  const accounts = useSavedAccounts().filter((a) => a.ref !== exclude);
  if (accounts.length === 0) return null;
  return (
    <section aria-label={title}>
      <h2 className="mb-2 text-sm font-semibold text-muted">{title}</h2>
      <ul className="flex flex-col gap-2">
        {accounts.map((a) => (
          <li key={a.ref}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(a)}
              className="flex min-h-14 w-full items-center gap-3 rounded-lg bg-soft p-2.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              <Initial name={a.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{a.name}</span>
                <span className="block text-meta text-muted">
                  {a.ref} · {a.refresh_token ? t('accounts.noPin') : t('accounts.needsPin')}
                </span>
              </span>
              {a.refresh_token && <FingerprintIcon size={22} weight="duotone" className="shrink-0 text-accent" />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
