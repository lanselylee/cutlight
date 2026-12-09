"use client";
/**
 * Selecting and moving what pages draw (captions, labels, badges, chapter cards, stickers) right on the picture.
 *
 * Pages are same-origin iframes inside the player, one per clip (`iframe[data-clip=id]`). What a page shows at this
 * moment is the union of its visible elements' boxes, measured inside the page (its own pixels are film pixels), then
 * placed on screen through the iframe's scaled box. A click on the picture picks the topmost page whose drawing is
 * under the pointer; dragging the outline moves the drawing, and the move is kept on the clip (data-move) on release.
 */
import {useEffect, useRef, useState} from "react";
import {tx} from "@/lib/i18n";

type Box = {x: number; y: number; w: number; h: number}; // film pixels, inside the page

/** What a page draws right now, in its own (film) pixels, or null if nothing shows. */
function drawn(frame: HTMLIFrameElement): Box | null {
  let doc: Document | null = null;
  try {
    doc = frame.contentDocument;
  } catch {
    return null;
  }
  if (!doc?.body) return null;
  const vw = doc.documentElement.clientWidth || 1;
  const vh = doc.documentElement.clientHeight || 1;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const visible = (el: Element) => {
    for (let e: Element | null = el; e && e !== doc!.body; e = e.parentElement) {
      const cs = doc!.defaultView!.getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.05) return false;
      const op = e.getAttribute("opacity");
      if (op !== null && Number(op) < 0.05) return false;
    }
    return true;
  };
  // leaves only: text, shapes, images (groups are just their children)
  doc.body.querySelectorAll("text, rect, circle, ellipse, path, polygon, image, line, img, div, span, p").forEach((el) => {
    if (el.closest("defs, clipPath, mask, filter, pattern")) return;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return;
    if (r.width >= vw * 0.98 && r.height >= vh * 0.98) return; // a full-frame veil or backdrop is not "the thing"
    if (!visible(el)) return;
    x0 = Math.min(x0, r.left);
    y0 = Math.min(y0, r.top);
    x1 = Math.max(x1, r.right);
    y1 = Math.max(y1, r.bottom);
  });
  if (!(x1 > x0 && y1 > y0)) return null;
  return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}

type Props = {
  /** ids of the page clips playing now, topmost first */
  pages: string[];
  selected: string[];
  /** film width, to turn screen pixels into film pixels */
  filmWidth: number;
  onSelect: (id: string) => void;
  onClear: () => void;
  onMove: (id: string, dx: number, dy: number) => void;
  children: React.ReactNode; // the player
};

export function StageSelect({pages, selected, filmWidth, onSelect, onClear, onMove, children}: Props) {
  const [outline, setOutline] = useState<{id: string; left: number; top: number; w: number; h: number} | null>(null);
  const drag = useRef<{id: string; x0: number; y0: number; scale: number; frame: HTMLIFrameElement; left0: number; top0: number} | null>(null);
  const [dragging, setDragging] = useState(false);
  const picked = useRef(false); // the click that follows a pick must not also play/pause the player

  const frameOf = (id: string) => document.querySelector<HTMLIFrameElement>(`iframe[data-clip="${CSS.escape(id)}"]`);
  const screenBox = (id: string) => {
    const fr = frameOf(id);
    if (!fr) return null;
    const b = drawn(fr);
    if (!b) return null;
    const r = fr.getBoundingClientRect();
    const k = r.width / filmWidth;
    const pad = 6;
    return {id, left: r.left + b.x * k - pad, top: r.top + b.y * k - pad, w: b.w * k + pad * 2, h: b.h * k + pad * 2, k};
  };

  // keep the outline on the selected page's drawing as it animates and as the playhead moves
  const sel = selected.find((id) => pages.includes(id)) ?? null;
  useEffect(() => {
    if (!sel) {
      setOutline(null);
      return;
    }
    const tick = () => {
      if (drag.current) return;
      const b = screenBox(sel);
      setOutline(b ? {id: b.id, left: b.left, top: b.top, w: b.w, h: b.h} : null);
    };
    tick();
    const t = setInterval(tick, 120);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, pages.join("|"), filmWidth]);

  // a click on the picture picks the page drawn under the pointer (the player still plays/pauses on other clicks)
  const pick = (e: React.MouseEvent) => {
    for (const id of pages) {
      const b = screenBox(id);
      if (b && e.clientX >= b.left && e.clientX <= b.left + b.w && e.clientY >= b.top && e.clientY <= b.top + b.h) {
        e.stopPropagation();
        e.preventDefault();
        picked.current = true;
        onSelect(id);
        return;
      }
    }
    if (sel) onClear(); // a click beside it lets go of the caption
  };

  const startDrag = (e: React.MouseEvent) => {
    if (!outline) return;
    e.stopPropagation();
    e.preventDefault();
    const fr = frameOf(outline.id);
    if (!fr) return;
    const k = fr.getBoundingClientRect().width / filmWidth;
    drag.current = {id: outline.id, x0: e.clientX, y0: e.clientY, scale: k, frame: fr, left0: parseFloat(fr.style.left) || 0, top0: parseFloat(fr.style.top) || 0};
    setDragging(true);
    const base = outline;
    const move = (ev: MouseEvent) => {
      const d = drag.current!;
      const dx = (ev.clientX - d.x0) / d.scale, dy = (ev.clientY - d.y0) / d.scale;
      d.frame.style.left = `${d.left0 + dx}px`; // live, until the film itself is changed on release
      d.frame.style.top = `${d.top0 + dy}px`;
      setOutline({...base, left: base.left + ev.clientX - d.x0, top: base.top + ev.clientY - d.y0});
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", move);
      const d = drag.current!;
      drag.current = null;
      setDragging(false);
      const dx = (ev.clientX - d.x0) / d.scale, dy = (ev.clientY - d.y0) / d.scale;
      if (Math.abs(dx) + Math.abs(dy) >= 2) onMove(d.id, dx, dy);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up, {once: true});
  };

  return (
    <>
      <div
        className="contents"
        onMouseDownCapture={pick}
        onPointerUpCapture={(e) => picked.current && e.stopPropagation()}
        onClickCapture={(e) => {
          if (picked.current) {
            picked.current = false;
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        {children}
      </div>
      {outline && (
        <div
          onMouseDown={startDrag}
          title={tx("拖动可以移动位置")}
          className={`fixed z-30 rounded-sm border-2 border-dashed border-white/90 ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
          style={{left: outline.left, top: outline.top, width: outline.w, height: outline.h, boxShadow: "0 0 0 1px rgba(0,0,0,.5)"}}
        >
          <span className="absolute -top-5 left-0 whitespace-nowrap rounded bg-white px-1 text-[10px] text-black">{outline.id} · {tx("拖动移位")}</span>
        </div>
      )}
    </>
  );
}
