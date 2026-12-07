"use client";

/* eslint-disable @next/next/no-img-element */

import {useEffect, useState} from "react";
import {PageShell} from "@/components/PageShell";
import {API_BASE_URL, FontLibrary, FontPreset, UnmatchedFontItem, importFont, loadFontLibrary, loadUnmatchedFonts} from "@/lib/api";

export default function FontsPage() {
  const [library, setLibrary] = useState<FontLibrary | null>(null);
  const [unmatched, setUnmatched] = useState<UnmatchedFontItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState("custom");
  const [isLoading, setIsLoading] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([loadFontLibrary(), loadUnmatchedFonts()])
      .then(([fontLibrary, unmatchedFonts]) => {
        setLibrary(fontLibrary);
        setUnmatched(unmatchedFonts.items);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load font library"))
      .finally(() => setIsLoading(false));
  }, []);

  async function handleImport() {
    if (!selectedFile) return;
    setIsImporting(true);
    setError(null);
    try {
      const result = await importFont(selectedFile, label || selectedFile.name.replace(/\.[^.]+$/, ""), category);
      setLibrary(result.library);
      const unmatchedFonts = await loadUnmatchedFonts();
      setUnmatched(unmatchedFonts.items);
      setSelectedFile(null);
      setLabel("");
      setCategory("custom");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import font");
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <PageShell>
      <section className="grid gap-6">
        <div className="rounded border border-[#d8ece2] bg-white p-6 shadow-sm">
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">Font library</p>
          <h1 className="text-3xl font-semibold text-[#12342b]">Learn template fonts</h1>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-[#668075]">
            Cutlight starts with common short-video font presets. When a template font does not match well, import a local font file and it becomes available for future crop matching.
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-[0.85fr_1.15fr]">
          <div className="rounded border border-[#d8ece2] bg-white p-5">
            <h2 className="font-semibold text-[#12342b]">Import font</h2>
            <p className="mt-1 text-sm leading-6 text-[#668075]">Use legally available `.ttf`, `.otf`, or `.ttc` files from your machine.</p>
            <div className="mt-5 grid gap-4">
              <label className="grid gap-2 text-sm">
                <span className="font-medium text-[#12342b]">Font file</span>
                <input
                  className="rounded border border-[#d8ece2] bg-[#f8fdfb] px-3 py-2 text-[#4d6b60]"
                  type="file"
                  accept=".ttf,.otf,.ttc"
                  onChange={(event) => setSelectedFile(event.target.files?.[0] || null)}
                />
              </label>
              <label className="grid gap-2 text-sm">
                <span className="font-medium text-[#12342b]">Preset label</span>
                <input
                  className="rounded border border-[#d8ece2] bg-white px-3 py-2 text-[#12342b] outline-none focus:border-[#20b486]"
                  value={label}
                  placeholder={selectedFile?.name.replace(/\.[^.]+$/, "") || "My Jianying font"}
                  onChange={(event) => setLabel(event.target.value)}
                />
              </label>
              <label className="grid gap-2 text-sm">
                <span className="font-medium text-[#12342b]">Category</span>
                <select
                  className="rounded border border-[#d8ece2] bg-white px-3 py-2 text-[#12342b] outline-none focus:border-[#20b486]"
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                >
                  <option value="custom">Custom</option>
                  <option value="bold_caption">Bold caption</option>
                  <option value="vlog_caption">Vlog caption</option>
                  <option value="impact_title">Impact title</option>
                  <option value="handwritten">Handwritten</option>
                  <option value="system_ui">System UI</option>
                </select>
              </label>
              <button
                className="rounded bg-[#20b486] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#15956f] disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!selectedFile || isImporting}
                onClick={handleImport}
              >
                {isImporting ? "Importing..." : "Import into library"}
              </button>
            </div>
          </div>

          <div className="rounded border border-[#d8ece2] bg-white">
            <div className="border-b border-[#d8ece2] px-5 py-4">
              <h2 className="font-semibold text-[#12342b]">Presets</h2>
              <p className="mt-1 text-sm text-[#668075]">
                {library ? `${library.presets.length} presets` : isLoading ? "Loading..." : "No presets loaded"}
              </p>
            </div>
            <div className="divide-y divide-[#d8ece2]">
              {(library?.presets || []).map((preset) => (
                <FontPresetRow key={preset.id} preset={preset} />
              ))}
            </div>
          </div>
        </div>

        <div className="rounded border border-[#d8ece2] bg-white">
          <div className="border-b border-[#d8ece2] px-5 py-4">
            <h2 className="font-semibold text-[#12342b]">Unmatched font crops</h2>
            <p className="mt-1 text-sm text-[#668075]">
              {unmatched.length ? `${unmatched.length} low-confidence matches need review` : "No unmatched font crops yet. Analyze a template to populate this list."}
            </p>
          </div>
          {unmatched.length ? (
            <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-3">
              {unmatched.map((item) => (
                <UnmatchedFontCard key={item.id} item={item} />
              ))}
            </div>
          ) : null}
        </div>

        {error ? <p className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}
      </section>
    </PageShell>
  );
}

function UnmatchedFontCard({item}: {item: UnmatchedFontItem}) {
  const score = item.best_candidate?.score;
  return (
    <div className="rounded border border-[#d8ece2] bg-[#f8fdfb] p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate font-medium text-[#12342b]">{item.text || "Unknown text"}</div>
          <div className="mt-1 text-xs text-[#668075]">
            {item.template_id || "template"} · {item.timestamp?.toFixed?.(2) ?? item.timestamp ?? "?"}s
          </div>
        </div>
        <span className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
          {score !== undefined ? `${Math.round(score * 100)}%` : "low"}
        </span>
      </div>
      <div className="grid min-h-24 place-items-center rounded border border-[#d8ece2] bg-white p-3">
        <img
          alt={`Text crop for ${item.text}`}
          className="max-h-24 max-w-full object-contain"
          src={`${API_BASE_URL}${item.crop_url}`}
        />
      </div>
      <div className="mt-3 text-xs leading-5 text-[#668075]">
        Best current match: {item.best_candidate?.label || item.best_candidate?.id || "none"}. Import the correct font above, then re-analyze the template.
      </div>
    </div>
  );
}

function FontPresetRow({preset}: {preset: FontPreset}) {
  return (
    <div className="grid gap-2 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
      <div>
        <div className="font-medium text-[#12342b]">{preset.label || preset.id}</div>
        <div className="mt-1 text-xs text-[#668075]">
          {preset.id} · {preset.category || "uncategorized"}
        </div>
        {preset.resolved_font_path ? <div className="mt-1 truncate text-xs text-[#668075]">{preset.resolved_font_path}</div> : null}
      </div>
      <span className={`rounded px-2 py-1 text-xs ${preset.available ? "bg-[#e9f8f1] text-[#087856]" : "bg-amber-50 text-amber-800"}`}>
        {preset.available ? "Available" : "Missing font"}
      </span>
    </div>
  );
}
