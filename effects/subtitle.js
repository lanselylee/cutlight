/*
 * AICUT subtitle line (识别字幕), one page per line, drawn as window.film.frame(t).
 *
 *   <script>window.SUB = {dur, text, style: {font, weight, fill, stroke, strokeW, plate, plateAlpha, radius, shadow, track},
 *                         size, y}</script>
 *   <script src="../../../_aicut/subtitle.js"></script>
 *
 * The style comes from effects/subtitle-styles.json (the 字幕样式 library), copied in whole so the page needs nothing else.
 * size is in a 1080-wide frame; y is the line's centre as a share of the height. A quick fade in and out (0.12 s).
 */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const spec = window.SUB;
  const st = spec.style || {};
  const W = 1080;
  const H = Math.round((W * innerHeight) / innerWidth);
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.style.cssText = "position:absolute;inset:0;overflow:visible";
  document.body.appendChild(svg);
  const el = (name, attrs, parent) => {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    (parent || svg).appendChild(e);
    return e;
  };
  const clamp = (x) => Math.min(1, Math.max(0, x));
  let g = null;

  async function build() {
    const font = st.font || "AicutRoundSoft";
    await document.fonts.load(`80px "${font}"`);
    const size = spec.size || 54;
    const cy = H * (spec.y ?? 0.8);
    g = el("g", {});
    if (st.shadow) {
      const f = el("filter", {id: "soft", x: "-20%", y: "-50%", width: "140%", height: "200%"}, el("defs", {}));
      el("feDropShadow", {dx: 0, dy: 2, stdDeviation: 5, "flood-color": "#2a1e16", "flood-opacity": 0.55}, f);
    }
    const base = {x: W / 2, y: cy, "font-family": font, "font-size": size, "font-weight": st.weight ?? 400, "text-anchor": "middle",
      "dominant-baseline": "central", "letter-spacing": `${st.track ?? 0.05}em`};
    const t = el("text", {...base, fill: st.fill || "#fff", ...(st.shadow ? {filter: "url(#soft)"} : {}),
      ...(st.stroke ? {stroke: st.stroke, "stroke-width": size * (st.strokeW ?? 0.16), "stroke-linejoin": "round", "paint-order": "stroke"} : {})}, g);
    t.textContent = spec.text || "";
    if (st.plate) {
      const b = t.getBBox();
      const px = size * 0.55, py = size * 0.32;
      const h = b.height + py * 2;
      const r = el("rect", {x: b.x - px, y: cy - h / 2, width: b.width + px * 2, height: h, rx: h * (st.radius ?? 0.5),
        fill: st.plate, "fill-opacity": st.plateAlpha ?? 0.9}, null);
      g.insertBefore(r, t);
    }
  }
  const draw = (t) => {
    if (!g) return;
    // fades only where the line itself starts and ends: where the film cuts through a line it just carries on
    const a = Math.min(clamp(t / 0.12), clamp((spec.dur - t) / 0.12));
    g.setAttribute("opacity", a.toFixed(3));
  };
  const film = {duration: spec.dur, frame: draw, ready: null};
  film.ready = build().then(() => draw(0));
  window.film = film;
})();
