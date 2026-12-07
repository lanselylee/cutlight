"use client";
/**
 * The editor's two languages. Chinese is written in the code itself and is the key; `EN` (lib/i18n-en.ts) maps it to
 * English. So `tx("导出")` is "导出" or "Export", and text with no English entry yet stays Chinese instead of breaking.
 * Values the person saves (note tags, caption style keys) stay Chinese in the files; only what is shown changes.
 *
 *   tx("已保存（旧版本在 {backup}）", {backup: r.backup})
 *
 * Components call `useLang()` so they redraw when the language is switched.
 */
import {useEffect, useSyncExternalStore} from "react";
import {EN} from "./i18n-en";

export type Lang = "zh" | "en";
const KEY = "aicut.lang";

let current: Lang = "zh"; // the server render and the first client render are Chinese; the stored choice comes after
let loaded = false;
const subs = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

export function setLang(l: Lang) {
  if (l === current) return;
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* private window: just do not remember */
  }
  if (typeof document !== "undefined") document.documentElement.lang = l === "zh" ? "zh-CN" : "en";
  subs.forEach((f) => f());
}

function subscribe(f: () => void) {
  subs.add(f);
  return () => subs.delete(f);
}

/** The language now; redraws the component when it changes. */
export function useLang(): Lang {
  const lang = useSyncExternalStore(subscribe, getLang, () => "zh" as Lang);
  useEffect(() => {
    if (loaded) return;
    loaded = true;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(KEY);
    } catch {
      /* ignore */
    }
    // first visit: follow the browser
    const want = stored === "en" || stored === "zh" ? stored : navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
    setLang(want);
  }, []);
  return lang;
}

/** The text in the current language, with {name} filled from `vars`. */
export function tx(zh: string, vars?: Record<string, string | number>): string {
  const s = current === "en" ? EN[zh] ?? zh : zh;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

/** Joins a list the way the language does: 「、」 in Chinese, ", " in English. */
export function txList(items: string[]): string {
  return items.join(current === "en" ? ", " : "、");
}

/** 中 / EN switch for the editor's header. */
export function LangSwitch({className = ""}: {className?: string}) {
  const lang = useLang();
  const btn = (l: Lang, label: string) => (
    <button
      key={l}
      onClick={(e) => {
        setLang(l);
        (e.currentTarget as HTMLButtonElement).blur(); // keep keys going to the editor
      }}
      className={`h-6 rounded-[5px] px-2 text-[11px] font-semibold transition-colors ${lang === l ? "bg-ed-hover text-ed-text ring-1 ring-ed-line2" : "text-ed-mute hover:text-ed-sub"}`}
    >
      {label}
    </button>
  );
  return (
    <div className={`flex rounded-md bg-ed-bg p-0.5 ring-1 ring-ed-line ${className}`} title="Language / 语言">
      {btn("zh", "中")}
      {btn("en", "EN")}
    </div>
  );
}
