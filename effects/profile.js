/*
 * AICUT profile card: a sitcom-style character introduction over a freeze frame, drawn as window.film.frame(t).
 *
 *   <script>window.PROFILE = {dur: 2.6, image: "../assets/freeze/op-01.jpg", role: "STARRING · 主演",
 *                              name: "NOVA", lines: ["两岁 · 黄金巨兽", ...], tilt: -2.5}</script>
 *   <script src="../_aicut/profile.js"></script>
 *
 * The frame flashes, shrinks into a photo with a paper border (tilted, over a blurred dark copy of itself), then a
 * paper card unfolds over the photo's lower edge with a role line, the name on a marker swipe, and the lines
 * written out one character after another. Options: tilt (deg), cardTilt, accent (marker colour), photoScale,
 * cardY (centre of the card, 1080-wide units), side ("left"|"right": which way the photo leans).
 */
(function () {
  const spec = window.PROFILE;
  const W = 1080;
  const H = Math.round((W * innerHeight) / innerWidth);
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const back = (x) => {
    x = clamp(x) - 1;
    return 1 + 2.4 * x * x * x + 1.4 * x * x;
  };
  const accent = spec.accent || "#f6c445";
  const tilt = spec.tilt ?? -2.5;
  const cardTilt = spec.cardTilt ?? 1.8;
  const photoScale = spec.photoScale ?? 0.8;
  const cardY = spec.cardY ?? H * 0.78;

  document.head.insertAdjacentHTML(
    "beforeend",
    `<style>
    #stage { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; transform-origin: 0 0; overflow: hidden; }
    #bg { position: absolute; inset: -60px; background: center/cover no-repeat; filter: blur(30px) brightness(.45) saturate(.9); }
    #photo { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; transform-origin: 50% 46%;
             box-sizing: border-box; background: #f7f3ea; box-shadow: 0 30px 60px rgba(0,0,0,.45); }
    #photo .pic { position: absolute; background: center/cover no-repeat; }
    #card { position: absolute; left: 50%; width: 860px; transform-origin: 50% 0; box-sizing: border-box;
            padding: 46px 60px 50px; background: #fbf6ea; border-radius: 6px; color: #252525;
            box-shadow: 0 22px 40px rgba(0,0,0,.35), inset 0 0 0 1px rgba(0,0,0,.05); font-family: HanziPen; }
    #tape { position: absolute; top: -26px; left: 70px; width: 190px; height: 52px; transform: rotate(-6deg);
            background: rgba(246,196,69,.55); box-shadow: 0 1px 2px rgba(0,0,0,.15); }
    #role { font-family: AicutSans; font-size: 24px; letter-spacing: .32em; color: #8a7f6a; margin-bottom: 14px; }
    #name { display: inline-block; font-size: 124px; line-height: 1.05; padding: 0 14px; margin-left: -14px;
            background: linear-gradient(transparent 52%, ${accent} 52%, ${accent} 92%, transparent 92%) no-repeat;
            background-size: 0% 100%; }
    .line { font-size: 52px; line-height: 1.55; white-space: pre; }
    .line span { opacity: 0; }
    #flash { position: absolute; inset: 0; background: #fff; opacity: 0; }
    </style>`,
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="stage"><div id="bg"></div><div id="photo"><div class="pic"></div></div>
     <div id="card"><div id="tape"></div><div id="role"></div><div id="name"></div><div id="lines"></div></div>
     <div id="flash"></div></div>`,
  );
  const $ = (s) => document.querySelector(s);
  const stage = $("#stage"), bg = $("#bg"), photo = $("#photo"), pic = $("#photo .pic"), card = $("#card");
  const name = $("#name"), flash = $("#flash");
  stage.style.transform = `scale(${innerWidth / W})`;
  bg.style.backgroundImage = pic.style.backgroundImage = `url("${spec.image}")`;
  $("#role").textContent = spec.role || "";
  name.textContent = spec.name;
  const letters = [];
  for (const text of spec.lines || []) {
    const div = document.createElement("div");
    div.className = "line";
    for (const ch of [...text]) {
      const s = document.createElement("span");
      s.textContent = ch;
      div.appendChild(s);
      letters.push(s);
    }
    $("#lines").appendChild(div);
  }

  function frame(t) {
    // 1. flash and shrink into a photo
    flash.style.opacity = (t < 0.22 ? 0.9 * Math.pow(1 - t / 0.22, 2) : 0).toFixed(3);
    const k = easeOut((t - 0.04) / 0.42);
    const border = 26 * k, bottom = 26 * k;
    const s = 1 - (1 - photoScale) * k;
    photo.style.transform = `translate(0, ${(-H * 0.06 * k).toFixed(1)}px) rotate(${(tilt * k).toFixed(2)}deg) scale(${s.toFixed(4)})`;
    photo.style.boxShadow = `0 30px 60px rgba(0,0,0,${(0.45 * k).toFixed(2)})`;
    pic.style.left = pic.style.top = `${border}px`;
    pic.style.right = `${border}px`;
    pic.style.bottom = `${bottom}px`;
    bg.style.opacity = k.toFixed(3);
    // 2. the card unfolds downwards from its top edge
    const u = (t - 0.32) / 0.42;
    const angle = -92 * (1 - back(u));
    card.style.opacity = u <= 0 ? 0 : 1;
    card.style.top = `${(cardY - 170).toFixed(1)}px`;
    card.style.transform = `translateX(-50%) perspective(1400px) rotate(${cardTilt}deg) rotateX(${angle.toFixed(2)}deg)`;
    // 3. the name's marker swipe, then the lines written out
    name.style.backgroundSize = `${(100 * easeOut((t - 0.62) / 0.3)).toFixed(1)}% 100%`;
    letters.forEach((el, i) => {
      el.style.opacity = clamp((t - 0.78 - i * 0.045) / 0.08).toFixed(2);
    });
  }

  const film = {duration: spec.dur, frame, ready: null, opaque: true}; // paints every pixel: renderers may skip alpha
  film.ready = Promise.all([
    document.fonts.load('60px "HanziPen"'),
    document.fonts.load('24px "AicutSans"'),
    new Promise((res) => {
      const img = new Image();
      img.onload = img.onerror = res;
      img.src = spec.image;
    }),
  ]).then(() => frame(0));
  window.film = film;
  if (!window.filmHost && window.parent === window) {
    const t0 = performance.now();
    const loop = () => {
      film.ready.then(() => frame(((performance.now() - t0) / 1000) % spec.dur));
      requestAnimationFrame(loop);
    };
    loop();
  }
})();
