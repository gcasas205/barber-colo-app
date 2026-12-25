"use client";

import { useState, useTransition } from "react";
import type { ListCursor } from "@/modules/customers";
import { Button } from "@/ui/Button";
import { loadMoreCustomers } from "./actions";
import type { ClientesPage, NoticeView } from "./clientes-types";
import { AvisosVinculacion } from "./AvisosVinculacion";
import { CustomerCard } from "./CustomerCard";
import { NicknameEditor } from "./NicknameEditor";
import { VincularCon, Vinculados } from "./Vinculos";

/**
 * RF-19: la lista de a 50 con "Ver más". Spec 005, T9: avisos de las cuentas que se vincularon solas, "Vincular
 * con…" en los clientes sin cuenta y "Vinculados" (con "Desvincular") en cada cuenta.
 *
 * La primera tanda es lo que manda el servidor: cuando una acción pide `revalidatePath`, la pantalla se vuelve a
 * armar y llega acá sin que haya que hacer nada (así se actualiza el sobrenombre, o lo que se vinculó). Solo lo que
 * se pidió con "Ver más" se guarda en el estado; al vincular o desvincular se descarta, porque puede estar viejo.
 */
export function CustomerList({ initial, notices }: { initial: ClientesPage; notices: NoticeView[] }) {
  const [extra, setExtra] = useState<ClientesPage | null>(null);
  const [pending, start] = useTransition();
  const items = [...initial.items, ...(extra?.items ?? [])];
  const next = extra ? extra.next : initial.next;
  const linked = { ...initial.linked, ...extra?.linked };
  const more = (after: ListCursor) =>
    start(async () => {
      const page = await loadMoreCustomers(after);
      setExtra((prev) => ({ items: [...(prev?.items ?? []), ...page.items], next: page.next, linked: { ...prev?.linked, ...page.linked } }));
    });
  const changed = () => setExtra(null);

  return (
    <div className="flex flex-col gap-3">
      <AvisosVinculacion notices={notices} onChanged={changed} />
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
      {next ? (
        <Button variant="secundario" disabled={pending} onClick={() => more(next)}>
          {pending ? "Cargando…" : "Ver más"}
        </Button>
      ) : null}
    </div>
  );
}
