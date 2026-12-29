import { useEffect, useState } from 'react';
import axiosInstance from '@/helpers/axiosInstance';

import { isAdvancedPricingEnabled } from './advancedPricingSetting';

export function useAdvancedPricing(orgId?: string | null, online = true) {
  const [state, setState] = useState({ orgId: '', enabled: false });
  useEffect(() => {
    if (!orgId || !online) return;
    let current = true;
    const load = async () => {
      try {
        const r = await axiosInstance.get('/v1/settings?key=enable_advanced_pricing&type=global', { timeout: 8000 });
        const rows = r.data?.data || [];
        const enabled = isAdvancedPricingEnabled(rows);
        if (current) setState({ orgId, enabled });
      } catch {
        if (current) setState({ orgId, enabled: false });
      }
    };
    void load();
    window.addEventListener('focus', load);
    return () => { current = false; window.removeEventListener('focus', load); };
  }, [orgId, online]);
  return online && state.orgId === orgId && state.enabled;
}
