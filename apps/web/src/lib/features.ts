import type { FeatureKey } from '@barakah/shared';
import { useAuth } from './auth';

export function useFeatures() {
  const { me } = useAuth();
  const enabled = (key: FeatureKey) => me?.features?.[key] !== false;
  const visible = (path: string) => {
    const page = path.replace(/\/+$/, '').toLowerCase();
    if (page === '/admin/meetings') return enabled('feature_meetings');
    if (page === '/admin/rent') return enabled('feature_rent');
    if (page === '/admin/charity') return enabled('feature_charity');
    return true;
  };
  return { enabled, visible };
}
