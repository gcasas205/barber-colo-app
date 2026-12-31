"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { searchQuery } from "@/modules/customers";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { FormAlert } from "../_sesion/FormBits";
import { CustomerLine, SEARCH_DELAY_MS } from "./LoadTurno";
import { searchCustomersAction } from "./manual-actions";
import type { CustomerOption } from "./manual-types";

/** Hasta cuántos devuelve la búsqueda (SEARCH_LIMIT en `modules/customers/application/manual.ts`): con tantos, puede haber más. */
const RESULT_LIMIT = 10;

export type SearchState = { for: string; results: CustomerOption[] | null; failed: boolean };
export type SearchStatus = "idle" | "searching" | "found" | "empty" | "failed";

/**
 * Qué se ve: no se busca hasta que haya algo que buscar (2 letras o 4 números, la misma regla que el servidor) y un
 * resultado solo vale para lo que se escribió cuando se pidió (si Colo siguió escribiendo, se vuelve a buscar).
 */
export function searchStatus(typed: string, state: SearchState | null): SearchStatus {
  if (searchQuery(typed) === null) return "idle";
  if (!state || state.for !== typed) return "searching";
  if (state.failed) return "failed";
  return state.results && state.results.length > 0 ? "found" : "empty";
}

type ViewProps = {
  query: string;
  onQuery: (q: string) => void;
  onClear: () => void;
  status: SearchStatus;
  results: CustomerOption[];
  /** La lista de siempre: se ve mientras no haya una búsqueda. */
  children: ReactNode;
};

/** Spec 008 (pulido D7): buscar en Clientes. Cada resultado lleva a la ficha, donde está lo que se puede hacer con él. */
export function CustomerSearchView({ query, onQuery, onClear, status, results, children }: ViewProps) {
  return (
    <div className="flex flex-col gap-3">
      <Field label="Buscar un cliente" hint="Por nombre o por parte del celular.">
        <TextInput type="search" autoComplete="off" enterKeyHint="search" placeholder="Escribí un nombre o un celular" value={query} onChange={(e) => onQuery(e.target.value)} />
      </Field>
      {status === "idle" ? (
        children
      ) : (
        <>
          {status === "searching" ? (
            <p role="status" className="text-tinta-suave">
              Buscando…
            </p>
          ) : null}
          {status === "failed" ? <FormAlert title="No se pudo buscar">{NO_CONNECTION}</FormAlert> : null}
          {status === "empty" ? <p className="text-tinta-suave">No encontramos a nadie con «{query.trim()}». Probá con otra parte del nombre o del celular.</p> : null}
          {status === "found" ? (
            <>
              <ul aria-label="Clientes encontrados" className="flex flex-col divide-y-2 divide-linea rounded-[var(--radius-control)] bg-chapa shadow-[inset_0_0_0_2px_var(--borde-control)]">
                {results.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/colo/clientes/${c.id}`}
                      className="flex min-h-[64px] w-full items-center justify-between gap-3 px-4 py-2 focus-visible:outline-3 focus-visible:outline-offset-[-3px] focus-visible:outline-poste active:bg-porcelana"
                    >
                      <CustomerLine c={c} />
                      <ChevronRight aria-hidden size={22} strokeWidth={2.5} className="shrink-0 text-tinta-suave" />
                    </Link>
                  </li>
                ))}
              </ul>
              {results.length >= RESULT_LIMIT ? <p className="text-[15px] text-tinta-suave">Mostramos los primeros {RESULT_LIMIT}. Escribí más del nombre o del celular para afinar.</p> : null}
            </>
          ) : null}
          <Button variant="texto" className="self-start" onClick={onClear}>
            Borrar la búsqueda
          </Button>
        </>
      )}
    </div>
  );
}

/** Estado de la búsqueda: pide al servidor mientras Colo escribe, con una pausa corta para no pedir letra por letra. */
export function CustomerSearch({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState | null>(null);
  const typed = query.trim();
  const active = searchQuery(typed) !== null;
  useEffect(() => {
    if (!active) return;
    let live = true;
    const id = window.setTimeout(async () => {
      const results = await attempt(() => searchCustomersAction(typed));
      // Sin red: se dice (no es "no hay resultados") y lo escrito sigue ahí.
      if (live) setState({ for: typed, results, failed: results === null });
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [typed, active]);
  const status = searchStatus(typed, state);
  return (
    <CustomerSearchView query={query} onQuery={setQuery} onClear={() => setQuery("")} status={status} results={state?.results ?? []}>
      {children}
    </CustomerSearchView>
  );
}
