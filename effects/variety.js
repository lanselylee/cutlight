/*
 * AICUT variety-show (バラエティ) effects, one page each, drawn as window.film.frame(t).
 *
 *   <script>window.TITLE = {kind: "telop", dur: 2.4, lines: [...]}</script>
 *   <script src="../_aicut/variety.js"></script>
 *
 * kind "telop": a Japanese-TV caption: heavy rounded type, white (or coloured) fill, a coloured stroke and a dark
 *   outer stroke, landing with a stamp. {lines: [{text, size, fill, stroke, outer, at, anim: "stamp"|"pop"|"slide",
 *   strikeAt, rotate, x, y}], x, y, box: {fill, stroke, radius, pad} (a label plate behind the lines), out (seconds
 *   it takes to leave, default .18), shakeAt: [t...] (the whole telop jolts)}. Lines without y stack under each other.
 * kind "zoom": a freeze frame pushed in on one spot, then a hit: the frame punches in, shakes, and focus lines
 *   (集中線) rush to the spot. {image, cx, cy (0..1 of the frame), z0, z1 (zoom before the hit), hitAt, z2 (zoom
 *   after), lines: "#000"|"#fff", flash (true: a white flash on the hit), tint (colour washed over after the hit)}.
 * kind "label": a cozy time-of-day tag in a corner: {when: "早上", text, color, x, y, size, at}.
 * kind "card": a cozy title on notebook paper: {tag, title: [lines], sub (HanziPen), foot (small print), marker, pastel: [colours], at, step,
 *   fadeIn, fadeOut, doodles: [[star|heart|spark|sun, x 0..1, y (offset from centre, 0..1 of height), colour index]]}.
 * kind "bubble": a bubble swells out of a mouth (ox, oy), pops, and glass bubble letters (`text`) burst out and float at y; then
 *   the camera flies through letter flyChar into the next shot. {growAt, popAt, flyAt, flyEnd, size, flyZoom}.
 * kind "post": a social post card slides in (avatar, name, place, photo, caption), the photo may change to photo2 at swapAt, the
 *   heart fills at likeAt, and from expandAt the photo opens out to the whole frame (the next shot is that picture). {x, y, w, tilt}.
 * kind "type": a quiet line typed out letter by letter: {text, font: "didot"|"round", size, x, y, cps, color}.
 * kind "haul": the episode's finds (今日の战利品) as polaroids landing two by two with a tick, then the show's sticker, an おしまい
 *   hanko and see-you: {title, items: [{image, label, note}], logo: {text, sub}, stamp, bye, foot, at, step, outAt, logoAt, stampAt}.
 * kind "badge": the show's corner stickers, on screen the whole film: {left: {text, sub, color, subColor}, right: {top, text, color, ink}, top, margin}.
 * kind "chapter": a NO.01 chapter title over the dimmed scene, in plain white round type: {no, title, sub, y, size}.
 * kind "profile": the closing account card: avatar pops, name, a line, a search pill types the name, a follow button is tapped
 *   (→ 已关注, hearts float up), then 下期见～. {avatar, name, line, bye, foot, tapAt}.
 * kind "title": the show's title card: a turning sunburst, a ribbon tag, the title dropping in letter by letter with
 *   a bounce, a subtitle and twinkles. {tag, title: ["line", ...], sub, colors: [ray, ray2], fill, stroke, outer,
 *   size, at (first letter), step (between letters), outAt (start of the exit)}.
 */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const spec = window.TITLE;
  const W = 1080;
  const H = Math.round((W * innerHeight) / innerWidth);
  const ROUND = "AicutRound";
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const easeIn = (x) => Math.pow(clamp(x), 3);
  const easeInOut = (x) => ((x = clamp(x)), x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const back = (x, s = 2.2) => ((x = clamp(x) - 1), 1 + (s + 1) * x * x * x + s * x * x);
  const elastic = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1);
  const rand = (i) => ((Math.sin(i * 127.1 + 311.7) * 43758.5453) % 1 + 1) % 1; // fixed noise: same picture every render

  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.style.cssText = "position:absolute;inset:0;overflow:visible";
  document.body.appendChild(svg);

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    (parent || svg).appendChild(e);
    return e;
  }

  /** A soft shadow under plain captions, made once per page. */
  let softShadow = null;
  function soft() {
    if (softShadow) return softShadow;
    const defs = el("defs", {});
    const f = el("filter", {id: "soft", x: "-20%", y: "-40%", width: "140%", height: "180%"}, defs);
    el("feDropShadow", {dx: 0, dy: 3, stdDeviation: 7, "flood-color": "#3a2a20", "flood-opacity": 0.45}, f);
    return (softShadow = "url(#soft)");
  }

  /** Text with a dark outer stroke, a coloured stroke and a fill, stacked; returns the group.
   *  o.plain: just the fill (white) in the soft round face, with a faint shadow so it reads on bright shots — no outlines. */
  function outlined(parent, text, o) {
    const size = o.size || 96;
    const g = el("g", {}, parent);
    if (o.plain) {
      el("text", {x: 0, y: 0, "font-family": o.font || "AicutRoundSoft", "font-size": size, "font-weight": 400, "text-anchor": o.anchor || "middle",
        "dominant-baseline": "central", "letter-spacing": `${o.track ?? 0.06}em`, fill: o.fill || "#fff", filter: soft()}, g).textContent = text;
      return g;
    }
    const base = {x: 0, y: 0, "font-family": o.font || ROUND, "font-size": size, "font-weight": 700, "text-anchor": o.anchor || "middle",
      "dominant-baseline": "central", "stroke-linejoin": "round", "letter-spacing": `${o.track ?? 0.02}em`};
    const layers = [];
    if (o.outer !== null) layers.push({...base, fill: o.outer || "#1d1d1f", stroke: o.outer || "#1d1d1f", "stroke-width": size * (o.outerWidth ?? 0.34),
      transform: `translate(${size * 0.035} ${size * (o.drop ?? 0.05)})`});
    layers.push({...base, fill: o.stroke || "#e8306a", stroke: o.stroke || "#e8306a", "stroke-width": size * (o.strokeWidth ?? 0.22)});
    layers.push({...base, fill: o.fill || "#fff"});
    for (const a of layers) el("text", a, g).textContent = text;
    return g;
  }

  // ------------------------------------------------------------ telop
  let T = null;
  async function buildTelop() {
    await document.fonts.load(`80px "${ROUND}"`);
    await document.fonts.load(`80px "AicutRoundSoft"`);
    for (const ln of spec.lines) if (ln.font) await document.fonts.load(`80px "${ln.font}"`); // a face picked in the editor
    const root = el("g", {});
    const cx = spec.x ?? W / 2;
    let y = spec.y ?? H * 0.78;
    let plate = null;
    if (spec.box) {
      plate = el("rect", {fill: spec.box.fill || "#fff", stroke: spec.box.stroke || "none", "stroke-width": spec.box.strokeWidth || 6,
        rx: spec.box.radius ?? 26}, root);
    }
    const lines = spec.lines.map((ln, i) => {
      const size = ln.size || 92;
      const ly = ln.y ?? y;
      const lx = ln.x ?? cx;
      const holder = el("g", {}, root);
      const g = ln.anim === "pop" ? null : outlined(holder, ln.text, ln);
      let chars = null;
      if (ln.anim === "pop") { // each character its own, so they can bounce in one after another
        const probe = el("text", {"font-family": ROUND, "font-size": size, "font-weight": 700}, svg);
        const ws = [...ln.text].map((c) => ((probe.textContent = c), probe.getComputedTextLength() * (1 + (ln.track ?? 0.02))));
        probe.remove();
        const total = ws.reduce((a, b) => a + b, 0);
        let x = -total / 2;
        chars = [...ln.text].map((c, k) => {
          const cg = el("g", {}, holder);
          outlined(cg, c, ln);
          const at = x + ws[k] / 2;
          x += ws[k];
          return {g: cg, x: at};
        });
      }
      let strike = null;
      if (ln.strikeAt != null) {
        const probe = el("text", {"font-family": ROUND, "font-size": size, "font-weight": 700}, svg);
        probe.textContent = ln.text;
        const w = probe.getComputedTextLength();
        probe.remove();
        strike = el("line", {x1: -w / 2 - 14, x2: -w / 2 - 14, y1: size * 0.06, y2: -size * 0.02, stroke: ln.strikeColor || "#e8202a",
          "stroke-width": size * 0.12, "stroke-linecap": "round"}, holder);
        strike.dataset.w = w + 28;
      }
      if (ln.y == null) y += ln.gap ?? size * 1.32;
      return {ln, holder, g, chars, strike, x: lx, y: ly, size};
    });
    if (plate) {
      for (const L of lines) L.holder.setAttribute("transform", `translate(${L.x} ${L.y})`); // where they land, to size the plate
      const b = root.getBBox();
      const pad = spec.box.pad ?? 26;
      plate.setAttribute("x", b.x - pad * 1.4);
      plate.setAttribute("y", b.y - pad);
      plate.setAttribute("width", b.width + pad * 2.8);
      plate.setAttribute("height", b.height + pad * 2);
      T = {root, lines, plate, plateBox: {x: b.x + b.width / 2, y: b.y + b.height / 2}};
    } else T = {root, lines};
  }

  function frameTelop(t) {
    const outLen = spec.out ?? 0.18;
    const leave = clamp((spec.dur - t) / outLen);
    let jx = 0, jy = 0;
    for (const s of spec.shakeAt || []) {
      const d = t - s;
      if (d >= 0 && d < 0.35) {
        const k = 1 - d / 0.35;
        jx += Math.sin(d * 90) * 16 * k;
        jy += Math.cos(d * 70) * 10 * k;
      }
    }
    T.root.setAttribute("transform", `translate(${jx.toFixed(1)} ${jy.toFixed(1)})`);
    T.root.setAttribute("opacity", leave.toFixed(3));
    if (T.plate) {
      const a = spec.box.at ?? (spec.lines[0].at ?? 0.05);
      const k = back((t - a) / 0.22, 2.6);
      const {x, y} = T.plateBox;
      T.plate.setAttribute("transform", `translate(${x} ${y}) scale(${k.toFixed(3)} ${Math.min(1, k * 1.2).toFixed(3)}) translate(${-x} ${-y})`);
      T.plate.setAttribute("opacity", clamp((t - a) / 0.05));
    }
    for (const L of T.lines) {
      const a = L.ln.at ?? 0.05;
      const u = t - a;
      const rot = L.ln.rotate || 0;
      let tf, op = u >= 0 ? 1 : 0;
      if (L.chars) {
        L.chars.forEach((c, k) => {
          const v = u - k * (L.ln.step ?? 0.05);
          const g = L.ln.gentle;
          const yy = g ? (1 - easeOut(v / 0.4)) * L.size * 0.35 : (1 - back(v / 0.3, 3)) * -L.size * 0.9;
          const sc = g ? 0.85 + 0.15 * back(v / 0.4, 1.2) : 0.4 + 0.6 * back(v / 0.26, 2.4);
          c.g.setAttribute("transform", `translate(${c.x.toFixed(1)} ${yy.toFixed(1)}) scale(${sc.toFixed(3)})`);
          c.g.setAttribute("opacity", g ? clamp(v / 0.3) : v >= 0 ? 1 : 0);
        });
        tf = `translate(${L.x} ${L.y}) rotate(${rot})`;
      } else if (L.ln.anim === "soft") { // cozy: fades in while rising a little and settling from 92%
        const k = easeOut(u / 0.5);
        tf = `translate(${L.x} ${(L.y + (1 - k) * 26).toFixed(1)}) rotate(${rot}) scale(${(0.92 + 0.08 * k).toFixed(3)})`;
        op = clamp(u / 0.4);
      } else if (L.ln.anim === "slide") {
        const k = easeOut(u / 0.28);
        tf = `translate(${(L.x + (1 - k) * (L.ln.from ?? -W)).toFixed(1)} ${L.y}) rotate(${rot})`;
      } else { // stamp: big and see-through, then lands with a little overshoot
        const k = elastic(clamp(u / 0.5));
        const s = u < 0 ? 2 : 1 + (1 - k) * 1.0;
        tf = `translate(${L.x} ${L.y}) rotate(${(rot + (1 - clamp(u / 0.15)) * -6).toFixed(2)}) scale(${s.toFixed(3)})`;
        op = clamp(u / 0.06);
      }
      L.holder.setAttribute("transform", tf);
      L.holder.setAttribute("opacity", op.toFixed(3));
      if (L.strike) {
        const k = easeOut((t - L.ln.strikeAt) / 0.18);
        const w = +L.strike.dataset.w;
        L.strike.setAttribute("x2", (-w / 2 + w * k).toFixed(1));
        L.strike.setAttribute("y2", (L.size * 0.06 - L.size * 0.08 * k).toFixed(1));
        L.strike.setAttribute("opacity", t >= L.ln.strikeAt ? 1 : 0);
      }
    }
  }

  // ------------------------------------------------------------ focus lines (集中線)
  function focusLines(parent, n, color) {
    const g = el("g", {}, parent);
    const rays = [];
    for (let i = 0; i < n; i++) rays.push(el("polygon", {fill: color}, g));
    return {g, rays};
  }

  function drawFocus(F, cx, cy, t, strength) {
    const R = Math.hypot(W, H);
    const frame = Math.floor(t * 12); // re-drawn twelve times a second, like hand-drawn lines flickering
    F.rays.forEach((p, i) => {
      const a = (i / F.rays.length) * Math.PI * 2 + (rand(i * 7 + frame) - 0.5) * 0.08;
      const inner = R * (0.22 + 0.2 * rand(i * 13 + frame * 3)) * (1.6 - 0.6 * strength);
      const w = 0.006 + 0.014 * rand(i * 3 + frame);
      const pts = [[Math.cos(a - w) * R, Math.sin(a - w) * R], [Math.cos(a) * inner, Math.sin(a) * inner], [Math.cos(a + w) * R, Math.sin(a + w) * R]];
      p.setAttribute("points", pts.map(([x, y]) => `${(cx + x).toFixed(1)},${(cy + y).toFixed(1)}`).join(" "));
    });
    F.g.setAttribute("opacity", strength.toFixed(3));
  }

  // ------------------------------------------------------------ zoom
  let Z = null;
  async function buildZoom() {
    const img = el("image", {href: spec.image, x: 0, y: 0, width: W, height: H, preserveAspectRatio: "xMidYMid slice"});
    await new Promise((ok) => {
      const probe = new Image();
      probe.onload = probe.onerror = ok;
      probe.src = spec.image;
    });
    const tint = el("rect", {x: 0, y: 0, width: W, height: H, fill: spec.tint || "#3b0a5c", opacity: 0, style: "mix-blend-mode: multiply"});
    const focus = focusLines(svg, 90, spec.lines || "#000");
    const flash = el("rect", {x: 0, y: 0, width: W, height: H, fill: "#fff", opacity: 0});
    Z = {img, tint, focus, flash};
  }

  function frameZoom(t) {
    const cx = (spec.cx ?? 0.5) * W, cy = (spec.cy ?? 0.5) * H;
    const hit = spec.hitAt ?? 0.6;
    const z0 = spec.z0 ?? 1, z1 = spec.z1 ?? 1.4, z2 = spec.z2 ?? 2.6;
    let z, jx = 0, jy = 0;
    if (t < hit) z = z0 + (z1 - z0) * easeOut(t / hit);
    else {
      const d = t - hit;
      z = z1 + (z2 - z1) * back(d / 0.16, 1.6) + 0.04 * d; // punch in, then keep creeping
      const k = Math.max(0, 1 - d / 0.5);
      jx = Math.sin(d * 85) * 22 * k;
      jy = Math.cos(d * 63) * 16 * k;
    }
    // the spot moves toward the centre as we push in, so it ends up in the middle of the frame
    const m = clamp((z - 1) / Math.max(0.01, z2 - 1));
    const tx = W / 2 + (cx - W / 2) * (1 - m) - cx * z + jx;
    const ty = H / 2 + (cy - H / 2) * (1 - m) - cy * z + jy;
    Z.img.setAttribute("transform", `translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${z.toFixed(4)})`);
    const after = t >= hit ? 1 : 0;
    Z.tint.setAttribute("opacity", (after * 0.35 * easeOut((t - hit) / 0.2)).toFixed(3));
    drawFocus(Z.focus, W / 2 + jx, H / 2 + jy, t, after * (0.55 + 0.45 * easeOut((t - hit) / 0.15)));
    Z.flash.setAttribute("opacity", spec.flash === false ? 0 : (after * Math.max(0, 1 - (t - hit) / 0.12) * 0.9).toFixed(3));
    const outLen = spec.out ?? 0.12;
    svg.setAttribute("opacity", clamp((spec.dur - t) / outLen).toFixed(3));
  }

  // ------------------------------------------------------------ title card
  let C = null;
  async function buildTitle() {
    await document.fonts.load(`80px "${ROUND}"`);
    await document.fonts.load(`40px "AicutDisplay"`);
    const [c1, c2] = spec.colors || ["#ffd02e", "#ffb21a"];
    el("rect", {x: 0, y: 0, width: W, height: H, fill: c2});
    const cx = W / 2, cy = H * (spec.cy ?? 0.46);
    const sun = el("g", {});
    const R = Math.hypot(W, H);
    const N = 18;
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * Math.PI * 2, a1 = ((i + 0.5) / N) * Math.PI * 2;
      el("polygon", {points: `0,0 ${Math.cos(a0) * R},${Math.sin(a0) * R} ${Math.cos(a1) * R},${Math.sin(a1) * R}`, fill: c1}, sun);
    }
    const defs = el("defs", {});
    const grad = el("radialGradient", {id: "vig", cx: "50%", cy: `${(cy / H) * 100}%`, r: "75%"}, defs);
    el("stop", {offset: "0.45", "stop-color": "#fff", "stop-opacity": 0.35}, grad);
    el("stop", {offset: "1", "stop-color": "#b34700", "stop-opacity": 0.45}, grad);
    el("rect", {x: 0, y: 0, width: W, height: H, fill: "url(#vig)"});

    // twinkles
    const stars = [];
    for (let i = 0; i < 14; i++) {
      const s = el("path", {d: "M0,-1 C0.12,-0.12 0.12,-0.12 1,0 C0.12,0.12 0.12,0.12 0,1 C-0.12,0.12 -0.12,0.12 -1,0 C-0.12,-0.12 -0.12,-0.12 0,-1Z",
        fill: "#fff"});
      stars.push({s, x: 80 + rand(i * 5) * (W - 160), y: cy - 560 + rand(i * 9 + 2) * 1120, r: 14 + rand(i * 11) * 22, ph: rand(i * 17) * 6});
    }

    const card = el("g", {});
    const size = spec.size || 170;
    const rows = spec.title.map((line, r) => {
      const probe = el("text", {"font-family": ROUND, "font-size": size, "font-weight": 700}, svg);
      const ws = [...line].map((c) => ((probe.textContent = c), probe.getComputedTextLength() * 1.02));
      probe.remove();
      const total = ws.reduce((a, b) => a + b, 0);
      const k = Math.min(1, (W * 0.9) / total);
      let x = cx - (total * k) / 2;
      const y = cy + (r - (spec.title.length - 1) / 2) * size * 1.18;
      return [...line].map((c, i) => {
        const g = el("g", {}, card);
        outlined(g, c, {size: size * k, fill: spec.fill || "#fff", stroke: spec.stroke || "#e8306a", outer: spec.outer || "#3a1240"});
        const at = x + (ws[i] * k) / 2;
        x += ws[i] * k;
        return {g, x: at, y, rot: (rand(r * 31 + i) - 0.5) * 10};
      });
    });
    const letters = rows.flat();

    let tag = null;
    if (spec.tag) {
      tag = el("g", {}, card);
      const ty = cy - ((spec.title.length - 1) / 2) * size * 1.18 - size * 0.95;
      const probe = el("text", {"font-family": ROUND, "font-size": 58, "font-weight": 700}, svg);
      probe.textContent = spec.tag;
      const w = probe.getComputedTextLength() + 90;
      probe.remove();
      el("rect", {x: -w / 2, y: -50, width: w, height: 100, rx: 50, fill: spec.tagFill || "#e8202a", stroke: "#fff", "stroke-width": 8}, tag);
      el("text", {x: 0, y: 2, "font-family": ROUND, "font-size": 58, "font-weight": 700, fill: "#fff", "text-anchor": "middle",
        "dominant-baseline": "central", "letter-spacing": "0.12em"}, tag).textContent = spec.tag;
      tag.dataset.y = ty;
    }
    let sub = null;
    if (spec.sub) {
      sub = el("g", {}, card);
      const sy = cy + ((spec.title.length - 1) / 2) * size * 1.18 + size * 0.95;
      el("rect", {x: -W * 0.36, y: -36, width: W * 0.72, height: 72, rx: 10, fill: "#1d1d1f"}, sub);
      el("text", {x: 0, y: 2, "font-family": "AicutDisplay", "font-size": 44, fill: "#ffd02e", "text-anchor": "middle", "dominant-baseline": "central",
        "letter-spacing": "0.18em"}, sub).textContent = spec.sub;
      sub.dataset.y = sy;
    }
    const flash = el("rect", {x: 0, y: 0, width: W, height: H, fill: "#fff", opacity: 0});
    C = {sun, cx, cy, letters, tag, sub, stars, card, flash};
  }

  function frameTitle(t) {
    const {cx, cy} = C;
    C.sun.setAttribute("transform", `translate(${cx} ${cy}) rotate(${(t * 22).toFixed(2)}) scale(${(1 + 0.05 * Math.sin(t * 5)).toFixed(3)})`);
    C.flash.setAttribute("opacity", Math.max(0, 1 - t / 0.18).toFixed(3));
    const at = spec.at ?? 0.25, step = spec.step ?? 0.07;
    C.letters.forEach((L, i) => {
      const u = t - at - i * step;
      const drop = (1 - back(u / 0.32, 2.6)) * -260;
      const s = 0.3 + 0.7 * back(u / 0.3, 2.2);
      const wob = Math.sin(t * 6 + i) * 2.2 * clamp(u / 0.4);
      L.g.setAttribute("transform", `translate(${L.x.toFixed(1)} ${(L.y + drop).toFixed(1)}) rotate(${(L.rot * (1 - clamp(u / 0.35)) + wob).toFixed(2)}) scale(${s.toFixed(3)})`);
      L.g.setAttribute("opacity", u >= 0 ? 1 : 0);
    });
    const done = at + C.letters.length * step;
    if (C.tag) {
      const u = t - 0.08;
      const s = back(u / 0.3, 3);
      C.tag.setAttribute("transform", `translate(${cx} ${C.tag.dataset.y}) rotate(${(-5 + Math.sin(t * 4) * 1.5).toFixed(2)}) scale(${s.toFixed(3)})`);
      C.tag.setAttribute("opacity", u >= 0 ? 1 : 0);
    }
    if (C.sub) {
      const u = t - done - 0.05;
      const k = easeOut(u / 0.3);
      C.sub.setAttribute("transform", `translate(${(cx + (1 - k) * W).toFixed(1)} ${C.sub.dataset.y})`);
    }
    C.stars.forEach((s, i) => {
      const tw = Math.max(0, Math.sin(t * 7 + s.ph));
      const on = clamp((t - done + 0.3 - i * 0.03) / 0.2);
      s.s.setAttribute("transform", `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)}) rotate(${(t * 90 + i * 20) % 360}) scale(${(s.r * tw * on).toFixed(2)})`);
    });
    // exit: the card punches toward the camera and the whole thing goes white
    const outAt = spec.outAt ?? spec.dur - 0.3;
    const e = clamp((t - outAt) / (spec.dur - outAt));
    C.card.setAttribute("transform", `translate(${cx} ${cy}) scale(${(1 + easeIn(e) * 2.5).toFixed(3)}) translate(${-cx} ${-cy})`);
    if (e > 0) C.flash.setAttribute("opacity", easeIn(e).toFixed(3));
  }


  // ------------------------------------------------------------ label (cozy time-of-day tag)
  let B = null;
  async function buildLabel() {
    await document.fonts.load(`60px "${ROUND}"`);
    const g = el("g", {style: "filter: drop-shadow(0 4px 10px rgba(90,60,40,.18))"});
    const fs = spec.size || 46;
    const probe = el("text", {"font-family": ROUND, "font-size": fs, "font-weight": 700}, svg);
    probe.textContent = spec.when || "";
    const w1 = probe.getComputedTextLength() + fs * 1.1;
    probe.textContent = spec.text;
    const w2 = probe.getComputedTextLength() + fs * 1.3;
    probe.remove();
    const h = fs * 1.9;
    el("rect", {x: 0, y: -h / 2, width: w1 + w2, height: h, rx: h / 2, fill: spec.paper || "#fffaf0", "fill-opacity": 0.95}, g);
    if (spec.when) {
      el("rect", {x: 0, y: -h / 2, width: w1, height: h, rx: h / 2, fill: spec.color || "#f4a9a8"}, g);
      el("text", {x: w1 / 2, y: 2, "font-family": ROUND, "font-size": fs * 0.9, "font-weight": 700, fill: "#fff", "text-anchor": "middle",
        "dominant-baseline": "central", "letter-spacing": "0.08em"}, g).textContent = spec.when;
    }
    el("text", {x: w1 + w2 / 2 - (spec.when ? 0 : w1 / 2), y: 2, "font-family": ROUND, "font-size": fs, "font-weight": 700, fill: spec.ink || "#6b4e3d",
      "text-anchor": "middle", "dominant-baseline": "central", "letter-spacing": "0.06em"}, g).textContent = spec.text;
    B = {g};
  }

  function frameLabel(t) {
    const a = spec.at ?? 0.1;
    const k = easeOut((t - a) / 0.55);
    const out = clamp((spec.dur - t) / 0.35);
    B.g.setAttribute("transform", `translate(${(spec.x ?? 70) + (1 - k) * -24} ${spec.y ?? 250})`);
    B.g.setAttribute("opacity", (clamp((t - a) / 0.4) * out).toFixed(3));
  }

  // ------------------------------------------------------------ card (cozy title on paper)
  let P = null;
  async function buildCard() {
    await document.fonts.load(`80px "${ROUND}"`);
    await document.fonts.load(`40px "HanziPen"`);
    const paper = spec.paper || "#fbf4e6";
    const ink = spec.ink || "#5d4332";
    const root = el("g", {});
    el("rect", {x: 0, y: 0, width: W, height: H, fill: paper}, root);
    // faint dot grid, like a notebook page
    const dots = el("g", {fill: ink, opacity: 0.07}, root);
    for (let y = 60; y < H; y += 60) for (let x = 60; x < W; x += 60) el("circle", {cx: x, cy: y, r: 3}, dots);
    const cx = W / 2, cy = H * (spec.cy ?? 0.47);
    const size = spec.size || 150;
    const pastel = spec.pastel || ["#f4a9a8", "#9cc9e8", "#f6cf6b", "#a8d5ba"];
    // the marker swipe under the main line
    const lines = spec.title;
    const rowY = (r) => cy + (r - (lines.length - 1) / 2) * size * 1.3;
    const probe = el("text", {"font-family": ROUND, "font-size": size, "font-weight": 700}, svg);
    probe.textContent = lines[lines.length - 1];
    const lastW = probe.getComputedTextLength();
    probe.remove();
    const swipe = el("rect", {x: cx - lastW / 2 - 24, y: rowY(lines.length - 1) + size * 0.08, height: size * 0.38, width: 0, rx: size * 0.19,
      fill: spec.marker || "#f6cf6b", opacity: 0.75}, root);
    swipe.dataset.w = lastW + 48;
    const chars = [];
    lines.forEach((line, r) => {
      const t = el("text", {x: cx, y: rowY(r), "font-family": ROUND, "font-size": size, "font-weight": 700, fill: ink, "text-anchor": "middle",
        "dominant-baseline": "central", "letter-spacing": "0.06em"}, root);
      [...line].forEach((c) => {
        const sp = el("tspan", {}, t);
        sp.textContent = c;
        chars.push(sp);
      });
    });
    let tag = null;
    if (spec.tag) {
      tag = el("g", {}, root);
      const fs = 50;
      const p2 = el("text", {"font-family": ROUND, "font-size": fs, "font-weight": 700}, svg);
      p2.textContent = spec.tag;
      const w = p2.getComputedTextLength() + 80;
      p2.remove();
      el("rect", {x: -w / 2, y: -fs * 0.9, width: w, height: fs * 1.8, rx: fs * 0.9, fill: pastel[0]}, tag);
      el("text", {x: 0, y: 2, "font-family": ROUND, "font-size": fs, "font-weight": 700, fill: "#fff", "text-anchor": "middle", "dominant-baseline": "central",
        "letter-spacing": "0.12em"}, tag).textContent = spec.tag;
      tag.dataset.y = rowY(0) - size * 1.05;
    }
    let sub = null;
    if (spec.sub) {
      sub = el("text", {x: cx, y: rowY(lines.length - 1) + size * 1.05, "font-family": "HanziPen", "font-size": spec.subSize || 54, fill: ink, opacity: 0,
        "text-anchor": "middle", "dominant-baseline": "central", "letter-spacing": "0.1em"}, root);
      sub.textContent = spec.sub;
    }
    // little hand-drawn doodles around the title: stars, hearts, a sun, sparkles
    const shapes = {
      star: "M0,-30 L8,-9 L30,-9 L12,4 L19,26 L0,13 L-19,26 L-12,4 L-30,-9 L-8,-9Z",
      heart: "M0,22 C-30,2 -26,-24 -8,-22 C-2,-21 0,-14 0,-12 C0,-14 2,-21 8,-22 C26,-24 30,2 0,22Z",
      spark: "M0,-26 Q3,-3 26,0 Q3,3 0,26 Q-3,3 -26,0 Q-3,-3 0,-26Z",
      sun: "M0,-14 A14,14 0 1,1 -0.1,-14Z M0,-30 L0,-22 M0,22 L0,30 M-30,0 L-22,0 M22,0 L30,0 M-21,-21 L-16,-16 M16,16 L21,21 M-21,21 L-16,16 M16,-16 L21,-21",
    };
    const places = spec.doodles || [
      ["star", 0.17, -0.2, 0], ["heart", 0.84, -0.16, 1], ["spark", 0.12, 0.17, 2], ["sun", 0.86, 0.2, 2],
      ["spark", 0.78, -0.27, 3], ["heart", 0.22, 0.27, 0]];
    const doodles = places.map(([k, x, y, c], i) => {
      const g = el("g", {}, root);
      el("path", {d: shapes[k], fill: k === "sun" ? "none" : pastel[c % pastel.length], stroke: pastel[c % pastel.length], "stroke-width": 5,
        "stroke-linejoin": "round", "stroke-linecap": "round"}, g);
      return {g, x: x * W, y: cy + y * H, i};
    });
    if (spec.foot) { // small print at the bottom (music credits)
      el("text", {x: cx, y: H * 0.93, "font-family": ROUND, "font-size": spec.footSize || 20, fill: ink, opacity: 0.55, "text-anchor": "middle",
        "dominant-baseline": "central"}, root).textContent = spec.foot;
    }
    P = {root, chars, swipe, tag, sub, doodles};
  }

  function frameCard(t) {
    const at = spec.at ?? 0.35, step = spec.step ?? 0.09;
    P.chars.forEach((c, i) => {
      const u = t - at - i * step;
      c.setAttribute("opacity", clamp(u / 0.35).toFixed(3));
    });
    const done = at + P.chars.length * step;
    const sw = easeOut((t - done + 0.1) / 0.5);
    P.swipe.setAttribute("width", (+P.swipe.dataset.w * sw).toFixed(1));
    if (P.tag) {
      const k = easeOut((t - 0.15) / 0.5);
      P.tag.setAttribute("transform", `translate(${W / 2} ${(+P.tag.dataset.y + (1 - k) * 20).toFixed(1)}) rotate(-3)`);
      P.tag.setAttribute("opacity", clamp((t - 0.15) / 0.4).toFixed(3));
    }
    if (P.sub) P.sub.setAttribute("opacity", clamp((t - done - 0.25) / 0.5).toFixed(3));
    P.doodles.forEach((d) => {
      const u = t - 0.5 - d.i * 0.12;
      const s = 0.95 * back(u / 0.45, 1.6) + 0.08 * Math.sin(t * 2.4 + d.i);
      d.g.setAttribute("transform", `translate(${d.x.toFixed(1)} ${(d.y + Math.sin(t * 1.8 + d.i * 1.3) * 6).toFixed(1)}) rotate(${(Math.sin(t * 1.5 + d.i) * 8).toFixed(1)}) scale(${Math.max(0, s).toFixed(3)})`);
    });
    const fadeIn = spec.fadeIn ?? 0.35, fadeOut = spec.fadeOut ?? 0.5;
    P.root.setAttribute("opacity", Math.min(clamp(t / fadeIn), clamp((spec.dur - t) / fadeOut)).toFixed(3));
  }

  // ------------------------------------------------------------ bubble (glass bubble letters blown out of a bubble)
  /** A filter that makes any shape look like clear inflated glass: a faint tinted body, a bright rim, a specular hot spot. */
  function glassFilter(defs, id) {
    const f = el("filter", {id, x: "-30%", y: "-30%", width: "160%", height: "160%", "color-interpolation-filters": "sRGB"}, defs);
    el("feGaussianBlur", {in: "SourceAlpha", stdDeviation: 9, result: "blur"}, f);
    const spec = el("feSpecularLighting", {in: "blur", surfaceScale: 10, specularConstant: 1.3, specularExponent: 28, "lighting-color": "#fff", result: "spec"}, f);
    el("fePointLight", {x: -400, y: -900, z: 700}, spec);
    el("feComposite", {in: "spec", in2: "SourceAlpha", operator: "in", result: "specIn"}, f);
    el("feMorphology", {in: "SourceAlpha", operator: "erode", radius: 11, result: "inner"}, f);
    el("feComposite", {in: "SourceAlpha", in2: "inner", operator: "out", result: "rim"}, f);
    el("feGaussianBlur", {in: "rim", stdDeviation: 3, result: "rimSoft"}, f);
    el("feFlood", {"flood-color": "#ffffff", "flood-opacity": 1, result: "white"}, f);
    el("feComposite", {in: "white", in2: "rimSoft", operator: "in", result: "rimLight"}, f);
    el("feGaussianBlur", {in: "SourceAlpha", stdDeviation: 14, result: "sh"}, f);
    el("feOffset", {in: "sh", dx: 0, dy: 16, result: "shOff"}, f);
    el("feFlood", {"flood-color": "#6a5a7a", "flood-opacity": 0.22, result: "shCol"}, f);
    el("feComposite", {in: "shCol", in2: "shOff", operator: "in", result: "shadow"}, f);
    const m = el("feMerge", {}, f);
    for (const k of ["shadow", "SourceGraphic", "rimLight", "specIn"]) el("feMergeNode", {in: k}, m);
  }

  function iridescent(defs, id) {
    const g = el("linearGradient", {id, x1: 0, y1: 0, x2: 1, y2: 1}, defs);
    [["0", "#ffd6ec", 0.55], ["0.45", "#ffffff", 0.3], ["0.7", "#cfe8ff", 0.5], ["1", "#e6d6ff", 0.6]].forEach(([o, c, a]) =>
      el("stop", {offset: o, "stop-color": c, "stop-opacity": a}, g));
  }

  let U = null;
  async function buildBubble() {
    await document.fonts.load(`200px "AicutBubble"`);
    const defs = el("defs", {});
    glassFilter(defs, "glass");
    iridescent(defs, "iri");
    const ox = (spec.ox ?? 0.5) * W, oy = (spec.oy ?? 0.5) * H;
    const world = el("g", {});
    // the bubble
    const bub = el("g", {filter: "url(#glass)"}, world);
    el("circle", {cx: 0, cy: 0, r: 150, fill: "url(#iri)"}, bub);
    el("ellipse", {cx: -50, cy: -60, rx: 38, ry: 22, fill: "#fff", opacity: 0.7, transform: "rotate(-35)"}, bub);
    const drops = [];
    for (let i = 0; i < 10; i++) drops.push(el("circle", {r: 6 + rand(i) * 8, fill: "#fff", opacity: 0}, world));
    // the letters
    const size = spec.size || 230;
    const word = el("g", {filter: "url(#glass)"}, world);
    const rows = spec.text.split("\n");
    const probe = el("text", {"font-family": "AicutBubble", "font-size": size}, svg);
    const measure = (c) => ((probe.textContent = c === " " ? "n" : c), probe.getComputedTextLength() * (c === " " ? 0.5 : 0.94));
    const k = Math.min(1, ...rows.map((r) => (W * 0.92) / [...r].reduce((a, c) => a + measure(c), 0)));
    const gap = spec.rowGap ?? size * k * 0.95;
    const letters = [];
    let n = 0;
    rows.forEach((row, r) => {
      const chars = [...row];
      const ws = chars.map(measure);
      const total = ws.reduce((a, b) => a + b, 0) * k;
      let x = W / 2 - total / 2 + (r % 2 ? 40 : -40);
      const cy = (spec.y ?? 0.3) * H + (r - (rows.length - 1) / 2) * gap;
      chars.forEach((c, i) => {
        const g = el("g", {}, word);
        if (c !== " ") {
          el("text", {x: 0, y: 0, "font-family": "AicutBubble", "font-size": size * k, fill: "url(#iri)", stroke: "#ffffff", "stroke-opacity": 0.6,
            "stroke-width": 5, "text-anchor": "middle", "dominant-baseline": "central"}, g).textContent = c;
        }
        const cx = x + (ws[i] * k) / 2;
        x += ws[i] * k;
        letters.push({g, x: cx, y: cy + (rand(n * 3) - 0.5) * 30, rot: (rand(n * 7) - 0.5) * 16, c});
        n++;
      });
    });
    probe.remove();
    const veil = el("rect", {x: 0, y: 0, width: W, height: H, fill: "#fff", opacity: 0});
    U = {world, bub, drops, letters, ox, oy, veil};
  }

  function frameBubble(t) {
    const grow = spec.growAt ?? 0.5, pop = spec.popAt ?? 1.4, fly = spec.flyAt ?? 2.2, end = spec.flyEnd ?? 2.8;
    const {ox, oy} = U;
    // bubble: swells out of the mouth, wobbles, pops
    if (t < pop) {
      const k = easeOut((t - grow) / (pop - grow));
      const r = 0.05 + 1.05 * k;
      const wob = 1 + 0.05 * Math.sin(t * 22) * k;
      U.bub.setAttribute("transform", `translate(${(ox - 10 * k).toFixed(1)} ${(oy - 60 * k).toFixed(1)}) scale(${(r * wob).toFixed(3)} ${(r / wob).toFixed(3)})`);
      U.bub.setAttribute("opacity", t >= grow ? 1 : 0);
    } else {
      const d = (t - pop) / 0.12;
      U.bub.setAttribute("transform", `translate(${ox - 10} ${oy - 60}) scale(${(1.1 + d * 0.5).toFixed(3)})`);
      U.bub.setAttribute("opacity", Math.max(0, 1 - d).toFixed(3));
    }
    U.drops.forEach((p, i) => {
      const d = t - pop;
      const a = (i / U.drops.length) * Math.PI * 2 + rand(i) * 0.5;
      const dist = 110 + 260 * easeOut(d / 0.45);
      p.setAttribute("cx", (ox - 10 + Math.cos(a) * dist).toFixed(1));
      p.setAttribute("cy", (oy - 60 + Math.sin(a) * dist + 120 * d * d).toFixed(1));
      p.setAttribute("opacity", d < 0 ? 0 : (0.8 * Math.max(0, 1 - d / 0.45)).toFixed(3));
    });
    // letters: burst from the bubble, inflate with a bounce, then bob
    U.letters.forEach((L, i) => {
      const u = t - pop - i * 0.035;
      const m = easeOut(u / 0.4);
      const s = elastic(clamp(u / 0.7));
      const lx = ox + (L.x - ox) * m, ly = oy - 60 + (L.y - oy + 60) * m;
      const bob = Math.sin(t * 3 + i * 0.9) * 10 * clamp(u / 0.6);
      L.g.setAttribute("transform", `translate(${lx.toFixed(1)} ${(ly + bob).toFixed(1)}) rotate(${(L.rot * (0.5 + 0.5 * Math.sin(t * 2 + i))).toFixed(2)}) scale(${Math.max(0, s).toFixed(3)})`);
      L.g.setAttribute("opacity", u >= 0 ? 1 : 0);
    });
    // the camera flies through one letter into the next shot
    const fc = U.letters[spec.flyChar ?? 0];
    const f = clamp((t - fly) / (end - fly));
    const z = Math.exp(easeIn(f) * Math.log(spec.flyZoom ?? 30));
    const fx = fc.x, fy = fc.y;
    U.world.setAttribute("transform", `translate(${fx} ${fy}) scale(${z.toFixed(4)}) translate(${-fx} ${-fy})`);
    const after = clamp((t - end) / Math.max(0.01, spec.dur - end));
    U.veil.setAttribute("opacity", (t < end ? easeIn(f) * 0.85 : 0.85 * (1 - after)).toFixed(3));
    U.world.setAttribute("opacity", t < end ? 1 : 0);
  }

  // ------------------------------------------------------------ post (a social post card that opens into the next shot)
  let Q = null;
  async function buildPost() {
    await document.fonts.load(`40px "${ROUND}"`);
    await document.fonts.load(`40px "AicutSans"`);
    const defs = el("defs", {});
    const cw = spec.w || 600, pad = 22, head = 96, ph = cw * 1.1, foot = 120;
    const ch = head + ph + foot;
    const card = el("g", {style: "filter: drop-shadow(0 18px 30px rgba(60,40,30,.3))"});
    const bg = el("rect", {x: 0, y: 0, width: cw, height: ch, rx: 28, fill: "#fffaf3"}, card);
    const chrome = el("g", {}, card);
    const clipA = el("clipPath", {id: "av"}, defs);
    el("circle", {cx: pad + 30, cy: head / 2, r: 30}, clipA);
    el("image", {href: spec.avatar, x: pad, y: head / 2 - 30, width: 60, height: 60, preserveAspectRatio: "xMidYMid slice", "clip-path": "url(#av)"}, chrome);
    el("circle", {cx: pad + 30, cy: head / 2, r: 31, fill: "none", stroke: "#f4a9a8", "stroke-width": 3}, chrome);
    el("text", {x: pad + 76, y: head / 2 - 12, "font-family": "AicutSans", "font-size": 28, fill: "#3a2e28", "dominant-baseline": "central"}, chrome).textContent = spec.name || "";
    el("text", {x: pad + 76, y: head / 2 + 18, "font-family": ROUND, "font-size": 20, fill: "#a0928a", "dominant-baseline": "central"}, chrome).textContent = spec.place || "";
    [0, 1, 2].forEach((i) => el("circle", {cx: cw - pad - 8 - i * 12, cy: head / 2, r: 3.5, fill: "#3a2e28"}, chrome));
    const iy = head + ph + 40;
    const ico = (d, x) => el("path", {d, transform: `translate(${x} ${iy}) scale(1.25)`, fill: "none", stroke: "#3a2e28", "stroke-width": 2.4, "stroke-linejoin": "round", "stroke-linecap": "round"}, chrome);
    const heart = ico("M0,7 C-9,1 -9,-8 -3,-8 C-1,-8 0,-6 0,-5 C0,-6 1,-8 3,-8 C9,-8 9,1 0,7Z", pad + 14);
    ico("M-8,0 A8,8 0 1,1 -4,7 L-9,9 L-7,4Z", pad + 64);
    ico("M-8,-6 L9,-7 L1,9 L-1,1Z M-1,1 L9,-7", pad + 112);
    ico("M-6,-8 L6,-8 L6,9 L0,4 L-6,9Z", cw - pad - 12);
    el("text", {x: pad, y: iy + 48, "font-family": ROUND, "font-size": 24, fill: "#3a2e28", "dominant-baseline": "central"}, chrome).textContent = spec.caption || "";
    // the photo: its frame grows to the whole screen when the card opens
    const clip = el("clipPath", {id: "ph"}, defs);
    const hole = el("rect", {rx: 10}, clip);
    const photos = [spec.photo, spec.photo2].filter(Boolean).map((src) =>
      el("image", {href: src, preserveAspectRatio: "xMidYMid slice", "clip-path": "url(#ph)"}, svg));
    await Promise.all([spec.avatar, ...[spec.photo, spec.photo2].filter(Boolean)].map((src) => new Promise((ok) => {
      const im = new Image(); im.onload = im.onerror = ok; im.src = src; })));
    Q = {card, chrome, bg, hole, photos, heart, cw, ch, head, ph, pad};
  }

  function framePost(t) {
    const a = spec.at ?? 0.2, ex = spec.expandAt ?? spec.dur - 0.5;
    const {cw, ch, head, ph, pad} = Q;
    const cx = (spec.x ?? 0.66) * W, cy = (spec.y ?? 0.47) * H;
    const k = back((t - a) / 0.45, 1.4);
    const slide = (1 - easeOut((t - a) / 0.45)) * 420;
    let x0 = cx - cw / 2 + slide, y0 = cy - ch / 2;
    const e = easeInOut(clamp((t - ex) / (spec.dur - ex)));
    const sc = Math.max(0, Math.min(1, k));
    Q.card.setAttribute("transform", `translate(${(x0 + cw / 2).toFixed(1)} ${(y0 + ch / 2).toFixed(1)}) scale(${sc.toFixed(3)}) translate(${-cw / 2} ${-ch / 2})`);
    Q.card.setAttribute("opacity", (clamp((t - a) / 0.15) * (1 - e)).toFixed(3));
    // photo rectangle: inside the card, then out to the full frame
    const px = x0 + pad, py = y0 + head, pw = cw - pad * 2;
    const ccx = x0 + cw / 2, ccy = y0 + ch / 2; // the card scales about its centre; the photo goes with it
    const rx = ccx + (px - ccx) * sc, ry = ccy + (py - ccy) * sc, rw = pw * sc, rh = ph * sc;
    const fx = rx + (0 - rx) * e, fy = ry + (0 - ry) * e, fw = rw + (W - rw) * e, fh = rh + (H - rh) * e;
    for (const r of [Q.hole]) {
      r.setAttribute("x", fx.toFixed(1)); r.setAttribute("y", fy.toFixed(1));
      r.setAttribute("width", Math.max(0, fw).toFixed(1)); r.setAttribute("height", Math.max(0, fh).toFixed(1));
      r.setAttribute("rx", (10 * (1 - e)).toFixed(1));
    }
    const sw = spec.swapAt ?? 99;
    Q.photos.forEach((im, i) => {
      im.setAttribute("x", fx.toFixed(1)); im.setAttribute("y", fy.toFixed(1));
      im.setAttribute("width", Math.max(1, fw).toFixed(1)); im.setAttribute("height", Math.max(1, fh).toFixed(1));
      const o = i === 0 ? 1 : clamp((t - sw) / 0.25);
      im.setAttribute("opacity", (t < a ? 0 : o * clamp((t - a) / 0.15)).toFixed(3));
    });
    // the heart fills in, as if liked
    const liked = t > (spec.likeAt ?? 99);
    Q.heart.setAttribute("fill", liked ? "#f06a7a" : "none");
    Q.heart.setAttribute("stroke", liked ? "#f06a7a" : "#3a2e28");
  }

  // ------------------------------------------------------------ type (a quiet serif line typed out)
  let Y = null;
  async function buildType() {
    const font = spec.font === "round" ? ROUND : "AicutDidot";
    await document.fonts.load(`60px "${font}"`);
    const t = el("text", {x: (spec.x ?? 0.5) * W, y: (spec.y ?? 0.32) * H, "font-family": font, "font-size": spec.size || 62, fill: spec.color || "#fff",
      "text-anchor": spec.anchor || "middle", "dominant-baseline": "central", "letter-spacing": `${spec.track ?? 0.04}em`,
      style: spec.shadow === false ? "" : "filter: drop-shadow(0 2px 8px rgba(0,0,0,.35))"});
    const spans = [...spec.text].map((c) => { const s = el("tspan", {}, t); s.textContent = c; return s; });
    Y = {t, spans};
  }

  function frameType(t) {
    const a = spec.at ?? 0.2, cps = spec.cps ?? 16;
    Y.spans.forEach((s, i) => s.setAttribute("opacity", clamp((t - a - i / cps) / 0.12).toFixed(3)));
    Y.t.setAttribute("opacity", clamp((spec.dur - t) / 0.3).toFixed(3));
  }


  // ------------------------------------------------------------ badge (the show's corner stickers, on for the whole film)
  let G = null;
  function textW(txt, font, size, weight = 700) {
    const p = el("text", {"font-family": font, "font-size": size, "font-weight": weight}, svg);
    p.textContent = txt;
    const w = p.getComputedTextLength();
    p.remove();
    return w;
  }
  /** A filled rounded plate with text on it (no outlines): returns {g, w, h}. */
  function plate(parent, txt, o) {
    const g = el("g", {}, parent);
    const fs = o.size || 40, font = o.font || ROUND;
    const w = textW(txt, font, fs, o.weight ?? 700) + fs * (o.padX ?? 1.1), h = fs * (o.padY ?? 1.75);
    el("rect", {x: o.anchor === "end" ? -w : 0, y: -h / 2, width: w, height: h, rx: h / 2, fill: o.fill || "#fff", filter: soft()}, g);
    el("text", {x: o.anchor === "end" ? -w / 2 : w / 2, y: 2, "font-family": font, "font-size": fs, "font-weight": o.weight ?? 700, fill: o.ink || "#fff",
      "text-anchor": "middle", "dominant-baseline": "central", "letter-spacing": `${o.track ?? 0.06}em`}, g).textContent = txt;
    return {g, w, h};
  }
  async function buildBadge() {
    await document.fonts.load(`80px "${ROUND}"`);
    await document.fonts.load(`80px "AicutBubble"`);
    const L = spec.left || {}, R = spec.right || {};
    const left = el("g", {});
    const m = spec.margin ?? 48, top = spec.top ?? 150;
    // left: the show's name, a bubbly word on a pink plate, a small tag under it
    const a = plate(left, L.text || "Vegas Diary", {size: L.size || 46, font: "AicutBubble", fill: L.color || "#f4a9a8", track: 0.04});
    if (L.sub) {
      const b = plate(left, L.sub, {size: 26, fill: L.subColor || "#9cc9e8", padX: 1.2, padY: 1.6});
      b.g.setAttribute("transform", `translate(${a.w * 0.18} ${a.h * 0.78})`);
    }
    left.dataset.x = m;
    left.dataset.y = top;
    // right: the episode's title, two stacked plates aligned to the right edge
    const right = el("g", {});
    const main = plate(right, R.text || "", {size: R.size || 36, fill: R.color || "#fffaf0", ink: R.ink || "#6b4e3d", anchor: "end"});
    if (R.top) { // a small tag sitting on the plate's top-left corner, drawn over it
      const c = plate(right, R.top, {size: 26, fill: R.topColor || "#f6cf6b", ink: R.topInk || "#6b4e3d", padY: 1.6});
      c.g.setAttribute("transform", `translate(${-main.w - 14} ${-main.h * 0.78}) rotate(-6)`);
    }
    right.dataset.x = W - m;
    right.dataset.y = top + 8;
    G = {left, right};
  }
  function frameBadge(t) {
    // a badge cut in two in the editor plays only part of its clock: pop in where its piece starts, bow out where it ends
    const c = film.clip || {};
    const a = (c.from || 0) + (spec.at ?? 0.3);
    const out = clamp(((c.to ?? spec.dur) - t) / 0.4);
    [[G.left, -4, 0], [G.right, 3, 1.7]].forEach(([g, rot, ph], i) => {
      const k = back((t - a - i * 0.15) / 0.5, 1.6);
      const bob = Math.sin(t * 1.6 + ph) * 3; // a slow float, so the stickers feel alive but never busy
      g.setAttribute("transform", `translate(${g.dataset.x} ${(+g.dataset.y + bob).toFixed(1)}) rotate(${rot}) scale(${(0.6 + 0.4 * k).toFixed(3)})`);
      g.setAttribute("opacity", (clamp((t - a - i * 0.15) / 0.3) * out).toFixed(3));
    });
  }

  // ------------------------------------------------------------ chapter (NO.01 title over the dimmed scene)
  let CH = null;
  async function buildChapter() {
    await document.fonts.load(`80px "AicutRoundSoft"`);
    await document.fonts.load(`40px "AicutSans"`);
    const cy = H * (spec.y ?? 0.45);
    const veil = el("rect", {x: 0, y: 0, width: W, height: H, fill: "#1b1410", opacity: 0});
    const g = el("g", {});
    const no = el("text", {x: W / 2, y: cy - 120, "font-family": "AicutSans", "font-size": 38, fill: "#fff", "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.35em", filter: soft()}, g);
    no.textContent = spec.no || "NO.01";
    const nw = textW(no.textContent, "AicutSans", 38, 400) + 38 * 0.35 * no.textContent.length;
    [-1, 1].forEach((sd) => el("line", {x1: W / 2 + sd * (nw / 2 + 24), x2: W / 2 + sd * (nw / 2 + 84), y1: cy - 120, y2: cy - 120, stroke: "#fff",
      "stroke-width": 3, "stroke-linecap": "round", opacity: 0.85}, g));
    const size = spec.size || 120;
    const tt = el("text", {x: W / 2, y: cy, "font-family": "AicutRoundSoft", "font-size": size, fill: "#fff", "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.08em", filter: soft()}, g);
    const chars = [...(spec.title || "")].map((c) => { const sp = el("tspan", {}, tt); sp.textContent = c; return sp; });
    let sub = null;
    if (spec.sub) {
      sub = el("text", {x: W / 2, y: cy + size * 0.95, "font-family": "AicutRoundSoft", "font-size": 42, fill: "#fff", "text-anchor": "middle",
        "dominant-baseline": "central", "letter-spacing": "0.12em", opacity: 0, filter: soft()}, g);
      sub.textContent = spec.sub;
    }
    CH = {veil, g, no, chars, sub};
  }
  function frameChapter(t) {
    const out = clamp((spec.dur - t) / 0.35);
    CH.veil.setAttribute("opacity", ((spec.dim ?? 0.5) * easeOut(t / 0.25) * out).toFixed(3));
    CH.g.setAttribute("opacity", out.toFixed(3));
    CH.no.setAttribute("opacity", clamp((t - 0.08) / 0.3).toFixed(3));
    CH.chars.forEach((c, i) => {
      const u = (t - 0.18 - i * 0.05) / 0.35;
      c.setAttribute("opacity", clamp(u).toFixed(3));
      c.setAttribute("dy", ((1 - easeOut(u)) * 18).toFixed(1));
    });
    if (CH.sub) CH.sub.setAttribute("opacity", clamp((t - 0.18 - CH.chars.length * 0.05 - 0.1) / 0.4).toFixed(3));
    const z = 1 + 0.03 * clamp(t / spec.dur); // a slow push, so it is not a dead still
    CH.g.setAttribute("transform", `translate(${W / 2} ${H * (spec.y ?? 0.45)}) scale(${z.toFixed(4)}) translate(${-W / 2} ${-H * (spec.y ?? 0.45)})`);
  }

  // ------------------------------------------------------------ profile (the closing account card: avatar, search, follow)
  let PF = null;
  async function buildProfile() {
    await document.fonts.load(`80px "${ROUND}"`);
    await document.fonts.load(`80px "AicutRoundSoft"`);
    await document.fonts.load(`40px "HanziPen"`);
    await document.fonts.load(`40px "AicutSans"`);
    const paper = spec.paper || "#fbf4e6", ink = spec.ink || "#5d4332";
    const pastel = spec.pastel || ["#f4a9a8", "#9cc9e8", "#f6cf6b", "#a8d5ba"];
    const root = el("g", {});
    el("rect", {x: 0, y: 0, width: W, height: H, fill: paper}, root);
    const dots = el("g", {fill: ink, opacity: 0.06}, root);
    for (let y = 60; y < H; y += 60) for (let x = 60; x < W; x += 60) el("circle", {cx: x, cy: y, r: 3}, dots);
    const cx = W / 2, cy = H * 0.36;
    const defs = el("defs", {});
    const clip = el("clipPath", {id: "pav"}, defs);
    el("circle", {cx: 0, cy: 0, r: 150}, clip);
    // avatar with a pastel ring
    const av = el("g", {}, root);
    el("circle", {cx: 0, cy: 0, r: 172, fill: pastel[0], filter: soft()}, av);
    el("circle", {cx: 0, cy: 0, r: 158, fill: "#fff"}, av);
    el("image", {href: spec.avatar, x: -150, y: -150, width: 300, height: 300, preserveAspectRatio: "xMidYMid slice", "clip-path": "url(#pav)"}, av);
    const name = el("text", {x: cx, y: cy + 240, "font-family": ROUND, "font-size": 64, "font-weight": 700, fill: ink, "text-anchor": "middle",
      "dominant-baseline": "central", "letter-spacing": "0.04em"}, root);
    name.textContent = spec.name || "";
    const line = el("text", {x: cx, y: cy + 320, "font-family": "HanziPen", "font-size": 44, fill: ink, "text-anchor": "middle", "dominant-baseline": "central",
      opacity: 0.8, "letter-spacing": "0.08em"}, root);
    line.textContent = spec.line || "";
    // search pill that types the account name
    const sw = 560, sh = 92, sy = cy + 440;
    const search = el("g", {transform: `translate(${cx - sw / 2} ${sy})`}, root);
    el("rect", {x: 0, y: -sh / 2, width: sw, height: sh, rx: sh / 2, fill: "#fff", filter: soft()}, search);
    el("circle", {cx: 52, cy: -4, r: 15, fill: "none", stroke: "#a0928a", "stroke-width": 5}, search);
    el("line", {x1: 63, y1: 7, x2: 76, y2: 20, stroke: "#a0928a", "stroke-width": 5, "stroke-linecap": "round"}, search);
    const typed = el("text", {x: 100, y: 2, "font-family": "AicutSans", "font-size": 40, fill: "#3a2e28", "dominant-baseline": "central"}, search);
    const caret = el("rect", {x: 100, y: -24, width: 3, height: 48, fill: pastel[0]}, search);
    // follow button: tapped, it turns into 已关注 and lets a few hearts float up
    const fw = 300, fh = 96, fy = sy + 150;
    const follow = el("g", {}, root);
    const fbg = el("rect", {x: -fw / 2, y: -fh / 2, width: fw, height: fh, rx: fh / 2, fill: pastel[0], filter: soft()}, follow);
    const f1 = el("text", {x: 0, y: 2, "font-family": ROUND, "font-size": 44, "font-weight": 700, fill: "#fff", "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.1em"}, follow);
    f1.textContent = "＋ 关注";
    const f2 = el("text", {x: 0, y: 2, "font-family": ROUND, "font-size": 44, "font-weight": 700, fill: pastel[0], "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.1em", opacity: 0}, follow);
    f2.textContent = "已关注 ♡";
    const ripple = el("circle", {cx: 0, cy: 0, r: 0, fill: "#fff", opacity: 0}, follow);
    const heart = "M0,22 C-30,2 -26,-24 -8,-22 C-2,-21 0,-14 0,-12 C0,-14 2,-21 8,-22 C26,-24 30,2 0,22Z";
    const hearts = [0, 1, 2, 3, 4].map((i) => el("path", {d: heart, fill: pastel[i % pastel.length], opacity: 0}, root));
    const bye = el("text", {x: cx, y: H * 0.86, "font-family": "AicutRoundSoft", "font-size": 96, fill: ink, "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.1em", opacity: 0}, root);
    bye.textContent = spec.bye || "下期见～";
    let foot = null;
    if (spec.foot) {
      foot = el("text", {x: cx, y: H * 0.95, "font-family": ROUND, "font-size": 20, fill: ink, opacity: 0.5, "text-anchor": "middle", "dominant-baseline": "central"}, root);
      foot.textContent = spec.foot;
    }
    await new Promise((ok) => { const im = new Image(); im.onload = im.onerror = ok; im.src = spec.avatar; });
    PF = {root, av, name, line, search, typed, caret, follow, fbg, f1, f2, ripple, hearts, bye, cx, cy, fy, pastel};
  }
  function frameProfile(t) {
    const fin = clamp(t / 0.35), fout = clamp((spec.dur - t) / 0.5);
    PF.root.setAttribute("opacity", (fin * fout).toFixed(3));
    const k = back((t - 0.2) / 0.55, 2);
    PF.av.setAttribute("transform", `translate(${PF.cx} ${PF.cy}) scale(${clamp(k * 1.2) === 0 ? 0.001 : k.toFixed(3)})`);
    const up = (node, a) => {
      const u = easeOut((t - a) / 0.45);
      node.setAttribute("opacity", clamp((t - a) / 0.35).toFixed(3));
      node.setAttribute("transform", `translate(0 ${((1 - u) * 24).toFixed(1)})`);
    };
    up(PF.name, 0.55);
    up(PF.line, 0.75);
    // search: appears, then types
    const sa = 0.95;
    PF.search.setAttribute("opacity", clamp((t - sa) / 0.3).toFixed(3));
    const full = spec.name || "";
    const n = Math.max(0, Math.min(full.length, Math.floor((t - sa - 0.25) * 16)));
    PF.typed.textContent = full.slice(0, n);
    const tw = n ? PF.typed.getComputedTextLength() : 0;
    PF.caret.setAttribute("x", (100 + tw + 6).toFixed(1));
    PF.caret.setAttribute("opacity", t > sa && Math.floor(t * 3) % 2 === 0 ? "1" : "0");
    // follow button: pops in, is tapped at tapAt
    const fa = 1.5, tap = spec.tapAt ?? 2.35;
    const fk = back((t - fa) / 0.45, 2);
    const press = t > tap && t < tap + 0.18 ? 0.92 : 1;
    PF.follow.setAttribute("transform", `translate(${PF.cx} ${PF.fy}) scale(${(Math.max(0.001, fk) * press).toFixed(3)})`);
    PF.follow.setAttribute("opacity", clamp((t - fa) / 0.25).toFixed(3));
    const done = t >= tap + 0.1;
    PF.fbg.setAttribute("fill", done ? "#fff" : PF.pastel[0]);
    PF.fbg.setAttribute("stroke", done ? PF.pastel[0] : "none");
    PF.fbg.setAttribute("stroke-width", 4);
    PF.f1.setAttribute("opacity", done ? "0" : "1");
    PF.f2.setAttribute("opacity", done ? "1" : "0");
    const r = clamp((t - tap) / 0.4);
    PF.ripple.setAttribute("r", (r * 170).toFixed(1));
    PF.ripple.setAttribute("opacity", (t > tap ? (1 - r) * 0.6 : 0).toFixed(3));
    PF.hearts.forEach((h, i) => {
      const u = (t - tap - 0.05 - i * 0.07) / 0.9;
      const on = u > 0 && u < 1;
      const x = PF.cx + (rand(i + 3) - 0.5) * 260, y = PF.fy - 40 - easeOut(u) * (180 + rand(i) * 120);
      h.setAttribute("opacity", on ? (1 - u).toFixed(3) : "0");
      h.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(0.7 + rand(i + 9) * 0.6).toFixed(2)}) rotate(${((rand(i) - 0.5) * 40).toFixed(1)})`);
    });
    const ba = tap + 0.35;
    const bk = back((t - ba) / 0.5, 1.8);
    PF.bye.setAttribute("opacity", clamp((t - ba) / 0.3).toFixed(3));
    PF.bye.setAttribute("transform", `translate(${PF.cx} ${H * 0.86}) scale(${Math.max(0.001, bk).toFixed(3)}) translate(${-PF.cx} ${-H * 0.86})`);
  }

  // ------------------------------------------------------------ haul (今日の战利品: the episode's finds as polaroids, then おしまい)
  let HL = null;
  async function buildHaul() {
    await document.fonts.load(`80px "AicutRoundSoft"`);
    await document.fonts.load(`80px "AicutBubble"`);
    await document.fonts.load(`40px "HanziPen"`);
    const paper = spec.paper || "#fbf4e6", ink = spec.ink || "#5d4332";
    const pastel = spec.pastel || ["#f4a9a8", "#9cc9e8", "#f6cf6b", "#a8d5ba"];
    const root = el("g", {});
    el("rect", {x: 0, y: 0, width: W, height: H, fill: paper}, root);
    const dots = el("g", {fill: ink, opacity: 0.06}, root);
    for (let y = 60; y < H; y += 60) for (let x = 60; x < W; x += 60) el("circle", {cx: x, cy: y, r: 3}, dots);
    // the haul: title with a marker swipe, then polaroids two by two
    const haul = el("g", {}, root);
    const ty = H * 0.115;
    const title = el("g", {}, haul);
    const tt = spec.title || "今日の战利品";
    const tw = textW(tt, "AicutRoundSoft", 84, 400) + 84 * 0.08 * tt.length;
    const marker = el("rect", {x: W / 2 - tw / 2 - 24, y: ty + 4, width: tw + 48, height: 40, rx: 20, fill: pastel[2], opacity: 0.85}, title);
    el("text", {x: W / 2, y: ty, "font-family": "AicutRoundSoft", "font-size": 84, fill: ink, "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.08em"}, title).textContent = tt;
    const items = (spec.items || []).slice(0, 6);
    const cw = 400, ph = 360, chh = 460;
    const cols = [W * 0.27, W * 0.73];
    const rows = [H * 0.31, H * 0.555, H * 0.8];
    const defs = el("defs", {});
    const cards = items.map((it, i) => {
      const g = el("g", {}, haul);
      const inner = el("g", {}, g);
      el("rect", {x: -cw / 2, y: -chh / 2, width: cw, height: chh, rx: 10, fill: "#fff", filter: soft()}, inner);
      const cp = el("clipPath", {id: `hp${i}`}, defs);
      el("rect", {x: -ph / 2, y: -chh / 2 + 20, width: ph, height: ph, rx: 4}, cp);
      el("image", {href: it.image, x: -ph / 2, y: -chh / 2 + 20, width: ph, height: ph, preserveAspectRatio: "xMidYMid slice", "clip-path": `url(#hp${i})`}, inner);
      el("text", {x: 0, y: chh / 2 - 40, "font-family": "HanziPen", "font-size": 38, fill: ink, "text-anchor": "middle", "dominant-baseline": "central"}, inner)
        .textContent = it.label || "";
      // a washi tape strip holding it to the page
      el("rect", {x: -60, y: -chh / 2 - 18, width: 120, height: 38, fill: pastel[i % pastel.length], opacity: 0.75, transform: `rotate(${(rand(i) - 0.5) * 10})`}, inner);
      let tag = null;
      if (it.note) {
        tag = el("g", {}, g);
        const nw = textW(it.note, "AicutRoundSoft", 32, 400) + 36;
        el("rect", {x: -nw / 2, y: -26, width: nw, height: 52, rx: 26, fill: "#e8606f"}, tag);
        el("text", {x: 0, y: 2, "font-family": "AicutRoundSoft", "font-size": 32, fill: "#fff", "text-anchor": "middle", "dominant-baseline": "central"}, tag)
          .textContent = it.note;
      }
      // the check: a pastel circle with a tick, stamped on the photo's corner
      const chk = el("g", {}, g);
      el("circle", {cx: 0, cy: 0, r: 40, fill: pastel[(i + 1) % pastel.length], filter: soft()}, chk);
      el("path", {d: "M -17 1 L -5 14 L 19 -13", fill: "none", stroke: "#fff", "stroke-width": 10, "stroke-linecap": "round", "stroke-linejoin": "round"}, chk);
      const x = cols[i % 2], y = rows[Math.floor(i / 2)];
      return {g, inner, tag, chk, x, y, tilt: (i % 2 ? 1 : -1) * (2 + rand(i + 4) * 3), i};
    });
    // the sign-off: the show's sticker, おしまい stamped under it, and see-you
    const end = el("g", {}, root);
    const logo = el("g", {}, end);
    const L = spec.logo || {};
    const a = plate(logo, L.text || "Vegas Diary", {size: L.size || 110, font: "AicutBubble", fill: L.color || pastel[0], track: 0.04});
    a.g.setAttribute("transform", `translate(${-a.w / 2} 0)`);
    if (L.sub) {
      const b = plate(logo, L.sub, {size: 54, fill: L.subColor || pastel[1], padX: 1.2, padY: 1.6});
      b.g.setAttribute("transform", `translate(${-b.w / 2 + a.w * 0.12} ${a.h * 0.8})`);
    }
    const stamp = el("g", {}, end);
    const red = spec.stampColor || "#d9534f";
    el("circle", {cx: 0, cy: 0, r: 175, fill: "none", stroke: red, "stroke-width": 12}, stamp);
    el("circle", {cx: 0, cy: 0, r: 152, fill: "none", stroke: red, "stroke-width": 4}, stamp);
    el("text", {x: 0, y: 4, "font-family": "AicutRoundSoft", "font-size": 58, fill: red, "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.06em"}, stamp).textContent = spec.stamp || "おしまい";
    const bye = el("text", {x: W / 2, y: H * 0.8, "font-family": "HanziPen", "font-size": 76, fill: ink, "text-anchor": "middle", "dominant-baseline": "central",
      "letter-spacing": "0.1em"}, end);
    bye.textContent = spec.bye || "下期见～";
    const foot = el("text", {x: W / 2, y: H * 0.93, "font-family": "AicutRoundSoft", "font-size": 30, fill: ink, opacity: 0.5, "text-anchor": "middle",
      "dominant-baseline": "central", "letter-spacing": "0.12em"}, end);
    foot.textContent = spec.foot || "";
    const black = el("rect", {x: 0, y: 0, width: W, height: H, fill: "#000", opacity: 0}, root);
    HL = {root, title, marker, tw, cards, haul, end, logo, stamp, bye, foot, black, ty};
  }
  function frameHaul(t) {
    const t0 = spec.at ?? 0.45, step = spec.step ?? 0.32;
    const outAt = spec.outAt ?? 3.4, logoAt = spec.logoAt ?? 3.7, stampAt = spec.stampAt ?? 4.25, byeAt = stampAt + 0.4;
    HL.root.setAttribute("opacity", clamp(t / 0.3).toFixed(3));
    // title drops in, marker swipes under it
    const tk = back((t - 0.1) / 0.45, 1.6);
    HL.title.setAttribute("transform", `translate(${W / 2} ${HL.ty}) scale(${(0.7 + 0.3 * tk).toFixed(3)}) translate(${-W / 2} ${-HL.ty})`);
    HL.title.setAttribute("opacity", clamp((t - 0.1) / 0.25).toFixed(3));
    const mk = easeOut((t - 0.35) / 0.35);
    HL.marker.setAttribute("width", ((HL.tw + 48) * mk).toFixed(1));
    // polaroids land one by one, a tick on each a beat later
    for (const c of HL.cards) {
      const a = t0 + c.i * step;
      const k = back((t - a) / 0.45, 1.8);
      const drop = (1 - easeOut((t - a) / 0.45)) * -60;
      const bob = Math.sin(t * 1.3 + c.i) * 2;
      c.g.setAttribute("transform", `translate(${c.x} ${(c.y + drop + bob).toFixed(1)}) rotate(${c.tilt.toFixed(2)}) scale(${Math.max(0.001, 0.55 + 0.45 * k).toFixed(3)})`);
      c.g.setAttribute("opacity", clamp((t - a) / 0.2).toFixed(3));
      const ck = back((t - a - 0.3) / 0.35, 2.4);
      c.chk.setAttribute("transform", `translate(${150} ${-170}) scale(${Math.max(0.001, ck).toFixed(3)})`);
      if (c.tag) {
        const gk = back((t - a - 0.42) / 0.35, 2);
        c.tag.setAttribute("transform", `translate(${-110} ${150}) rotate(-8) scale(${Math.max(0.001, gk).toFixed(3)})`);
      }
    }
    // the haul lifts away, the sign-off comes
    const out = easeInOut((t - outAt) / 0.4);
    HL.haul.setAttribute("opacity", (1 - out).toFixed(3));
    HL.haul.setAttribute("transform", `translate(0 ${(-out * 80).toFixed(1)})`);
    const lk = back((t - logoAt) / 0.55, 1.7);
    HL.logo.setAttribute("transform", `translate(${W / 2} ${H * 0.36}) rotate(-4) scale(${Math.max(0.001, lk).toFixed(3)})`);
    HL.logo.setAttribute("opacity", clamp((t - logoAt) / 0.2).toFixed(3));
    // おしまい: comes down large and lands with a little bounce, like a hanko
    const sk = clamp((t - stampAt) / 0.22);
    const sc = sk < 1 ? 2.2 - 1.2 * easeIn(sk) : 1 + Math.sin(clamp((t - stampAt - 0.22) / 0.3) * Math.PI) * 0.05;
    HL.stamp.setAttribute("transform", `translate(${W * 0.5} ${H * 0.58}) rotate(-12) scale(${sc.toFixed(3)})`);
    HL.stamp.setAttribute("opacity", (t < stampAt ? 0 : Math.min(1, 0.4 + sk)).toFixed(3));
    const bk = back((t - byeAt) / 0.5, 1.8);
    HL.bye.setAttribute("opacity", clamp((t - byeAt) / 0.3).toFixed(3));
    HL.bye.setAttribute("transform", `translate(${W / 2} ${H * 0.8 + Math.sin(t * 3) * 4}) scale(${Math.max(0.001, bk).toFixed(3)}) translate(${-W / 2} ${-H * 0.8})`);
    HL.foot.setAttribute("opacity", (clamp((t - byeAt - 0.3) / 0.4) * 0.5).toFixed(3));
    HL.black.setAttribute("opacity", clamp((t - (spec.dur - 0.5)) / 0.5).toFixed(3));
  }

  const kinds = {telop: [buildTelop, frameTelop], zoom: [buildZoom, frameZoom], title: [buildTitle, frameTitle], label: [buildLabel, frameLabel],
    card: [buildCard, frameCard], bubble: [buildBubble, frameBubble], post: [buildPost, framePost], type: [buildType, frameType],
    badge: [buildBadge, frameBadge], chapter: [buildChapter, frameChapter], profile: [buildProfile, frameProfile], haul: [buildHaul, frameHaul]};
  const [build, draw] = kinds[spec.kind];
  const film = {duration: spec.dur, frame: (t) => draw(t), ready: null};
  film.ready = build().then(() => draw(0));
  window.film = film;
  if (!window.filmHost && window.parent === window) {
    const t0 = performance.now();
    const loop = () => {
      film.ready.then(() => draw(((performance.now() - t0) / 1000) % spec.dur));
      requestAnimationFrame(loop);
    };
    loop();
  }
})();
