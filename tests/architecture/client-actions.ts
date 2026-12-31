import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Acciones del servidor desde el cliente (MEMORY.md, S-07): en React 19, un `await` que falla por la red dentro de una
 * transición llega al error boundary y la persona pierde lo que estaba haciendo. Todo componente con `"use client"`
 * tiene que correr sus acciones con `useGuardedAction` (o `attempt`/`guarded`), no con un `useTransition` pelado.
 */

/**
 * Componentes que ya manejan el corte de red a su manera (revisados a mano). Para sumar uno acá, explicá por qué.
 * Ruta relativa a la raíz del repo.
 */
export const OWN_HANDLING: Record<string, string> = {
  "src/app/_sesion/useGuardedAction.ts": "es el hook mismo",
  "src/app/avisos/AvisosCard.tsx": "cada acción va con `try/catch` o `.catch` (el permiso y la suscripción push)",
  "src/app/colo/CustomerList.tsx": "`attempt` en 'Ver más'",
  "src/app/colo/clientes/CustomerFileView.tsx": "`attempt` en bloquear y desbloquear",
  "src/app/colo/Linking.tsx": "`.catch` en vincular, desvincular y aprobar o rechazar",
  "src/app/t/LinkClient.tsx": "`try/catch` al abrir y `.catch` (NETWORK) en cancelar, cambiar y confirmar",
  "src/app/t/LinkContent.tsx": "las acciones le llegan por `api` y LinkClient las envuelve con `.catch` (NETWORK)",
};

/** Los edita otro agente a la vez (el ingreso) o no son de la app (prototipo de diseño). */
const SKIPPED = ["src/app/ingresar/", "src/app/prototipo/"];

export type Finding = { file: string; rule: string };

const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const isClient = (source: string) => /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/.*\n\s*)*["']use client["']/.test(source);

/** Nombres (no tipos) que el archivo importa de un módulo de acciones del servidor (`./actions`, `./agenda-actions`…). */
export function importedActions(source: string): string[] {
  const names: string[] = [];
  for (const m of source.matchAll(/import\s+(?!type\b)\{([^}]*)\}\s*from\s*["'][^"']*actions["']/g)) {
    for (const part of (m[1] ?? "").split(",")) {
      const spec = part.trim();
      if (!spec || spec.startsWith("type ")) continue;
      names.push(spec.split(/\s+as\s+/).pop()!.trim());
    }
  }
  return names;
}

/** Lo que está mal en un componente cliente: transición pelada o `await` directo de una acción importada. */
export function unguardedActions(file: string, source: string): Finding[] {
  if (!isClient(source) || file in OWN_HANDLING || SKIPPED.some((s) => file.startsWith(s))) return [];
  const code = stripComments(source);
  const found: Finding[] = [];
  if (/\buseTransition\b/.test(code)) found.push({ file, rule: "usa `useTransition` pelado: usá `useGuardedAction` (src/app/_sesion)" });
  for (const name of importedActions(code)) {
    // `await name(…)` directo, o `await (condición ? name(…) : otra(…))` (la acción elegida con un ternario).
    if (new RegExp(`\\bawait\\s+${name}\\s*\\(|\\bawait\\s*\\([^;\\n]*\\b${name}\\s*\\(`).test(code))
      found.push({ file, rule: `espera la acción \`${name}\` sin envolverla: \`await call(() => ${name}(…))\`` });
    if (new RegExp(`\\buseActionState\\s*(?:<[^()]*>)?\\(\\s*${name}\\b`).test(code))
      found.push({ file, rule: `pasa la acción \`${name}\` pelada a useActionState: \`guardedForm(${name}, …)\`` });
  }
  return found;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/** Todo `src/app` (relativo a la raíz del repo). */
export function findUnguardedClientActions(root: string): Finding[] {
  return walk(path.join(root, "src/app")).flatMap((abs) => {
    const file = path.relative(root, abs).split(path.sep).join("/");
    return unguardedActions(file, readFileSync(abs, "utf8"));
  });
}
