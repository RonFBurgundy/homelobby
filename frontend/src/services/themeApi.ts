import { ThemeSchema, type Theme, type ThemeColors } from "@homelobby/shared";
import { requestJson } from "./trackseerrApi";

export async function fetchTheme(
  fetchImpl: typeof fetch = fetch,
): Promise<Theme> {
  const data = await requestJson("/api/theme", { method: "GET" }, fetchImpl);
  return ThemeSchema.parse(data);
}

/** Replaces the whole override set; send only keys that differ from the defaults. */
export async function saveAdminTheme(
  colors: ThemeColors,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Theme> {
  const data = await requestJson(
    "/api/admin/theme",
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ colors }),
    },
    fetchImpl,
  );
  return ThemeSchema.parse(data);
}

export async function resetAdminTheme(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Theme> {
  const data = await requestJson(
    "/api/admin/theme",
    { method: "DELETE", headers: { "X-CSRF-Token": csrfToken } },
    fetchImpl,
  );
  return ThemeSchema.parse(data);
}
