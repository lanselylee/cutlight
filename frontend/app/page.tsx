"use client";

import {useRouter} from "next/navigation";
import {useState} from "react";
import {DropZone} from "@/components/DropZone";
import {PageShell} from "@/components/PageShell";
import {analyzeVideo, saveAnalyzeResult} from "@/lib/api";

export default function UploadPage() {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  async function handleFiles(files: File[]) {
    const file = files[0];
    if (!file) return;
    setFileName(file.name);
    setError(null);
    setIsLoading(true);
    try {
      const result = await analyzeVideo(file);
      saveAnalyzeResult(result);
      router.push("/result");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analyze failed");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <PageShell>
      <section className="grid gap-5 lg:grid-cols-[1.25fr_0.75fr]">
        <div className="rounded border border-[#d8ece2] bg-white p-6 shadow-sm">
          <div className="mb-6 flex items-start justify-between gap-6">
            <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">Reference analysis</p>
              <h1 className="text-3xl font-semibold text-[#12342b]">Learn a reusable editing template</h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-[#668075]">
                Upload an edited reference video. AICUT extracts visual cuts, audio hits, text layers, and library matches into a template you can reuse.
              </p>
            </div>
            <span className="rounded border border-[#bfead7] bg-[#e9f8f1] px-3 py-1 text-xs font-medium text-[#20b486]">
              Local
            </span>
          </div>

          <DropZone
            label={isLoading ? "Analyzing template..." : "Drop an MP4 reference video"}
            description="Analysis runs through FastAPI on localhost:8000 and returns structured template JSON."
            disabled={isLoading}
            onFiles={handleFiles}
          />

          <div className="mt-5 grid gap-3 text-sm">
            {fileName ? (
              <div className="rounded border border-[#d8ece2] bg-[#f0faf5] px-4 py-3 text-[#4d6b60]">Selected: {fileName}</div>
            ) : null}
            {isLoading ? (
              <div className="overflow-hidden rounded border border-[#bfead7] bg-[#e9f8f1]">
                <div className="h-1 w-2/3 animate-pulse bg-gradient-to-r from-[#20b486] to-[#76e4bd]" />
                <p className="px-4 py-3 text-[#15956f]">Detecting transitions, sound hits, and template layers.</p>
              </div>
            ) : null}
            {error ? <p className="rounded border border-red-200 bg-red-50 px-4 py-3 text-red-700">{error}</p> : null}
          </div>
        </div>

        <aside className="grid content-start gap-4">
          {[
            ["01", "Visual cuts", "Scene changes and frame differences decide the cut timestamps."],
            ["02", "Audio evidence", "Weng and hit sounds raise confidence without moving the visual cut."],
            ["03", "Template library", "Known effects are matched first; unmatched pieces can be learned."]
          ].map(([step, title, body]) => (
            <div key={step} className="rounded border border-[#d8ece2] bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center gap-3">
                <span className="grid h-8 w-8 place-items-center rounded bg-[#e9f8f1] text-xs font-semibold text-[#12342b]">{step}</span>
                <h2 className="font-semibold text-[#12342b]">{title}</h2>
              </div>
              <p className="text-sm leading-6 text-[#668075]">{body}</p>
            </div>
          ))}
        </aside>
      </section>
    </PageShell>
  );
}
