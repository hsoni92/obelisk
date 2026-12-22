export const THEME_STORAGE_KEY = "obelisk-admin-theme";
export const THEME_CHANGE_EVENT = "obelisk-theme";
export const ACCENT_STORAGE_KEY = "obelisk-admin-accent";
export const ACCENT_CHANGE_EVENT = "obelisk-accent";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
export const ACCENT_IDS = [
  "default",
  "cyan",
  "amber",
  "violet",
  "sapphire",
  "emerald",
  "rose",
  "graphite",
  "copper",
] as const;
export type AccentColor = (typeof ACCENT_IDS)[number];

export function isAccentColor(value: string | null): value is AccentColor {
  return value !== null && (ACCENT_IDS as readonly string[]).includes(value);
}

export function readAccent(): AccentColor {
  if (typeof window === "undefined") return "default";
  try {
    const stored = localStorage.getItem(ACCENT_STORAGE_KEY);
    return isAccentColor(stored) ? stored : "default";
  } catch {
    return "default";
  }
}

export function applyAccent(accent: AccentColor) {
  if (accent === "default") {
    document.documentElement.removeAttribute("data-accent");
  } else {
    document.documentElement.setAttribute("data-accent", accent);
  }
}

export function setAccent(accent: AccentColor) {
  localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  applyAccent(accent);
  window.dispatchEvent(new Event(ACCENT_CHANGE_EVENT));
}

export function subscribeAccent(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(ACCENT_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(ACCENT_CHANGE_EVENT, onChange);
  };
}

export function isThemeMode(value: string | null): value is ThemeMode {
  return value === "light" || value === "dark" || value === "system";
}

export function readTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeMode(stored) ? stored : "light";
  } catch {
    return "light";
  }
}

export function systemPrefersDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === "system") return systemPrefersDark() ? "dark" : "light";
  return mode;
}

export function applyTheme(mode: ThemeMode) {
  const resolved = resolveTheme(mode);
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.style.colorScheme = resolved;
}

export function setTheme(mode: ThemeMode) {
  localStorage.setItem(THEME_STORAGE_KEY, mode);
  applyTheme(mode);
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

export function subscribeTheme(onChange: () => void) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onMedia = () => {
    if (readTheme() === "system") onChange();
  };
  window.addEventListener("storage", onChange);
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  media.addEventListener("change", onMedia);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
    media.removeEventListener("change", onMedia);
  };
}

/** Runs before paint so the saved theme does not flash light first. */
export const themeInitScript = `(function(){try{var s=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var m=s==="dark"||s==="system"?s:"light";var d=m==="dark"||(m==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light";var a=localStorage.getItem(${JSON.stringify(ACCENT_STORAGE_KEY)});if(a&&a!=="default"&&${JSON.stringify(ACCENT_IDS)}.indexOf(a)>-1){document.documentElement.setAttribute("data-accent",a);}}catch(e){}})();`;
