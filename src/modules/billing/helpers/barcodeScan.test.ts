import { describe, it, expect, vi } from 'vitest';
import { BarcodeScanQueue, exactScanMatches, isNumericBarcode, isValidGtin } from './barcodeScan';

describe('lector POS',()=>{
 it('encola dos escaneos idénticos y mantiene el orden aunque la primera consulta tarde',async()=>{
   const pending:number[]=[];const seen:string[]=[];
   const queue=new BarcodeScanQueue(n=>pending.push(n));
   let release!:()=>void;const firstWait=new Promise<void>(resolve=>{release=resolve});
   const worker=async(code:string,current:()=>boolean)=>{if(seen.length===0)await firstWait;if(current())seen.push(code)};
   const a=queue.enqueue('0012345678905',worker);
   const b=queue.enqueue('0012345678905',worker);
   const c=queue.enqueue('X-100',worker);
   expect(pending).toEqual([1,2,3]);
   release();await Promise.all([a,b,c]);
   expect(seen).toEqual(['0012345678905','0012345678905','X-100']);
   expect(pending.at(-1)).toBe(0);
 });
 it('invalida respuestas tardías al cancelar o cambiar factura',async()=>{
   let release!:()=>void;const wait=new Promise<void>(resolve=>{release=resolve});
   const added:string[]=[];const queue=new BarcodeScanQueue(()=>{});
   const old=queue.enqueue('old',async(code,current)=>{await wait;if(current())added.push(code)});
   await Promise.resolve();queue.cancel();
   await queue.enqueue('new',async(code,current)=>{if(current())added.push(code)});
   release();await old;
   expect(added).toEqual(['new']);
 });
 it('continúa después de una lectura fallida',async()=>{
   const queue=new BarcodeScanQueue(()=>{});const worker=vi.fn(async()=>{});
   await queue.enqueue('error',async()=>{throw new Error('timeout')}).catch(()=>{});
   await queue.enqueue('ok',worker);expect(worker).toHaveBeenCalledOnce();
 });
 it('prioriza coincidencia exacta, conserva ceros iniciales y no elige almacén arbitrariamente',()=>{
   const a={id:'1',barcode:'000123',sku:'A',inventory_id:'w1'};
   const b={id:'2',barcode:'000123',sku:'B',inventory_id:'w2'};
   const c={id:'3',barcode:'123',sku:'000123',inventory_id:'w3'};
   expect(exactScanMatches([c,a,b],'000123')).toEqual([a,b]);
   expect(exactScanMatches([c,a,b],'00012')).toEqual([]);
   expect(exactScanMatches([a], 'a')).toEqual([a]);
   expect(isNumericBarcode('000123')).toBe(true);
   expect(isValidGtin('5901234123457')).toBe(true);
   expect(isValidGtin('5901234123458')).toBe(false);
 });
});
