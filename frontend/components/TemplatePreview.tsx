import {API_BASE_URL, AicutTemplate} from "@/lib/api";

type TemplatePreviewProps = {
  template: AicutTemplate;
  disabled?: boolean;
  filesBySlot?: Record<string, File>;
  kicker?: string;
  onFilesFromSlot?: (files: File[], startIndex: number) => void;
  title?: string;
  videoSrc?: string;
};

export function TemplatePreview({
  template,
  disabled,
  filesBySlot,
  kicker = "Template preview",
  onFilesFromSlot,
  title = "Reference video",
  videoSrc
}: TemplatePreviewProps) {
  const slots = (template.slots || []).filter((slot) => slot.replaceable !== false);
  const totalDuration = Math.max(...slots.map((slot) => Number(slot.end) || 0), 0);
  const canUpload = Boolean(onFilesFromSlot);
  const previewSrc = videoSrc || `${API_BASE_URL}/api/template/${template.template_id}/reference-video`;

  return (
    <section className="overflow-hidden rounded border border-[#d8ece2] bg-white shadow-sm">
      <div className="border-b border-[#d8ece2] px-5 py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#668075]">{kicker}</p>
            <h2 className="text-2xl font-semibold text-[#12342b]">{title}</h2>
          </div>
          <div className="rounded border border-[#d8ece2] bg-[#f0faf5] px-3 py-2 text-sm text-[#4d6b60]">
            {slots.length} slots · {totalDuration.toFixed(1)}s
          </div>
        </div>
      </div>

      <div className="bg-[#101c18] px-5 py-5">
        <div className="mx-auto aspect-[9/16] max-h-[560px] w-full max-w-[340px] overflow-hidden rounded bg-black shadow-xl">
          <video
            key={previewSrc}
            className="h-full w-full object-contain"
            src={previewSrc}
            controls
            playsInline
          />
        </div>
      </div>

      <div className="px-5 py-5">
        <div className="mb-3 flex items-center justify-between text-xs text-[#668075]">
          <span>Fill timeline</span>
          <span>{canUpload ? "Click a box to upload from that slot" : "Box width follows clip length"}</span>
        </div>
        <div className="flex items-end gap-3 overflow-x-auto pb-3">
          {slots.map((slot, index) => {
            const duration = Math.max(0.1, Number(slot.end) - Number(slot.start));
            const width = Math.max(88, Math.min(190, duration * 42));
            const isFirst = index === 0;
            const selectedFile = filesBySlot?.[slot.id];
            const boxClass = `relative shrink-0 rounded border px-3 py-3 text-center transition ${
              isFirst
                ? "border-[#12342b] bg-white shadow-[0_0_0_3px_#e9f8f1]"
                : "border-[#d8ece2] bg-[#f0faf5]"
            } ${canUpload ? "cursor-pointer hover:border-[#20b486] hover:bg-white" : ""} ${
              selectedFile ? "border-[#20b486] bg-white" : ""
            } ${disabled ? "cursor-not-allowed opacity-60" : ""}`;
            const content = (
              <>
                <span className="absolute left-2 top-2 grid h-5 w-5 place-items-center rounded bg-[#e9f8f1] text-xs font-semibold text-[#668075]">
                  {index + 1}
                </span>
                <div className="pt-5 text-lg font-semibold text-[#12342b]">{duration.toFixed(1)}s</div>
                <div className="mt-1 truncate text-xs text-[#668075]">{selectedFile ? selectedFile.name : slot.id}</div>
              </>
            );

            if (canUpload) {
              return (
                <label key={slot.id} className={boxClass} style={{width}}>
                  <input
                    className="hidden"
                    type="file"
                    accept="video/mp4,video/quicktime"
                    multiple
                    disabled={disabled}
                    onChange={(event) => {
                      const files = Array.from(event.target.files || []);
                      onFilesFromSlot?.(files, index);
                      event.currentTarget.value = "";
                    }}
                  />
                  {content}
                </label>
              );
            }

            return (
              <div key={slot.id} className={boxClass} style={{width}}>
                {content}
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-[#668075]">
          <span className="h-2 w-2 rounded-full bg-[#ff3b6b]" />
          <span>Same color markers can later indicate clips that should reuse similar source material.</span>
        </div>
      </div>
    </section>
  );
}
