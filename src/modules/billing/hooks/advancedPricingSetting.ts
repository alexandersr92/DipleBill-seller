export const isAdvancedPricingEnabled = (rows: Array<{ value?: unknown }>) =>
  rows.some(row => row.value === true || row.value === 'true');
