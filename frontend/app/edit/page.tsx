"use client";
import Link from "next/link";
import {useEffect, useState} from "react";
import {listProjects} from "@/lib/film/api";
import {LangSwitch, tx, useLang} from "@/lib/i18n";

export default function Projects() {
  const [list, setList] = useState<{name: string; modified: number}[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useLang();
  useEffect(() => {
    listProjects().then(setList, (e) => setError(String(e)));
  }, []);
  return (
    <main className="min-h-screen bg-neutral-900 p-8 text-neutral-100">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold">{tx("AICUT 剪辑")}</h1>
        <LangSwitch />
      </div>
      {error && <p className="text-red-400">{tx("连不上剪辑服务：{e}（先运行 uvicorn api.editor:app --port 8001）", {e: error})}</p>}
      <ul className="space-y-2">
        {list?.map((p) => (
          <li key={p.name}>
            <Link className="block rounded bg-neutral-800 px-4 py-3 hover:bg-neutral-700" href={`/edit/${encodeURIComponent(p.name)}`}>
              <span className="font-medium">{p.name}</span>
              <span className="ml-3 text-xs text-neutral-500">{new Date(p.modified * 1000).toLocaleString()}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
