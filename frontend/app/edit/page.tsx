"use client";
import Link from "next/link";
import {useEffect, useState} from "react";
import {Clapperboard, Clock, FolderOpen, LoaderCircle, TriangleAlert} from "lucide-react";
import {listProjects} from "@/lib/film/api";
import {LangSwitch, getLang, tx, useLang} from "@/lib/i18n";
import {LilyMark} from "@/components/editor/Lily";
import {ThemeSwitch, useTheme} from "@/lib/theme";

/** Card covers: patches of the pond in Monet's colours, one mood per project. */
const PONDS = [
  "radial-gradient(55% 50% at 28% 32%, rgba(227,154,174,.55), transparent 70%), radial-gradient(50% 45% at 76% 72%, rgba(134,173,124,.55), transparent 70%), linear-gradient(135deg,#2b5466,#183039)",
  "radial-gradient(50% 45% at 70% 30%, rgba(230,194,120,.5), transparent 70%), radial-gradient(55% 50% at 25% 75%, rgba(169,154,216,.55), transparent 70%), linear-gradient(135deg,#34506a,#1b2d3d)",
  "radial-gradient(50% 45% at 35% 70%, rgba(227,154,174,.45), transparent 70%), radial-gradient(60% 50% at 72% 30%, rgba(111,159,192,.55), transparent 70%), linear-gradient(135deg,#27504a,#15302b)",
  "radial-gradient(55% 50% at 60% 60%, rgba(169,154,216,.5), transparent 70%), radial-gradient(45% 40% at 22% 28%, rgba(134,173,124,.5), transparent 70%), linear-gradient(135deg,#3b4a6b,#1d2638)",
];
/** The same moods in morning light. */
const PONDS_MORNING = [
  "radial-gradient(55% 50% at 28% 32%, rgba(236,170,188,.7), transparent 70%), radial-gradient(50% 45% at 76% 72%, rgba(150,190,140,.7), transparent 70%), linear-gradient(135deg,#cfe0e4,#e6ece4)",
  "radial-gradient(50% 45% at 70% 30%, rgba(246,220,160,.8), transparent 70%), radial-gradient(55% 50% at 25% 75%, rgba(180,166,226,.7), transparent 70%), linear-gradient(135deg,#d6dfea,#ece9ef)",
  "radial-gradient(50% 45% at 35% 70%, rgba(236,170,188,.6), transparent 70%), radial-gradient(60% 50% at 72% 30%, rgba(150,196,214,.75), transparent 70%), linear-gradient(135deg,#d3e4dd,#e9efe6)",
  "radial-gradient(55% 50% at 60% 60%, rgba(180,166,226,.7), transparent 70%), radial-gradient(45% 40% at 22% 28%, rgba(150,190,140,.65), transparent 70%), linear-gradient(135deg,#dcdde9,#eceee8)",
];

/** "3 days ago" in the language shown. */
function ago(seconds: number): string {
  const rtf = new Intl.RelativeTimeFormat(getLang() === "zh" ? "zh-CN" : "en", {numeric: "auto"});
  const d = seconds - Date.now() / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, size] of units) if (Math.abs(d) >= size) return rtf.format(Math.round(d / size), unit);
  return rtf.format(Math.round(d), "second");
}

export default function Projects() {
  const [list, setList] = useState<{name: string; modified: number}[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useLang();
  const theme = useTheme();
  useEffect(() => {
    listProjects().then(setList, (e) => setError(String(e)));
  }, []);
  return (
    <div data-theme={theme} className="ed min-h-screen bg-ed-bg text-ed-text">
      <header className="ed-paper ed-brush relative flex h-14 items-center justify-between border-b border-ed-line bg-ed-panel px-6">
        <div className="flex items-center gap-2.5">
          <LilyMark size={28} />
          <span className="font-serif text-[17px] tracking-wide">AICUT</span>
        </div>
        <div className="flex items-center gap-2">
          <ThemeSwitch />
          <LangSwitch />
        </div>
      </header>

      <section className="ed-pond border-b border-ed-line">
        <div className="mx-auto flex max-w-5xl items-end justify-between px-6 pb-10 pt-14">
          <div>
            <h1 className="font-serif text-[38px] leading-tight text-ed-text">{tx("我的项目")}</h1>
            <p className="mt-2 font-serif text-[15px] italic text-ed-sub">{tx("选一个项目继续剪辑")}</p>
          </div>
          {list && <span className="font-serif text-[14px] italic text-ed-sub">{tx("{n} 个项目", {n: list.length})}</span>}
        </div>
      </section>

      <main className="mx-auto max-w-5xl px-6 py-10">

        {error && (
          <div className="flex gap-3 rounded-xl border border-monet-coral/25 bg-monet-coral/[0.07] p-4">
            <TriangleAlert size={18} className="mt-0.5 shrink-0 text-monet-coral" />
            <div className="space-y-2 text-[13px]">
              <p className="font-medium text-monet-coral">{tx("连不上剪辑服务")}</p>
              <p className="text-ed-sub">{error}</p>
              <p className="text-ed-mute">{tx("在项目目录里先运行：")}</p>
              <code className="block rounded-md bg-ed-bg px-3 py-2 font-mono text-[12px] text-ed-text ring-1 ring-ed-line">python3 -m uvicorn api.editor:app --port 8001</code>
            </div>
          </div>
        )}

        {!list && !error && (
          <div className="flex items-center gap-2 text-[13px] text-ed-mute">
            <LoaderCircle size={15} className="animate-spin" />
            {tx("正在打开…")}
          </div>
        )}

        {list && list.length === 0 && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-ed-line2 py-16 text-center">
            <FolderOpen size={22} className="text-ed-mute" />
            <p className="text-[13px] text-ed-mute">{tx("还没有项目")}</p>
          </div>
        )}

        {list && list.length > 0 && (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
            {list.map((p, i) => (
              <li key={p.name}>
                <Link
                  href={`/edit/${encodeURIComponent(p.name)}`}
                  className="ed-paper group block overflow-hidden rounded-2xl border border-ed-line bg-ed-panel transition hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-[0_16px_36px_-8px_rgba(227,154,174,.25)]"
                >
                  <div
                    className="grid aspect-video place-items-center"
                    style={{background: (theme === "morning" ? PONDS_MORNING : PONDS)[i % PONDS.length]}}
                  >
                    <Clapperboard size={26} className={`transition group-hover:scale-110 ${theme === "morning" ? "text-ed-text/40 group-hover:text-ed-text/70" : "text-ed-text/50 group-hover:text-ed-text/85"}`} />
                  </div>
                  <div className="px-3.5 py-3">
                    <div className="truncate font-serif text-[16px]">{p.name}</div>
                    <div className="mt-1 flex items-center gap-1 text-[11px] text-ed-mute" title={new Date(p.modified * 1000).toLocaleString()}>
                      <Clock size={11} />
                      {ago(p.modified)}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
