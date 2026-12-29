/** A serial scan queue: every deliberate read is one unit, including duplicates.
 * Cancelling an invoice invalidates pending results so they cannot leak into a new cart. */
export class BarcodeScanQueue {
  private chain: Promise<void> = Promise.resolve();
  private generation = 0;
  private pending = 0;
  constructor(private readonly onPending: (value: number) => void) {}
  enqueue(code: string, worker: (code: string, isCurrent: () => boolean) => Promise<void>) {
    const epoch = this.generation;
    const isCurrent = () => epoch === this.generation;
    this.pending += 1;
    this.onPending(this.pending);
    const run = async () => {
      if (!isCurrent()) return;
      try { await worker(code, isCurrent); }
      finally { if (isCurrent()) { this.pending -= 1; this.onPending(this.pending); } }
    };
    this.chain = this.chain.then(run, run);
    // A failed read must not prevent subsequent scans.
    void this.chain.catch(() => {});
    return this.chain;
  }
  cancel() {
    this.generation += 1;
    this.pending = 0;
    this.chain = Promise.resolve();
    this.onPending(0);
  }
}

export function exactScanMatches<T extends { id?: string; product_id?: string|null; inventory_id?: string|null; barcode?: string|null; sku?: string|null }>(items:T[], code:string) {
  const target=code.trim().toLowerCase();
  if (!target) return [];
  const byBarcode=items.filter(x=>x.barcode?.toLowerCase()===target);
  const matches=byBarcode.length?byBarcode:items.filter(x=>x.sku?.toLowerCase()===target);
  return Array.from(new Map(matches.map(x=>[x.id||String(x.product_id)+'|'+String(x.inventory_id),x])).values());
}

export function isNumericBarcode(term:string) {
  return /^\d{4,}$/.test(term.trim());
}

/** Recognize GTIN-8/12/13/14 from a scanner configured without Enter. */
export function isValidGtin(code:string) {
  if(![8,12,13,14].includes(code.length)||!/^\d+$/.test(code))return false;
  const check=Number(code.at(-1));
  const body=code.slice(0,-1).split('').reverse();
  const total=body.reduce((sum,digit,index)=>sum+Number(digit)*(index%2===0?3:1),0);
  return (10-total%10)%10===check;
}
