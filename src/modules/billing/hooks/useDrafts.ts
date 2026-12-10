import { useState, useEffect, useCallback, useRef } from 'react';
import { useAppSelector } from '@/store/hooks';
import type { IInvoiceDraft } from '../types/draft';
import {
  draftService,
  DRAFTS_UPDATED_EVENT,
  getDrafts,
  getDraftById,
  saveSharedDraft,
  deleteDraft as removeDraft
} from '../services/draftService';

export const useDrafts = (storeId?: string, enabled = true, watching = false) => {
  const isOnline = useAppSelector((state) => state.offlineSlice.isOnline);
  const [result, setResult] = useState<{
    storeId: string;
    drafts: IInvoiceDraft[];
    hasError: boolean;
  }>();
  const requestId = useRef(0);

  const refreshDrafts = useCallback(async () => {
    const id = ++requestId.current;
    if (!enabled || !storeId) return;

    try {
      const drafts = await getDrafts(storeId, isOnline);
      if (id === requestId.current) setResult({ storeId, drafts, hasError: false });
    } catch {
      if (id === requestId.current) {
        setResult({ storeId, drafts: draftService.getDrafts(storeId), hasError: true });
      }
    }
  }, [storeId, enabled, isOnline]);

  useEffect(() => {
    if (!enabled || !storeId) return;
    void refreshDrafts();

    const handleUpdate = () => void refreshDrafts();
    window.addEventListener(DRAFTS_UPDATED_EVENT, handleUpdate);
    window.addEventListener('storage', handleUpdate);
    window.addEventListener('focus', handleUpdate);

    return () => {
      requestId.current++;
      window.removeEventListener(DRAFTS_UPDATED_EVENT, handleUpdate);
      window.removeEventListener('storage', handleUpdate);
      window.removeEventListener('focus', handleUpdate);
    };
  }, [enabled, refreshDrafts, storeId]);

  useEffect(() => {
    if (!enabled || !storeId || !isOnline || !watching) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshDrafts();
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [enabled, isOnline, refreshDrafts, storeId, watching]);

  const findDraft = useCallback(
    (id: string) =>
      storeId && enabled ? getDraftById(id, storeId, isOnline) : Promise.resolve(null),
    [storeId, enabled, isOnline]
  );

  const current = enabled && result?.storeId === storeId ? result : undefined;
  const drafts = current?.drafts ?? [];
  return {
    drafts,
    draftsCount: drafts.length,
    draftsError: current?.hasError ?? false,
    refreshDrafts,
    saveDraft: (data: Parameters<typeof saveSharedDraft>[0]) => saveSharedDraft(data, isOnline),
    deleteDraft: (id: string) => removeDraft(id, isOnline),
    getDraftById: findDraft
  };
};
