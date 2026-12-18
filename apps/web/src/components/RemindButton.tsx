import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellIcon } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { formatCount } from '../lib/format';
import { BTN_SM } from './admin';
import { ConfirmSheet } from './ConfirmSheet';

/** Pushes a reminder to everyone who has not voted yet; the server sends each member at most one a day. */
export function RemindButton({ id, count }: { id: string; count: number }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  return (
    <div className="mb-2">
      <button type="button" className={BTN_SM} onClick={() => setOpen(true)}>
        <BellIcon size={16} aria-hidden="true" />
        {t('proposal.remind')}
      </button>
      {done !== null && (
        <p role="status" className="mt-1.5 text-xs text-ok">
          {done > 0 ? t('proposal.remindDone', { n: formatCount(done) }) : t('proposal.remindNone')}
        </p>
      )}
      <ConfirmSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('proposal.remindTitle')}
        confirmLabel={t('proposal.remindSend')}
        onConfirm={async () => {
          const res = await api<{ reminded: number }>(`/proposals/${id}/remind`, { method: 'POST' });
          setDone(res.reminded);
          setOpen(false);
        }}
      >
        <p className="text-muted">{t('proposal.remindBody', { n: formatCount(count) })}</p>
      </ConfirmSheet>
    </div>
  );
}
