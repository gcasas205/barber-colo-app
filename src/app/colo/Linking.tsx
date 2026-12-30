"use client";

import { Link2, Link2Off } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import type { LinkedCustomer, PendingLinking } from "@/modules/customers";
import { Button } from "@/ui/Button";
import { Field, TextInput } from "@/ui/Field";
import { attempt, NO_CONNECTION } from "../_sesion/attempt";
import { FormAlert } from "../_sesion/FormBits";
import { approveLinkingAction, linkCustomersAction, rejectLinkingAction, searchLinkTargetsAction, unlinkCustomerAction } from "./link-actions";
import { CustomerLine, SEARCH_DELAY_MS } from "./LoadTurno";
import type { CustomerOption } from "./manual-types";

// Spec 005, T9: vincular y desvincular desde Clientes (RF-18 a RF-22b). Cada vista se dibuja desde su estado
// (así se prueba); los componentes con estado solo la manejan. Al guardar, la acción actualiza la lista.

const BOX = "flex flex-col gap-3 rounded-[var(--radius-control)] px-4 py-3 shadow-[inset_0_0_0_2px_var(--linea)]";

export type LinkPanelState = {
  open: boolean;
  query: string;
  /** null: todavía no se buscó. */
  results: CustomerOption[] | null;
  chosen: CustomerOption | null;
  pending: boolean;
  error: string | null;
};
export const closedLink: LinkPanelState = { open: false, query: "", results: null, chosen: null, pending: false, error: null };

type PanelHandlers = { open: () => void; close: () => void; query: (q: string) => void; pick: (c: CustomerOption) => void; back: () => void; confirm: () => void };

const shown = (c: CustomerOption) => c.nickname ?? c.name;

/** RF-19: en la tarjeta de un cliente sin cuenta, buscar el titular o la persona a cargo y confirmar. */
export function LinkPanelView({ manualName, state: s, on }: { manualName: string; state: LinkPanelState; on: PanelHandlers }) {
  if (!s.open) {
    return (
      <Button variant="texto" className="self-start" onClick={on.open} aria-label={`Vincular a ${manualName} con una cuenta`}>
        <Link2 aria-hidden size={18} strokeWidth={2.5} /> Vincular con una cuenta
      </Button>
    );
  }
  if (s.chosen) {
    return (
      <div className={BOX}>
        <p className="font-bold">
          ¿Vincular a {manualName} con {shown(s.chosen)}?
        </p>
        <CustomerLine c={s.chosen} />
        <p className="text-[15px] text-tinta-suave">
          Sus turnos pasan a esa cuenta y el enlace de sus turnos deja de servir: los ve en la app. Si fue un error, lo podés desvincular.
        </p>
        {s.error ? <FormAlert title="No se vinculó">{s.error}</FormAlert> : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="esmalte" disabled={s.pending} onClick={on.confirm}>
            {s.pending ? "Vinculando…" : "Sí, vincular"}
          </Button>
          <Button variant="texto" disabled={s.pending} onClick={on.back}>
            Volver
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className={BOX}>
      <Field label="Buscar la cuenta" hint="Nombre o celular del titular o de la persona a cargo">
        <TextInput type="search" autoComplete="off" enterKeyHint="search" autoFocus value={s.query} onChange={(e) => on.query(e.target.value)} />
      </Field>
      {s.error ? <FormAlert title="No se pudo buscar">{s.error}</FormAlert> : null}
      {s.results && s.results.length > 0 ? (
        <ul aria-label="Cuentas encontradas" className="flex flex-col divide-y-2 divide-linea rounded-[var(--radius-control)] shadow-[inset_0_0_0_2px_var(--linea)]">
          {s.results.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => on.pick(c)}
                className="flex min-h-[64px] w-full items-center px-4 py-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste active:bg-porcelana"
              >
                <CustomerLine c={c} />
              </button>
            </li>
          ))}
        </ul>
      ) : s.results ? (
        <p className="text-tinta-suave">No encontramos ninguna cuenta con eso.</p>
      ) : null}
      <Button variant="texto" className="self-start" onClick={on.close}>
        Cancelar
      </Button>
    </div>
  );
}

/** Estado y búsqueda de `LinkPanelView` (busca mientras Colo escribe, con una pausa corta). */
export function LinkPanel({ manualId, manualName }: { manualId: string; manualName: string }) {
  const [s, set] = useState<LinkPanelState>(closedLink);
  const [, start] = useTransition();
  const query = s.open && !s.chosen ? s.query.trim() : "";
  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const id = window.setTimeout(async () => {
      const results = await attempt(() => searchLinkTargetsAction(query));
      if (!live) return;
      // Sin red: se avisa junto a la búsqueda (no queda "buscando" mudo) y lo escrito sigue ahí.
      set((cur) => (cur.query.trim() !== query ? cur : results ? { ...cur, results, error: null } : { ...cur, error: NO_CONNECTION }));
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(id);
    };
  }, [query]);

  const on: PanelHandlers = {
    open: () => set({ ...closedLink, open: true }),
    close: () => set(closedLink),
    query: (q) => set((cur) => ({ ...cur, query: q, error: null, results: q.trim().length < 2 ? null : cur.results })),
    pick: (c) => set((cur) => ({ ...cur, chosen: c, error: null })),
    back: () => set((cur) => ({ ...cur, chosen: null, error: null })),
    confirm: () => {
      const target = s.chosen;
      if (!target) return;
      set((cur) => ({ ...cur, pending: true, error: null }));
      start(async () => {
        const r = await linkCustomersAction(manualId, target.id).catch(() => ({ ok: false as const, error: "No pudimos guardar. Probá de nuevo." }));
        // Vinculado: la lista se actualiza y esta tarjeta deja de estar (aparece en la del titular).
        set((cur) => (r.ok ? closedLink : { ...cur, pending: false, error: r.error }));
      });
    },
  };
  return <LinkPanelView manualName={manualName} state={s} on={on} />;
}

type UnlinkStep = "idle" | "confirm" | "pending";

/** RF-22b: desvincular, con una pregunta antes. */
export function UnlinkView({
  name,
  step,
  error,
  onAsk,
  onCancel,
  onConfirm,
}: {
  name: string;
  step: UnlinkStep;
  error: string | null;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (step === "idle") {
    return (
      <Button variant="texto" className="self-start" onClick={onAsk} aria-label={`Desvincular a ${name}`}>
        <Link2Off aria-hidden size={18} strokeWidth={2.5} /> Desvincular
      </Button>
    );
  }
  return (
    <div className={BOX}>
      <p className="font-bold">¿Desvincular a {name}?</p>
      <p className="text-[15px] text-tinta-suave">
        Vuelve a quedar sin cuenta, con los turnos que tenía. Si tiene un turno por venir, tiene un enlace nuevo: reenviáselo desde la agenda.
      </p>
      {error ? <FormAlert title="No se desvinculó">{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="esmalte" disabled={step === "pending"} onClick={onConfirm}>
          {step === "pending" ? "Desvinculando…" : "Sí, desvincular"}
        </Button>
        <Button variant="texto" disabled={step === "pending"} onClick={onCancel}>
          No
        </Button>
      </div>
    </div>
  );
}

export function Unlink({ manualId, name }: { manualId: string; name: string }) {
  const [step, setStep] = useState<UnlinkStep>("idle");
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  function confirm() {
    setStep("pending");
    setError(null);
    start(async () => {
      const r = await unlinkCustomerAction(manualId).catch(() => ({ ok: false as const, error: "No pudimos guardar. Probá de nuevo." }));
      setStep(r.ok ? "idle" : "confirm");
      if (!r.ok) setError(r.error);
    });
  }
  return <UnlinkView name={name} step={step} error={error} onAsk={() => setStep("confirm")} onCancel={() => (setStep("idle"), setError(null))} onConfirm={confirm} />;
}

/** RF-22b: en la tarjeta del titular, los clientes sin cuenta vinculados a su cuenta. */
export function LinkedList({ linked }: { linked: LinkedCustomer[] }) {
  if (linked.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 border-t-2 border-linea pt-2">
      <p className="text-[15px] font-bold text-tinta-suave">Vinculados a esta cuenta</p>
      <ul className="flex flex-col gap-1">
        {linked.map((l) => (
          <li key={l.manualId} className="flex flex-col">
            <span className="inline-flex items-center gap-1.5">
              <Link2 aria-hidden size={16} strokeWidth={2.5} />
              {l.via ? `${l.name} · con ${l.via}` : l.name}
            </span>
            <Unlink manualId={l.manualId} name={l.name} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export type PendingView = Pick<PendingLinking, "id" | "manualId" | "manualName" | "targetName">;

type DecideStep = "idle" | "approve" | "reject" | "pending";

/**
 * RF-18 (decisión del 2026-12-25): una cuenta se registró con el celular de un cliente que cargó Colo. El celular no se
 * verifica, así que Colo decide si es la misma persona. Mientras no decida, nada cambia: el turno sigue como estaba.
 */
export function PendingLinkingView({
  item: p,
  step,
  error,
  onAsk,
  onCancel,
  onConfirm,
}: {
  item: PendingView;
  step: DecideStep;
  error: string | null;
  onAsk: (to: "approve" | "reject") => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const choosing = step === "approve" || step === "reject";
  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-chapa)] bg-chapa px-4 py-3 shadow-[inset_0_0_0_3px_var(--esmalte-800)]">
      <p className="inline-flex items-start gap-2 text-[18px] font-bold">
        <Link2 aria-hidden size={20} strokeWidth={2.5} className="mt-1 shrink-0" />
        <span>
          Una cuenta nueva ({p.targetName}) usa el celular de {p.manualName}
        </span>
      </p>
      <p className="text-[15px] text-tinta-suave">
        Lo cargaste vos, sin cuenta. ¿Es la misma persona? Hasta que decidas, su turno y su enlace siguen como estaban.
      </p>
      {step === "idle" ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="esmalte" onClick={() => onAsk("approve")}>
            Sí, es la misma
          </Button>
          <Button variant="secundario" onClick={() => onAsk("reject")}>
            No es la misma
          </Button>
        </div>
      ) : (
        <div className={BOX}>
          <p>
            {step === "reject" ? (
              <>
                A <strong>{p.targetName}</strong> se le saca ese celular (tiene que cargar el suyo) y <strong>{p.manualName}</strong> sigue como estaba, con su enlace.
              </>
            ) : (
              <>
                Los turnos de <strong>{p.manualName}</strong> pasan a la cuenta de <strong>{p.targetName}</strong> y el enlace que le mandaste deja de servir.
              </>
            )}
          </p>
          {error ? <FormAlert title="No se pudo">{error}</FormAlert> : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="esmalte" disabled={!choosing} onClick={onConfirm}>
              {step === "pending" ? "Guardando…" : step === "reject" ? "Sí, rechazar" : "Sí, aprobar"}
            </Button>
            <Button variant="texto" disabled={!choosing} onClick={onCancel}>
              No
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function PendingLinkingCard({ item, onDone }: { item: PendingView; onDone: () => void }) {
  const [step, setStep] = useState<DecideStep>("idle");
  const [choice, setChoice] = useState<"approve" | "reject">("approve");
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  function confirm() {
    setStep("pending");
    setError(null);
    start(async () => {
      const act = choice === "approve" ? approveLinkingAction : rejectLinkingAction;
      const r = await act(item.manualId).catch(() => ({ ok: false as const, error: "No pudimos guardar. Probá de nuevo." }));
      if (r.ok) return onDone();
      setStep(choice);
      setError(r.error);
    });
  }
  return (
    <PendingLinkingView
      item={item}
      step={step}
      error={error}
      onAsk={(to) => (setChoice(to), setError(null), setStep(to))}
      onCancel={() => (setStep("idle"), setError(null))}
      onConfirm={confirm}
    />
  );
}

/** RF-18: las vinculaciones por aprobar, arriba de la lista. Se quedan hasta que Colo decide (no hasta que las mira). */
export function PendingLinkings({ items }: { items: PendingView[] }) {
  const [done, setDone] = useState<string[]>([]);
  const visible = items.filter((i) => !done.includes(i.id));
  if (visible.length === 0) return null;
  return (
    <section aria-label="Vinculaciones por aprobar" className="flex flex-col gap-3">
      {visible.map((p) => (
        <PendingLinkingCard key={p.id} item={p} onDone={() => setDone((d) => [...d, p.id])} />
      ))}
    </section>
  );
}
