/*
 * AICUT doodles: hand-drawn line stickers. One page = one sticker group, drawn as window.film.frame(t).
 *
 *   <script>window.DOODLE = {dur: 2.5, shade: "light", items: [...]}</script>
 *   <script src="../_aicut/doodle.js"></script>
 *
 * Coordinates are in a 1080-wide frame (height follows the stage's aspect), so a page fits any stage size.
 * Items (all take `delay`, seconds after the page starts, and optional `rot` in degrees):
 *   text      {text, x, y, size=60, anchor="middle"}           letters pop in one by one
 *   arrow     {from:[x,y], to:[x,y], bend=0.25}                curved stroke drawn on, then its head
 *   underline {x, y, w}                                         a wavy line
 *   circle    {x, y, rx, ry}                                    a loose hand-drawn ring (1.1 turns)
 *   lines     {x, y, r0, r1, angles:[deg,...]}                  short radial strokes (emphasis, impact)
 *   speed     {x, y, w, n=3, gap=26, angle=0}                   parallel motion strokes
 *   heart | star | sparkle | sun | snowflake | steam | zzz | paw | drop | battery | music
 *             {x, y, s=40}
 *   path      {d}                                               any path, drawn on
 *   scribble  {x, y, w, h, color="#f6c445"}                     a marker swipe (put it before the words it sits under)
 *   flash     {len=0.25}                                        the whole frame flashes white and fades (a freeze-frame "click")
 * Strokes take `color` and `width` too.
 * The page's `box` is the area it draws in, so a renderer only captures that.
 */
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const spec = window.DOODLE;
  const W = 1080;
  const H = Math.round((W * innerHeight) / innerWidth);
  const DRAW = 0.32; // seconds to draw one stroke
  const POP = 0.16; // seconds for one letter to pop
  const LETTER = 0.045; // between letters
  const OUT = 0.28; // fade out at the end
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const back = (x) => {
    x = clamp(x) - 1;
    return 1 + 2.7 * x * x * x + 1.7 * x * x;
  };
  function rand(seed) {
    let s = seed * 2654435761 >>> 0 || 1;
    return () => ((s = (s ^ (s << 13)) >>> 0), (s = (s ^ (s >>> 17)) >>> 0), (s = (s ^ (s << 5)) >>> 0), (s % 10007) / 10007);
  }

  // ------------------------------------------------------------ shapes (paths around 0,0 for size s)
  const P = (pts) => "M" + pts.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join(" L");
  const shapes = {
    heart: (s) => [`M0 ${s * 0.45} C ${-s * 1.1} ${-s * 0.2} ${-s * 0.55} ${-s * 0.95} 0 ${-s * 0.35} C ${s * 0.55} ${-s * 0.95} ${s * 1.1} ${-s * 0.2} 0 ${s * 0.45}`],
    star: (s) => {
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? s * 0.45 : s;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      return [P(pts)];
    },
    sparkle: (s) => [`M0 ${-s} Q ${s * 0.12} ${-s * 0.12} ${s} 0 Q ${s * 0.12} ${s * 0.12} 0 ${s} Q ${-s * 0.12} ${s * 0.12} ${-s} 0 Q ${-s * 0.12} ${-s * 0.12} 0 ${-s}`],
    sun: (s) => {
      const out = [`M${s * 0.5} 0 A ${s * 0.5} ${s * 0.5} 0 1 1 ${s * 0.5 - 0.1} -0.5`];
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        out.push(P([[Math.cos(a) * s * 0.72, Math.sin(a) * s * 0.72], [Math.cos(a) * s * 1.02, Math.sin(a) * s * 1.02]]));
      }
      return out;
    },
    snowflake: (s) => {
      const out = [];
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        const c = Math.cos(a) * s, d = Math.sin(a) * s;
        out.push(P([[-c, -d], [c, d]]));
      }
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3, m = 0.6 * s, b = 0.28 * s;
        const x = Math.cos(a) * m, y = Math.sin(a) * m;
        out.push(P([[x + Math.cos(a + 2.4) * b, y + Math.sin(a + 2.4) * b], [x, y], [x + Math.cos(a - 2.4) * b, y + Math.sin(a - 2.4) * b]]));
      }
      return out;
    },
    steam: (s) => [-1, 0, 1].map((k) => `M${k * s * 0.6} ${s} C ${k * s * 0.6 - s * 0.35} ${s * 0.5} ${k * s * 0.6 + s * 0.35} ${0} ${k * s * 0.6} ${-s * 0.5} S ${k * s * 0.6 + s * 0.1} ${-s} ${k * s * 0.6} ${-s * 1.2}`),
    zzz: (s) => [
      P([[-s, s * 0.2], [-s * 0.4, s * 0.2], [-s, s * 0.8], [-s * 0.4, s * 0.8]]),
      P([[-s * 0.1, -s * 0.35], [s * 0.35, -s * 0.35], [-s * 0.1, s * 0.1], [s * 0.35, s * 0.1]]),
      P([[s * 0.6, -s * 0.85], [s * 0.9, -s * 0.85], [s * 0.6, -s * 0.55], [s * 0.9, -s * 0.55]]),
    ],
    paw: (s) => {
      const blob = (x, y, r) => `M${x + r} ${y} A ${r} ${r * 1.15} 0 1 1 ${x + r - 0.1} ${y - 0.5}`;
      return [blob(0, s * 0.35, s * 0.42), blob(-s * 0.55, -s * 0.2, s * 0.17), blob(-s * 0.2, -s * 0.55, s * 0.17), blob(s * 0.2, -s * 0.55, s * 0.17), blob(s * 0.55, -s * 0.2, s * 0.17)];
    },
    drop: (s) => [`M0 ${-s} C ${s * 0.2} ${-s * 0.4} ${s * 0.6} 0 ${s * 0.6} ${s * 0.35} A ${s * 0.6} ${s * 0.6} 0 0 1 ${-s * 0.6} ${s * 0.35} C ${-s * 0.6} 0 ${-s * 0.2} ${-s * 0.4} 0 ${-s}`],
    battery: (s) => [
      `M${-s} ${-s * 0.5} H ${s * 0.85} V ${s * 0.5} H ${-s} Z`,
      P([[s * 0.85, -s * 0.2], [s * 1.05, -s * 0.2], [s * 1.05, s * 0.2], [s * 0.85, s * 0.2]]),
      P([[-s * 0.8, -s * 0.3], [-s * 0.8, s * 0.3]]),
      P([[-s * 0.62, -s * 0.3], [-s * 0.62, s * 0.3]]),
    ],
    music: (s) => [P([[-s * 0.4, s * 0.6], [-s * 0.4, -s * 0.7], [s * 0.6, -s * 0.9], [s * 0.6, s * 0.4]]), `M${-s * 0.4} ${s * 0.6} a ${s * 0.25} ${s * 0.2} 0 1 1 -0.1 0`, `M${s * 0.6} ${s * 0.4} a ${s * 0.25} ${s * 0.2} 0 1 1 -0.1 0`],
  };

  function arrow(it) {
    const [x0, y0] = it.from, [x1, y1] = it.to;
    const b = it.bend ?? 0.25;
    const mx = (x0 + x1) / 2 - (y1 - y0) * b, my = (y0 + y1) / 2 + (x1 - x0) * b;
    const a = Math.atan2(y1 - my, x1 - mx), h = it.head ?? 26;
    const head = P([[x1 + Math.cos(a + 2.6) * h, y1 + Math.sin(a + 2.6) * h], [x1, y1], [x1 + Math.cos(a - 2.6) * h, y1 + Math.sin(a - 2.6) * h]]);
    return [`M${x0} ${y0} Q ${mx} ${my} ${x1} ${y1}`, head];
  }
  function underline(it) {
    const n = Math.max(2, Math.round(it.w / 70)), step = it.w / n, out = [`M${it.x - it.w / 2} ${it.y}`];
    for (let i = 0; i < n; i++) out.push(`q ${step / 2} ${i % 2 ? 9 : -9} ${step} 0`);
    return [out.join(" ")];
  }
  function circle(it) {
    const r = rand(Math.round(it.x * 7 + it.y)), pts = [];
    for (let i = 0; i <= 40; i++) {
      const a = -2.2 + (i / 40) * Math.PI * 2.2;
      const k = 1 + (r() - 0.5) * 0.05 + (i / 40) * 0.06;
      pts.push([it.x + Math.cos(a) * it.rx * k, it.y + Math.sin(a) * it.ry * k]);
    }
    return [P(pts)];
  }
  function scribble(it) {
    const n = Math.max(3, Math.round(it.h / 16)), out = [`M${it.x - it.w / 2} ${it.y - it.h / 2 + 6}`];
    for (let i = 1; i <= n; i++) {
      const y = it.y - it.h / 2 + 6 + ((it.h - 12) * i) / n;
      out.push(`L${i % 2 ? it.x + it.w / 2 : it.x - it.w / 2} ${y.toFixed(1)}`);
    }
    return [out.join(" ")];
  }
  function lines(it) {
    return (it.angles || [-60, -20, 20, 60]).map((d) => {
      const a = (d * Math.PI) / 180;
      return P([[it.x + Math.cos(a) * it.r0, it.y + Math.sin(a) * it.r0], [it.x + Math.cos(a) * it.r1, it.y + Math.sin(a) * it.r1]]);
    });
  }
  function speed(it) {
    const a = ((it.angle || 0) * Math.PI) / 180, n = it.n || 3, gap = it.gap || 26, out = [];
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * gap, w = it.w * (i % 2 ? 0.7 : 1);
      const cx = it.x - Math.sin(a) * off, cy = it.y + Math.cos(a) * off;
      out.push(P([[cx - (Math.cos(a) * w) / 2, cy - (Math.sin(a) * w) / 2], [cx + (Math.cos(a) * w) / 2, cy + (Math.sin(a) * w) / 2]]));
    }
    return out;
  }

  // ------------------------------------------------------------ build
  const dark = spec.shade === "dark";
  const ink = dark ? "#262626" : "#ffffff";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.style.cssText = "position:absolute;inset:0;overflow:visible";
  svg.innerHTML = `<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="${dark ? 0 : 2}" stdDeviation="${dark ? 4 : 3}" flood-color="${dark ? "#fff" : "#000"}" flood-opacity="${dark ? 0.85 : 0.5}"/></filter></defs>`;
  const root = document.createElementNS(NS, "g");
  root.setAttribute("filter", "url(#sh)");
  svg.appendChild(root);
  document.body.appendChild(svg);

  const parts = []; // {el, kind, start, len?}
  function strokeGroup(it, ds, idx) {
    const g = document.createElementNS(NS, "g");
    const cx = it.x ?? (it.from ? (it.from[0] + it.to[0]) / 2 : 0), cy = it.y ?? (it.from ? (it.from[1] + it.to[1]) / 2 : 0);
    g.dataset.cx = cx;
    g.dataset.cy = cy;
    root.appendChild(g);
    const per = ds.length > 3 ? 0.06 : 0.1;
    ds.forEach((d, k) => {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      p.setAttribute("pathLength", "1");
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", it.color || ink);
      p.setAttribute("stroke-width", it.width ?? (it.type === "scribble" ? Math.max(14, it.h / 3.2) : 5));
      if (it.type === "scribble") p.setAttribute("opacity-base", "0.92");
      p.setAttribute("stroke-linecap", "round");
      p.setAttribute("stroke-linejoin", "round");
      p.setAttribute("stroke-dasharray", "1 1");
      g.appendChild(p);
      parts.push({el: p, kind: "stroke", start: (it.delay || 0) + k * per, len: it.draw ?? DRAW});
    });
    return g;
  }

  const groups = []; // {g, it, idx}
  const flashes = []; // {el, start, len}
  async function build() {
    await document.fonts.load('60px "HanziPen"');
    spec.items.forEach((it, idx) => {
      let g;
      if (it.type === "flash") {
        const r = document.createElementNS(NS, "rect");
        r.setAttribute("width", W);
        r.setAttribute("height", H);
        r.setAttribute("fill", "#fff");
        r.setAttribute("opacity", 0);
        svg.appendChild(r);
        flashes.push({el: r, start: it.delay || 0, len: it.len || 0.25});
        return;
      }
      if (it.type === "text") {
        g = document.createElementNS(NS, "g");
        g.dataset.cx = it.x;
        g.dataset.cy = it.y;
        root.appendChild(g);
        const t = document.createElementNS(NS, "text");
        t.setAttribute("font-family", "HanziPen");
        t.setAttribute("font-size", it.size || 60);
        t.setAttribute("x", it.x);
        t.setAttribute("y", it.y);
        t.setAttribute("text-anchor", it.anchor || "middle");
        t.setAttribute("dominant-baseline", "central");
        t.textContent = it.text;
        t.style.whiteSpace = "pre"; // keep spaces as typed, so character i of the text is character i of the layout
        g.appendChild(t);
        const chars = [...it.text];
        const n = t.getNumberOfChars();
        let unit = 0; // getExtentOfChar counts UTF-16 units
        const boxes = chars.map((ch) => {
          const box = t.getExtentOfChar(Math.min(unit, n - 1));
          unit += ch.length;
          return box;
        });
        t.remove();
        chars.forEach((ch, i) => {
          if (!ch.trim()) return;
          const c = document.createElementNS(NS, "text");
          c.setAttribute("font-family", "HanziPen");
          c.setAttribute("font-size", it.size || 60);
          c.setAttribute("fill", it.color || ink);
          c.setAttribute("x", boxes[i].x);
          c.setAttribute("y", it.y);
          c.setAttribute("dominant-baseline", "central");
          c.style.whiteSpace = "pre";
          c.textContent = ch;
          c.dataset.cx = boxes[i].x + boxes[i].width / 2;
          c.dataset.cy = it.y;
          g.appendChild(c);
          parts.push({el: c, kind: "letter", start: (it.delay || 0) + i * LETTER});
        });
      } else {
        const ds =
          it.type === "arrow" ? arrow(it) :
          it.type === "underline" ? underline(it) :
          it.type === "circle" ? circle(it) :
          it.type === "lines" ? lines(it) :
          it.type === "speed" ? speed(it) :
          it.type === "path" ? [it.d] :
          it.type === "scribble" ? scribble(it) :
          shapes[it.type](it.s || 40).map((d) => d);
        const local = shapes[it.type] !== undefined;
        g = strokeGroup(it, ds, idx);
        if (local) g.setAttribute("data-local", "1");
      }
      groups.push({g, it, idx});
    });
    // the area drawn in, in the page's CSS pixels
    for (const {g, it} of groups) place(g, it, 1, 0);
    const bb = flashes.length ? {x: 0, y: 0, width: W, height: H} : root.getBBox();
    const m = 40, k = innerWidth / W; // margin for the shadow, the wobble and letters popping past full size
    const x0 = Math.max(0, bb.x - m), y0 = Math.max(0, bb.y - m);
    const x1 = Math.min(W, bb.x + bb.width + m), y1 = Math.min(H, bb.y + bb.height + m);
    film.box = [Math.floor(x0 * k), Math.floor(y0 * k), Math.ceil((x1 - x0) * k), Math.ceil((y1 - y0) * k)];
  }

  function place(g, it, scale, jitter) {
    const cx = +g.dataset.cx, cy = +g.dataset.cy;
    const local = g.dataset.local ? `translate(${it.x} ${it.y}) ` : "";
    const rot = (it.rot || 0) + jitter;
    g.setAttribute("transform", `${local}rotate(${rot.toFixed(2)} ${local ? 0 : cx} ${local ? 0 : cy})` +
      (scale !== 1 ? ` translate(${local ? 0 : cx} ${local ? 0 : cy}) scale(${scale.toFixed(3)}) translate(${local ? 0 : -cx} ${local ? 0 : -cy})` : ""));
  }

  function frame(t) {
    const end = spec.dur;
    const out = clamp((end - t) / OUT);
    root.setAttribute("opacity", out.toFixed(3));
    const tick = Math.floor(t * 8); // the lines "boil": a new wobble 8 times a second
    for (const {g, it, idx} of groups) {
      const r = rand(tick * 31 + idx + 1);
      const j = (r() - 0.5) * 1.6;
      place(g, it, 1, j);
    }
    for (const f of flashes) {
      const k = (t - f.start) / f.len;
      f.el.setAttribute("opacity", k < 0 || k > 1 ? 0 : (0.85 * Math.pow(1 - k, 2)).toFixed(3));
    }
    for (const p of parts) {
      if (p.kind === "stroke") {
        const k = easeOut((t - p.start) / p.len);
        p.el.setAttribute("stroke-dashoffset", (1 - k).toFixed(4));
        p.el.setAttribute("opacity", t < p.start ? 0 : p.el.getAttribute("opacity-base") || 1);
      } else {
        const k = (t - p.start) / POP;
        const s = k <= 0 ? 0 : back(k);
        const cx = +p.el.dataset.cx, cy = +p.el.dataset.cy;
        p.el.setAttribute("opacity", clamp(k * 3).toFixed(3));
        p.el.setAttribute("transform", `translate(${cx} ${cy}) scale(${Math.max(0.001, s).toFixed(3)}) translate(${-cx} ${-cy})`);
      }
    }
  }

  const film = {duration: spec.dur, frame, ready: null};
  film.ready = build().then(() => frame(0));
  window.film = film;
  if (!window.filmHost && window.parent === window) { // on its own (not in an editor or renderer): play in a loop
    const t0 = performance.now();
    const loop = () => {
      film.ready.then(() => frame(((performance.now() - t0) / 1000) % spec.dur));
      requestAnimationFrame(loop);
    };
    loop();
  }
})();
