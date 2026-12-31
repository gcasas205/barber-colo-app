"use client";

import { useState, useTransition } from "react";
import type { CustomerListItem, ListCursor } from "@/modules/customers";
import { Button } from "@/ui/Button";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { FormAlert } from "../_sesion/FormBits";
import { loadMoreCustomers } from "./actions";
import { CustomerCard } from "./CustomerCard";
import { CustomerSearch } from "./CustomerSearch";
import { LinkedList, LinkPanel } from "./Linking";
import { NicknameEditor } from "./NicknameEditor";

/**
 * RF-19: la lista de a 50 con "Ver más". Spec 005, T9: vincular (sin cuenta) y desvincular (en el titular). Pulido D7: el
 * buscador va arriba y, mientras Colo busca, reemplaza la lista (los resultados llevan a la ficha).
 */
export function CustomerList({ initial, next: initialNext }: { initial: CustomerListItem[]; next: ListCursor | null }) {
  const [extra, setExtra] = useState<CustomerListItem[]>([]);
  const [next, setNext] = useState(initialNext);
  const [pending, start] = useTransition();
  const [moreError, setMoreError] = useState<string | null>(null);
  const items = [...initial, ...extra];

  if (items.length === 0) {
    return <p className="text-tinta-suave">Todavía no hay clientes registrados. Cuando alguien entre con su cuenta o como invitado, va a aparecer acá.</p>;
  }
  return (
    <CustomerSearch>
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col gap-3">
          {items.map((c) => (
            <li key={c.id}>
              <CustomerCard
                customer={c}
                editor={<NicknameEditor customerId={c.id} nickname={c.nickname} name={c.fullName} />}
                linking={c.role === "guest" ? <LinkPanel manualId={c.id} manualName={c.fullName} /> : <LinkedList linked={c.linked} />}
              />
            </li>
          ))}
        </ul>
        {moreError ? <FormAlert title="No se pudieron traer más clientes">{moreError}</FormAlert> : null}
        {next ? (
          <Button
            variant="secundario"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setMoreError(null);
                const page = await attempt(() => loadMoreCustomers(next));
                if (!page) return setMoreError(NO_CONNECTION);
                setExtra((prev) => [...prev, ...page.items]);
                setNext(page.next);
              })
            }
          >
            {pending ? "Cargando…" : "Ver más"}
          </Button>
        ) : null}
      </div>
    </CustomerSearch>
  );
}
