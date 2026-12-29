import { describe, expect, it } from 'vitest';
import { isAdvancedPricingEnabled } from './advancedPricingSetting';

describe('Precios avanzados opt-in', () => {
  it('mantiene desactivado si no existe o es false', () => {
    expect(isAdvancedPricingEnabled([])).toBe(false);
    expect(isAdvancedPricingEnabled([{value:'false'}])).toBe(false);
    expect(isAdvancedPricingEnabled([{value:'1'}])).toBe(false);
  });
  it('activa únicamente con un true explícito', () => {
    expect(isAdvancedPricingEnabled([{value:'true'}])).toBe(true);
    expect(isAdvancedPricingEnabled([{value:true}])).toBe(true);
  });
});
