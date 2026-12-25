"use client";

import { useEffect, useRef, useState } from "react";
import { searchQuery } from "@/modules/customers";
import type { CustomerMatch } from "./cargar-types";

/**
 * Búsqueda de clientes con espera (250 ms) para las hojas de Colo. `shown`: los resultados de lo que está escrito
 * ahora (null mientras busca); los de una búsqueda vieja no se muestran como si fueran de la actual.
 */
export function useCustomerSearch(query: string, search: (q: string) => Promise<CustomerMatch[]>) {
  const [found, setFound] = useState<{ query: string; list: CustomerMatch[] } | null>(null);
  const latest = useRef(0);
  const searchable = searchQuery(query) !== null;

  useEffect(() => {
    if (!searchable) return;
    const mine = ++latest.current;
    const id = window.setTimeout(async () => {
      const list = await search(query);
      if (mine === latest.current) setFound({ query, list });
    }, 250);
    return () => window.clearTimeout(id);
    // `search` es una acción del servidor: no cambia entre renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, searchable]);

  return { searchable, shown: found?.query === query ? found.list : null };
}
