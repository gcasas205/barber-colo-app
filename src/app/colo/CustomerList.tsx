"use client";

import { useState, useTransition } from "react";
import type { ListCursor } from "@/modules/customers";
import { Button } from "@/ui/Button";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { loadMoreCustomers } from "./actions";
import type { ClientesPage, PendingView } from "./clientes-types";
import { VinculacionesPendientes } from "./VinculacionesPendientes";
import { CustomerCard } from "./CustomerCard";
import { NicknameEditor } from "./NicknameEditor";
import { VincularCon, Vinculados } from "./Vinculos";

/**
 * RF-19: la lista de a 50 con "Ver más". Spec 005, T9: vinculaciones por aprobar, "Vincular
 * con…" en los clientes sin cuenta y "Vinculados" (con "Desvincular") en cada cuenta.
 *
 * La primera tanda es lo que manda el servidor: cuando una acción pide `revalidatePath`, la pantalla se vuelve a
 * armar y llega acá sin que haya que hacer nada (así se actualiza el sobrenombre, o lo que se vinculó). Solo lo que
 * se pidió con "Ver más" se guarda en el estado; al vincular o desvincular se descarta, porque puede estar viejo.
 */
export function CustomerList({ initial, pending }: { initial: ClientesPage; pending: PendingView[] }) {
  const [extra, setExtra] = useState<ClientesPage | null>(null);
  const [loading, start] = useTransition();
  const items = [...initial.items, ...(extra?.items ?? [])];
  const next = extra ? extra.next : initial.next;
  const linked = { ...initial.linked, ...extra?.linked };
  const [moreFailed, setMoreFailed] = useState(false);
  const more = (after: ListCursor) =>
    start(async () => {
      const page = await attempt(() => loadMoreCustomers(after));
      setMoreFailed(!page);
      if (!page) return;
      setExtra((prev) => ({ items: [...(prev?.items ?? []), ...page.items], next: page.next, linked: { ...prev?.linked, ...page.linked } }));
    });
  const changed = () => setExtra(null);

  return (
    <div className="flex flex-col gap-3">
      <VinculacionesPendientes items={pending} onChanged={changed} />
      {items.length === 0 ? (
        <p className="text-tinta-suave">Todavía no hay clientes registrados. Cuando alguien entre con su cuenta o como invitado, va a aparecer acá.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((c) => (
            <li key={c.id}>
              <CustomerCard
                customer={c}
                editor={<NicknameEditor customerId={c.id} nickname={c.nickname} name={c.fullName} />}
                links={
                  <>
                    {c.role === "guest" ? <VincularCon manualId={c.id} name={c.fullName} onLinked={changed} /> : null}
                    <Vinculados items={linked[c.id] ?? []} onChanged={changed} />
                  </>
                }
              />
            </li>
          ))}
        </ul>
      )}
      {moreFailed ? (
        <p role="alert" className="font-bold">
          No pudimos traer más clientes. {NO_CONNECTION}
        </p>
      ) : null}
      {next ? (
        <Button variant="secundario" disabled={loading} onClick={() => more(next)}>
          {loading ? "Cargando…" : "Ver más"}
        </Button>
      ) : null}
    </div>
  );
}
