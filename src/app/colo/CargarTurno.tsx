"use client";

import { Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { localDateOf, type LocalDate } from "@/shared/kernel";
import { Button } from "@/ui/Button";
import type { Picked } from "./cargar-text";
import type { LoadResult } from "./cargar-types";
import { CustomerStep, DoneStep, SlotStep, SummaryStep, type Chosen, type ServiceOption } from "./CargarSteps";

type Step = "cliente" | "horario" | "resumen" | "listo";
const NUMBER: Record<Exclude<Step, "listo">, number> = { cliente: 1, horario: 2, resumen: 3 };
const TITLE: Record<Exclude<Step, "listo">, string> = { cliente: "¿Para quién es?", horario: "Servicio y horario", resumen: "Resumen" };

/**
 * Spec 005, RF-1 a RF-10: "Cargar turno" en la agenda de Colo. Una hoja en tres pasos (cliente, servicio y
 * horario, resumen) que termina con el WhatsApp armado. Es un `<dialog>` nativo: el foco queda adentro, Esc
 * la cierra y lo de atrás no se toca.
 */
export function CargarTurno({
  services,
  today,
  onLoaded,
  onGoTo,
}: {
  services: ServiceOption[];
  today: LocalDate;
  /** El turno quedó cargado ese día: la agenda tiene que volver a pedirlo. */
  onLoaded: (day: LocalDate) => void;
  /** Colo quiere ver ese día (al terminar, o para ver el turno que el cliente ya tenía). */
  onGoTo: (day: LocalDate) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  // Mientras se está cargando un turno no se puede cerrar la hoja: se perdería el WhatsApp del turno que ya se cargó.
  const [busy, setBusy] = useState(false);

  return (
    <>
      <Button
        variant="esmalte"
        className="self-start"
        disabled={services.length === 0}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <Plus aria-hidden size={20} strokeWidth={2.75} /> Cargar turno
      </Button>
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        onCancel={(e) => busy && e.preventDefault()}
        className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto overscroll-contain bg-porcelana p-0 text-tinta backdrop:bg-esmalte-950/60 sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-xl sm:rounded-[var(--radius-chapa)] sm:shadow-[var(--shadow-chapa-clara)]"
      >
        {open ? (
          <Sheet
            services={services}
            today={today}
            onLoaded={onLoaded}
            onGoTo={(day) => (dialog.current?.close(), onGoTo(day))}
            onClose={() => dialog.current?.close()}
            busy={busy}
            onBusy={setBusy}
          />
        ) : null}
      </dialog>
    </>
  );
}

function Sheet({
  services,
  today,
  onLoaded,
  onGoTo,
  onClose,
  busy,
  onBusy,
}: {
  services: ServiceOption[];
  today: LocalDate;
  onLoaded: (day: LocalDate) => void;
  onGoTo: (day: LocalDate) => void;
  onClose: () => void;
  busy: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const [step, setStep] = useState<Step>("cliente");
  const [customer, setCustomer] = useState<Picked | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [result, setResult] = useState<Extract<LoadResult, { ok: true }> | null>(null);
  const titleId = useId();

  return (
    <div role="group" aria-labelledby={titleId} className="flex min-h-full flex-col gap-5 px-4 py-4 sm:px-6 sm:py-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={titleId} className="text-[24px] font-bold leading-tight">
            Cargar turno
          </h2>
          {step === "listo" ? null : (
            <p className="text-tinta-suave" aria-live="polite">
              Paso {NUMBER[step]} de 3 · {TITLE[step]}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label="Cerrar"
          disabled={busy}
          onClick={onClose}
          className="grid min-h-[52px] min-w-[52px] place-items-center rounded-[var(--radius-control)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-poste active:scale-[0.97] disabled:opacity-50"
        >
          <X aria-hidden size={24} strokeWidth={2.5} />
        </button>
      </div>
      {step === "cliente" ? (
        <CustomerStep
          onPick={(c) => {
            setCustomer(c);
            setStep("horario");
          }}
        />
      ) : null}
      {step === "horario" ? (
        <SlotStep
          services={services}
          today={today}
          onBack={() => setStep("cliente")}
          onPick={(c) => {
            setChosen(c);
            setStep("resumen");
          }}
        />
      ) : null}
      {step === "resumen" && customer && chosen ? (
        <SummaryStep
          customer={customer}
          chosen={chosen}
          onBack={() => setStep("horario")}
          onGoTo={onGoTo}
          onBusy={onBusy}
          onLoaded={(r) => {
            setResult(r);
            setStep("listo");
            onLoaded(localDateOf(new Date(r.start)));
          }}
        />
      ) : null}
      {step === "listo" && customer && result ? (
        <DoneStep customer={customer} result={result} onClose={() => onGoTo(localDateOf(new Date(result.start)))} />
      ) : null}
    </div>
  );
}
