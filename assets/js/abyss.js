(() => {
  "use strict";

  const root = document.documentElement;
  const { gsap, ScrollTrigger, SplitText, DrawSVGPlugin, ScrollToPlugin, Flip } = window;

  if (!gsap || !ScrollTrigger) {
    root.classList.remove("js");
    return;
  }

  gsap.registerPlugin(ScrollTrigger, SplitText, DrawSVGPlugin, ScrollToPlugin, Flip);
  ScrollTrigger.config({ ignoreMobileResize: true });

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const TAU = Math.PI * 2;
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

  function mulberry32(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const rgba = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const stops = (list) => list.map(([d, c]) => [d, hex(c)]);

  function ramp(list, x) {
    if (x <= list[0][0]) return list[0][1];
    for (let i = 1; i < list.length; i++) {
      if (x <= list[i][0]) {
        const [x0, c0] = list[i - 1];
        const [x1, c1] = list[i];
        return mix(c0, c1, (x - x0) / (x1 - x0));
      }
    }
    return list[list.length - 1][1];
  }

  const SKY_NIGHT = ["#02040b", "#0a1330", "#1c2a58"].map(hex);
  const SKY_PRE = ["#1a2251", "#6b4a86", "#f29f7c"].map(hex);
  const SKY_DAY = ["#f6f1e8", "#fbe6d3", "#ffd2a6"].map(hex);
  const SEA_NIGHT = stops([[0, "#17607d"], [60, "#134f6b"], [200, "#0c3757"], [600, "#082646"], [1000, "#061a33"], [3000, "#040e22"], [6000, "#020814"], [11000, "#010308"]]);
  const SEA_DAWN = stops([[0, "#4b93ad"], [60, "#2f7593"], [200, "#185473"], [1000, "#0a2b4a"], [11000, "#02060f"]]);
  const SEA_ABOVE = hex("#0b1d38");

  function skyColors(t) {
    if (t <= 0.85) {
      const k = Math.pow(t / 0.85, 2.4);
      return SKY_NIGHT.map((c, i) => mix(c, SKY_PRE[i], k));
    }
    const k = smooth((t - 0.85) / 0.15);
    return SKY_PRE.map((c, i) => mix(c, SKY_DAY[i], k));
  }

  function seaColor(depth, t, above) {
    let c = ramp(SEA_NIGHT, depth);
    if (t > 0) c = mix(c, ramp(SEA_DAWN, depth), Math.pow(t, 2.2));
    if (above > 0) c = mix(c, mix(SEA_ABOVE, ramp(SEA_DAWN, 0), Math.pow(t, 2)), above);
    return c;
  }

  // Where the sea surface sits on screen (fraction of viewport height) for a given z.
  // Negative z is altitude above the water in story units, positive z is depth in metres.
  function surfFrac(z) {
    if (z <= -0.75) return 0.84 + (-0.75 - z) * 0.08;
    if (z <= 0) return 0.5 + (-z / 0.75) * 0.34;
    if (z <= 24) return 0.5 - (z / 24) * 0.8;
    return -0.3;
  }

  const waveY = (x, t) => Math.sin(x * 0.012 + t * 1.1) * 0.6 + Math.sin(x * 0.029 - t * 1.7) * 0.4;

  const ZONES = [0, 200, 1000, 4000, 6000, 10994];
  function depthFrac(d) {
    for (let i = 0; i < 5; i++) {
      if (d <= ZONES[i + 1]) return (i + (d - ZONES[i]) / (ZONES[i + 1] - ZONES[i])) / 5;
    }
    return 1;
  }

  const els = {
    world: $(".world"),
    canvas: $(".world__field"),
    moon: $(".world__moon"),
    lepus: $(".world__lepus"),
    rays: $(".world__rays"),
    boat: $(".boat"),
    lantern: $(".lantern-glow"),
    guide: $(".guide"),
    body: $(".guide__body"),
    bubble: $(".guide__bubble"),
    glow: $(".guide__glow"),
    say: $(".guide__say"),
    gauge: $(".gauge"),
    track: $(".gauge__track"),
    marker: $(".gauge__marker"),
    depth: $(".gauge__depth"),
    year: $(".gauge__year"),
    log: $("#log"),
  };
  const ctx = els.canvas.getContext("2d");

  const reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduce = reduceQuery.matches;

  const view = { W: 0, H: 0, CH: 0, dpr: 1, small: false, guideW: 120, guideH: 107, boatW: 180, moonSize: 240, trackH: 400, logTop: Infinity, topbar: 60 };
  let anchors = [];
  let years = [];

  function measure() {
    view.W = window.innerWidth;
    view.H = window.innerHeight;
    view.small = view.W < 760;
    view.CH = els.world.clientHeight || view.H;
    view.dpr = Math.min(window.devicePixelRatio || 1, view.small ? 1.5 : 2);
    els.canvas.width = Math.round(view.W * view.dpr);
    els.canvas.height = Math.round(view.CH * view.dpr);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

    view.guideW = els.guide.offsetWidth || 120;
    view.guideH = (view.guideW * 500) / 560;
    view.moonSize = view.small ? Math.min(view.W * 0.36, 150) : Math.max(150, Math.min(view.W * 0.19, view.H * 0.3, 280));
    els.moon.style.setProperty("--moon-size", `${view.moonSize}px`);
    view.boatW = view.small ? 118 : Math.min(190, Math.max(140, view.W * 0.12));
    els.boat.style.setProperty("--boat-w", `${view.boatW}px`);
    view.trackH = els.track.offsetHeight;
    view.topbar = parseFloat(getComputedStyle(root).getPropertyValue("--topbar")) || 60;

    const sy = window.scrollY;
    anchors = $$("[data-z]").map((el) => {
      const r = el.getBoundingClientRect();
      const [z0, z1] = el.dataset.z.split(",").map(Number);
      const [t0, t1] = (el.dataset.t || "0,0").split(",").map(Number);
      return { top: r.top + sy, bottom: r.bottom + sy, z0, z1, t0, t1, phase: el.dataset.phase || "dive" };
    });
    years = $$("[data-year]")
      .map((el) => ({ top: el.getBoundingClientRect().top + sy, year: el.dataset.year }))
      .sort((a, b) => a.top - b.top);
    view.logTop = els.log.getBoundingClientRect().top + sy;
  }

  function sample(y) {
    const first = anchors[0];
    if (!first || y <= first.top) return { z: first ? first.z0 : -1, t: first ? first.t0 : 0, phase: first ? first.phase : "sky", p: 0 };
    for (const a of anchors) {
      if (y < a.bottom) {
        const p = clamp01((y - a.top) / (a.bottom - a.top));
        return { z: lerp(a.z0, a.z1, p), t: lerp(a.t0, a.t1, p), phase: a.phase, p };
      }
    }
    const last = anchors[anchors.length - 1];
    return { z: last.z1, t: last.t1, phase: last.phase, p: 1 };
  }

  function yearAt(y) {
    let year = years.length ? years[0].year : "";
    for (const item of years) {
      if (item.top > y) break;
      year = item.year;
    }
    return year;
  }

  // ---------- Particles ----------

  const rand = mulberry32(20240613);
  const pick = (list) => list[(rand() * list.length) | 0];
  const stars = Array.from({ length: window.innerWidth < 760 ? 150 : 280 }, () => ({
    x: rand(),
    y: Math.pow(rand(), 1.2),
    r: 0.35 + Math.pow(rand(), 3) * 1.5,
    a: 0.3 + rand() * 0.7,
    sp: 0.5 + rand() * 2.4,
    ph: rand() * TAU,
    par: 0.42 + rand() * 0.3,
    c: pick(["#ffffff", "#dfe8ff", "#fff1d2", "#cddcff"]),
  }));
  const snow = Array.from({ length: window.innerWidth < 760 ? 70 : 130 }, () => ({
    x: rand(),
    y: rand(),
    r: 0.6 + rand() * 1.6,
    a: 0.25 + rand() * 0.6,
    par: 0.15 + rand() * 0.45,
    v: 0.4 + rand() * 1.1,
    ph: rand() * TAU,
  }));
  const plankton = Array.from({ length: window.innerWidth < 760 ? 26 : 44 }, () => ({
    x: rand(),
    y: rand(),
    r: 0.8 + rand() * 1.8,
    par: 0.1 + rand() * 0.35,
    sp: 0.2 + rand() * 0.6,
    ps: 0.8 + rand() * 2.2,
    ph: rand() * TAU,
    c: pick(["#7df3ff", "#98ffd0", "#b7a3ff", "#6cc6ff"]),
  }));
  const drops = [];
  const ripples = [];
  const bubbles = [];
  const shooting = [];

  function splash(x, power) {
    if (reduce) return;
    S.splashAmp = Math.max(S.splashAmp, power);
    for (let i = 0; i < 44 * power; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.5;
      const v = (160 + Math.random() * 300) * (0.6 + power * 0.4);
      drops.push({ x: x + (Math.random() - 0.5) * 30, dy: 0, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 1 + Math.random() * 2.4, age: 0 });
    }
    ripples.push({ x, age: 0, p: power }, { x, age: -0.2, p: power * 0.7 }, { x, age: -0.45, p: power * 0.45 });
  }

  // ---------- State ----------

  const S = {
    smoothY: window.scrollY,
    prevY: window.scrollY,
    intro: 0,
    splashAmp: 0,
    lastZ: null,
    gx: 0,
    gy: 0,
    grot: 0,
    gsc: 1,
    gsx: -1,
    helmet: 0,
    glow: 0,
    placed: false,
    hidden: false,
    gaugeA: 0,
    depthText: "",
    yearText: "",
    rayWarm: null,
    lantern: -1,
    sayRight: null,
    sayBelow: null,
    dawnTalk: false,
    bubbleClock: 0,
    nextShoot: 4,
  };

  function guideTarget(s, z, surfY, moon, boat, time) {
    const { W, H, guideW, guideH: gh, small } = view;
    const bob = reduce ? 0 : 1;
    const out = { x: W * 0.5, y: H * 0.5, rot: 0, sc: 1, sx: -1, helmet: 0, glow: 0 };
    const dockSc = small ? 0.78 : 0.9;
    const dock = {
      x: W - guideW * dockSc * 0.5 - (small ? 10 : W * 0.04),
      y: H - gh * dockSc * 0.5 - (small ? H * 0.05 : H * 0.09),
    };
    const seatSc = small ? 0.72 : 0.95;
    const seat = { x: moon.x + moon.size * 0.08, y: moon.y + moon.size * 0.15 - gh * seatSc * 0.4 };

    if (s.phase === "sky" || (s.phase === "dive" && z <= 0)) {
      const k = clamp01((z + 0.62) / 0.62);
      const e = smooth(k);
      out.x = lerp(seat.x, W * 0.5, e);
      out.y = lerp(seat.y, surfY - gh * 0.12, Math.pow(k, 1.5)) - Math.sin(Math.PI * Math.min(1, k * 1.6)) * H * 0.06;
      out.rot = lerp(-3, -38, e) + (k === 0 ? Math.sin(time * 0.8) * 2 * bob : 0);
      out.sc = lerp(seatSc, 1, e);
      out.helmet = smooth(clamp01((k - 0.7) / 0.22));
    } else if (s.phase === "dive") {
      if (z <= 24) {
        const q = smooth(z / 24);
        out.y = lerp(H * 0.5 - gh * 0.12, H * 0.56, q);
        out.rot = lerp(-38, -12, q);
      } else {
        const u = smooth(clamp01((z - 24) / 52));
        out.x = lerp(W * 0.5, dock.x, u);
        out.y = lerp(H * 0.56, dock.y, u) + Math.sin(time * 1.3) * 6 * bob;
        out.rot = lerp(-12, -6, u) + Math.sin(time * 0.8) * 3 * bob;
        out.sc = lerp(1, dockSc, u);
      }
      out.helmet = 1;
      out.glow = clamp01((z - 300) / 900);
    } else if (s.phase === "ascent") {
      const a = smooth(clamp01(s.p / 0.22));
      out.x = lerp(dock.x, W * 0.5, a);
      out.y = lerp(dock.y, H * 0.6, a) + Math.sin(time * 2.1) * 4 * bob;
      if (z < 24) out.y = lerp(out.y, surfY + gh * 0.25, smooth(1 - z / 24));
      out.rot = lerp(-6, 30, a);
      out.sc = lerp(dockSc, 1, a);
      out.helmet = 1;
      out.glow = clamp01((z - 300) / 900);
    } else {
      const p = s.p;
      const pop = smooth(clamp01(p / 0.2));
      const hop = smooth(clamp01((p - 0.22) / 0.45));
      const sc = small ? 0.7 : 0.8;
      const fromY = lerp(surfY + gh * 0.25, surfY - gh * 0.45, pop);
      const seatY = boat.deck - gh * sc * 0.42;
      out.x = lerp(W * 0.5, boat.x - boat.w * 0.06, hop);
      out.y = lerp(fromY, seatY, hop) - Math.sin(Math.PI * hop) * H * 0.07;
      out.rot = lerp(30, 0, pop);
      out.sc = lerp(1, sc, hop);
      out.helmet = 1 - smooth(clamp01((p - 0.06) / 0.1));
      out.sx = hop > 0.5 ? 1 : -1;
    }
    return out;
  }

  let sayTimer = 0;
  function say(text, ms = 3400) {
    els.say.textContent = text;
    els.guide.classList.add("is-talking");
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => els.guide.classList.remove("is-talking"), ms);
  }

  // ---------- Drawing ----------

  function drawStars(alpha, surfY, skyShift, time) {
    if (alpha <= 0.01) return;
    const { W, H } = view;
    for (const st of stars) {
      const y = st.y * H * 1.3 - H * 0.3 + skyShift * st.par;
      if (y < -4 || y > surfY - 3) continue;
      const tw = reduce ? 0.8 : 0.55 + 0.45 * Math.sin(time * st.sp + st.ph);
      ctx.globalAlpha = alpha * st.a * tw;
      ctx.fillStyle = st.c;
      const x = st.x * W;
      if (st.r > 1.25) {
        ctx.beginPath();
        ctx.arc(x, y, st.r, 0, TAU);
        ctx.fill();
        ctx.globalAlpha *= 0.35;
        ctx.fillRect(x - st.r * 3, y - 0.4, st.r * 6, 0.8);
        ctx.fillRect(x - 0.4, y - st.r * 3, 0.8, st.r * 6);
      } else {
        ctx.fillRect(x - st.r, y - st.r, st.r * 2, st.r * 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawShooting(dt, surfY) {
    for (let i = shooting.length - 1; i >= 0; i--) {
      const s = shooting[i];
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const k = s.age / s.life;
      if (k >= 1 || s.y > surfY) {
        shooting.splice(i, 1);
        continue;
      }
      const tx = s.x - s.vx * 0.14;
      const ty = s.y - s.vy * 0.14;
      const g = ctx.createLinearGradient(s.x, s.y, tx, ty);
      g.addColorStop(0, `rgba(255,255,255,${0.9 * Math.sin(Math.PI * k)})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
    }
  }

  function drawSun(t, surfY) {
    const rise = smooth(clamp01((t - 0.86) / 0.14));
    if (rise <= 0) return;
    const { W, H, small } = view;
    const x = W * (small ? 0.24 : 0.84);
    const y = surfY + 34 - rise * H * 0.24;
    const r = small ? 30 : 44;
    const g = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 5);
    g.addColorStop(0, "rgba(255,214,150,0.6)");
    g.addColorStop(1, "rgba(255,190,120,0)");
    ctx.globalAlpha = rise;
    ctx.fillStyle = g;
    ctx.fillRect(x - r * 5, y - r * 5, r * 10, r * 10);
    ctx.fillStyle = "#fff3da";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
    return x;
  }

  function wavePath(surfY, time, amp) {
    const W = view.W;
    ctx.beginPath();
    for (let x = -16; x <= W + 32; x += 16) {
      const y = surfY + waveY(x, time) * amp;
      if (x === -16) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }

  function drawGlitter(x, surfY, color, alpha, time) {
    if (alpha <= 0.01) return;
    ctx.fillStyle = color;
    for (let i = 0; i < 18; i++) {
      const k = i / 18;
      const y = surfY + 6 + i * (7 + i * 0.9);
      if (y > view.CH) break;
      const w = (1 - k) * 54 + 10 + Math.sin(time * 1.7 + i * 1.9) * 10;
      ctx.globalAlpha = alpha * (0.6 - k * 0.5) * (0.55 + 0.45 * Math.sin(time * 2.6 + i * 2.3));
      ctx.fillRect(x - w / 2 + Math.sin(time * 1.1 + i) * 7, y, w, 1.6 + (1 - k));
    }
    ctx.globalAlpha = 1;
  }

  function drawSnow(z, surfY, time, scroll) {
    const a = z <= 0 ? 0 : clamp01(z / 60) * (0.55 + 0.45 * clamp01(z / 800));
    if (a <= 0.01) return;
    const { W, CH } = view;
    const span = CH + 40;
    ctx.fillStyle = "#dbe9ff";
    for (const p of snow) {
      let y = (p.y * span - scroll * p.par + time * p.v * 9) % span;
      if (y < 0) y += span;
      y -= 20;
      if (y < surfY + 4) continue;
      ctx.globalAlpha = a * p.a;
      ctx.fillRect(p.x * W + Math.sin(time * 0.5 + p.ph) * 7, y, p.r, p.r);
    }
    ctx.globalAlpha = 1;
  }

  function drawPlankton(z, time, scroll) {
    const a = clamp01((z - 250) / 700);
    if (a <= 0.01) return;
    const { W, CH } = view;
    const span = CH + 80;
    for (const p of plankton) {
      let y = (p.y * span - scroll * p.par) % span;
      if (y < 0) y += span;
      y -= 40;
      const x = p.x * W + Math.sin(time * p.sp + p.ph) * 14;
      const pulse = reduce ? 0.6 : 0.5 + 0.5 * Math.sin(time * p.ps + p.ph);
      ctx.fillStyle = p.c;
      ctx.globalAlpha = a * (0.1 + 0.25 * pulse);
      ctx.beginPath();
      ctx.arc(x, y, p.r * 3.4, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = a * (0.45 + 0.55 * pulse);
      ctx.beginPath();
      ctx.arc(x, y, p.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function updateBubbles(dt, time, phase, z, surfY, scrollDelta) {
    if (!reduce && z > 2 && (phase === "dive" || phase === "ascent")) {
      S.bubbleClock -= dt;
      if (S.bubbleClock <= 0) {
        const rising = phase === "ascent";
        const gh = view.guideH * S.gsc;
        S.bubbleClock = rising ? 0.05 + Math.random() * 0.08 : 0.35 + Math.random() * 0.6;
        bubbles.push({
          x: S.gx + (Math.random() - 0.5) * view.guideW * 0.4 * S.gsc,
          y: rising ? S.gy + gh * 0.5 : S.gy - gh * 0.55,
          r: 1.5 + Math.random() * (rising ? 4 : 3),
          vy: rising ? 140 + Math.random() * 120 : -(28 + Math.random() * 40),
          ph: Math.random() * TAU,
          age: 0,
        });
        if (bubbles.length > 80) bubbles.shift();
      }
    }
    ctx.lineWidth = 1;
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.age += dt;
      b.y += b.vy * dt - scrollDelta * 0.6;
      b.x += Math.sin(time * 3 + b.ph) * 0.4;
      if (b.y < Math.max(surfY, -20) || b.y > view.CH + 20 || b.age > 8) {
        bubbles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.min(1, b.age * 4) * 0.75;
      ctx.strokeStyle = "rgba(220,246,255,0.9)";
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(b.x - b.r * 0.45, b.y - b.r * 0.55, 1.2, 1.2);
    }
    ctx.globalAlpha = 1;
  }

  function updateSplash(dt, surfY) {
    ctx.fillStyle = "rgba(225,242,255,0.9)";
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.age += dt;
      d.vy += 980 * dt;
      d.x += d.vx * dt;
      d.dy += d.vy * dt;
      if ((d.dy > 4 && d.vy > 0) || d.age > 2.5) {
        drops.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(d.x, surfY + d.dy, d.r, 0, TAU);
      ctx.fill();
    }
    ctx.lineWidth = 1.4;
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.age += dt;
      if (r.age < 0) continue;
      if (r.age > 1.5) {
        ripples.splice(i, 1);
        continue;
      }
      const rx = 18 + r.age * 160 * r.p;
      ctx.globalAlpha = (1 - r.age / 1.5) * 0.65;
      ctx.strokeStyle = "rgba(225,242,255,1)";
      ctx.beginPath();
      ctx.ellipse(r.x, surfY, rx, rx * 0.14, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // ---------- Frame ----------

  function frame(time, deltaMs) {
    const dt = Math.min(deltaMs / 1000, 0.05);
    const scrollY = window.scrollY;
    S.smoothY = reduce ? scrollY : damp(S.smoothY, scrollY, 10, dt);
    if (Math.abs(S.smoothY - scrollY) < 0.3) S.smoothY = scrollY;
    const scrollDelta = S.smoothY - S.prevY;
    S.prevY = S.smoothY;

    const covered = scrollY >= view.logTop && S.smoothY >= view.logTop - 1;
    if (covered !== S.hidden) {
      S.hidden = covered;
      els.world.style.visibility = covered ? "hidden" : "";
      els.guide.style.visibility = covered ? "hidden" : "";
    }
    if (covered) return;

    const { W, H, CH, small } = view;
    const probe = S.smoothY + H * 0.5;
    const s = sample(probe);
    const z = s.z;
    const t = s.t;
    const surfY = surfFrac(z) * H;
    const skyShift = surfY - 0.86 * H;
    const motionTime = reduce ? 0 : time;

    if (S.lastZ !== null) {
      if (S.lastZ <= 0 && z > 0) splash(W * 0.5, 1);
      else if (S.lastZ > 0 && z <= 0) splash(W * 0.5, 0.6);
    }
    S.lastZ = z;
    S.splashAmp = damp(S.splashAmp, 0, 1.4, dt);
    const amp = 4 + S.splashAmp * 7;

    // Moon, constellation, boat
    const moon = { size: view.moonSize, x: W * (small ? 0.74 : 0.76), y: H * (small ? 0.16 : 0.24) + skyShift * 1.05 };
    const moonA = (1 - smooth(clamp01((t - 0.55) / 0.35))) * clamp01((moon.y + moon.size * 0.2 - view.topbar) / (moon.size * 0.5));
    const moonOn = surfY > 0 && moon.y + moon.size > 0 && moonA > 0.01;
    els.moon.style.visibility = moonOn ? "" : "hidden";
    if (moonOn) {
      els.moon.style.transform = `translate3d(${(moon.x - moon.size / 2).toFixed(1)}px,${(moon.y - moon.size / 2).toFixed(1)}px,0)`;
      els.moon.style.opacity = moonA.toFixed(3);
    }

    const starA = S.intro * Math.pow(1 - t, 2);
    const lepusOn = starA > 0.01 && surfY > 0;
    els.lepus.style.visibility = lepusOn ? "" : "hidden";
    if (lepusOn) {
      const lx = small ? W * 0.05 : W * 0.5;
      const ly = (small ? H * 0.085 : H * 0.07) + skyShift * 0.75;
      els.lepus.style.transform = `translate3d(${lx.toFixed(1)}px,${ly.toFixed(1)}px,0) scale(${small ? 0.68 : 1})`;
      els.lepus.style.opacity = starA.toFixed(3);
    }

    const bw = view.boatW;
    const bh = (bw * 160) / 240;
    const bx = W * (small ? 0.72 : 0.62);
    const bwave = waveY(bx, motionTime) * amp;
    const boatTop = surfY + bwave - bh * 0.76;
    const boat = { x: bx, w: bw, deck: boatTop + bh * 0.645 };
    const boatOn = surfY > -bh && surfY < CH + bh;
    els.boat.style.visibility = boatOn ? "" : "hidden";
    if (boatOn) {
      const slope = ((waveY(bx + 14, motionTime) - waveY(bx - 14, motionTime)) * amp) / 28;
      els.boat.style.transform = `translate3d(${(bx - bw / 2).toFixed(1)}px,${boatTop.toFixed(1)}px,0) rotate(${(Math.atan(slope) * 0.8).toFixed(4)}rad)`;
      const lantern = Math.round((1 - t) * 20) / 20;
      if (lantern !== S.lantern) {
        S.lantern = lantern;
        els.lantern.style.opacity = lantern;
      }
    }

    const dawnTalk = s.phase === "dawn" && s.p > 0.55;
    if (dawnTalk !== S.dawnTalk) {
      S.dawnTalk = dawnTalk;
      els.boat.classList.toggle("is-talking", dawnTalk);
      if (dawnTalk) say("Morning!", 2600);
    }

    // Light rays under the surface
    const rayA = z > 0 ? clamp01(1 - z / 230) : 0;
    els.rays.style.opacity = rayA.toFixed(3);
    if (rayA > 0) els.rays.style.transform = `translate3d(0,${Math.max(surfY, 0).toFixed(1)}px,0)`;
    const warm = t > 0.5;
    if (warm !== S.rayWarm) {
      S.rayWarm = warm;
      els.rays.style.setProperty("--ray", warm ? "rgba(255,226,182,0.2)" : "rgba(186,232,255,0.15)");
    }

    // Guide
    const target = guideTarget(s, z, surfY, moon, boat, motionTime);
    if (!S.placed || reduce) {
      Object.assign(S, { gx: target.x, gy: target.y, grot: target.rot, gsc: target.sc, gsx: target.sx, helmet: target.helmet, glow: target.glow, placed: true });
    } else {
      S.gx = damp(S.gx, target.x, 7, dt);
      S.gy = damp(S.gy, target.y, 7, dt);
      S.grot = damp(S.grot, target.rot, 6, dt);
      S.gsc = damp(S.gsc, target.sc, 6, dt);
      S.gsx = damp(S.gsx, target.sx, 9, dt);
      S.helmet = damp(S.helmet, target.helmet, 9, dt);
      S.glow = damp(S.glow, target.glow, 4, dt);
    }
    const gw = view.guideW;
    const gh = view.guideH;
    els.guide.style.transform = `translate3d(${(S.gx - gw / 2).toFixed(1)}px,${(S.gy - gh / 2).toFixed(1)}px,0)`;
    els.body.style.transform = `rotate(${S.grot.toFixed(2)}deg) scale(${(S.gsx * S.gsc).toFixed(3)},${S.gsc.toFixed(3)})`;
    els.bubble.style.transform = `scale(${S.helmet.toFixed(3)})`;
    els.glow.style.opacity = S.glow.toFixed(3);
    const sayRight = S.gx < W * 0.42;
    if (sayRight !== S.sayRight) {
      S.sayRight = sayRight;
      els.guide.classList.toggle("say-right", sayRight);
    }
    const sayBelow = S.gy < H * 0.28;
    if (sayBelow !== S.sayBelow) {
      S.sayBelow = sayBelow;
      els.guide.classList.toggle("say-below", sayBelow);
    }

    // Gauge
    const gaugeOn = (s.phase === "dive" || s.phase === "ascent") && z > 6;
    S.gaugeA = reduce ? (gaugeOn ? 1 : 0) : damp(S.gaugeA, gaugeOn ? 1 : 0, 6, dt);
    els.gauge.style.opacity = S.gaugeA.toFixed(3);
    if (S.gaugeA > 0.01) {
      const d = Math.max(0, z);
      if (!small) els.marker.style.transform = `translate3d(0,${(depthFrac(d) * view.trackH).toFixed(1)}px,0)`;
      const text = d < 1000 ? `${Math.round(d)} m` : `${(Math.round(d / 10) * 10).toLocaleString("en-US")} m`;
      if (text !== S.depthText) {
        S.depthText = text;
        els.depth.textContent = text;
      }
      const year = yearAt(probe);
      if (year !== S.yearText) {
        S.yearText = year;
        els.year.textContent = year;
      }
    }

    // Canvas
    ctx.clearRect(0, 0, W, CH);
    if (surfY > 0) {
      const [top, mid, hor] = skyColors(t);
      const g = ctx.createLinearGradient(0, surfY - H * 1.15, 0, surfY);
      g.addColorStop(0, rgba(top));
      g.addColorStop(0.62, rgba(mid));
      g.addColorStop(1, rgba(hor));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, Math.min(surfY + amp + 2, CH));
      drawStars(starA, surfY, skyShift, motionTime);
      if (!reduce && starA > 0.6 && surfY > H * 0.6 && time > S.nextShoot) {
        S.nextShoot = time + 5 + Math.random() * 7;
        shooting.push({ x: W * (0.2 + Math.random() * 0.6), y: H * (0.05 + Math.random() * 0.25), vx: -(420 + Math.random() * 260), vy: 160 + Math.random() * 120, age: 0, life: 0.9 });
      }
      drawShooting(dt, surfY);
    }
    const sunX = surfY > 0 ? drawSun(t, surfY) : undefined;

    if (surfY < CH) {
      const y0 = Math.max(surfY, 0);
      const d0 = Math.max(z, 0);
      const above = z < 0 ? clamp01(-z / 0.3) : 0;
      const g = ctx.createLinearGradient(0, y0 - amp, 0, CH);
      g.addColorStop(0, rgba(seaColor(d0, t, above)));
      g.addColorStop(1, rgba(seaColor(d0 + 70 + d0 * 0.4, t, above * 0.5)));
      ctx.fillStyle = g;
      if (surfY > -amp * 2) {
        wavePath(surfY, motionTime, amp);
        ctx.lineTo(W + 32, CH);
        ctx.lineTo(-16, CH);
        ctx.closePath();
        ctx.fill();
        wavePath(surfY, motionTime, amp);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = t > 0.6 ? "rgba(255,246,232,0.85)" : "rgba(190,214,255,0.55)";
        ctx.stroke();
        if (moonOn) drawGlitter(moon.x, surfY, "#ffe8b8", moonA * 0.9, motionTime);
        if (sunX !== undefined) drawGlitter(sunX, surfY, "#fff0d0", smooth(clamp01((t - 0.88) / 0.12)), motionTime);
      } else {
        ctx.fillRect(0, 0, W, CH);
      }
    }

    drawSnow(z, surfY, motionTime, S.smoothY);
    if (z > 0) drawPlankton(z, motionTime, S.smoothY);
    updateBubbles(dt, motionTime, s.phase, z, surfY, scrollDelta);
    updateSplash(dt, surfY);
  }

  // ---------- Art ----------

  function buildLepus() {
    const P = {
      iota: [148, 19, 1.4], kappa: [146, 29, 1.5], lambda: [131, 32, 1.5], mu: [147, 62, 2.4],
      eps: [165, 124, 2.5], alpha: [100, 78, 3.1], beta: [110, 108, 2.8], gamma: [71, 125, 2.2],
      delta: [55, 109, 2], zeta: [66, 48, 2.2], eta: [43, 42, 2.1], theta: [19, 49, 1.3],
    };
    const E = [["iota", "kappa"], ["kappa", "mu"], ["lambda", "mu"], ["mu", "alpha"], ["mu", "eps"], ["eps", "beta"], ["beta", "alpha"], ["alpha", "zeta"], ["zeta", "eta"], ["eta", "theta"], ["beta", "gamma"], ["gamma", "delta"], ["delta", "eta"]];
    const lines = E.map(([a, b]) => `<line class="lepus-line" x1="${P[a][0]}" y1="${P[a][1]}" x2="${P[b][0]}" y2="${P[b][1]}"/>`);
    const dots = Object.values(P).map(([x, y, r]) => `<circle class="lepus-star" cx="${x}" cy="${y}" r="${r}"/>`);
    els.lepus.innerHTML = lines.join("") + dots.join("") + `<text class="lepus-name" x="92" y="146" text-anchor="middle">LEPUS · THE HARE</text>`;
  }

  function buildCaffeine(svg) {
    const A = {
      M1: [30.72, 60], N1: [65.36, 80, "N"], C6: [100, 60], O6: [100, 20, "O"], C5: [134.64, 80],
      C4: [134.64, 120], N7: [172.69, 67.64, "N"], M7: [185.05, 29.6], C8: [196.2, 100],
      N9: [172.69, 132.36, "N"], N3: [100, 140, "N"], M3: [100, 180], C2: [65.36, 120], O2: [30.72, 140, "O"],
    };
    const B = [["M1", "N1"], ["N1", "C6"], ["C6", "O6", "exo"], ["C6", "C5"], ["C5", "C4", "in"], ["C5", "N7"], ["N7", "M7"], ["N7", "C8"], ["C8", "N9", "in"], ["N9", "C4"], ["C4", "N3"], ["N3", "M3"], ["N3", "C2"], ["C2", "O2", "exo"], ["C2", "N1"]];
    const ring5 = [162.17, 100];
    const out = [];
    const f = (n) => n.toFixed(1);
    const line = (x1, y1, x2, y2) => out.push(`<line class="bond" x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`);
    for (const [a, b, kind] of B) {
      const [x1, y1, la] = A[a];
      const [x2, y2, lb] = A[b];
      const len = Math.hypot(x2 - x1, y2 - y1);
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      const g1 = la ? 10 : 0;
      const g2 = lb ? 10 : 0;
      const ax = x1 + ux * g1;
      const ay = y1 + uy * g1;
      const bx = x2 - ux * g2;
      const by = y2 - uy * g2;
      if (kind === "exo") {
        const nx = -uy * 2.8;
        const ny = ux * 2.8;
        line(ax + nx, ay + ny, bx + nx, by + ny);
        line(ax - nx, ay - ny, bx - nx, by - ny);
        continue;
      }
      line(ax, ay, bx, by);
      if (kind === "in") {
        let nx = -uy;
        let ny = ux;
        if ((ring5[0] - (x1 + x2) / 2) * nx + (ring5[1] - (y1 + y2) / 2) * ny < 0) {
          nx = -nx;
          ny = -ny;
        }
        line(ax + nx * 6 + ux * 7, ay + ny * 6 + uy * 7, bx + nx * 6 - ux * 7, by + ny * 6 - uy * 7);
      }
    }
    for (const [key, [x, y, label]] of Object.entries(A)) {
      if (label) {
        out.push(`<g class="atom"><circle class="atom-halo" cx="${x}" cy="${y}" r="11"/><text class="atom-label atom-label--${label.toLowerCase()}" x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central">${label}</text></g>`);
      } else {
        out.push(`<circle class="atom atom-c" cx="${x}" cy="${y}" r="${key[0] === "M" ? 2.6 : 3.2}"/>`);
      }
    }
    svg.setAttribute("viewBox", "14 6 200 190");
    svg.innerHTML = out.join("");
  }

  function buildReef(svg) {
    const r = mulberry32(42);
    const out = [`<ellipse class="reef-sand" cx="210" cy="304" rx="214" ry="18"/>`, `<path class="reef-dome" d="M150 300c0-38 26-62 62-62s62 24 62 62z"/>`, `<path class="reef-groove" d="M168 292c8-10 4-22 16-30s10-14 22-14M196 294c4-14 18-12 20-26s14-14 26-10M234 295c-2-12 12-14 14-26"/>`];
    const tips = [];
    const f = (n) => n.toFixed(1);
    function branch(x, y, ang, len, w, depth, level) {
      const bend = (r() - 0.5) * 0.6;
      const x2 = x + Math.cos(ang) * len;
      const y2 = y + Math.sin(ang) * len;
      const cx = x + Math.cos(ang + bend) * len * 0.55;
      const cy = y + Math.sin(ang + bend) * len * 0.55;
      out.push(`<path class="reef-branch" data-level="${level}" stroke-width="${f(w)}" d="M${f(x)} ${f(y)}Q${f(cx)} ${f(cy)} ${f(x2)} ${f(y2)}"/>`);
      if (depth === 0) {
        tips.push([x2, y2, w]);
        return;
      }
      const spreads = r() < 0.3 ? [-0.6, 0.02, 0.6] : [-0.45, 0.45];
      for (const sp of spreads) branch(x2, y2, ang + sp + (r() - 0.5) * 0.3, len * (0.66 + r() * 0.16), Math.max(w * 0.74, 2.6), depth - 1, level + 1);
    }
    branch(110, 302, -Math.PI / 2 - 0.12, 74, 13, 3, 0);
    branch(318, 302, -Math.PI / 2 + 0.16, 58, 11, 3, 0);
    branch(52, 302, -Math.PI / 2 - 0.42, 40, 8, 2, 0);
    for (const [x, y, w] of tips) {
      out.push(`<circle class="reef-glow" cx="${f(x)}" cy="${f(y)}" r="${f(w * 1.7)}"/>`);
      out.push(`<circle class="reef-tip" cx="${f(x)}" cy="${f(y)}" r="${f(w * 0.55)}"/>`);
    }
    svg.setAttribute("viewBox", "0 0 420 320");
    svg.classList.add("reef");
    svg.innerHTML = out.join("");
  }

  const JELLIES = [
    { t: "ICPC Kunming", s: "Bronze · 2024.12", c: "#ff7a9c", x: 60, y: 7, w: 104 },
    { t: "10th CCPC", s: "Bronze · 2024.11", c: "#ffd36e", x: 82, y: 17, w: 86 },
    { t: "ICPC Nanjing", s: "Honorable Mention · 2024.11", c: "#8df5b0", x: 66, y: 32, w: 80 },
    { t: "CCPC Invitational", s: "Bronze · 2024.07", c: "#79c8ff", x: 85, y: 45, w: 94 },
    { t: "ACM-HK", s: "Rank 18 · 2024.07", c: "#c8a6ff", x: 58, y: 57, w: 76 },
    { t: "ASC", s: "Second Prize · 2024.02", c: "#ffaa6b", x: 78, y: 71, w: 90 },
    { t: "ASC", s: "Second Prize, 11th · 2025.02", c: "#7df3ff", x: 63, y: 85, w: 100 },
  ];

  function jellySVG(c, i) {
    return `<svg viewBox="0 0 100 170" aria-hidden="true">
      <defs><radialGradient id="jelly-glow-${i}" cx="50%" cy="38%" r="55%"><stop offset="0" stop-color="${c}" stop-opacity=".5"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>
      <circle cx="50" cy="40" r="52" fill="url(#jelly-glow-${i})"/>
      <g class="jelly__tentacles" fill="none" stroke="${c}" stroke-linecap="round">
        <path d="M22 57c-6 18 6 30-2 48s4 30-2 46" stroke-opacity=".5" stroke-width="1.5"/>
        <path d="M36 59c-4 20 8 32 0 52s6 26 0 40" stroke-opacity=".65" stroke-width="1.3"/>
        <path d="M64 59c5 18-6 30 2 50s-4 30 2 42" stroke-opacity=".65" stroke-width="1.3"/>
        <path d="M78 57c6 18-6 30 2 48s-4 28 2 40" stroke-opacity=".5" stroke-width="1.5"/>
        <path d="M45 59c-8 14 8 22-2 36s6 18 0 28" stroke-opacity=".9" stroke-width="3"/>
        <path d="M55 59c8 14-8 22 2 36s-6 18 0 28" stroke-opacity=".9" stroke-width="3"/>
      </g>
      <g class="jelly__bell">
        <path d="M8 56C8 26 27 8 50 8s42 18 42 48q-7 5-14 1-7 5-14 0-7 5-14 0-7 5-14 0-7 5-14 0-7 4-14-1z" fill="${c}" fill-opacity=".26" stroke="${c}" stroke-width="2"/>
        <path d="M30 51c3-12 10-18 20-19 10 1 17 7 20 19" fill="none" stroke="${c}" stroke-opacity=".55" stroke-width="1.4"/>
        <path d="M21 42c2-15 13-25 28-26" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="2.4" stroke-linecap="round"/>
      </g>
    </svg>`;
  }

  function buildJellies(box) {
    box.innerHTML = JELLIES.map(
      (j, i) =>
        `<div class="jelly" style="left:${j.x}%;top:${j.y}%;--jw:${j.w}px;--jc:${j.c};--bob:${(5 + i * 0.7).toFixed(1)}s;--pulse:${(2.4 + (i % 3) * 0.4).toFixed(1)}s;--sway:${(3.4 + (i % 4) * 0.5).toFixed(1)}s">${jellySVG(j.c, i)}<span class="jelly__label"><b>${j.t}</b>${j.s}</span></div>`
    ).join("");
  }

  function buildGaugeZones() {
    ["Sunlight", "Twilight", "Midnight", "Abyssal", "Hadal"].forEach((name, i) => {
      const el = document.createElement("span");
      el.className = "gauge__zone";
      el.style.top = `${i * 20 + 10}%`;
      el.textContent = name;
      els.gauge.insertBefore(el, els.marker);
    });
  }

  // ---------- Motion (skipped entirely for reduced motion) ----------

  function setupMotion() {
    const intro = gsap.timeline({ defaults: { ease: "power3.out" } });
    const name = SplitText.create(".hero__name", { type: "chars" });
    intro
      .set(".hero__inner", { visibility: "visible" }, 0)
      .to(S, { intro: 1, duration: 2.4, ease: "power1.inOut" }, 0)
      .from(".world__moon svg", { autoAlpha: 0, scale: 0.86, duration: 1.8, ease: "power2.out" }, 0.1)
      .from(".boat svg", { autoAlpha: 0, duration: 1.2 }, 0.5)
      .from(".lepus-star", { scale: 0, transformOrigin: "50% 50%", duration: 0.5, stagger: 0.04, ease: "back.out(3)" }, 0.4)
      .from(".lepus-line", { drawSVG: 0, duration: 1.1, stagger: 0.07, ease: "power1.inOut" }, 0.6)
      .from(".lepus-name", { autoAlpha: 0, duration: 1 }, 1.5)
      .from(".hero .kicker", { autoAlpha: 0, y: 12, duration: 0.8 }, 0.25)
      .from(name.chars, { autoAlpha: 0, yPercent: 45, rotation: 6, duration: 1, stagger: 0.035 }, 0.3)
      .from([".hero__lead", ".hero__meta"], { autoAlpha: 0, y: 18, duration: 0.9, stagger: 0.1 }, 0.75)
      .from(".hero__links li", { autoAlpha: 0, y: 14, duration: 0.6, stagger: 0.05 }, 1)
      .from(".guide__bunny", { scale: 0, rotation: -30, duration: 0.9, ease: "back.out(2.2)" }, 1.1)
      .from(".hero__cue > *", { autoAlpha: 0, duration: 1 }, 1.6);

    gsap.delayedCall(4, () => {
      if (window.scrollY < 40) say("Psst, scroll down. We're going diving.", 4200);
    });

    gsap.to(".hero__inner", { opacity: 0, y: -60, ease: "none", scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom 30%", scrub: true } });
    gsap.to(".hero__cue", { opacity: 0, ease: "none", scrollTrigger: { trigger: ".hero", start: "top top", end: "+=160", scrub: true } });

    stage(".descent", $$(".descent__line"), false);
    stage(".ascent", $$(".ascent__line"), false);
    stage(".dawn", [$(".dawn__hello"), $(".dawn__sub")], true);

    $$(".chapter__head").forEach((head) => {
      const title = $(".chapter__title", head);
      const trigger = { trigger: head, start: "top 78%", toggleActions: "play none none reverse" };
      gsap.from($$(".kicker, .chapter__note", head), { autoAlpha: 0, y: 12, duration: 0.8, ease: "power2.out", scrollTrigger: trigger });
      SplitText.create(title, {
        type: "lines",
        autoSplit: true,
        onSplit: (self) => gsap.from(self.lines, { autoAlpha: 0, yPercent: 45, duration: 1.1, stagger: 0.12, ease: "power3.out", scrollTrigger: { ...trigger } }),
      });
    });

    const beats = $$(".chapter .beat");
    gsap.set(beats, { autoAlpha: 0, y: 40 });
    ScrollTrigger.batch(beats, {
      start: "top 85%",
      onEnter: (batch) => gsap.to(batch, { autoAlpha: 1, y: 0, duration: 1, stagger: 0.12, ease: "power3.out", overwrite: true }),
      onLeaveBack: (batch) => gsap.to(batch, { autoAlpha: 0, y: 40, duration: 0.5, overwrite: true }),
    });

    const molecule = $(".art--molecule");
    gsap
      .timeline({ scrollTrigger: { trigger: molecule, start: "top 80%", end: "center 40%", scrub: 0.8 } })
      .from($$(".bond", molecule), { drawSVG: 0, duration: 0.5, stagger: 0.08, ease: "none" })
      .from($$(".atom", molecule), { autoAlpha: 0, scale: 0, transformOrigin: "50% 50%", duration: 0.3, stagger: 0.03, ease: "back.out(2)" }, "-=0.7")
      .from($("figcaption", molecule), { autoAlpha: 0, y: 10, duration: 0.3 }, "-=0.2");

    const reefFig = $(".art--reef");
    const reef = $("svg", reefFig);
    const grow = gsap.timeline({ scrollTrigger: { trigger: reefFig, start: "top 85%", end: "bottom 35%", scrub: 0.8 } });
    grow.from($$(".reef-dome, .reef-groove", reef), { scaleY: 0, transformOrigin: "50% 100%", duration: 0.4 }, 0);
    for (let level = 0; level <= 3; level++) {
      const branches = $$(`.reef-branch[data-level="${level}"]`, reef);
      grow.from(branches, { drawSVG: 0, autoAlpha: 0, duration: 0.35, stagger: 0.015, ease: "none" }, 0.1 + level * 0.28);
    }
    grow
      .from($$(".reef-tip", reef), { scale: 0, transformOrigin: "50% 50%", duration: 0.3, stagger: 0.01 }, 1.2)
      .to(reef, { "--coral": "#3f7dff", "--coral-2": "#2f63e0", "--tip": "#a6f2ff", "--glow-a": 0.5, duration: 0.8, ease: "none" }, 1.45)
      .from($("figcaption", reefFig), { autoAlpha: 0, y: 10, duration: 0.3 }, 1.9);

    const jellies = $$(".jelly");
    gsap.from(jellies, { autoAlpha: 0, scale: 0.6, duration: 1.2, stagger: 0.12, ease: "power2.out", scrollTrigger: { trigger: "#twilight", start: "top 55%", toggleActions: "play none none reverse" } });
    jellies.forEach((el, i) => {
      gsap.to(el, { y: -(60 + (i % 3) * 70), ease: "none", scrollTrigger: { trigger: "#twilight", start: "top bottom", end: "bottom top", scrub: true } });
    });

    gsap.from(".polaroid", { autoAlpha: 0, y: 60, rotation: 0, duration: 1, stagger: 0.15, ease: "power3.out", scrollTrigger: { trigger: ".about", start: "top 75%" } });
    gsap.from(".about__text > *", { autoAlpha: 0, y: 20, duration: 0.8, stagger: 0.07, ease: "power2.out", scrollTrigger: { trigger: ".about", start: "top 75%" } });

    const reveals = $$(".log .reveal");
    gsap.set(reveals, { autoAlpha: 0, y: 26 });
    ScrollTrigger.batch(reveals, {
      start: "top 94%",
      once: true,
      onEnter: (batch) => gsap.to(batch, { autoAlpha: 1, y: 0, duration: 0.8, stagger: 0.06, ease: "power2.out", overwrite: true }),
    });
  }

  function stage(section, lines, keepLast) {
    const splits = lines.map((line) => SplitText.create(line, { type: "words" }));
    const seg = 1 / lines.length;
    const tl = gsap.timeline({ scrollTrigger: { trigger: section, start: "top 45%", end: "bottom bottom", scrub: 0.7 } });
    splits.forEach((split, i) => {
      const at = i * seg;
      tl.fromTo(split.words, { autoAlpha: 0, y: 26 }, { autoAlpha: 1, y: 0, duration: seg * 0.4, stagger: { amount: seg * 0.25 }, ease: "power2.out" }, at + seg * 0.02);
      if (!(keepLast && i === lines.length - 1)) {
        tl.to(lines[i], { autoAlpha: 0, y: -26, duration: seg * 0.18, ease: "power1.in" }, at + seg * 0.8);
      }
    });
    tl.set({}, {}, 1);
    return tl;
  }

  function setupStill() {
    gsap.set(".hero__inner", { visibility: "visible" });
    S.intro = 1;
    const reef = $(".art--reef svg");
    if (reef) gsap.set(reef, { "--coral": "#3f7dff", "--coral-2": "#2f63e0", "--tip": "#a6f2ff", "--glow-a": 0.5 });
  }

  // ---------- Navigation ----------

  function scrollToY(y, duration) {
    gsap.to(window, { scrollTo: { y, autoKill: true }, duration: reduce ? 0 : duration, ease: "power2.inOut", overwrite: true });
  }

  function wireNavigation() {
    $$("[data-skip]").forEach((a) =>
      a.addEventListener("click", (e) => {
        e.preventDefault();
        scrollToY(view.logTop, 1.8);
      })
    );

    $$('.topbar__nav a, .topbar__brand, .news a[href^="#"]').forEach((a) =>
      a.addEventListener("click", (e) => {
        const id = a.getAttribute("href");
        const target = id === "#top" ? null : $(id);
        if (id !== "#top" && !target) return;
        e.preventDefault();
        const y = target ? target.getBoundingClientRect().top + window.scrollY - view.topbar - 12 : 0;
        scrollToY(y, Math.min(2.6, 0.6 + Math.abs(y - window.scrollY) / 6000));
      })
    );

    const rewind = $("[data-rewind]");
    if (rewind) rewind.addEventListener("click", () => scrollToY(0, 3.2));

    ScrollTrigger.create({
      trigger: els.log,
      start: () => `top ${view.topbar}px`,
      onToggle: (self) => root.classList.toggle("is-day", self.isActive),
    });

    $$("[data-say]").forEach((el) => {
      ScrollTrigger.create({ trigger: el, start: "top 60%", onEnter: () => say(el.dataset.say) });
    });
  }

  function wireFilters() {
    const chips = $$(".chip");
    const pubs = $$(".pub");
    chips.forEach((chip) =>
      chip.addEventListener("click", () => {
        const filter = chip.dataset.filter;
        chips.forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
        const state = Flip.getState(pubs);
        pubs.forEach((pub) => {
          const show = filter === "all" || (filter === "first" ? pub.dataset.first === "1" : pub.dataset.topics.split(" ").includes(filter));
          pub.hidden = !show;
        });
        Flip.from(state, {
          duration: reduce ? 0 : 0.5,
          ease: "power2.inOut",
          absolute: true,
          onEnter: (items) => gsap.fromTo(items, { autoAlpha: 0, y: 12 }, { autoAlpha: 1, y: 0, duration: reduce ? 0 : 0.4 }),
          onLeave: (items) => gsap.to(items, { autoAlpha: 0, duration: reduce ? 0 : 0.25 }),
          onComplete: () => ScrollTrigger.refresh(),
        });
      })
    );
  }

  // ---------- Boot ----------

  try {
    buildLepus();
    buildCaffeine($('[data-art="caffeine"]'));
    buildReef($('[data-art="reef"]'));
    buildJellies($(".jellies"));
    buildGaugeZones();
    measure();
    ScrollTrigger.addEventListener("refresh", measure);
    wireNavigation();
    wireFilters();

    gsap.matchMedia().add({ motion: "(prefers-reduced-motion: no-preference)", still: "(prefers-reduced-motion: reduce)" }, (c) => {
      reduce = !!c.conditions.still;
      if (reduce) setupStill();
      else setupMotion();
    });

    gsap.ticker.add(frame);
    window.__abyssReady = true;
  } catch (err) {
    root.classList.remove("js");
    console.error(err);
  }
})();
