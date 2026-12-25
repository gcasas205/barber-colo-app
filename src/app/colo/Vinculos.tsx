"use client";

import { Link2, Link2Off } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { FormAlert } from "../_sesion/FormBits";
import { linkCustomersAction, searchLinkTargetsAction, unlinkCustomerAction } from "./actions";
import { kindText, matchLabel } from "./cargar-text";
import { MatchList } from "./CargarSteps";
import type { CustomerMatch } from "./cargar-types";
import type { LinkedView } from "./clientes-types";
import { useCustomerSearch } from "./use-customer-search";

/**
 * Spec 005, T9 (RF-22b): desvincular un cliente, con confirmación (devuelve sus turnos y les da un enlace nuevo).
 * Lo usan el aviso de arriba y la tarjeta de la cuenta.
 */
export function UnlinkControl({ manualId, name, onDone }: { manualId: string; name: string; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  if (!confirming) {
    return (
      <Button variant="secundario" className="self-start" onClick={() => (setError(null), setConfirming(true))}>
        <Link2Off aria-hidden size={20} strokeWidth={2.5} /> Desvincular
      </Button>
    );
  }
  return (
    <div role="group" aria-label={`Desvincular a ${name}`} className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-esmalte-100 p-4 dark:bg-chapa dark:shadow-[inset_0_0_0_2px_var(--linea)]">
      <p>
        ¿Desvincular a <strong>{name}</strong>? Vuelve a ser un cliente sin cuenta con sus turnos, y los que tenga por venir reciben un enlace nuevo
        (el que ya tenía no vuelve a servir).
      </p>
      {error ? <FormAlert title="No se pudo desvincular">{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="esmalte"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const r = await unlinkCustomerAction(manualId);
              if (r.ok) return onDone();
              setError(r.error);
            })
          }
        >
          {pending ? "Desvinculando…" : "Sí, desvincular"}
        </Button>
        <Button variant="texto" disabled={pending} onClick={() => setConfirming(false)}>
          No
        </Button>
      </div>
    </div>
  );
}

/** Lo que está vinculado a una cuenta, con "Desvincular" (el cliente vinculado ya no aparece en la lista). */
export function Vinculados({ items, onChanged }: { items: LinkedView[]; onChanged: () => void }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Vinculados a esta cuenta" className="flex flex-col gap-3 border-t-2 border-linea pt-3">
      <h4 className="inline-flex items-center gap-2 text-[16px] font-bold">
        <Link2 aria-hidden size={18} strokeWidth={2.5} /> Vinculados
      </h4>
      <ul className="flex flex-col gap-3">
        {items.map((l) => (
          <li key={l.manualId} className="flex flex-col gap-2">
            <p>
              <span className="font-bold">{l.manualName}</span>
              <span className="text-tinta-suave">
                {" "}
                · unido a {l.targetName} · {l.by === "system" ? "al registrarse" : "lo vinculaste vos"}
              </span>
            </p>
            <UnlinkControl manualId={l.manualId} name={l.manualName} onDone={onChanged} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Spec 005, RF-19: unir un cliente sin cuenta con un titular o una persona a cargo. */
export function VincularCon({ manualId, name, onLinked }: { manualId: string; name: string; onLinked: () => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<CustomerMatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  const { searchable, shown } = useCustomerSearch(query, searchLinkTargetsAction);

  if (!open) {
    return (
      <Button variant="secundario" className="self-start" onClick={() => setOpen(true)}>
        <Link2 aria-hidden size={20} strokeWidth={2.5} /> Vincular con…
      </Button>
    );
  }
  return (
    <div role="group" aria-label={`Vincular a ${name}`} className="flex flex-col gap-3 border-t-2 border-linea pt-3">
      {target ? (
        <>
          <p>
            Vas a unir a <strong>{name}</strong> con <strong>{matchLabel(target)}</strong> ({kindText(target)}). Los turnos de {name} pasan a esa cuenta y el
            enlace que le mandaste deja de servir. Después lo podés deshacer.
          </p>
          {error ? <FormAlert title="No se pudo vincular">{error}</FormAlert> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="esmalte"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const r = await linkCustomersAction(manualId, target.id);
                  if (r.ok) return onLinked();
                  setError(r.error);
                })
              }
            >
              {pending ? "Vinculando…" : "Vincular"}
            </Button>
            <Button variant="texto" disabled={pending} onClick={() => (setTarget(null), setError(null))}>
              Elegir a otro
            </Button>
          </div>
        </>
      ) : (
        <>
          <Field label="Buscar la cuenta o la persona a cargo" hint="Por nombre o por celular.">
            <TextInput type="search" value={query} autoComplete="off" autoFocus onChange={(e) => setQuery(e.target.value)} />
          </Field>
          {query.trim() && !searchable ? <p className="text-tinta-suave">Escribí al menos 2 letras o 4 números del celular.</p> : null}
          {searchable && shown === null ? (
            <p role="status" className="text-tinta-suave">
              Buscando…
            </p>
          ) : null}
          {shown?.length === 0 ? <p role="status">No encontramos a nadie con cuenta con ese dato.</p> : null}
          {shown?.length ? <MatchList list={shown} onPick={setTarget} /> : null}
          <Button variant="texto" className="self-start" onClick={() => setOpen(false)}>
            Cerrar
          </Button>
        </>
      )}
    </div>
  );
}
