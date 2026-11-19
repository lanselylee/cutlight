"use client";
import Link from "next/link";
import {useEffect, useState} from "react";
import {listProjects} from "@/lib/film/api";

export default function Projects() {
  const [list, setList] = useState<{name: string; modified: number}[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listProjects().then(setList, (e) => setError(String(e)));
  }, []);
  return (
    <main className="min-h-screen bg-neutral-900 p-8 text-neutral-100">
      <h1 className="mb-6 text-xl font-semibold">AICUT 剪辑</h1>
      {error && <p className="text-red-400">连不上剪辑服务：{error}（先运行 uvicorn api.editor:app --port 8001）</p>}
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
