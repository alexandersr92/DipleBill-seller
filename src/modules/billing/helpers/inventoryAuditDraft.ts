export type PreviousAuditRecord = {
  actual_quantity: number;
  actual_price: number;
  revision: number;
  adjusted_quantity: number | null;
  quantity_conflict: boolean;
};

export type AuditMatch = {
  id: string;
  product_name: string;
  sku?: string;
  barcode?: string;
  quantity: number;
  price: number;
  already_counted: boolean;
  record?: PreviousAuditRecord | null;
};

export type AuditDraft = {
  match: AuditMatch;
  qty: string;
  price: string;
  initialQty: string;
  initialPrice: string;
  mustRecount: boolean;
};

export function createAuditDraft(match: AuditMatch): AuditDraft {
  if (match.already_counted && !match.record) {
    throw new Error(
      'No se cargó el conteo previo. Actualizá la aplicación antes de editar este producto.'
    );
  }
  const previous = match.record;
  const mustRecount =
    !!previous && (previous.quantity_conflict || previous.adjusted_quantity === null);
  const quantity = previous ? previous.adjusted_quantity : match.quantity;
  const qty = mustRecount || quantity === null || quantity < 0 ? '' : String(quantity);
  const priceValue = previous ? previous.actual_price : match.price;
  const price = Number.isFinite(priceValue) && priceValue >= 0 ? String(priceValue) : '';
  return { match, qty, price, initialQty: qty, initialPrice: price, mustRecount };
}

export function validAuditQuantity(value: string) {
  return (
    /^\d+$/.test(value.trim()) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) >= 0 &&
    Number(value) <= 2147483647
  );
}

export function validAuditPrice(value: string) {
  return (
    /^\d+(?:\.\d{1,2})?$/.test(value.trim()) &&
    Number.isFinite(Number(value)) &&
    Number(value) >= 0 &&
    Number(value) <= 9999999999.99
  );
}

export function auditDraftValid(draft: AuditDraft) {
  return validAuditQuantity(draft.qty) && validAuditPrice(draft.price);
}

export function auditDraftUnchanged(draft: AuditDraft) {
  return (
    !!draft.match.record &&
    !draft.mustRecount &&
    auditDraftValid(draft) &&
    Number(draft.qty) === Number(draft.initialQty) &&
    Math.round(Number(draft.price) * 100) === Math.round(Number(draft.initialPrice) * 100)
  );
}

export function auditDraftPayload(auditId: string, draft: AuditDraft) {
  if (!auditDraftValid(draft)) throw new Error('Ingresá una cantidad entera y un precio válido.');
  const quantity = Number(draft.qty);
  const price = Math.round(Number(draft.price) * 100) / 100;
  return {
    audit_id: auditId,
    scope_id: draft.match.id,
    observed_quantity: draft.match.quantity,
    observed_price: draft.match.price,
    observed_revision: draft.match.record?.revision ?? 0,
    quantity_correct: quantity === draft.match.quantity,
    price_correct: Math.round(price * 100) === Math.round(draft.match.price * 100),
    actual_quantity: quantity,
    actual_price: price
  };
}

/** A fresh server snapshot after a conflict must be physically verified again. */
export function recountAuditDraft(match: AuditMatch): AuditDraft {
  return {
    ...createAuditDraft(match),
    qty: '',
    price: '',
    initialQty: '',
    initialPrice: '',
    mustRecount: true
  };
}
