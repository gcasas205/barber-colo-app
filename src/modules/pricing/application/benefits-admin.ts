import type { Actor } from "@/modules/identity";
import { err, ok, type Result } from "@/shared/kernel";
import { validateBenefit, type BenefitDraft, type BenefitError, type BenefitRule } from "../domain/benefits";
import type { BenefitChangeAction, BenefitsAdminDeps, BenefitsAdminTx } from "./benefits-admin-ports";

const NOT_ALLOWED = err("NOT_ALLOWED" as const);
const NOT_FOUND = err("NOT_FOUND" as const);
const DUPLICATE = err({ code: "DUPLICATE" } as const);

/** Lo que Colo manda al guardar: sin `id` es un alta; con `id`, una edición (el tipo no cambia, RF-2). */
export type BenefitInput = BenefitDraft & { id?: string };
/** Los errores de forma, duplicado y suma de RF-2, y el intento de cambiar el tipo al editar. */
export type SaveBenefitError = BenefitError | { code: "KIND_CHANGE" };

/** RF-6: Colo (y Colo demo) ve todos, también los apagados. Lee sin transacción ni bloqueo. */
export async function listBenefits(deps: BenefitsAdminDeps, actor: Actor): Promise<Result<BenefitRule[], "NOT_ALLOWED">> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return ok(await deps.read((rules) => rules.listAll()));
}

const draftOf = (r: BenefitRule): BenefitDraft => ({ kind: r.kind, n: r.n, percent: r.percent, windowDays: r.windowDays });

/** Solo estos cuatro campos pasan: el formulario no puede colar un estado ni nada más. */
const pick = (i: BenefitInput): BenefitDraft => ({ kind: i.kind, n: i.n, percent: i.percent, windowDays: i.windowDays });

async function record(tx: BenefitsAdminTx, userId: string, accion: BenefitChangeAction, antes: BenefitRule | null, despues: BenefitRule) {
  await tx.audit.record({ area: "beneficios", userId, detail: { accion, antes, despues } });
}

/**
 * RF-2, RF-4, RF-5: alta (sin `id`, queda activo) o edición (el tipo no cambia). Todo en una transacción que empieza
 * bloqueando la fila de ajustes, así dos guardados a la vez se validan con la suma del momento (caso 21). No toca ningún
 * turno ya marcado.
 */
export async function saveBenefit(
  deps: BenefitsAdminDeps,
  actor: Actor,
  input: BenefitInput,
  now: Date,
): Promise<Result<{ id: string }, "NOT_ALLOWED" | "NOT_FOUND" | SaveBenefitError>> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  const draft = pick(input);
  return deps.transaction(async (tx) => {
    const all = await tx.rules.listAll();
    if (input.id === undefined) return addBenefit(tx, actor.userId, all, draft, now);
    const existing = all.find((r) => r.id === input.id);
    if (!existing) return NOT_FOUND;
    if (existing.kind !== draft.kind) return err({ code: "KIND_CHANGE" } as const);
    return editBenefit(tx, actor.userId, all, existing, draft, now);
  });
}

async function addBenefit(
  tx: BenefitsAdminTx,
  userId: string,
  all: BenefitRule[],
  draft: BenefitDraft,
  now: Date,
): Promise<Result<{ id: string }, SaveBenefitError>> {
  const valid = validateBenefit(draft, all, true);
  if (!valid.ok) return valid;
  const id = await tx.rules.insert(draft, true, now);
  if (id === "DUPLICATE") return DUPLICATE;
  await record(tx, userId, "alta", null, { id, ...draft, active: true });
  return ok({ id });
}

async function editBenefit(
  tx: BenefitsAdminTx,
  userId: string,
  all: BenefitRule[],
  existing: BenefitRule,
  draft: BenefitDraft,
  now: Date,
): Promise<Result<{ id: string }, "NOT_FOUND" | SaveBenefitError>> {
  // Un apagado se edita validando solo la forma; duplicado y suma se revisan al encenderlo (RF-3).
  const valid = validateBenefit(draft, all.filter((r) => r.id !== existing.id), existing.active);
  if (!valid.ok) return valid;
  const result = await tx.rules.update(existing.id, { n: draft.n, percent: draft.percent, windowDays: draft.windowDays }, now);
  if (result === "DUPLICATE") return DUPLICATE;
  if (result === "NOT_FOUND") return NOT_FOUND;
  await record(tx, userId, "edicion", existing, { ...existing, n: draft.n, percent: draft.percent, windowDays: draft.windowDays });
  return ok({ id: existing.id });
}

/**
 * RF-3, RF-5: apagar o encender. Apagar nunca falla por la suma ni por duplicado; encender revalida como RF-2. Un
 * beneficio no se borra. Pedir el estado que ya tiene no hace nada (ni se audita).
 */
export async function setBenefitActive(
  deps: BenefitsAdminDeps,
  actor: Actor,
  id: string,
  active: boolean,
  now: Date,
): Promise<Result<void, "NOT_ALLOWED" | "NOT_FOUND" | BenefitError>> {
  if (actor.kind !== "barber") return NOT_ALLOWED;
  return deps.transaction(async (tx) => {
    const all = await tx.rules.listAll();
    const rule = all.find((r) => r.id === id);
    if (!rule) return NOT_FOUND;
    if (rule.active === active) return ok(undefined);
    if (active) {
      // `rule` está apagado, así que `validateBenefit` no lo cuenta entre los demás activos.
      const valid = validateBenefit(draftOf(rule), all, true);
      if (!valid.ok) return valid;
    }
    const result = await tx.rules.setActive(id, active, now);
    if (result === "DUPLICATE") return DUPLICATE;
    if (result === "NOT_FOUND") return NOT_FOUND;
    await record(tx, actor.userId, active ? "encendido" : "apagado", rule, { ...rule, active });
    return ok(undefined);
  });
}
