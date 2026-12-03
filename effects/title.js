/*
 * AICUT titles, one page each, drawn as window.film.frame(t).
 *
 *   <script>window.TITLE = {kind: "knockout", dur: 2.6, text: "ANCHORAGE", ...}</script>
 *   <script src="../_aicut/title.js"></script>
 *
 * kind "knockout": a dark panel with the word cut out of it, so the footage shows through the letters. The letters
 *   close up (tracking), the panel pushes in slowly, then the camera flies through one letter (`flyAt` seconds,
 *   `flyChar` index) and the footage is whole again; `sub` (and `small`) fade in under where the word was.
 *   Options: text, sub, small, size (letter height in 1080-wide units, default fits the width), y (centre, default
 *   middle), panel (colour), flyAt, flyChar, track0/track1 (letter spacing, em).
 * kind "caption": quiet lines of type that track in and fade: {lines: [{text, size, font: "sans"|"display"|"serif"|"didot",
 *   track, weight, opacity, gap}], y, inAt, outAt}.
 * kind "letterbox": black bars top and bottom, the frame of a film: {bar (fraction of the height, default 0.085),
 *   slideIn (seconds, 0 = already there), slideOut (seconds before the end, 0 = stay)}.
 * kind "roll": end credits rolling up from below the frame to above it over the whole dur:
 *   {lines: [{text, size, font, opacity, gap}], from (y start, default bottom), to (y end, default top - height)}.
 */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const spec = window.TITLE;
  const W = 1080;
  const H = Math.round((W * innerHeight) / innerWidth);
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const easeIn = (x) => Math.pow(clamp(x), 3);
  const easeInOut = (x) => ((x = clamp(x)), x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const FONTS = {display: "AicutDisplay", sans: "AicutSans", serif: "AicutSerif", didot: "AicutDidot"};

  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.style.cssText = "position:absolute;inset:0";
  document.body.appendChild(svg);

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    (parent || svg).appendChild(e);
    return e;
  }

  // ------------------------------------------------------------ knockout
  let K = null;
  async function buildKnockout() {
    await document.fonts.load(`200px "${FONTS.display}"`);
    await document.fonts.load(`40px "${FONTS.sans}"`);
    const defs = el("defs", {});
    const mask = el("mask", {id: "holes", maskUnits: "userSpaceOnUse", x: -W * 50, y: -H * 50, width: W * 101, height: H * 101}, defs);
    el("rect", {x: -W * 50, y: -H * 50, width: W * 101, height: H * 101, fill: "#fff"}, mask);
    const word = el("g", {}, mask);
    const chars = [...spec.text];
    // measure each letter's advance once
    const probe = el("text", {"font-family": FONTS.display, "font-size": 100}, svg);
    const adv = chars.map((c) => ((probe.textContent = c), probe.getComputedTextLength()));
    const capH = (() => {
      probe.textContent = "H";
      const b = probe.getBBox();
      return b.height * 0.72; // cap height of a condensed grotesk ≈ 0.72 of its line box
    })();
    probe.remove();
    const track1 = spec.track1 ?? 0.02, track0 = spec.track0 ?? 0.12;
    const widthAt = (fs, tr) => adv.reduce((a, b) => a + b, 0) * (fs / 100) + tr * fs * (chars.length - 1);
    const fs = spec.size ? spec.size / (capH / 100) : (W * 0.84) / (widthAt(100, track1) / 100);
    const cy = spec.y ?? H / 2;
    const stretch = spec.stretch ?? (H > W ? 2 : 1); // tall frames: tall letters, so the holes show the picture
    const letters = chars.map((c) => el("text", {"font-family": FONTS.display, "font-size": fs, "dominant-baseline": "central", fill: "#000",
      transform: `translate(0 ${cy}) scale(1 ${stretch}) translate(0 ${-cy})`}, word));
    letters.forEach((l, i) => (l.textContent = chars[i]));
    const panel = el("g", {});
    el("rect", {x: -W * 50, y: -H * 50, width: W * 101, height: H * 101, fill: spec.panel || "#0b0d10", "fill-opacity": spec.panelOpacity ?? 0.88, mask: "url(#holes)"}, panel);
    const sub = el("g", {opacity: 0});
    const subY = cy + ((fs * capH) / 100 / 2) * stretch + 80;
    const subT = el("text", {x: W / 2, y: subY, "font-family": FONTS.sans, "font-size": spec.subSize || 34, "text-anchor": "middle",
      "dominant-baseline": "central", fill: "#fff", "letter-spacing": "0.42em"}, sub);
    subT.textContent = spec.sub || "";
    const small = el("text", {x: W / 2, y: subY + 58, "font-family": FONTS.sans, "font-size": 24, "text-anchor": "middle",
      "dominant-baseline": "central", fill: "#fff", opacity: 0.8, "letter-spacing": "0.5em"}, sub);
    small.textContent = spec.small || "";
    const rule = el("line", {x1: W / 2 - 60, x2: W / 2 + 60, y1: subY - 52, y2: subY - 52, stroke: "#fff", "stroke-width": 2, opacity: 0.85}, sub);
    sub.setAttribute("style", "filter: drop-shadow(0 2px 6px rgba(0,0,0,.55))");
    K = {letters, adv, fs, cy, track0, track1, word, panel, sub, rule, widthAt};
  }

  function layout(tr) {
    const {letters, adv, fs, cy, widthAt} = K;
    let x = W / 2 - widthAt(fs, tr) / 2;
    const centres = [];
    letters.forEach((l, i) => {
      const w = (adv[i] * fs) / 100;
      l.setAttribute("x", x.toFixed(2));
      l.setAttribute("y", cy);
      centres.push(x + w / 2);
      x += w + tr * fs;
    });
    return centres;
  }

  function frameKnockout(t) {
    const flyAt = spec.flyAt ?? spec.dur * 0.6, flyLen = spec.flyLen ?? 0.45;
    const tr = K.track1 + (K.track0 - K.track1) * (1 - easeOut(t / Math.min(1.2, flyAt)));
    const centres = layout(tr);
    const fc = spec.flyChar ?? Math.floor(K.letters.length / 2);
    const fx = centres[fc], fy = K.cy;
    const push = 1 + 0.06 * easeInOut(t / flyAt);
    const fly = t <= flyAt ? 1 : Math.exp(easeIn((t - flyAt) / flyLen) * Math.log(60));
    const s = push * fly;
    const tf = `translate(${fx} ${fy}) scale(${s.toFixed(4)}) translate(${-fx} ${-fy})`;
    K.word.setAttribute("transform", tf);
    K.panel.setAttribute("transform", tf);
    K.panel.setAttribute("opacity", t > flyAt + flyLen ? 0 : 1);
    // the line under it and the subtitle, once the panel has gone
    const st = t - (flyAt + flyLen * 0.6);
    const out = clamp((spec.dur - t) / 0.35);
    K.sub.setAttribute("opacity", (easeOut(st / 0.5) * out).toFixed(3));
    K.sub.querySelector("text").setAttribute("letter-spacing", `${(0.42 + 0.25 * (1 - easeOut(st / 1.2))).toFixed(3)}em`);
    K.rule.setAttribute("x1", W / 2 - 60 * easeOut(st / 0.6));
    K.rule.setAttribute("x2", W / 2 + 60 * easeOut(st / 0.6));
  }

  // ------------------------------------------------------------ caption
  let C = null;
  async function buildCaption() {
    await Promise.all(Object.values(FONTS).map((f) => document.fonts.load(`40px "${f}"`)));
    const g = el("g", {style: "filter: drop-shadow(0 2px 8px rgba(0,0,0,.6))"});
    let y = spec.y ?? H / 2;
    const lines = spec.lines.map((ln) => {
      const t = el("text", {x: W / 2, y, "font-family": FONTS[ln.font || "sans"], "font-size": ln.size || 34, "text-anchor": "middle",
        "dominant-baseline": "central", fill: "#fff", "font-weight": ln.weight || 400}, g);
      t.textContent = ln.text;
      y += ln.gap ?? (ln.size || 34) * 1.9;
      return {t, ln};
    });
    C = {g, lines};
  }

  function frameCaption(t) {
    const a = spec.inAt ?? 0.3, b = spec.outAt ?? spec.dur - 0.6;
    const vis = easeOut((t - a) / 0.9) * clamp((spec.dur - t) / Math.max(0.01, spec.dur - b));
    C.g.setAttribute("opacity", vis.toFixed(3));
    C.lines.forEach(({t: el, ln}, i) => {
      const k = easeOut((t - a - i * 0.25) / 1.6);
      const tr = (ln.track ?? 0.4) + 0.35 * (1 - k);
      el.setAttribute("letter-spacing", `${tr.toFixed(3)}em`);
      el.setAttribute("opacity", (clamp((t - a - i * 0.25) / 0.6) * (ln.opacity ?? 1)).toFixed(3));
    });
  }

  // ------------------------------------------------------------ letterbox
  let L = null;
  async function buildLetterbox() {
    const h = H * (spec.bar ?? 0.085);
    L = {h, top: el("rect", {x: 0, y: 0, width: W, height: h, fill: "#000"}), bottom: el("rect", {x: 0, y: H - h, width: W, height: h, fill: "#000"})};
  }

  function frameLetterbox(t) {
    const si = spec.slideIn ?? 0, so = spec.slideOut ?? 0;
    let k = si ? easeInOut(t / si) : 1;
    if (so) k = Math.min(k, easeInOut((spec.dur - t) / so));
    const h = L.h * k;
    L.top.setAttribute("height", h.toFixed(2));
    L.bottom.setAttribute("y", (H - h).toFixed(2));
    L.bottom.setAttribute("height", h.toFixed(2));
  }

  // ------------------------------------------------------------ roll
  let R = null;
  async function buildRoll() {
    await Promise.all(Object.values(FONTS).map((f) => document.fonts.load(`40px "${f}"`)));
    const g = el("g", {style: "filter: drop-shadow(0 2px 8px rgba(0,0,0,.6))"});
    let y = 0;
    spec.lines.forEach((ln) => {
      const t = el("text", {x: W / 2, y, "font-family": FONTS[ln.font || "sans"], "font-size": ln.size || 34, "text-anchor": "middle",
        "dominant-baseline": "central", fill: "#fff", opacity: ln.opacity ?? 1, "letter-spacing": `${ln.track ?? 0.2}em`}, g);
      t.textContent = ln.text;
      y += ln.gap ?? (ln.size || 34) * 1.9;
    });
    R = {g, height: y};
  }

  function frameRoll(t) {
    const y0 = spec.from ?? H + 40, y1 = spec.to ?? -R.height - 40;
    const y = y0 + (y1 - y0) * clamp(t / spec.dur);
    R.g.setAttribute("transform", `translate(0 ${y.toFixed(2)})`);
    R.g.setAttribute("opacity", Math.min(clamp(t / 0.6), clamp((spec.dur - t) / 0.6)).toFixed(3));
  }

  const kinds = {knockout: [buildKnockout, frameKnockout], caption: [buildCaption, frameCaption], letterbox: [buildLetterbox, frameLetterbox],
    roll: [buildRoll, frameRoll]};
  const [build, draw] = kinds[spec.kind];
  const film = {duration: spec.dur, frame: (t) => draw(t), ready: null};
  film.ready = build().then(() => draw(0));
  window.film = film;
  if (!window.filmHost && window.parent === window) { // on its own (not in an editor or renderer): play in a loop
    const t0 = performance.now();
    const loop = () => {
      film.ready.then(() => draw(((performance.now() - t0) / 1000) % spec.dur));
      requestAnimationFrame(loop);
    };
    loop();
  }
})();
