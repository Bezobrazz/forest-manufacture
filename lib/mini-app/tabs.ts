export const MINI_APP_TABS = [
  "entry",
  "commerce",
  "operations",
  "expenses",
  "warehouse",
  "orders",
] as const;

export type MiniAppTab = (typeof MINI_APP_TABS)[number];

export function isMiniAppTab(value: string | null | undefined): value is MiniAppTab {
  return !!value && (MINI_APP_TABS as readonly string[]).includes(value);
}
