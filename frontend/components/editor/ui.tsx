"use client";
/**
 * The editor's small design system: buttons, sliders, segmented choices, sections, hints. Everything in app/edit
 * uses these so the panels look like one tool. Colours come from tailwind.config.ts (`ed-*`, `accent`).
 */
import type {LucideIcon} from "lucide-react";
import type {ButtonHTMLAttributes, ReactNode} from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger" | "soft";
const VARIANT: Record<Variant, string> = {
  primary: "bg-accent text-on-accent font-semibold hover:bg-accent-hover shadow-[0_1px_0_rgba(255,255,255,.35)_inset,0_4px_14px_-6px_rgba(227,154,174,.6)]",
  secondary: "bg-ed-raised text-ed-text border border-ed-line2 hover:bg-ed-hover",
  ghost: "text-ed-sub hover:bg-ed-hover hover:text-ed-text",
  danger: "text-monet-coral hover:bg-monet-coral/15 hover:text-monet-coral",
  soft: "bg-accent/15 text-accent-ink hover:bg-accent/25",
};

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> & {
  variant?: Variant;
  size?: "xs" | "sm" | "md";
  icon?: LucideIcon;
  /** a tooltip; on icon-only buttons it is also the accessible name */
  tip?: string;
  tipSide?: "top" | "right" | "bottom" | "bottom-end";
  active?: boolean;
};

/** A button that hands the keyboard back to the editor after a click (space must keep playing, not re-click). */
export function Button({variant = "secondary", size = "sm", icon: Icon, tip, tipSide, active, className, children, onClick, ...rest}: ButtonProps) {
  const pad = children ? (size === "xs" ? "h-6 px-2 gap-1" : size === "sm" ? "h-7 px-2.5 gap-1.5" : "h-8 px-3.5 gap-2") : size === "xs" ? "h-6 w-6" : size === "sm" ? "h-7 w-7" : "h-8 w-8";
  return (
    <button
      {...rest}
      data-tip={tip}
      data-tip-side={tip && tipSide !== "top" ? tipSide : undefined}
      aria-label={!children ? tip : undefined}
      onClick={(e) => {
        onClick?.(e);
        e.currentTarget.blur();
      }}
      className={cx(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md text-[12px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-35",
        pad,
        active ? "bg-accent/20 text-accent-ink" : VARIANT[variant],
        className,
      )}
    >
      {Icon && <Icon size={size === "md" ? 16 : 14} strokeWidth={2} />}
      {children}
    </button>
  );
}

/** A labelled block inside a panel. */
export function Section({title, right, children, className}: {title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string}) {
  return (
    <section className={cx("space-y-2.5 border-b border-ed-line px-4 py-4 last:border-b-0", className)}>
      {(title || right) && (
        <div className="flex min-h-6 items-center justify-between gap-2">
          {title && <h3 className="font-serif text-[13px] italic text-ed-sub">{title}</h3>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

/** Small grey explanatory text. */
export function Hint({children, className}: {children: ReactNode; className?: string}) {
  return <p className={cx("text-[12px] leading-[1.55] text-ed-mute", className)}>{children}</p>;
}

export function ErrorText({children}: {children: ReactNode}) {
  return <p className="break-all rounded-md border border-monet-coral/25 bg-monet-coral/10 px-2.5 py-1.5 text-[12px] text-monet-coral">{children}</p>;
}

/** A thin progress bar (0–1), with a line of text above it. */
export function Progress({value, label, tint = "#a99ad8"}: {value: number; label?: ReactNode; tint?: string}) {
  return (
    <div className="space-y-1.5">
      {label && <div className="text-[12px] text-ed-sub">{label}</div>}
      <div className="h-1 overflow-hidden rounded-full bg-ed-hover">
        <div className="h-full rounded-full transition-[width] duration-500" style={{width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`, background: tint}} />
      </div>
    </div>
  );
}

/** A slider row: label, track, value. `onCommit` runs when the drag ends. */
export function Slider(p: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  format?: (v: number) => string;
  hint?: string;
  tint?: string;
  labelWidth?: number;
}) {
  const fill = ((p.value - p.min) / (p.max - p.min)) * 100;
  return (
    <label className="flex items-center gap-3" data-tip={p.hint} data-tip-side={p.hint ? "bottom" : undefined}>
      <span className="shrink-0 text-[12px] text-ed-sub" style={{width: p.labelWidth ?? 64}}>
        {p.label}
      </span>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step ?? 1}
        value={p.value}
        onChange={(e) => p.onChange(Number(e.target.value))}
        onMouseUp={(e) => p.onCommit?.(Number((e.target as HTMLInputElement).value))}
        onKeyDown={(e) => e.stopPropagation()} // arrows move the slider, not the playhead
        className="ed-range min-w-0 flex-1"
        style={{["--fill" as string]: `${fill}%`, ["--tint" as string]: p.tint ?? "#a99ad8"}}
      />
      <span className="w-10 shrink-0 text-right text-[12px] tabular-nums text-ed-text">{p.format ? p.format(p.value) : p.value}</span>
    </label>
  );
}

/** One choice out of a few, as a pill group. */
export function Segmented<T extends string>({options, value, onChange}: {options: [T, string, string?][]; value: T | null; onChange: (v: T) => void}) {
  return (
    <div className="flex rounded-lg bg-ed-bg p-0.5 ring-1 ring-ed-line">
      {options.map(([v, label, hint]) => (
        <button
          key={v}
          data-tip={hint}
          data-tip-side={hint ? "bottom" : undefined}
          onClick={(e) => {
            onChange(v);
            e.currentTarget.blur();
          }}
          className={cx(
            "h-7 flex-1 whitespace-nowrap rounded-md px-2 text-[12px] font-medium transition-colors",
            value === v ? "bg-ed-hover text-accent-ink shadow-sm ring-1 ring-ed-line2" : "text-ed-mute hover:text-ed-sub",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** A count on a rail icon or a header. */
export function Badge({children, tone = "accent"}: {children: ReactNode; tone?: "accent" | "amber"}) {
  return (
    <span
      className={cx(
        "inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums",
        tone === "accent" ? "bg-accent text-on-accent" : "bg-monet-sun text-on-accent",
      )}
    >
      {children}
    </span>
  );
}

/** A centred empty state: an icon, a line, an optional action. */
export function Empty({icon: Icon, children, action}: {icon: LucideIcon; children: ReactNode; action?: ReactNode}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
      <div className="grid h-10 w-10 place-items-center rounded-full bg-ed-raised text-ed-mute ring-1 ring-ed-line">
        <Icon size={18} />
      </div>
      <p className="text-[12px] leading-[1.6] text-ed-mute">{children}</p>
      {action}
    </div>
  );
}

/** A text field that keeps its keys (typing must not split or delete clips). */
export function TextField(p: {value: string; onChange: (v: string) => void; onCommit?: () => void; placeholder?: string; className?: string}) {
  return (
    <input
      value={p.value}
      placeholder={p.placeholder}
      onChange={(e) => p.onChange(e.target.value)}
      onBlur={p.onCommit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className={cx(
        "h-8 w-full min-w-0 rounded-md border border-ed-line2 bg-ed-bg px-2.5 text-[13px] text-ed-text outline-none transition-colors placeholder:text-ed-mute hover:border-ed-mute/50 focus:border-accent",
        p.className,
      )}
    />
  );
}

export {cx};
