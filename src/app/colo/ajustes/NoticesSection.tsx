"use client";

import { useId, useState, useTransition } from "react";
import { Field, Select } from "@/ui/Field";
import { Plate } from "@/ui/Plate";
import { FieldError } from "../../_sesion/FormBits";
import { saveNoticeAction, type SaveResult } from "./actions";
import { timeOptions } from "./format";
import { SaveBar } from "./SaveBar";
import { useUnsavedGuard } from "./unsaved";

/** De 00:00 a 23:45, de a 15 minutos (RF-26). */
export const NOTICE_HOURS = timeOptions(15).filter((o) => o.value < 1440);

type Values = { reminderMinute: number; dailySummaryMinute: number };

/** Spec 007, RF-26: a qué hora sale el recordatorio del día anterior y el resumen del día para Colo. */
export function NoticesSection(initial: Values) {
  const [baseline, setBaseline] = useState(initial);
  const [values, setValues] = useState(initial);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [pending, run] = useTransition();
  const dirty = values.reminderMinute !== baseline.reminderMinute || values.dailySummaryMinute !== baseline.dailySummaryMinute;
  useUnsavedGuard("avisos", dirty);
  const errors = result && !result.ok ? result.errors : {};
  const ids = { reminder: useId(), summary: useId() };
  const set = (patch: Partial<Values>) => {
    setValues({ ...values, ...patch });
    setResult(null);
  };

  return (
    <Plate className="flex flex-col gap-4 p-5">
      <Field label="Recordatorio del día anterior" hint="A esta hora, el día antes del turno, le llega el recordatorio al cliente.">
        <Select aria-describedby={ids.reminder} value={values.reminderMinute} onChange={(e) => set({ reminderMinute: Number(e.target.value) })}>
          {NOTICE_HOURS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
      <FieldError id={ids.reminder}>{errors.reminderMinute}</FieldError>
      <Field label="Resumen del día" hint="A esta hora te llega cuántos turnos tenés ese día.">
        <Select aria-describedby={ids.summary} value={values.dailySummaryMinute} onChange={(e) => set({ dailySummaryMinute: Number(e.target.value) })}>
          {NOTICE_HOURS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
      <FieldError id={ids.summary}>{errors.dailySummaryMinute}</FieldError>
      <SaveBar
        label="Guardar avisos"
        pending={pending}
        saved={!!result?.ok}
        dirty={dirty}
        error={errors.form}
        onSave={() =>
          run(async () => {
            const r = await saveNoticeAction(values);
            setResult(r);
            if (r.ok) setBaseline(values);
          })
        }
      />
    </Plate>
  );
}
