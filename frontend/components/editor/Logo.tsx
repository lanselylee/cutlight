import {tx, useLang} from "@/lib/i18n";

/**
 * Cutlight's mark: a sun cut across, its lower half slipped aside like a reflection on water, or a clip moved on the
 * timeline. Colors follow the editor theme (--m-sun, --m-lily); outside the editor they fall back to the dusk palette.
 */
export function CutlightMark({size = 26}: {size?: number}) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path d="M7 22a14 14 0 0 1 28 0z" style={{fill: "rgb(var(--m-sun, 240 205 132))"}} />
      <path d="M13 27a14 14 0 0 0 28 0z" style={{fill: "rgb(var(--m-lily, 240 184 198))"}} />
    </svg>
  );
}

/** Mark + name, as it sits in the top bars. The Chinese name 剪光 shows beside it in the Chinese UI. */
export function Brand({size = 24, text = "text-[15px]"}: {size?: number; text?: string}) {
  const lang = useLang();
  return (
    <span className="flex items-center gap-1.5">
      <CutlightMark size={size} />
      <span className={`font-serif font-semibold italic tracking-wide text-ed-text ${text}`}>Cutlight</span>
      {lang === "zh" && <span className="font-serif text-[12px] tracking-[0.2em] text-ed-sub">{tx("剪光")}</span>}
    </span>
  );
}
