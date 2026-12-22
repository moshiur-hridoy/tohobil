import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PushNotifications } from '@capacitor/push-notifications';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

/** The Android plugin retains notification taps that arrived before the web UI was ready. */
export function AndroidNoticeActions() {
  const { status } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [action, setAction] = useState<{ id: string | null } | null>(null);

  useEffect(() => {
    let active = true;
    const tapped = PushNotifications.addListener(
      'pushNotificationActionPerformed',
      ({ notification }) => {
        const id: unknown = notification.data?.notification_id;
        if (active) setAction({ id: typeof id === 'string' && UUID.test(id) ? id : null });
      },
    );
    const received = PushNotifications.addListener('pushNotificationReceived', () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    });
    return () => {
      active = false;
      for (const listener of [tapped, received])
        void listener.then((handle) => handle.remove()).catch(() => undefined);
    };
  }, [queryClient]);

  useEffect(() => {
    if (status !== 'authenticated' || !action) return;
    setAction(null);
    void navigate('/menu/notices');
    if (action.id) {
      void api(`/notifications/${action.id}/open`, { method: 'POST' })
        .catch(() => undefined)
        .then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }));
    }
  }, [action, navigate, queryClient, status]);

  return null;
}
