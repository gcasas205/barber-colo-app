export type ProfileDefaults = { name: string; phone: string; birthDay: number | null; birthMonth: number | null };

/** Los valores del formulario de Mi perfil tal como se enviaron (día y mes vacíos = null). */
export const typedOf = (form: FormData): ProfileDefaults => ({
  name: String(form.get("name") ?? ""),
  phone: String(form.get("phone") ?? ""),
  birthDay: Number(form.get("birthDay")) || null,
  birthMonth: Number(form.get("birthMonth")) || null,
});
