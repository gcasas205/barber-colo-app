"use client";

import { useEffect, useRef, useState } from "react";
import { searchQuery } from "@/modules/customers";
import { attempt } from "../_sesion/attempt";
import type { CustomerMatch } from "./cargar-types";

/**
 * Búsqueda de clientes con espera (250 ms) para las hojas de Colo. `shown`: los resultados de lo que está escrito
 * ahora (null mientras busca); los de una búsqueda vieja no se muestran como si fueran de la actual. Si la red falla,
 * `failed` lo dice y `retry` vuelve a buscar (antes quedaba "Buscando…" para siempre).
 */
export function useCustomerSearch(query: string, search: (q: string) => Promise<CustomerMatch[]>) {
  const [found, setFound] = useState<{ query: string; list: CustomerMatch[] | "failed" } | null>(null);
  const [tries, setTries] = useState(0);
  const latest = useRef(0);
  const searchable = searchQuery(query) !== null;

  useEffect(() => {
    if (!searchable) return;
    const mine = ++latest.current;
    const id = window.setTimeout(async () => {
      const list = await attempt(() => search(query));
      if (mine === latest.current) setFound({ query, list: list ?? "failed" });
    }, 250);
    return () => window.clearTimeout(id);
    // `search` es una acción del servidor: no cambia entre renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, searchable, tries]);

  const current = found?.query === query ? found.list : null;
  return {
    searchable,
    shown: current === "failed" ? null : current,
    failed: current === "failed",
    retry: () => (setFound(null), setTries((n) => n + 1)),
  };
}
