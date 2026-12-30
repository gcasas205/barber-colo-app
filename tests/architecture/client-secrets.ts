import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { extractImports, resolveImport } from "./rules";

/**
 * Qué llega al navegador (hallazgo S-01 de la auditoría): todo archivo `"use client"` y todo lo que importa, de
 * forma directa o a través de otros archivos. Es un cálculo sobre el código fuente, no sobre el build (`next build`
 * tarda y necesita la red): si un secreto aparece en un archivo alcanzable desde un componente cliente, viaja en el
 * JavaScript de la página.
 */

const SOURCE_RE = /\.(ts|tsx)$/;

/** Una directiva ("use client", "use server") tiene que ser la primera sentencia del archivo (solo comentarios antes). */
function hasDirective(code: string, directive: string): boolean {
  const body = code.replace(/^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/, "");
  return new RegExp(`^(["'])${directive}\\1`).test(body);
}

export const isClientFile = (code: string): boolean => hasDirective(code, "use client");

/** Las Server Actions: Next las reemplaza en el cliente por una referencia; su código y sus imports se quedan en el servidor. */
export const isServerActionsFile = (code: string): boolean => hasDirective(code, "use server");

/** Los `import type` y `export type … from` no llegan al navegador: se borran antes de leer los imports. */
const TYPE_ONLY_RE = /(?:import|export)\s+type\s[^'"]*?from\s*["'][^"']+["']/g;

/** Imports que sí viajan: los de valores, sin los de solo tipos. */
export const runtimeImports = (code: string): string[] => extractImports(code.replace(TYPE_ONLY_RE, ""));

/** Los archivos de `src/` (sin tests), con su ruta relativa a la raíz. */
export function sourceFiles(root: string, dir = "src"): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory() || (e.isSymbolicLink() && statSync(path.join(root, rel)).isDirectory())) return sourceFiles(root, rel);
    return SOURCE_RE.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [rel] : [];
  });
}

/** Ruta real del archivo que importa `spec` desde `from` (con o sin extensión, o una carpeta con index). */
function resolveFile(root: string, from: string, spec: string): string | null {
  const base = resolveImport(from, spec);
  if (!base) return null;
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
  return candidates.find((c) => SOURCE_RE.test(c) && existsSync(path.join(root, c))) ?? null;
}

/**
 * Los archivos que llegan al navegador, cada uno con el componente cliente desde el que se alcanza. Con `direct`, solo
 * los componentes cliente mismos (los archivos que empiezan con `"use client"`).
 */
export function clientReachable(root: string, direct = false): Map<string, string> {
  const reached = new Map<string, string>();
  const visit = (file: string, entry: string) => {
    if (reached.has(file)) return;
    const code = readFileSync(path.join(root, file), "utf8");
    if (isServerActionsFile(code)) return;
    reached.set(file, entry);
    if (direct) return;
    for (const spec of runtimeImports(code)) {
      const next = resolveFile(root, file, spec);
      if (next) visit(next, entry);
    }
  };
  for (const file of sourceFiles(root)) {
    if (isClientFile(readFileSync(path.join(root, file), "utf8"))) visit(file, file);
  }
  return reached;
}

export type Leak = { file: string; secret: string; via: string };

/** Los archivos que llegan al navegador y contienen alguno de los textos dados (con `direct`, solo los componentes cliente). */
export function leaksToClient(root: string, secrets: readonly string[], direct = false): Leak[] {
  return [...clientReachable(root, direct)].flatMap(([file, via]) => {
    const code = readFileSync(path.join(root, file), "utf8");
    return secrets.filter((s) => code.includes(s)).map((secret) => ({ file, secret, via }));
  });
}
