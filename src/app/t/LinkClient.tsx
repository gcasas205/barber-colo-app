"use client";

import { useEffect, useRef, useState } from "react";
import type { ScheduleSnapshot } from "@/modules/schedule";
import { BrandLoader } from "@/ui/brand/BrandLoader";
import { cancelLinkAction, openLinkAction, rescheduleLinkAction, scheduleLinkAction } from "./actions";
import { ChangeTime } from "./ChangeTime";
import type { LinkTurno } from "./link-turno";
import { AccountInvite, CancelledByColo, CancelledByYou, InvalidLink, LoadFailed, SHOW_ACCOUNT_INVITE } from "./LinkPieces";
import { TurnoCard } from "./TurnoCard";

type View =
  | { kind: "loading" }
  | { kind: "invalid" }
  | { kind: "failed" }
  | { kind: "turno"; turno: LinkTurno; flash: string | null }
  | { kind: "cancelled"; turno: LinkTurno; late: boolean };

/** Cambiar el horario: pidiendo la agenda, con la agenda, o sin poder pedirla. */
type Change = null | "loading" | "failed" | ScheduleSnapshot;

/** El token viaja después de `#`: el navegador no lo manda al servidor ni a ningún sitio (RNF-1, RNF-2). */
const tokenFromAddress = () => (typeof window === "undefined" ? "" : window.location.hash.slice(1));

async function open(token: string): Promise<View> {
  if (!token) return { kind: "invalid" }; // /t sin nada después de #: ni se le pregunta al servidor
  try {
    const r = await openLinkAction(token);
    return r.ok ? { kind: "turno", turno: r.turno, flash: null } : { kind: "invalid" };
  } catch {
    return { kind: "failed" };
  }
}

/**
 * Spec 005, T8 (RF-11 a RF-17): la página de quien abre el enlace de su turno, sin cuenta. Lee el token de la
 * dirección, pide el turno al servidor y deja cambiar el horario o cancelar con las reglas de la 004.
 */
export function LinkClient({ whatsapp }: { whatsapp: string }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [change, setChange] = useState<Change>(null);
  // El token con el que se abrió lo que se ve: las acciones usan ESTE, no vuelven a leer la dirección.
  const tokenRef = useRef("");
  const token = () => tokenRef.current;

  useEffect(() => {
    let current = true;
    const load = (fresh: boolean) => {
      tokenRef.current = tokenFromAddress();
      if (fresh) {
        setChange(null);
        setView({ kind: "loading" });
      }
      void open(tokenRef.current).then((v) => current && setView(v));
    };
    load(false);
    // Pegar otro enlace en la misma pestaña solo cambia el `#`: no recarga la página. Se vuelve a abrir.
    const onHash = () => load(true);
    window.addEventListener("hashchange", onHash);
    return () => {
      current = false;
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  const invalid = () => (setChange(null), setView({ kind: "invalid" }));

  async function startChange() {
    setChange("loading");
    try {
      const r = await scheduleLinkAction(token());
      if (r.ok) setChange(r.snapshot);
      else invalid();
    } catch {
      setChange("failed");
    }
  }

  let body;
  if (view.kind === "loading") body = <BrandLoader label="Buscando tu turno…" />;
  else if (view.kind === "invalid") body = <InvalidLink whatsapp={whatsapp} />;
  else if (view.kind === "failed") body = <LoadFailed onRetry={() => (setView({ kind: "loading" }), void open(tokenRef.current).then(setView))} />;
  else if (view.kind === "cancelled") body = <CancelledByYou turno={view.turno} late={view.late} whatsapp={whatsapp} />;
  else if (view.turno.status === "cancelled") body = <CancelledByColo turno={view.turno} whatsapp={whatsapp} />;
  else if (change === "loading") body = <BrandLoader label="Buscando horarios…" />;
  else if (change === "failed") body = <LoadFailed onRetry={() => void startChange()} />;
  else if (change) {
    const turno = view.turno;
    body = (
      <ChangeTime
        turno={turno}
        snapshot={change}
        reschedule={(start, late) => rescheduleLinkAction(token(), start, late)}
        onDone={(t) => (setChange(null), setView({ kind: "turno", turno: t, flash: "Cambiaste tu turno." }))}
        onBack={() => setChange(null)}
        onInvalid={invalid}
      />
    );
  } else {
    const { turno, flash } = view;
    body = (
      <TurnoCard
        turno={turno}
        flash={flash}
        cancel={(late) => cancelLinkAction(token(), late)}
        onCancelled={(late) => setView({ kind: "cancelled", turno, late })}
        onChange={() => void startChange()}
        onInvalid={invalid}
      />
    );
  }

  return (
    <>
      {body}
      {view.kind === "loading" || !SHOW_ACCOUNT_INVITE ? null : <AccountInvite />}
    </>
  );
}
