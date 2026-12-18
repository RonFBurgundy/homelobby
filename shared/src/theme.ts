import { z } from "zod";

/** The themeable colour tokens, in the order the UI documents them (see docs/UI_KIT.md). */
export const THEME_COLOR_KEYS = [
  "canvas",
  "surface",
  "elevated",
  "card",
  "card-hover",
  "border-subtle",
  "border-default",
  "text-primary",
  "text-secondary",
  "text-muted",
  "accent",
  "success",
  "error",
  "info",
] as const;

export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

/** Only a six-digit hex colour is ever accepted, so a stored value can never carry CSS. */
const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Must be a #rrggbb colour")
  .transform((value) => value.toLowerCase());

const colorShape = Object.fromEntries(
  THEME_COLOR_KEYS.map((key) => [key, HexColorSchema.optional()]),
) as {
  readonly [K in ThemeColorKey]: z.ZodOptional<typeof HexColorSchema>;
};

/** Missing keys fall back to DEFAULT_THEME_COLORS. Unknown keys are rejected. */
export const ThemeColorsSchema = z.object(colorShape).strict();
export type ThemeColors = z.infer<typeof ThemeColorsSchema>;

export const ThemeSchema = z.object({
  colors: ThemeColorsSchema,
  updatedAt: z.string().nullable(),
});
export type Theme = z.infer<typeof ThemeSchema>;

/** Defaults equal the `--c-*` channel triples in frontend/src/index.css (Obsidian & Amber). */
export const DEFAULT_THEME_COLORS: Readonly<Record<ThemeColorKey, string>> = {
  canvas: "#0a0a0a",
  surface: "#121212",
  elevated: "#181818",
  card: "#141414",
  "card-hover": "#1c1c1c",
  "border-subtle": "#222222",
  "border-default": "#2a2a2a",
  "text-primary": "#ffffff",
  "text-secondary": "#a3a3a3",
  "text-muted": "#666666",
  accent: "#e5a00d",
  success: "#22c55e",
  error: "#ef4444",
  info: "#60a5fa",
};

export interface ThemePreset {
  readonly id: string;
  readonly label: string;
  /** Full resolved palette; presets are one-click fills for the picker, never stored by id. */
  readonly colors: Readonly<Record<ThemeColorKey, string>>;
}

/** Built-in palettes. The first is the default theme; every preset must pass THEME_CONTRAST_RULES. */
export const THEME_PRESETS: readonly ThemePreset[] = [
  {
    id: "obsidian-amber",
    label: "Obsidian & Amber",
    colors: DEFAULT_THEME_COLORS,
  },
  {
    id: "midnight-blue",
    label: "Midnight Blue",
    colors: {
      canvas: "#070b14",
      surface: "#0d1422",
      elevated: "#131c2f",
      card: "#0e1626",
      "card-hover": "#16213a",
      "border-subtle": "#1a2438",
      "border-default": "#243250",
      "text-primary": "#f4f7ff",
      "text-secondary": "#a4b0c8",
      "text-muted": "#6b7a99",
      accent: "#4d8dff",
      success: "#22c55e",
      error: "#ef4444",
      info: "#7dd3fc",
    },
  },
  {
    id: "forest-green",
    label: "Forest Green",
    colors: {
      canvas: "#070d09",
      surface: "#0e1711",
      elevated: "#142019",
      card: "#0f1a13",
      "card-hover": "#17261c",
      "border-subtle": "#1b2a20",
      "border-default": "#26402f",
      "text-primary": "#f3fbf5",
      "text-secondary": "#a3bba9",
      "text-muted": "#6b8572",
      accent: "#3ddc84",
      success: "#4ade80",
      error: "#f06060",
      info: "#60a5fa",
    },
  },
];

export interface ThemeContrastRule {
  readonly foreground: ThemeColorKey;
  readonly background: ThemeColorKey;
  readonly minRatio: number;
}

export const THEME_CONTRAST_RULES: readonly ThemeContrastRule[] = [
  { foreground: "text-primary", background: "canvas", minRatio: 4.5 },
  { foreground: "text-secondary", background: "canvas", minRatio: 3 },
  { foreground: "accent", background: "canvas", minRatio: 3 },
];

function channel(hex: string, offset: number): number {
  const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return (
    0.2126 * channel(hex, 1) +
    0.7152 * channel(hex, 3) +
    0.0722 * channel(hex, 5)
  );
}

/** WCAG 2.x contrast ratio between two #rrggbb colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function resolveThemeColors(
  colors: ThemeColors,
): Record<ThemeColorKey, string> {
  const resolved: Record<ThemeColorKey, string> = { ...DEFAULT_THEME_COLORS };
  for (const key of THEME_COLOR_KEYS) {
    const value = colors[key];
    if (value !== undefined) resolved[key] = value;
  }
  return resolved;
}

/** Returns the rules the colours (merged over defaults) fail, with the measured ratio. */
export function findThemeContrastFailures(
  colors: ThemeColors,
): readonly (ThemeContrastRule & { readonly ratio: number })[] {
  const resolved = resolveThemeColors(colors);
  return THEME_CONTRAST_RULES.flatMap((rule) => {
    const ratio = contrastRatio(
      resolved[rule.foreground],
      resolved[rule.background],
    );
    return ratio < rule.minRatio ? [{ ...rule, ratio }] : [];
  });
}
