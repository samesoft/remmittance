import { cookies } from "next/headers";
import { principalFromCookie, type Principal } from "./api";

export async function rememberedPrincipal(): Promise<Principal | null> {
  const jar = await cookies();
  return principalFromCookie(jar.get("remit_principal")?.value);
}
