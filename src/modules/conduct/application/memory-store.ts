import type { ConductDeps } from "./ports";

/** Doble de test de Conducta (en memoria). */
export function memoryConduct(customers: string[]) {
  const blocks: { customerId: string; by: string; note: string | null; blockedAt: Date; unblockedAt: Date | null }[] = [];
  const open = (c: string) => blocks.find((b) => b.customerId === c && !b.unblockedAt);
  const deps: ConductDeps = {
    transaction: (fn) =>
      fn({
        lockCustomer: async (c) => customers.includes(c),
        openBlock: async (c) => {
          const b = open(c);
          return b ? { blockedAt: b.blockedAt, note: b.note } : null;
        },
        block: async (customerId, by, note, at) => void blocks.push({ customerId, by, note, blockedAt: at, unblockedAt: null }),
        unblock: async (c, _by, at) => void (open(c)!.unblockedAt = at),
      }),
  };
  return { deps, blocks };
}
