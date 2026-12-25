"use client";

import { Link2 } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/ui/Button";
import { Plate } from "@/ui/Plate";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { refreshAvisos } from "../_sesion/avisos";
import { FormAlert } from "../_sesion/FormBits";
import { approveLinkingAction, rejectLinkingAction } from "./actions";
import type { PendingView } from "./clientes-types";

/**
 * Spec 005, RF-18 (decisión de Gonzalo, 2026-12-25): una cuenta se registró con el celular de un cliente que cargó
 * Colo. No se sabe si es la misma persona (el celular no se verifica), así que Colo decide. Hasta entonces, el turno
 * del cliente y su enlace siguen como estaban.
 */
export function VinculacionesPendientes({ items, onChanged }: { items: PendingView[]; onChanged: () => void }) {
  const [done, setDone] = useState<string[]>([]);
  const visible = items.filter((i) => !done.includes(i.id));
  if (visible.length === 0) return null;
  return (
    <section aria-label="Vinculaciones por aprobar" className="flex flex-col gap-3">
      {visible.map((p) => (
        <Plate key={p.id} className="flex flex-col gap-3 p-4 shadow-[inset_0_0_0_2px_var(--espera)]">
          <p className="inline-flex items-start gap-2">
            <Link2 aria-hidden size={20} strokeWidth={2.5} className="mt-0.5 shrink-0" />
            <span>
              Una cuenta (<strong>{p.targetName}</strong>) se registró con el mismo celular que <strong>{p.manualName}</strong>, que cargaste vos. ¿Es la misma
              persona? Mientras no decidas, su turno sigue como estaba.
            </span>
          </p>
          <Decide
            manualId={p.manualId}
            manual={p.manualName}
            account={p.targetName}
            onDone={() => {
              setDone((d) => [...d, p.id]);
              onChanged();
            }}
          />
        </Plate>
      ))}
    </section>
  );
}

/** Los dos botones, cada uno con la confirmación de lo que va a pasar. */
export function Decide({ manualId, manual, account, onDone }: { manualId: string; manual: string; account: string; onDone: () => void }) {
  const [mode, setMode] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, run] = useTransition();
  if (!mode) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button variant="esmalte" onClick={() => (setError(null), setMode("approve"))}>
          Sí, es la misma
        </Button>
        <Button variant="secundario" onClick={() => (setError(null), setMode("reject"))}>
          No es la misma
        </Button>
      </div>
    );
  }
  const approve = mode === "approve";
  return (
    <div role="group" aria-label={approve ? "Aprobar la vinculación" : "Rechazar la vinculación"} className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-esmalte-100 p-4 dark:bg-chapa dark:shadow-[inset_0_0_0_2px_var(--linea)]">
      <p>
        {approve ? (
          <>
            Los turnos de <strong>{manual}</strong> pasan a la cuenta de <strong>{account}</strong> y el enlace que le mandaste deja de servir.
          </>
        ) : (
          <>
            A la cuenta de <strong>{account}</strong> se le saca ese celular (tiene que cargar el suyo) y <strong>{manual}</strong> sigue como estaba, con su enlace.
          </>
        )}
      </p>
      {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="esmalte"
          disabled={pending}
          onClick={() =>
            run(async () => {
              const r = await attempt(() => (approve ? approveLinkingAction(manualId) : rejectLinkingAction(manualId)));
              if (!r) return setError(NO_CONNECTION);
              if (r.ok) return (refreshAvisos(), onDone());
              setError(r.error);
            })
          }
        >
          {pending ? "Guardando…" : approve ? "Sí, aprobar" : "Sí, rechazar"}
        </Button>
        <Button variant="texto" disabled={pending} onClick={() => setMode(null)}>
          No
        </Button>
      </div>
    </div>
  );
}
