"use client";
import Link from "next/link";
import {useEffect, useState} from "react";
import {Clapperboard, Clock, FolderOpen, LoaderCircle, TriangleAlert} from "lucide-react";
import {listProjects} from "@/lib/film/api";
import {LangSwitch, getLang, tx, useLang} from "@/lib/i18n";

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
  useEffect(() => {
    listProjects().then(setList, (e) => setError(String(e)));
  }, []);
  return (
    <div className="ed min-h-screen bg-ed-bg text-ed-text">
      <header className="flex h-14 items-center justify-between border-b border-ed-line bg-ed-panel px-6">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-accent to-fuchsia-500 text-[12px] font-bold text-white shadow-sm">A</span>
          <span className="text-[14px] font-semibold tracking-wide">AICUT</span>
        </div>
        <LangSwitch />
      </header>

      <main className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-6 flex items-end justify-between">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">{tx("我的项目")}</h1>
            <p className="mt-1 text-[13px] text-ed-mute">{tx("选一个项目继续剪辑")}</p>
          </div>
          {list && <span className="text-[12px] text-ed-mute">{tx("{n} 个项目", {n: list.length})}</span>}
        </div>

        {error && (
          <div className="flex gap-3 rounded-xl border border-red-500/25 bg-red-500/[0.07] p-4">
            <TriangleAlert size={18} className="mt-0.5 shrink-0 text-red-300" />
            <div className="space-y-2 text-[13px]">
              <p className="font-medium text-red-200">{tx("连不上剪辑服务")}</p>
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
                  className="group block overflow-hidden rounded-xl border border-ed-line bg-ed-panel transition hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-[0_12px_30px_rgba(0,0,0,.45)]"
                >
                  <div
                    className="grid aspect-video place-items-center"
                    style={{background: `linear-gradient(135deg, hsl(${(250 + i * 47) % 360} 45% 22%), hsl(${(290 + i * 47) % 360} 40% 12%))`}}
                  >
                    <Clapperboard size={26} className="text-white/40 transition group-hover:scale-110 group-hover:text-white/70" />
                  </div>
                  <div className="px-3.5 py-3">
                    <div className="truncate text-[13px] font-medium">{p.name}</div>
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
