"use client";

type DropZoneProps = {
  label: string;
  description?: string;
  multiple?: boolean;
  accept?: string;
  disabled?: boolean;
  progress?: number;
  onFiles: (files: File[]) => void;
};

export function DropZone({label, description, multiple, accept = "video/mp4,video/quicktime", disabled, progress, onFiles}: DropZoneProps) {
  return (
    <label
      className={`group relative flex min-h-44 cursor-pointer flex-col items-center justify-center overflow-hidden rounded border border-dashed border-[#bfead7] bg-[#fbfefc] px-6 py-8 text-center transition hover:border-[#20b486] hover:bg-white ${
        disabled ? "cursor-not-allowed opacity-60" : ""
      }`}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (disabled) return;
        onFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {progress !== undefined ? (
        <div
          className="absolute inset-y-0 left-0 bg-[#20b486]/25 transition-[width] duration-500 ease-out"
          style={{width: `${progress}%`}}
        />
      ) : null}
      <input
        className="hidden"
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => onFiles(Array.from(event.target.files || []))}
      />
      <div className="relative z-10 flex flex-col items-center">
        <span className="mb-4 grid h-12 w-12 place-items-center rounded border border-[#d8ece2] bg-white text-lg text-[#20b486] shadow-sm transition group-hover:border-[#20b486]/60">
          ↑
        </span>
        <span className="text-base font-medium text-[#12342b]">{label}</span>
        {description ? <span className="mt-2 max-w-md text-sm leading-6 text-[#668075]">{description}</span> : null}
      </div>
    </label>
  );
}
