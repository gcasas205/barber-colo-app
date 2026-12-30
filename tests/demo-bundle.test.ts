import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { clientReachable, isClientFile, leaksToClient, runtimeImports } from "./architecture/client-secrets";

// Hallazgo S-01: las contraseñas y los correos de las cuentas de prueba no pueden viajar en el JavaScript del
// navegador, con la demo activa o apagada. Los botones de prueba mandan una clave y el servidor resuelve el resto.

vi.mock("server-only", () => ({}));

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Las cuentas de prueba (D-11): correos y contraseñas fijas, las mismas de supabase/seed.sql. */
const DEMO_PASSWORDS = ["colo1234", "cliente1234"];
const DEMO_EMAILS = ["colo@example.com", "cliente1@example.com", "cliente2@example.com"];

describe("lo que llega al navegador (S-01)", () => {
  it("ningún archivo que empieza con \"use client\" contiene las contraseñas ni los correos de las cuentas de prueba", () => {
    expect(leaksToClient(ROOT, [...DEMO_PASSWORDS, ...DEMO_EMAILS], true)).toEqual([]);
  });

  it("las contraseñas no están en ningún archivo que un componente cliente importe, ni de lejos", () => {
    expect(leaksToClient(ROOT, DEMO_PASSWORDS)).toEqual([]);
  });

  it("la lista de este test es la de las cuentas reales del servidor (si cambia una contraseña, el test sigue midiendo la buena)", async () => {
    const { DEMO_KEYS, demoLogin } = await import("@/server/auth/demo-logins");
    const real = DEMO_KEYS.map((k) => demoLogin(k)!);
    expect(new Set(real.map((l) => l.password))).toEqual(new Set(DEMO_PASSWORDS));
    expect(new Set(real.map((l) => l.email))).toEqual(new Set(DEMO_EMAILS));
  });

  it("las contraseñas viven en un archivo `server-only`: importarlo desde el cliente rompe el build", () => {
    const code = readFileSync(path.join(ROOT, "src/server/auth/demo-logins.ts"), "utf8");
    expect(code.trimStart().startsWith('import "server-only";')).toBe(true);
    expect(DEMO_PASSWORDS.every((p) => code.includes(p))).toBe(true);
  });

  it("mide algo: encuentra los componentes cliente de la app", () => {
    const reached = clientReachable(ROOT);
    expect(reached.size).toBeGreaterThan(20);
    expect([...reached.keys()]).toContain("src/app/ingresar/GuestForm.tsx");
  });
});

/** Una carpeta `src/` armada a mano para probar el detector. */
function project(files: Record<string, string>): { root: string; done: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), "bundle-"));
  for (const [file, code] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), code);
  }
  return { root, done: () => rmSync(root, { recursive: true, force: true }) };
}

describe("el detector", () => {
  it("reconoce \"use client\" solo como primera sentencia, con comentarios antes", () => {
    expect(isClientFile('"use client";\nexport const a = 1;')).toBe(true);
    expect(isClientFile("'use client'\nexport const a = 1;")).toBe(true);
    expect(isClientFile('// pantalla\n/** doc */\n"use client";\nexport const a = 1;')).toBe(true);
    expect(isClientFile('import x from "y";\n"use client";')).toBe(false);
    expect(isClientFile('const a = "use client";')).toBe(false);
    expect(isClientFile('"use server";\nexport async function a() {}')).toBe(false);
  });

  it("ignora los imports de solo tipos, que no viajan", () => {
    const code = 'import type { A } from "./a";\nimport { b } from "./b";\nexport type { C } from "./c";\nexport { d } from "./d";';
    expect(runtimeImports(code)).toEqual(["./b", "./d"]);
  });

  it("encuentra un secreto escrito en el componente cliente", () => {
    const p = project({ "src/app/Form.tsx": '"use client";\nconst PASSWORD = "colo1234";' });
    try {
      expect(leaksToClient(p.root, ["colo1234"])).toEqual([{ file: "src/app/Form.tsx", secret: "colo1234", via: "src/app/Form.tsx" }]);
    } finally {
      p.done();
    }
  });

  it("encuentra un secreto que llega por un archivo común (relativo, con alias o por carpeta con index)", () => {
    const p = project({
      "src/app/Form.tsx": '"use client";\nimport { A } from "./a";\nimport { B } from "@/shared/b";\nimport { C } from "@/shared/c";',
      "src/app/a.ts": 'export const A = "secreto-a";',
      "src/shared/b.ts": 'export const B = "secreto-b";',
      "src/shared/c/index.ts": 'export const C = "secreto-c";',
    });
    try {
      const found = leaksToClient(p.root, ["secreto-a", "secreto-b", "secreto-c"]);
      expect(found.map((l) => `${l.file} ${l.secret}`).sort()).toEqual([
        "src/app/a.ts secreto-a",
        "src/shared/b.ts secreto-b",
        "src/shared/c/index.ts secreto-c",
      ]);
      expect(new Set(found.map((l) => l.via))).toEqual(new Set(["src/app/Form.tsx"]));
    } finally {
      p.done();
    }
  });

  it("no acusa lo que queda en el servidor, ni lo que el cliente importa solo como tipo", () => {
    const p = project({
      "src/server/demo.ts": 'import "server-only";\nexport const PASSWORD = "colo1234";',
      "src/app/actions.ts": '"use server";\nimport { PASSWORD } from "@/server/demo";\nexport async function enter() { return PASSWORD; }',
      "src/app/Form.tsx": '"use client";\nimport type { Creds } from "@/server/demo";\nimport { enter } from "./actions";\nexport const F = enter;',
    });
    try {
      expect(leaksToClient(p.root, ["colo1234"])).toEqual([]);
    } finally {
      p.done();
    }
  });
});
