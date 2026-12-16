// Uma linha por registro: o app envia só o que mudou, em vez da base inteira.
// Este arquivo é idêntico em supabase/functions/gia-api/lib/records.ts (checado nos testes).
export const CATEGORIES = ['expenses', 'drivers', 'trucks', 'maintenance', 'trackingData'] as const;
export type Category = typeof CATEGORIES[number];
// data null = registro excluído (no banco ele só é marcado com deleted_at, nunca apagado).
// position só vale para registro novo: negativo e menor a cada salvamento, para o novo aparecer no topo.
export interface RecordChange { category: Category; id: string; data: unknown | null; position: number; }
export type RecordSet = Record<Category, unknown[]>;
export const recordId = (item: any): string => String(item?.id ?? item?.driverId ?? '');

export function diffRecords(base: RecordSet, local: RecordSet, stamp = -Date.now()): RecordChange[] {
  const changes: RecordChange[] = [];
  for (const category of CATEGORIES) {
    const before = new Map((base[category] || []).map(item => [recordId(item), JSON.stringify(item)]));
    const seen = new Set<string>();
    (local[category] || []).forEach((item, position) => {
      const id = recordId(item);
      seen.add(id);
      const old = before.get(id);
      if (old !== JSON.stringify(item)) changes.push({ category, id, data: item, position: old === undefined ? stamp + position : 0 });
    });
    for (const id of before.keys()) if (!seen.has(id)) changes.push({ category, id, data: null, position: 0 });
  }
  return changes;
}
