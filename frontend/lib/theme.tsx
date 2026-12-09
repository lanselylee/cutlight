"use client";
/**
 * The editor's two looks, after Monet's water lilies at two times of day: `dusk` (dark pond) and `morning` (light
 * mist). The colours are CSS variables in app/globals.css; a page root sets `data-theme={useTheme()}`.
 */
import {Moon, Sun} from "lucide-react";
import {useEffect, useSyncExternalStore} from "react";
import {tx} from "./i18n";

export type Theme = "dusk" | "morning";
const KEY = "aicut.theme";

let current: Theme = "dusk"; // what the server renders; the stored choice is read after the first render
let loaded = false;
const subs = new Set<() => void>();

export function setTheme(t: Theme) {
  if (t === current) return;
  current = t;
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* private window: just do not remember */
  }
  subs.forEach((f) => f());
}

function subscribe(f: () => void) {
  subs.add(f);
  return () => subs.delete(f);
}

export function useTheme(): Theme {
  const theme = useSyncExternalStore(subscribe, () => current, () => "dusk" as Theme);
  useEffect(() => {
    if (loaded) return;
    loaded = true;
    try {
      const s = localStorage.getItem(KEY);
      if (s === "dusk" || s === "morning") setTheme(s);
    } catch {
      /* ignore */
    }
  }, []);
  return theme;
}

/** 清晨 / 黄昏, next to the language switch. */
export function ThemeSwitch() {
  const theme = useTheme();
  const btn = (t: Theme, Icon: typeof Sun, label: string) => (
    <button
      key={t}
      data-tip={tx(label)}
      data-tip-side="bottom"
      aria-label={tx(label)}
      onClick={(e) => {
        setTheme(t);
        e.currentTarget.blur();
      }}
      className={`grid h-6 w-7 place-items-center rounded-[5px] transition-colors ${theme === t ? "bg-ed-hover text-accent-ink ring-1 ring-ed-line2" : "text-ed-mute hover:text-ed-sub"}`}
    >
      <Icon size={13} />
    </button>
  );
  return (
    <div className="flex rounded-md bg-ed-bg p-0.5 ring-1 ring-ed-line">
      {btn("morning", Sun, "清晨（浅色）")}
      {btn("dusk", Moon, "黄昏（深色）")}
    </div>
  );
}
