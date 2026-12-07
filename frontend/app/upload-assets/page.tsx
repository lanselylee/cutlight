"use client";

import Link from "next/link";
import {useEffect, useMemo, useState} from "react";
import {PageShell} from "@/components/PageShell";
import {TemplatePreview} from "@/components/TemplatePreview";
import {AnalyzeResponse, ColorShift, OpeningParams, loadAnalyzeResult, renderVideo, saveAnalyzeResult, updateOpeningParams} from "@/lib/api";

type CalibrationState = {
  brightness: number;
  endLift: number;
  startTilt: number;
  sweep: number;
  zoom: number;
};

const DEFAULT_CALIBRATION: CalibrationState = {
  brightness: 76,
  endLift: 78,
  startTilt: 34,
  sweep: 88,
  zoom: 122
};

export default function UploadAssetsPage() {
  const [result, setResult] = useState<AnalyzeResponse | null>(null);
  const [filesBySlot, setFilesBySlot] = useState<Record<string, File>>({});
  const [isRendering, setIsRendering] = useState(false);
  const [isSavingCalibration, setIsSavingCalibration] = useState(false);
  const [calibration, setCalibration] = useState<CalibrationState>(DEFAULT_CALIBRATION);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [matchColor, setMatchColor] = useState(true);
  const [colorStrength, setColorStrength] = useState(100);
  const [colorShift, setColorShift] = useState<ColorShift | null>(null);

  useEffect(() => {
    setResult(loadAnalyzeResult());
  }, []);

  const slots = useMemo(
    () => (result?.template.slots || []).filter((slot) => slot.replaceable !== false),
    [result]
  );
  const ready = slots.length > 0 && slots.every((slot) => filesBySlot[slot.id]);

  function assignFilesFromIndex(files: File[], startIndex = 0) {
    if (!files.length) return;
    setFilesBySlot((current) => {
      const next = {...current};
      files.forEach((file, offset) => {
        const slot = slots[startIndex + offset];
        if (slot) {
          next[slot.id] = file;
        }
      });
      return next;
    });
  }

  async function handleRender() {
    if (!result || !ready) return;
    setIsRendering(true);
    setError(null);
    setDownloadUrl(null);
    setColorShift(null);
    try {
      const files = slots.map((slot) => filesBySlot[slot.id]);
      const {blob, colorShift: shift} = await renderVideo(result.template_id, files, matchColor, colorStrength / 100);
      setDownloadUrl(URL.createObjectURL(blob));
      setColorShift(shift);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Render failed");
    } finally {
      setIsRendering(false);
    }
  }

  async function handleSaveCalibration() {
    if (!result) return;
    setIsSavingCalibration(true);
    setError(null);
    try {
      const template = await updateOpeningParams(result.template_id, calibrationToParams(calibration));
      const next = {...result, template};
      setResult(next);
      saveAnalyzeResult(next);
      setDownloadUrl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save calibration");
    } finally {
      setIsSavingCalibration(false);
    }
  }

  if (!result) {
    return (
      <PageShell>
        <div className="rounded border border-[#d8ece2] bg-white p-6">
          <p className="text-[#4d6b60]">No template loaded.</p>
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
        <TemplatePreview
          template={result.template}
          disabled={isRendering}
          filesBySlot={filesBySlot}
          kicker={downloadUrl ? "Render preview" : "Template preview"}
          onFilesFromSlot={assignFilesFromIndex}
          title={downloadUrl ? "Generated video" : "Template reference video"}
          videoSrc={downloadUrl || undefined}
        />
        <AudioHealthBanner audioHealth={result.audio_health} />
        <OpeningCalibrationPanel
          calibration={calibration}
          disabled={isRendering || isSavingCalibration}
          isSaving={isSavingCalibration}
          onChange={setCalibration}
          onSave={handleSaveCalibration}
        />

        <div className="rounded border border-[#d8ece2] bg-white p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">Render setup</p>
              <h1 className="text-3xl font-semibold text-[#12342b]">Upload replacement assets</h1>
              <p className="mt-2 text-sm text-[#668075]">
                Fill each slot with your own footage. Cutlight keeps the learned timing, text layers, and audio template.
              </p>
            </div>
            <div className="rounded border border-[#d8ece2] bg-[#f0faf5] px-4 py-3 text-sm text-[#4d6b60]">
              {Object.keys(filesBySlot).length}/{slots.length} slots ready
            </div>
          </div>
          {result.color_profile ? (
            <div className="mt-5 rounded border border-[#d8ece2] bg-[#f8fdfb] p-4 text-sm">
              <label className="flex items-start gap-3">
                <input
                  checked={matchColor}
                  className="mt-0.5 h-4 w-4 accent-[#20b486]"
                  type="checkbox"
                  onChange={(event) => setMatchColor(event.target.checked)}
                />
                <span>
                  <span className="font-medium text-[#12342b]">Match reference color grade</span>
                  <span className="mt-1 block text-[#668075]">
                    Push your footage&apos;s colors toward the reference video&apos;s look
                    {result.color_profile.look.notes.length ? `: ${result.color_profile.look.notes.join(" · ")}` : ""}.
                  </span>
                </span>
              </label>
              {matchColor ? (
                <div className="mt-4 grid gap-2 pl-7">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[#12342b]">Match strength</span>
                    <span className="text-[#668075]">{colorStrength}%</span>
                  </div>
                  <input
                    className="accent-[#20b486]"
                    max={100}
                    min={0}
                    type="range"
                    value={colorStrength}
                    onChange={(event) => setColorStrength(Number(event.target.value))}
                  />
                  <p className="text-xs text-[#668075]">Lower it if the full match looks too aggressive on your footage.</p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="sticky bottom-0 flex items-center justify-between gap-4 border border-[#d8ece2] bg-white/95 px-5 py-4 shadow-lg shadow-[#20b486]/10 backdrop-blur">
          <p className="text-sm text-[#668075]">
            {ready ? "Ready to render" : "Upload every slot before rendering"}
          </p>
          <button
            className="rounded bg-[#20b486] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#15956f] disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!ready || isRendering}
            onClick={handleRender}
          >
            {isRendering ? "Generating..." : "Generate video"}
          </button>
        </div>

        {error ? <p className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}
        {colorShift?.notes.length ? (
          <div className="rounded border border-[#d8ece2] bg-white px-5 py-4 text-sm text-[#4d6b60]">
            <p className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">
              Color grade applied{colorShift.strength !== undefined ? ` · ${Math.round(colorShift.strength * 100)}% strength` : ""}
            </p>
            {colorShift.notes.join(" · ")}
          </div>
        ) : null}
        {downloadUrl ? (
          <a className="rounded border border-[#b7efd8] bg-[#ecfbf4] px-5 py-4 font-medium text-[#087856] underline" href={downloadUrl} download="aicut-render.mp4">
            Download rendered MP4
          </a>
        ) : null}
      </section>
    </PageShell>
  );
}

function calibrationToParams(calibration: CalibrationState): OpeningParams {
  const startTilt = calibration.startTilt / 100;
  const endLift = calibration.endLift / 100;
  const sweep = calibration.sweep / 100;
  const zoom = calibration.zoom / 100;
  return {
    brightness: calibration.brightness / 100,
    contrast: 1.12,
    motion_curve: "ease_out_cubic",
    motion_power: 3.0,
    source_scale: zoom,
    source_pan_start: {x: 0.54, y: sweep},
    source_pan_end: {x: 0.42, y: Math.max(0.04, 1 - endLift)},
    quad_start: {
      top_left: [0.2, startTilt],
      top_right: [0.82, Math.max(-0.08, startTilt - 0.22)],
      bottom_left: [-0.02, 1.18],
      bottom_right: [0.74, 0.94]
    },
    quad_end: {
      top_left: [-0.04, -0.04],
      top_right: [0.9, -0.12],
      bottom_left: [-0.24, endLift],
      bottom_right: [0.78, Math.max(0.42, endLift - 0.22)]
    },
    vignette_strength: 0.68
  };
}

function OpeningCalibrationPanel({
  calibration,
  disabled,
  isSaving,
  onChange,
  onSave
}: {
  calibration: CalibrationState;
  disabled: boolean;
  isSaving: boolean;
  onChange: (value: CalibrationState) => void;
  onSave: () => void;
}) {
  function update(key: keyof CalibrationState, value: number) {
    onChange({...calibration, [key]: value});
  }

  return (
    <div className="rounded border border-[#d8ece2] bg-white p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">Opening calibration</p>
          <h2 className="text-xl font-semibold text-[#12342b]">Tune the first perspective slide</h2>
          <p className="mt-2 text-sm leading-6 text-[#668075]">
            Save these parameters, then generate again to compare the opening angle with the reference.
          </p>
        </div>
        <button
          className="rounded bg-[#12342b] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#1c4c40] disabled:cursor-not-allowed disabled:opacity-50"
          disabled={disabled}
          onClick={onSave}
        >
          {isSaving ? "Saving..." : "Save calibration"}
        </button>
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <CalibrationSlider label="Start tilt" max={58} min={8} value={calibration.startTilt} onChange={(value) => update("startTilt", value)} />
        <CalibrationSlider label="End lift" max={96} min={42} value={calibration.endLift} onChange={(value) => update("endLift", value)} />
        <CalibrationSlider label="Sweep height" max={100} min={45} value={calibration.sweep} onChange={(value) => update("sweep", value)} />
        <CalibrationSlider label="Zoom" max={150} min={100} value={calibration.zoom} onChange={(value) => update("zoom", value)} />
        <CalibrationSlider label="Brightness" max={110} min={45} value={calibration.brightness} onChange={(value) => update("brightness", value)} />
      </div>
    </div>
  );
}

function CalibrationSlider({
  label,
  max,
  min,
  value,
  onChange
}: {
  label: string;
  max: number;
  min: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid gap-2 rounded border border-[#d8ece2] bg-[#f8fdfb] p-3">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium text-[#12342b]">{label}</span>
        <span className="text-[#668075]">{value}</span>
      </div>
      <input
        className="accent-[#20b486]"
        max={max}
        min={min}
        type="range"
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function AudioHealthBanner({audioHealth}: {audioHealth: AnalyzeResponse["audio_health"]}) {
  if (!audioHealth) return null;
  if (audioHealth.is_silent) {
    return (
      <div className="rounded border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
        Reference audio is silent or too low. The generated video can only keep template sound when the reference upload includes audible music or sound effects.
      </div>
    );
  }
  return (
    <div className="rounded border border-[#b7efd8] bg-[#ecfbf4] px-5 py-4 text-sm text-[#087856]">
      Template audio detected. Max volume: {audioHealth.max_volume_db?.toFixed(1)} dB.
    </div>
  );
}
