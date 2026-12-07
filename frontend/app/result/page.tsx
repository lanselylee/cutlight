"use client";

import Link from "next/link";
import {useEffect, useMemo, useState} from "react";
import {PageShell} from "@/components/PageShell";
import {TemplatePreview} from "@/components/TemplatePreview";
import {AnalyzeResponse, TextLayer, loadAnalyzeResult, saveAnalyzeResult} from "@/lib/api";

type EffectItem = {
  id: string;
  at: number;
  type: string;
  enabled: boolean;
};

export default function ResultPage() {
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [effects, setEffects] = useState<EffectItem[]>([]);
  const [texts, setTexts] = useState<TextLayer[]>([]);

  useEffect(() => {
    const loaded = loadAnalyzeResult();
    setResult(loaded);
    if (loaded) {
      setEffects(
        (loaded.template.transitions || []).map((transition, index) => ({
          id: `transition-${index}`,
          at: transition.at,
          type: transition.type || "hard_cut",
          enabled: true
        }))
      );
      setTexts(loaded.template.text_layers || []);
    }
  }, []);

  const activeCount = useMemo(() => effects.filter((item) => item.enabled).length, [effects]);

  function updateText(layerId: string, text: string) {
    setTexts((current) => current.map((layer) => (layer.id === layerId ? {...layer, text} : layer)));
  }

  function persistEdits() {
    if (!result) return;
    const next = {...result, template: {...result.template, text_layers: texts}};
    saveAnalyzeResult(next);
  }

  if (!result) {
    return (
      <PageShell>
        <div className="rounded border border-[#d8ece2] bg-white p-6">
          <p className="text-[#4d6b60]">No analysis result found.</p>
          <Link className="mt-4 inline-block text-[#20b486] underline" href="/">
            Upload a reference video
          </Link>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <section className="grid gap-6">
        <TemplatePreview template={result.template} title="Template reference video" />
        <AudioHealthBanner audioHealth={result.audio_health} />
        <ColorGradeBanner colorProfile={result.color_profile} />
        <BeatGridBanner beatGrid={result.template.beat_grid} />

        <div className="rounded border border-[#d8ece2] bg-white p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">Template inspection</p>
              <h1 className="text-3xl font-semibold text-[#12342b]">Analysis result</h1>
              <p className="mt-2 text-sm text-[#668075]">
                Template: <span className="font-medium text-[#12342b]">{result.template_id}</span>
              </p>
            </div>
            <div className="grid grid-cols-3 overflow-hidden rounded border border-[#d8ece2] bg-[#f0faf5] text-center">
              <Metric label="Effects" value={activeCount} />
              <Metric label="Texts" value={texts.length} />
              <Metric label="Slots" value={result.template.slots?.length || 0} />
            </div>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[0.95fr_1.05fr]">
          <div className="rounded border border-[#d8ece2] bg-white">
            <div className="border-b border-[#d8ece2] px-5 py-4">
              <h2 className="font-semibold text-[#12342b]">Detected effects</h2>
              <p className="mt-1 text-sm text-[#668075]">Visual cut timestamps from the reference template.</p>
            </div>
            <div className="divide-y divide-[#d8ece2]">
              {effects.map((effect, index) => (
                <label key={effect.id} className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="flex min-w-0 items-center gap-4">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-[#e9f8f1] text-xs font-semibold text-[#12342b]">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-[#12342b]">{effect.type}</div>
                      <div className="text-sm text-[#668075]">{effect.at.toFixed(3)}s</div>
                    </div>
                  </div>
                  <input
                    className="h-5 w-5 accent-[#12342b]"
                    type="checkbox"
                    checked={effect.enabled}
                    onChange={(event) =>
                      setEffects((current) =>
                        current.map((item) => (item.id === effect.id ? {...item, enabled: event.target.checked} : item))
                      )
                    }
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="rounded border border-[#d8ece2] bg-white">
            <div className="border-b border-[#d8ece2] px-5 py-4">
              <h2 className="font-semibold text-[#12342b]">Text layers</h2>
              <p className="mt-1 text-sm text-[#668075]">Edit copy before replacing the source footage.</p>
            </div>
            <div className="divide-y divide-[#d8ece2]">
              {texts.map((layer) => (
                <div key={layer.id} className="grid gap-3 px-5 py-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="font-medium text-[#12342b]">{layer.id}</div>
                      <div className="text-sm text-[#668075]">
                        {Number(layer.start).toFixed(2)}s - {Number(layer.end).toFixed(2)}s
                      </div>
                      <div className="mt-1 text-xs text-[#668075]">
                        Font: {layer.style?.font_candidates?.[0]?.label || layer.style?.font_family || "unmatched"}
                        {layer.style?.font_size ? ` · ${layer.style.font_size}px` : ""}
                        {layer.style?.font_candidates?.[0]?.score !== undefined
                          ? ` · match ${Math.round((layer.style.font_candidates[0].score || 0) * 100)}%`
                          : ""}
                      </div>
                    </div>
                    <span className="rounded bg-[#e9f8f1] px-2 py-1 text-xs text-[#668075]">{layer.effect_ref || "text"}</span>
                  </div>
                  <input
                    className="w-full rounded border border-[#d8ece2] bg-white px-3 py-2 text-[#12342b] outline-none transition focus:border-[#12342b]"
                    value={layer.text || ""}
                    onChange={(event) => updateText(layer.id, event.target.value)}
                    onBlur={persistEdits}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <Link
            href="/upload-assets"
            onClick={persistEdits}
            className="rounded bg-[#20b486] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#15956f]"
          >
            Upload my footage
          </Link>
        </div>
      </section>
    </PageShell>
  );
}

function Metric({label, value}: {label: string; value: number}) {
  return (
    <div className="min-w-24 border-r border-[#d8ece2] px-5 py-3 last:border-r-0">
      <div className="text-xl font-semibold text-[#12342b]">{value}</div>
      <div className="text-xs text-[#668075]">{label}</div>
    </div>
  );
}

function ColorGradeBanner({colorProfile}: {colorProfile: AnalyzeResponse["color_profile"]}) {
  if (!colorProfile || !colorProfile.look.notes.length) return null;
  return (
    <div className="rounded border border-[#d8ece2] bg-white px-5 py-4 text-sm text-[#4d6b60]">
      <p className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">Detected color grade</p>
      {colorProfile.look.notes.join(" · ")}
      <p className="mt-2 text-xs text-[#668075]">
        Your own footage can be pushed toward this look when you replace assets on the next step.
      </p>
    </div>
  );
}

function BeatGridBanner({beatGrid}: {beatGrid: AnalyzeResponse["template"]["beat_grid"]}) {
  if (!beatGrid || !beatGrid.reliable) return null;
  const syncedCount = beatGrid.cuts_synced.filter((cut) => cut.beat_synced).length;
  return (
    <div className="rounded border border-[#d8ece2] bg-white px-5 py-4 text-sm text-[#4d6b60]">
      <p className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">Detected beat / BPM</p>
      {beatGrid.bpm?.toFixed(1)} BPM · {syncedCount}/{beatGrid.cuts_synced.length} cuts snapped to the beat
      {beatGrid.confidence !== null ? ` · confidence ${Math.round(beatGrid.confidence * 100)}%` : ""}
    </div>
  );
}

function AudioHealthBanner({audioHealth}: {audioHealth: AnalyzeResponse["audio_health"]}) {
  if (!audioHealth) return null;
  if (audioHealth.is_silent) {
    return (
      <div className="rounded border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
        Reference audio is silent or too low. Upload a reference video that includes the original sound effect/music if you want Cutlight to keep it.
      </div>
    );
  }
  return (
    <div className="rounded border border-[#b7efd8] bg-[#ecfbf4] px-5 py-4 text-sm text-[#087856]">
      Reference audio detected. Max volume: {audioHealth.max_volume_db?.toFixed(1)} dB.
    </div>
  );
}
