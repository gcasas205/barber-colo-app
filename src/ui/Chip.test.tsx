import { Check } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Chip } from "./Chip";
import { StatusMark } from "./StatusMark";

const html = renderToStaticMarkup;

describe("Chip: pastilla con ícono y palabra (el color nunca va solo)", () => {
  it.each([
    ["ok", "bg-ok-fondo text-ok"],
    ["espera", "bg-espera-fondo text-espera"],
    ["alerta", "bg-alerta-fondo text-alerta"],
    ["neutro", "bg-neutro-fondo text-neutro"],
  ] as const)("el tono %s pinta con sus tokens", (tone, classes) => {
    const markup = html(<Chip tone={tone} icon={Check}>Listo</Chip>);
    expect(markup).toContain(classes);
    expect(markup).toMatch(/<svg[^>]*aria-hidden="true"[^>]*>.*<\/svg>Listo<\/span>$/); // ícono decorativo y después la palabra
  });

  it("no se parte en dos renglones y acepta clases extra", () => {
    const markup = html(<Chip tone="ok" icon={Check} className="mt-1">Listo</Chip>);
    expect(markup).toContain("whitespace-nowrap");
    expect(markup).toContain("mt-1");
  });

  it("StatusMark se arma con Chip: mismo aspecto", () => {
    expect(html(<StatusMark status="confirmed" />)).toBe(html(<Chip tone="ok" icon={Check}>Confirmado</Chip>));
  });
});
