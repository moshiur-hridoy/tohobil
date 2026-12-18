import * as Dialog from '@radix-ui/react-dialog';
import { ArrowsLeftRightIcon, CheckCircleIcon, FingerprintIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { canPark, dropAccount, useSavedAccounts } from '../lib/accounts';
import { useAppLockOn } from '../lib/appLock';
import { useAuth } from '../lib/auth';
import { errorMessage } from '../lib/errors';
import { AppLockRow } from './AppLockRow';
import { Initial } from './SavedAccounts';

/**
 * "Switch ID": for a person with two IDs on one phone. The button sits on the member's own card in
 * the menu; it opens a sheet with the IDs saved on this phone, one tap to move to another, and a way
 * to add one more. See lib/accounts.ts for what is kept and when no PIN is needed.
 */
export function AccountSwitcher() {
  const { t } = useTranslation();
  const { me, switchTo, addAccount } = useAuth();
  const navigate = useNavigate();
  const lockOn = useAppLockOn();
  const accounts = useSavedAccounts();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  if (!me) return null;
  // The open account first, then the others in the order they were added.
  const rows = [...accounts].sort((a, b) => Number(b.ref === me.member_code) - Number(a.ref === me.member_code));
  const parks = canPark(me.roles) && lockOn;

  const go = async (action: () => Promise<'switched' | 'needs-pin' | 'cancelled' | void>, id: string) => {
    setBusy(id);
    setError(null);
    try {
      const result = await action();
      if (result === 'switched') {
        setOpen(false);
        void navigate('/', { replace: true });
      } else if (result !== 'cancelled') {
        setOpen(false);
        void navigate('/login', { replace: true });
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  const shown = error ? errorMessage(t, error) : null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-secondary btn-sm shrink-0 gap-1.5 px-3">
        <ArrowsLeftRightIcon size={18} />
        {t('accounts.switch')}
      </button>
      <Dialog.Root open={open} onOpenChange={(o) => !o && !busy && setOpen(false)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-xl border border-border bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lift sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-xl"
          >
            <div className="mb-1 flex items-center justify-between gap-3">
              <Dialog.Title className="text-lg font-semibold">{t('accounts.title')}</Dialog.Title>
              <Dialog.Close className="grid size-10 place-items-center rounded-md text-muted outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring" aria-label={t('common.close')}>
                <XIcon size={20} />
              </Dialog.Close>
            </div>
            <p className="mb-3 text-sm text-muted">{t('accounts.hint')}</p>

            <ul className="flex flex-col gap-2">
              {rows.map((a) => {
                const current = a.ref === me.member_code;
                return (
                  <li key={a.ref} className="flex items-stretch gap-2">
                    <button
                      type="button"
                      disabled={current || busy !== null}
                      aria-current={current ? 'true' : undefined}
                      onClick={() => void go(() => switchTo(a.ref), a.ref)}
                      className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg bg-soft p-2.5 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-soft"
                    >
                      <Initial name={a.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{a.name}</span>
                        <span className="block text-meta text-muted">
                          {a.ref} · {current ? t('accounts.current') : a.refresh_token ? t('accounts.noPin') : t('accounts.needsPin')}
                        </span>
                      </span>
                      {current ? <CheckCircleIcon size={22} weight="duotone" className="shrink-0 text-ok" /> : a.refresh_token ? <FingerprintIcon size={22} weight="duotone" className="shrink-0 text-accent" /> : null}
                    </button>
                    {!current && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => dropAccount(a.ref)}
                        aria-label={t('accounts.remove', { name: a.name })}
                        title={t('accounts.remove', { name: a.name })}
                        className="grid w-11 shrink-0 place-items-center rounded-lg text-muted outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <XIcon size={18} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            <button type="button" disabled={busy !== null} onClick={() => void go(() => addAccount(), 'add')} className="btn btn-secondary mt-3 w-full gap-2">
              <PlusIcon size={18} />
              {t('accounts.add')}
            </button>

            {/* What happens to the open ID when the person moves away from it. */}
            {!canPark(me.roles) ? (
              <p className="mt-3 rounded-md bg-soft px-3 py-2.5 text-meta leading-normal text-ink2">{t('accounts.leavesSignedOutPrivileged')}</p>
            ) : (
              !parks && (
                <div className="mt-3 rounded-md bg-soft px-3 py-2.5 text-meta leading-normal text-ink2">
                  <p>{t('accounts.lockOff')}</p>
                  <AppLockRow className="mt-2 flex items-center gap-3" />
                </div>
              )
            )}

            {shown && (
              <div role="alert" className="mt-3 rounded-md border border-border p-3">
                <p className="text-bad">{shown.message}</p>
                {shown.requestId && (
                  <p className="mt-1 select-all text-sm text-muted">
                    {t('errors.requestId')}: {shown.requestId}
                  </p>
                )}
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
