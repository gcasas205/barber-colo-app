import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findUnguardedClientActions, importedActions, OWN_HANDLING, unguardedActions } from "./architecture/client-actions";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const files = (source: string, file = "src/app/x/Y.tsx") => unguardedActions(file, source).map((f) => f.rule);

describe("acciones del servidor desde componentes cliente (S-07)", () => {
  it("ningún componente cliente corre una acción con un useTransition pelado ni con un await sin envolver", () => {
    // Si falla: migrar el componente a `useGuardedAction` (src/app/_sesion/useGuardedAction.ts).
    const found = findUnguardedClientActions(ROOT);
    expect(found.map((f) => `${f.file}: ${f.rule}`)).toEqual([]);
  });

  it("los componentes con manejo propio siguen existiendo (si no, sacarlos de la lista)", () => {
    for (const file of Object.keys(OWN_HANDLING)) expect(existsSync(path.join(ROOT, file)), file).toBe(true);
  });
});

describe("el detector", () => {
  const client = (body: string) => `"use client";\nimport { useTransition } from "react";\n${body}`;

  it("detecta useTransition en un componente cliente", () => {
    expect(files(client("const [p, run] = useTransition();"))).toHaveLength(1);
  });

  it("no mira los componentes del servidor ni los comentarios", () => {
    expect(files("const [p, run] = useTransition();")).toEqual([]);
    expect(files(`"use client";\n// antes usaba useTransition\n/* useTransition */\nconst a = 1;`)).toEqual([]);
  });

  it("detecta el await directo de una acción importada, pero no de un tipo ni de otra función", () => {
    const src = `"use client";\nimport { saveAction, type SaveResult } from "./actions";\nimport { cancelTurnoAction as cancel } from "../colo/agenda-actions";\n`;
    expect(files(`${src}const r = await saveAction(1);`)).toHaveLength(1);
    expect(files(`${src}const r = await cancel(1);`)).toHaveLength(1);
    expect(files(`${src}const r = await call(() => saveAction(1));`)).toEqual([]);
    expect(files(`${src}const r: SaveResult = await other(1);`)).toEqual([]);
  });

  it("detecta el await de una acción elegida con una condición, que la regla simple no ve", () => {
    const src = `"use client";\nimport { signOut, signOutEverywhere } from "../ingresar/actions";\n`;
    expect(files(`${src}await (everywhere ? signOutEverywhere() : signOut(form));`)).toHaveLength(2);
    expect(files(`${src}await call(() => (everywhere ? signOutEverywhere() : signOut(form)));`)).toEqual([]);
  });

  it("detecta una acción pasada pelada a useActionState (con o sin tipos), pero no envuelta", () => {
    const src = `"use client";\nimport { saveProfileAction } from "./actions";\n`;
    expect(files(`${src}useActionState<State, FormData>(saveProfileAction, {});`)).toHaveLength(1);
    expect(files(`${src}useActionState(saveProfileAction, {});`)).toHaveLength(1);
    expect(files(`${src}useActionState<State, FormData>(guardedForm(saveProfileAction, fail), {});`)).toEqual([]);
  });

  it("reconoce los nombres importados, sin los tipos", () => {
    expect(importedActions(`import { a, type B, c as d } from "./actions";\nimport type { E } from "./x-actions";\nimport { f } from "./otro";`)).toEqual(["a", "d"]);
  });

  it("deja pasar a los que ya manejan la red a su manera", () => {
    for (const file of Object.keys(OWN_HANDLING)) expect(files(client("useTransition();"), file)).toEqual([]);
  });

  it("revisa también el ingreso (antes lo salteaba): una acción pelada ahí es un hallazgo", () => {
    const src = `"use client";\nimport { signInAsGuest } from "./actions";\n`;
    expect(files(`${src}useActionState<S, FormData>(signInAsGuest, {});`, "src/app/ingresar/GuestForm.tsx")).toHaveLength(1);
    expect(files(`${src}useActionState<S, FormData>(guardedForm(signInAsGuest, fail), {});`, "src/app/ingresar/GuestForm.tsx")).toEqual([]);
  });

  it("solo el prototipo de diseño queda afuera", () => {
    expect(files(client("useTransition();"), "src/app/prototipo/x/Y.tsx")).toEqual([]);
    expect(files(client("useTransition();"), "src/app/ingresar/Y.tsx")).toHaveLength(1);
  });
});
