"use client";

import { Check, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { formatMinute, formatPesos, minuteOfDayOf } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import { Field, Select, TextInput } from "@/ui/Field";
import { FormAlert } from "../_sesion/FormBits";
import { GuardedAlert } from "../_sesion/GuardedAlert";
import { useGuardedAction, type GuardedError } from "../_sesion/useGuardedAction";
import {
  approveAction,
  correctAttendanceAction,
  markAttendedAction,
  markNoShowAction,
  rejectAction,
  type MarkResultView,
  type SettlementView,
} from "./attendance-actions";

// Spec 008, T7: acciones de asistencia y aprobación en la tarjeta del turno (RF-1 a RF-5, RF-8, RF-12 a RF-14,
// RF-24, RF-32). Nunca "Eliminar" (I-03).

/** Servicios activos para "Asistió con otro servicio" (P-17); los pone la agenda. */
export const AgendaServices = createContext<{ id: string; name: string; priceCents: number }[]>([]);

type Turn = { id: string; start: number; status: string; customer: { name: string } };
const hour = (ms: number) => formatMinute(minuteOfDayOf(new Date(ms)));
const firstName = (name: string) => name.replace(/ \(demo\)$/, "").split(" ")[0];

/**
 * Spec 009 (RF-25): lo que pasa cuando la acción responde. Si salió bien y trae el cobro (marcar o corregir **a Asistió**), se avisa el
 * cobro PRIMERO y después se actualiza la agenda: al actualizarse, el turno cambia de pestaña y esta tarjeta se desmonta. Devuelve
 * `true` si salió bien.
 */
export function afterAct(r: MarkResultView, onChanged: () => void, onSettled?: (settlement: SettlementView) => void): boolean {
  if (!r.ok) return false;
  if (r.settlement) onSettled?.(r.settlement);
  onChanged();
  return true;
}

/** Corre una acción y muestra su error (o los choques, RF-4). Si se corta la red, lo dice y deja todo como está. */
function useAct(onChanged: () => void, onSettled?: (settlement: SettlementView) => void) {
  const [result, setResult] = useState<MarkResultView | null>(null);
  const { pending, error, run } = useGuardedAction();
  const act = (fn: () => Promise<MarkResultView>) =>
    run(async (call) => {
      setResult(null);
      const r = await call(fn);
      if (!afterAct(r, onChanged, onSettled)) setResult(r);
    });
  return { result, setResult, pending, error, act };
}

function ErrorOf({ result, net }: { result: MarkResultView | null; net: GuardedError | null }) {
  return (
    <>
      {result && !result.ok && "error" in result ? <FormAlert title="No se guardó">{result.error}</FormAlert> : null}
      <GuardedAlert error={net} />
    </>
  );
}

/**
 * Asistió con otro servicio: los servicios activos con su precio de hoy; si choca con otro turno, lo avisa con la
 * hora y el cliente y deja "Marcar igual" (RF-3, RF-4, P-17).
 */
export function OtherService({ save, onClose, pending, result }: { save: (serviceId: string, force: boolean) => void; onClose: () => void; pending: boolean; result: MarkResultView | null }) {
  const services = useContext(AgendaServices);
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const overlaps = result && !result.ok && "overlaps" in result ? result.overlaps : null;
  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-chapa p-4 shadow-[inset_0_0_0_2px_var(--linea)]">
      <Field label="Servicio que hiciste">
        <Select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {formatPesos(s.priceCents)}
            </option>
          ))}
        </Select>
      </Field>
      {overlaps ? (
        // Un choque es un problema de lo que se guarda: `alerta` con ícono y palabra (no ámbar, que es de los estados de turno).
        <FormAlert title="Choca con otro turno">
          Se superpone con {overlaps.map((o) => `el turno de las ${hour(o.start)} (${firstName(o.customerName)})`).join(" y ")}.
        </FormAlert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="esmalte" disabled={pending || !serviceId} onClick={() => save(serviceId, !!overlaps)}>
          {pending ? "Guardando…" : overlaps ? "Marcar igual" : "Marcar Asistió"}
        </Button>
        <Button variant="texto" disabled={pending} onClick={onClose}>
          Volver
        </Button>
      </div>
    </div>
  );
}

/**
 * RF-1, RF-25: Asistió y No vino. En "Ahora", Asistió es el botón rojo de la pantalla (DA-12).
 * Spec 009 (T7): este bloque NO lleva una línea "Cobrar $ X · N % off" arriba de los botones (la propuesta D5 no se hizo:
 * repetía la cifra del renglón de precio de la tarjeta). El estimado vive en ese renglón y el cobro definitivo sale en el
 * aviso "Cobrar" de `AgendaDay` (`ChargePanel`), al que llega `onSettled` apenas se marca.
 */
export function MarkActions({ t, isNow = false, onChanged, onSettled }: { t: Turn; isNow?: boolean; onChanged: () => void; onSettled?: (settlement: SettlementView) => void }) {
  const { result, pending, error, act } = useAct(onChanged, onSettled);
  const [other, setOther] = useState(false);
  return (
    <div className="flex flex-col gap-3 border-t-2 border-linea pt-3">
      <ErrorOf result={result} net={error} />
      {other ? (
        <OtherService
          pending={pending}
          result={result}
          onClose={() => setOther(false)}
          save={(serviceId, force) => act(() => markAttendedAction(t.id, serviceId, force))}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant={isNow ? "principal" : "secundario"} disabled={pending} onClick={() => act(() => markAttendedAction(t.id))}>
            <Check aria-hidden size={20} strokeWidth={2.75} /> {pending ? "Guardando…" : "Asistió"}
          </Button>
          <Button variant="secundario" disabled={pending} onClick={() => act(() => markNoShowAction(t.id))}>
            <X aria-hidden size={20} strokeWidth={2.75} /> No vino
          </Button>
          <Button variant="texto" disabled={pending} onClick={() => setOther(true)}>
            Asistió con otro servicio
          </Button>
        </div>
      )}
    </div>
  );
}

/** RF-25: corregir **a Faltó** borró el cobro de ese turno: se avisa (para cerrar su aviso) antes de actualizar la agenda. */
export function afterCorrection(to: "attended" | "no_show", turnoId: string, onChanged: () => void, onVoided?: (turnoId: string) => void): void {
  if (to === "no_show") onVoided?.(turnoId);
  onChanged();
}

/** RF-8, RF-25 (spec 009): lo que dice la confirmación de corregir. Ya no "se cobra el servicio del turno": hay descuentos. */
export const correctPrompt = (to: "attended" | "no_show") =>
  to === "no_show" ? "¿No vino? Se borran el cobro y los descuentos, y se le avisa la falta." : "¿Vino? Se calcula el cobro con los descuentos que correspondan.";

/**
 * RF-8: corregir la marca dentro de las 48 h (a la contraria). Spec 009 (RF-25): al corregir **a Asistió** trae el cobro
 * (`onSettled`); al corregir **a Faltó** el cobro de ese turno se borró (`onVoided`: el aviso, si era el suyo, desaparece).
 */
export function CorrectAction({
  t,
  onChanged,
  onSettled,
  onVoided,
}: {
  t: Turn;
  onChanged: () => void;
  onSettled?: (settlement: SettlementView) => void;
  onVoided?: (turnoId: string) => void;
}) {
  const to = t.status === "attended" ? "no_show" : "attended";
  const { result, pending, error, act } = useAct(() => afterCorrection(to, t.id, onChanged, onVoided), onSettled);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="texto" className="self-start" onClick={() => setOpen(true)}>
        Corregir
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-3 border-t-2 border-linea pt-3">
      <ErrorOf result={result} net={error} />
      <p className="font-bold">{correctPrompt(to)}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="esmalte" disabled={pending} onClick={() => act(() => correctAttendanceAction(t.id, to))}>
          {pending ? "Guardando…" : to === "no_show" ? "Cambiar a No vino" : "Cambiar a Asistió"}
        </Button>
        <Button variant="texto" disabled={pending} onClick={() => setOpen(false)}>
          Volver
        </Button>
      </div>
    </div>
  );
}

/**
 * RF-13, RF-14, RF-32: Aprobar (un toque) o Rechazar (con motivo opcional, confirmado en pantalla). Desde la
 * notificación, `askReject` abre el rechazo: nunca rechaza solo (caso 23).
 */
export function ApprovalActions({ t, askReject = false, onChanged }: { t: Turn; askReject?: boolean; onChanged: () => void }) {
  const { result, pending, error, act } = useAct(onChanged);
  const [rejecting, setRejecting] = useState(askReject);
  // Next reusa la pantalla: otro pedido de rechazar desde una notificación la vuelve a abrir.
  const [asked, setAsked] = useState(askReject);
  if (askReject !== asked) {
    setAsked(askReject);
    if (askReject) setRejecting(true);
  }
  const [reason, setReason] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (askReject) ref.current?.scrollIntoView({ block: "center" });
  }, [askReject]);
  return (
    <div ref={ref} className="flex flex-col gap-3 border-t-2 border-linea pt-3">
      <ErrorOf result={result} net={error} />
      {rejecting ? (
        <div className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-alerta-fondo p-4 shadow-[inset_0_0_0_2px_var(--alerta)]">
          <p className="font-bold">¿Rechazás la reserva de las {hour(t.start)}? Le avisamos a {firstName(t.customer.name)}.</p>
          <Field label="Motivo (opcional)" hint="Le llega al cliente.">
            <TextInput value={reason} maxLength={220} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="secundario" disabled={pending} onClick={() => act(() => rejectAction(t.id, reason))}>
              {pending ? "Guardando…" : "Rechazar la reserva"}
            </Button>
            <Button variant="texto" disabled={pending} onClick={() => setRejecting(false)}>
              Volver
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="font-bold">Faltó a sus últimos turnos. ¿Aprobás la reserva?</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="esmalte" disabled={pending} onClick={() => act(() => approveAction(t.id))}>
              {pending ? "Guardando…" : "Aprobar"}
            </Button>
            <Button variant="secundario" disabled={pending} onClick={() => setRejecting(true)}>
              Rechazar
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
