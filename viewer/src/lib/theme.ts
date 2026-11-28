import { create } from "zustand";

export type Theme = "light" | "dark";

const KEY = "dg-theme";

function initial(): Theme {
  if (typeof window === "undefined") return "light";
  const fromUrl = new URLSearchParams(window.location.search).get("theme");
  const saved = fromUrl ?? window.localStorage.getItem(KEY);
  // Light is the default on purpose (DESIGN.md §4: best on projectors), not the OS setting.
  return saved === "dark" ? "dark" : "light";
}

function apply(theme: Theme) {
  if (typeof document !== "undefined")
    document.documentElement.dataset.theme = theme;
}

type ThemeState = { theme: Theme; toggle: () => void };

export const useTheme = create<ThemeState>((set, get) => {
  const theme = initial();
  apply(theme);
  return {
    theme,
    toggle: () => {
      const next: Theme = get().theme === "dark" ? "light" : "dark";
      apply(next);
      window.localStorage.setItem(KEY, next);
      set({ theme: next });
    },
  };
});
