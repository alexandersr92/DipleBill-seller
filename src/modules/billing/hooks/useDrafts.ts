import { useState, useEffect, useCallback } from 'react';
import { IInvoiceDraft } from '../types/draft';
import {
  draftService,
  DRAFTS_UPDATED_EVENT,
  getDrafts as getDraftsFromServer,
  saveDraft as saveDraftToServer,
  deleteDraft as deleteDraftFromServer
} from '../services/draftService';

export const useDrafts = (storeId?: string, enabled: boolean = true) => {
  const [drafts, setDrafts] = useState<IInvoiceDraft[]>(() =>
    enabled ? draftService.getDrafts(storeId) : []
  );

  const refreshDrafts = useCallback(async () => {
    if (!enabled) {
      setDrafts([]);
      return;
    }
    const localDrafts = draftService.getDrafts(storeId);
    setDrafts(localDrafts);

    if (navigator.onLine) {
      try {
        const onlineDrafts = await getDraftsFromServer(storeId || '', true);
        setDrafts(onlineDrafts as unknown as IInvoiceDraft[]);
      } catch {
        // La copia local permite seguir trabajando si el endpoint no responde.
      }
    }
  }, [storeId, enabled]);

  useEffect(() => {
    if (!enabled) {
      setDrafts([]);
      return;
    }

    void refreshDrafts();

    const handleUpdate = () => {
      void refreshDrafts();
    };

    window.addEventListener(DRAFTS_UPDATED_EVENT, handleUpdate);
    window.addEventListener('storage', handleUpdate);

    return () => {
      window.removeEventListener(DRAFTS_UPDATED_EVENT, handleUpdate);
      window.removeEventListener('storage', handleUpdate);
    };
  }, [enabled, refreshDrafts]);

  const saveDraft = useCallback(
    async (
      draftData: Omit<IInvoiceDraft, 'id' | 'created_at' | 'updated_at'> & {
        id?: string;
        created_at?: string;
      }
    ) => {
      const saved = draftService.saveDraft(draftData);
      if (navigator.onLine) {
        await saveDraftToServer({
          draftId: draftData.id ? saved.id : null,
          draftNumber: saved.reference_name,
          storeId: saved.store_id,
          sellerId: saved.seller_id || '',
          clientId: saved.client_id,
          clientName: saved.client_name,
          invoiceNote: saved.invoice_note,
          products: saved.products,
          isOnline: true
        });
        draftService.deleteDraft(saved.id);
      }
      return saved;
    },
    []
  );

  const deleteDraft = useCallback((id: string) => {
    draftService.deleteDraft(id);
    if (navigator.onLine) {
      void deleteDraftFromServer(id, true);
    }
  }, []);

  return {
    drafts: enabled ? drafts : [],
    draftsCount: enabled ? drafts.length : 0,
    refreshDrafts,
    saveDraft,
    deleteDraft,
    getDraftById: draftService.getDraftById
  };
};
