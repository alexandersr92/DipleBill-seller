import { describe, expect, it } from 'vitest';
import {
  auditDraftPayload,
  auditDraftUnchanged,
  auditDraftValid,
  createAuditDraft,
  recountAuditDraft,
  type AuditMatch
} from './inventoryAuditDraft';

const match: AuditMatch = {
  id: 'scope-a',
  product_name: 'Cuaderno',
  quantity: 6,
  price: 25,
  already_counted: false
};

describe('inventory audit fast draft', () => {
  it('prefills the system values and submits them as correct without extra clicks', () => {
    const draft = createAuditDraft(match);
    expect(draft.qty).toBe('6');
    expect(draft.price).toBe('25');
    expect(auditDraftPayload('audit', draft)).toMatchObject({
      scope_id: 'scope-a',
      quantity_correct: true,
      price_correct: true,
      actual_quantity: 6,
      actual_price: 25,
      observed_revision: 0
    });
    expect(auditDraftUnchanged(draft)).toBe(false);
  });
  it('derives corrections independently including zero and decimal price', () => {
    const draft = { ...createAuditDraft(match), qty: '0', price: '23.50' };
    expect(auditDraftPayload('audit', draft)).toMatchObject({
      quantity_correct: false,
      price_correct: false,
      actual_quantity: 0,
      actual_price: 23.5
    });
  });
  it('does not coerce empty, fractional, exponent or negative fields into correct counts', () => {
    for (const qty of ['', '2.5', '-1', '1e3', '2147483648'])
      expect(auditDraftValid({ ...createAuditDraft(match), qty })).toBe(false);
    for (const price of ['', '-1', '1.234', '1e3', '10000000000'])
      expect(auditDraftValid({ ...createAuditDraft(match), price })).toBe(false);
  });
  it('reopens a prior count with the movement-adjusted quantity and previous physical price', () => {
    const draft = createAuditDraft({
      ...match,
      quantity: 4,
      already_counted: true,
      record: {
        actual_quantity: 5,
        actual_price: 20,
        revision: 2,
        adjusted_quantity: 3,
        quantity_conflict: false
      }
    });
    expect(draft.qty).toBe('3');
    expect(draft.price).toBe('20');
    expect(auditDraftUnchanged(draft)).toBe(true);
    expect(auditDraftPayload('audit', { ...draft, price: '21' })).toMatchObject({
      actual_quantity: 3,
      actual_price: 21,
      observed_revision: 2,
      observed_quantity: 4,
      quantity_correct: false,
      price_correct: false
    });
  });
  it('requires explicit recount for an unresolved movement and rejects an old server response without record values', () => {
    const draft = createAuditDraft({
      ...match,
      already_counted: true,
      record: {
        actual_quantity: 5,
        actual_price: 20,
        revision: 1,
        adjusted_quantity: null,
        quantity_conflict: true
      }
    });
    expect(draft.qty).toBe('');
    expect(auditDraftValid(draft)).toBe(false);
    expect(() => createAuditDraft({ ...match, already_counted: true })).toThrow();
    expect(auditDraftValid(recountAuditDraft(match))).toBe(false);
  });
});
