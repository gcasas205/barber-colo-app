import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CustomerListItem } from "@/modules/customers";
import { CustomerCard } from "./CustomerCard";

const base: CustomerListItem = {
  id: "1", role: "guest", fullName: "Lucas", phone: "+5491138163491" as CustomerListItem["phone"],
  nickname: null, isDemo: false, createdAt: new Date(), linked: [],
};

describe("CustomerCard (RF-19, RF-20)", () => {
  it("muestra nombre, celular y tipo con ícono y palabra; sin cuenta dice \"Sin cuenta\" (spec 005, T9)", () => {
    const html = renderToStaticMarkup(<CustomerCard customer={base} />);
    expect(html).toContain("Lucas");
    expect(html).toContain("11 3816-3491");
    expect(html).toContain("Sin cuenta");
    expect(html).not.toContain("Invitado");
  });

  it("con sobrenombre, lo muestra primero y el nombre al lado", () => {
    const html = renderToStaticMarkup(<CustomerCard customer={{ ...base, role: "holder", nickname: "el de la moto" }} />);
    expect(html.indexOf("el de la moto")).toBeLessThan(html.indexOf("Lucas"));
    expect(html).toContain("Cuenta");
  });

  it("marca los datos de prueba y los perfiles sin celular", () => {
    const html = renderToStaticMarkup(<CustomerCard customer={{ ...base, role: "holder", phone: null, isDemo: true }} />);
    expect(html).toContain("Prueba");
    expect(html).toContain("Sin celular todavía");
  });

  it("pulido D10: el celular y 'Ver ficha' van en una sola fila (la tarjeta pierde una fila de 52 px) y la ficha sigue midiendo 52 px", () => {
    const html = renderToStaticMarkup(<CustomerCard customer={base} />);
    const row = html.match(/<div[^>]*data-slot="contacto"[^>]*>([\s\S]*?)<\/div>/)![1]!;
    expect(row).toContain("11 3816-3491");
    expect(row).toContain('href="/colo/clientes/1"');
    expect(row).toContain("min-h-[52px]");
    expect(row).toContain("Ver ficha");
    expect(html).not.toContain("min-h-[44px]");
  });

  it("muestra lo que se le pase para vincular o desvincular (spec 005, T9)", () => {
    const html = renderToStaticMarkup(<CustomerCard customer={base} linking={<p>vincular acá</p>} />);
    expect(html).toContain("vincular acá");
  });
});
