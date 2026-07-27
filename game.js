/* Riot Flow — game.js
 * A self-contained, guaranteed-playable side-scroll flow-combo brawler (genome: riot-flow),
 * abstracted from Streets-of-Rage-2-style multi-enemy melee. THE PILOT for the "Scrolling
 * brawler" archetype (memory/playbooks/leverage-map.md) AND the flagship test of the shared
 * Sega-Genesis-tier visual module window.OCTAGO_RETRO (cr-retro-visual-gen-0006): every
 * fighter is a procedural sprite-atlas with real walk/attack/hit-react frame cycles, the
 * alley is a 4-layer deep-parallax scroller, the palette is OCTAGO_RETRO's bold-saturated
 * "genesis" ramp, and hits land with a punchy 2-op FM stab. NONE of this is vendored — the
 * module loads from the canonical origin like engine.js/beacon.js/arcade-controls.js; every
 * call into it is guarded, and a tiny local fallback (same ops format) keeps the cabinet
 * playable even if that script fails to load, per house convention (never depend on it for
 * the core loop).
 *
 * CORE LOOP: advance a scrolling alley — the camera locks whenever a wave of enemies is
 * live and only resumes once they're cleared (the classic beat-'em-up "room"). LIGHT and
 * HEAVY strikes have their own reach/speed; a GRAB works on ANY enemy (including riot-shield
 * mooks that flat-out block strikes) and can be THROWN in the held direction — throw a body
 * into a marked hazard zone (spike crate / live wire / ledge) for an instant bonus takedown,
 * or just throw it through the crowd for chain damage. Landing hits clean (no damage taken)
 * fills a FLOW meter; once full, FLOW unleashes a free screen-clearing burst — no HP cost,
 * no per-level cap, refills immediately. Each stage's 3rd wave is a multi-phase boss with a
 * telegraphed unblockable slam — it cannot be blocked or interrupted, only DODGED by moving
 * out of the zone during the (generous) telegraph window.
 *
 * SCOPE NOTE (honest, not silent): the genome also names co-op (revive-by-proximity). This
 * build ships the single-player core loop only — there is no existing two-input-device
 * pattern in the catalog and bolting one on here would be a rushed, high fun/engagement-risk
 * addition to a first-genre pilot. Documented, not hidden; see game-smith's build report.
 *
 * INTEGRATES the shared Octagonal engine/beacon + engine/arcade-controls.js deck + the NEW
 * engine/retro-visual.js when present (canonical-origin load), but NEVER depends on any of
 * them for the core loop — the cabinet plays even if every one of them fails to load.
 * Beacon telemetry (canonical 17-event vocab incl. live "error" reporting), flags.json
 * monetization slots, SEO/OG share deep-link, "Made with Octagonal" backlink. No build step;
 * classic script.
 */
(function () {
  "use strict";

  /* ---- Cartridge integration (all guarded — missing engine = no-op, never a crash) ---- */
  var SLUG = "riot-flow";
  var Beacon = (window.OCTAGO_BEACON && typeof window.OCTAGO_BEACON.emit === "function")
    ? window.OCTAGO_BEACON : { emit: function () {} };
  var Meta = (window.OCTAGO && window.OCTAGO.meta) || null;
  var VARIANT = "A";
  if (window.OCTAGO_BEACON && window.OCTAGO_BEACON.init) {
    window.OCTAGO_BEACON.init({ collector: window.OCTAGO_COLLECTOR || "", key: window.OCTAGO_KEY || "octgnl_pub_live", entity: "slug", slug: SLUG });
  }
  function emit(event, value, unit, dims) {
    try {
      Beacon.emit(event, {
        entity: SLUG, value: value == null ? 1 : value, unit: unit || "count",
        dims: Object.assign({ variant: VARIANT, slug: SLUG }, dims || {})
      });
    } catch (e) {}
  }

  var _errCount = 0, _lastErr = null;
  function emitError(msg, src) {
    _errCount++;
    _lastErr = { msg: String(msg == null ? "" : msg), src: String(src == null ? "" : src) };
    try { emit("error", 1, "count", { msg: _lastErr.msg.slice(0, 120), src: _lastErr.src.slice(0, 60) }); } catch (e) {}
  }
  addEventListener("error", function (e) {
    try { emitError((e && e.message) || "error", ((e && e.filename) || "") + ":" + ((e && e.lineno) || 0)); } catch (_) {}
  });
  addEventListener("unhandledrejection", function (e) {
    try { var r = e && e.reason; emitError((r && r.message) || String(r || "rejection"), "promise"); } catch (_) {}
  });

  function xp(n) {
    try {
      if (Meta && Meta.awardXp) { Meta.awardXp(n); return; }
      if (Meta && Meta.addXP) { Meta.addXP(n); return; }
    } catch (e) {}
    emit("xp_earn", n, "count");
  }

  var reduce = false;
  try { reduce = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

  /* ---- OCTAGO_RETRO wiring (the Genesis-tier visual module) ----------------------------
   * Additive canonical-origin script. Every call is try/guarded; a tiny local fallback
   * (same ops/interface shape) keeps sprites/parallax/palette working even if the module
   * never loads, so this cabinet NEVER depends on it for the core loop — but the PRIMARY
   * path below always reaches for the real module first (it's the flagship test build).
   */
  var R = window.OCTAGO_RETRO || null;

  var HOUSE_FALLBACK = { void: "#0b0420", bg1: "#1a0938", ink: "#f5e6ff", dim: "#6a4b8a",
    cyan: "#31e0ff", magenta: "#ff2fb9", crimson: "#ff2a6d", gold: "#ffcc33", violet: "#b967ff" };
  var HOUSE = (R && R.palette && R.palette.house) ? R.palette.house : HOUSE_FALLBACK;
  var GENESIS_FALLBACK = [HOUSE.void, HOUSE.ink, HOUSE.cyan, "#7ef2ff", HOUSE.magenta, "#ff7fda",
    HOUSE.crimson, "#ff7f9e", HOUSE.gold, "#ffe27a", HOUSE.violet, "#d6a8ff"];
  var GENESIS = (function () {
    try { if (R && R.palette && R.palette.get) return R.palette.get("genesis"); } catch (e) {}
    return GENESIS_FALLBACK.slice();
  })();
  function paletteNearest(hex) {
    try { if (R && R.palette && R.palette.nearest) return R.palette.nearest(hex, "genesis"); } catch (e) {}
    return hex;
  }
  // Independent reimplementation of a hex lighten/darken (same category as the Sound
  // module below reimplementing chip-synth tones) — used ONLY if OCTAGO_RETRO.palette.shade
  // is missing/throws, so the shaded-sprite authoring below (block()/blob()/wedge()) still
  // gets real light/dark bands even in that fallback path, instead of silently going flat.
  function localShade(hex, t) {
    try {
      var h = String(hex).replace("#", "");
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var n = parseInt(h, 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
      var amt = Math.round((t || 0) * 127);
      r = Math.max(0, Math.min(255, r + amt)); g = Math.max(0, Math.min(255, g + amt)); b = Math.max(0, Math.min(255, b + amt));
      function h2(v) { var s = v.toString(16); return s.length < 2 ? "0" + s : s; }
      return "#" + h2(r) + h2(g) + h2(b);
    } catch (e) { return hex; }
  }
  function paletteShade(hex, t) {
    try { if (R && R.palette && R.palette.shade) return R.palette.shade(hex, t); } catch (e) {}
    return localShade(hex, t);
  }

  /* -- tiny local fallback sprite-atlas / animator (same ops format as retro-visual.js) --
   * Used ONLY if window.OCTAGO_RETRO or its sprite.* API is missing/throws. Independent
   * reimplementation (not a vendor copy) — same category as the Sound module below
   * reimplementing chip-synth tones instead of hard-requiring a shared audio module.
   */
  function fbRasterize(ops, palette, cw, ch) {
    var c = document.createElement("canvas"); c.width = cw; c.height = ch;
    var cx = c.getContext("2d");
    for (var i = 0; i < (ops || []).length; i++) {
      var op = ops[i];
      var color = (typeof op.c === "number") ? (palette[op.c] || "#fff") : (op.c || "#fff");
      cx.fillStyle = color; cx.strokeStyle = color;
      if (op.op === "rect") cx.fillRect(op.x, op.y, op.w, op.h);
      else if (op.op === "circle") { cx.beginPath(); cx.arc(op.x, op.y, op.r, 0, Math.PI * 2); cx.fill(); }
      else if (op.op === "poly" && op.pts && op.pts.length) {
        cx.beginPath(); cx.moveTo(op.pts[0][0], op.pts[0][1]);
        for (var j = 1; j < op.pts.length; j++) cx.lineTo(op.pts[j][0], op.pts[j][1]);
        cx.closePath(); cx.fill();
      } else if (op.op === "line") { cx.lineWidth = op.w || 1; cx.beginPath(); cx.moveTo(op.x1, op.y1); cx.lineTo(op.x2, op.y2); cx.stroke(); }
    }
    return c;
  }
  function fallbackAtlas(spec) {
    var cellW = (spec.cell && spec.cell.w) || spec.cell || 16, cellH = (spec.cell && spec.cell.h) || spec.cell || 16;
    var palette = spec.palette || GENESIS, clips = spec.clips || {}, cache = {};
    function frame(name, i) {
      var frames = clips[name] || []; var n = frames.length; if (!n) return null;
      var idx = ((i % n) + n) % n, key = name + ":" + idx;
      if (!cache[key]) cache[key] = fbRasterize(frames[idx], palette, cellW, cellH);
      return cache[key];
    }
    return {
      cellSize: { w: cellW, h: cellH }, clipNames: Object.keys(clips),
      frameCount: function (name) { return (clips[name] || []).length; },
      draw: function (ctx, name, i, x, y, w, h, flip) {
        var img = frame(name, i || 0); if (!img) return;
        w = w || cellW; h = h || cellH; ctx.save();
        if (flip) { ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0, w, h); }
        else ctx.drawImage(img, x, y, w, h);
        ctx.restore();
      }
    };
  }
  function fallbackAnimator(atlas, opts) {
    opts = opts || {};
    var clip = opts.clip || (atlas.clipNames && atlas.clipNames[0]) || "idle";
    var fps = opts.fps || 8, loop = opts.loop !== false, t = 0, frame = 0, done = false;
    return {
      update: function (dt) {
        if (done) return;
        var n = Math.max(1, atlas.frameCount(clip)); t += dt || 0;
        var spf = 1 / Math.max(1, fps);
        while (t >= spf) { t -= spf; frame++; if (frame >= n) { if (loop) frame = 0; else { frame = n - 1; done = true; break; } } }
      },
      setClip: function (name, o) { o = o || {}; if (name !== clip) { clip = name; if (o.resetFrame !== false) frame = 0; done = false; } },
      draw: function (ctx, x, y, w, h, flip) { atlas.draw(ctx, clip, frame, x, y, w, h, flip); },
      frame: function () { return frame; }, clip: function () { return clip; }, isDone: function () { return done; }
    };
  }
  function makeAtlas(spec) {
    if (R && R.sprite && typeof R.sprite.createAtlas === "function") {
      try { return R.sprite.createAtlas(spec); } catch (e) { emitError("atlas:" + (e && e.message || e), "retro-visual"); }
    }
    return fallbackAtlas(spec);
  }
  function makeAnimator(atlas, opts) {
    if (R && R.sprite && typeof R.sprite.createAnimator === "function") {
      try { return R.sprite.createAnimator(atlas, opts); } catch (e) { emitError("animator:" + (e && e.message || e), "retro-visual"); }
    }
    return fallbackAnimator(atlas, opts);
  }
  function fallbackParallax(layers) {
    var world = 0;
    var arr = layers.map(function (l) { return { speed: l.speed || 1, tileWidth: l.tileWidth || 128, draw: l.draw || function () {} }; });
    return {
      scroll: function (dx) { world += dx || 0; }, reset: function () { world = 0; }, layerCount: function () { return arr.length; },
      get world() { return world; },
      render: function (ctx, w, h) {
        for (var i = 0; i < arr.length; i++) {
          var L = arr[i], tw = Math.max(1, L.tileWidth), off = ((world * L.speed) % tw + tw) % tw;
          ctx.save(); ctx.translate(-off, 0);
          var n = Math.ceil((w + off) / tw) + 1;
          for (var k = 0; k < n; k++) { try { L.draw(ctx, k * tw, 0, tw, h); } catch (e) {} }
          ctx.restore();
        }
      }
    };
  }
  function makeParallax(layers) {
    if (R && R.parallax && typeof R.parallax.create === "function") {
      try { return R.parallax.create({ layers: layers }); } catch (e) { emitError("parallax:" + (e && e.message || e), "retro-visual"); }
    }
    return fallbackParallax(layers);
  }

  /* ---- procedural WebAudio SFX + Genesis FM stabs -------------------------------------- */
  var Sound = (function () {
    var ctx = null, master = null, muted = false, fm = null;
    try { muted = localStorage.getItem("oct.riot-flow.muted") === "1"; } catch (e) {}
    var VOL = 0.5;
    function ensure() {
      if (ctx) return ctx;
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC(); master = ctx.createGain(); master.gain.value = muted ? 0 : VOL; master.connect(ctx.destination);
      } catch (e) { ctx = null; }
      return ctx;
    }
    function unlock() { var c = ensure(); if (c && c.state === "suspended") { try { c.resume(); } catch (e) {} } }
    function tone(o) {
      if (muted) return; var c = ensure(); if (!c) return;
      var t0 = c.currentTime, dur = o.dur || 0.08;
      var osc = c.createOscillator(), g = c.createGain();
      osc.type = o.type || "square"; osc.frequency.setValueAtTime(o.f0, t0);
      if (o.f1 != null) { try { osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t0 + dur); } catch (e) {} }
      var peak = o.gain == null ? 0.28 : o.gain;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(peak, t0 + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g); g.connect(master); osc.start(t0); osc.stop(t0 + dur + 0.02);
    }
    function noise(dur, gain) {
      if (muted) return; var c = ensure(); if (!c) return;
      var t0 = c.currentTime, n = Math.max(1, Math.floor(c.sampleRate * dur));
      var buf = c.createBuffer(1, n, c.sampleRate), data = buf.getChannelData(0);
      for (var i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = c.createBufferSource(); src.buffer = buf;
      var hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 400;
      var g = c.createGain(); g.gain.value = gain == null ? 0.22 : gain;
      src.connect(hp); hp.connect(g); g.connect(master); src.start(t0);
    }
    function getFm() {
      if (fm) return fm; var c = ensure(); if (!c) return null;
      if (R && R.audio && typeof R.audio.fmStab === "function") {
        try { fm = R.audio.fmStab(c, master); return fm; } catch (e) { emitError("fmStab:" + (e && e.message || e), "retro-visual"); }
      }
      fm = { stab: function (freq, opts) { opts = opts || {}; tone({ type: "sawtooth", f0: freq, f1: freq * 0.55, dur: opts.dur || 0.16, gain: opts.gain || 0.3 }); } };
      return fm;
    }
    function stab(freq, opts) { if (muted) return; var f = getFm(); if (f) { try { f.stab(freq, opts); } catch (e) {} } }
    function arp(list, step) { for (var i = 0; i < list.length; i++) (function (freq, d, opts) { setTimeout(function () { stab(freq, opts); }, d * 1000); })(list[i], step * i, { dur: step * 1.6 }); }
    var SFX = {
      lightHit:  function () { stab(360, { modRatio: 1.6, modIndex: 140, gain: 0.30, dur: 0.10 }); },
      heavyHit:  function () { stab(200, { modRatio: 2.4, modIndex: 320, gain: 0.40, dur: 0.20 }); noise(0.06, 0.10); },
      blocked:   function () { tone({ type: "square", f0: 700, f1: 300, dur: 0.06, gain: 0.20 }); },
      grabGet:   function () { tone({ type: "sine", f0: 260, f1: 460, dur: 0.10, gain: 0.24 }); },
      grabWhiff: function () { tone({ type: "triangle", f0: 180, f1: 120, dur: 0.06, gain: 0.10 }); },
      throwGo:   function () { tone({ type: "sawtooth", f0: 240, f1: 560, dur: 0.12, gain: 0.24 }); },
      throwLand: function () { stab(260, { modRatio: 2, modIndex: 240, gain: 0.34, dur: 0.16 }); },
      hazardKill: function () { arp([520, 780, 1040, 1400], 0.05); noise(0.14, 0.16); },
      flowReady: function () { arp([392, 523, 659], 0.07); },
      flowBurst: function () { arp([220, 330, 440, 660, 880], 0.045); noise(0.22, 0.22); },
      enemyTele: function () { tone({ type: "square", f0: 500, f1: 380, dur: 0.05, gain: 0.10 }); },
      hitPlayer: function () { tone({ type: "sawtooth", f0: 300, f1: 90, dur: 0.16, gain: 0.28 }); noise(0.08, 0.14); },
      bossWarn:  function () { tone({ type: "sawtooth", f0: 90, f1: 60, dur: 0.85, gain: 0.22 }); },
      bossPhase2: function () { tone({ type: "sawtooth", f0: 70, f1: 340, dur: 0.4, gain: 0.3 }); stab(160, { modRatio: 3.6, modIndex: 460, gain: 0.5, dur: 0.4 }); noise(0.28, 0.28); },
      bossSlam:  function () { stab(110, { modRatio: 3, modIndex: 420, gain: 0.5, dur: 0.32 }); noise(0.26, 0.26); },
      waveClear: function () { arp([523, 659, 784], 0.06); },
      stageClear: function () { arp([523, 659, 784, 1047, 1319], 0.075); },
      bossDown:  function () { arp([196, 262, 330, 440, 587, 784], 0.09); },
      life:      function () { tone({ type: "sawtooth", f0: 400, f1: 90, dur: 0.38, gain: 0.28 }); },
      over:      function () { arp([440, 349, 262, 175], 0.16); }
    };
    return {
      unlock: unlock,
      play: function (name, opts) { try { if (SFX[name]) SFX[name](opts); } catch (e) {} },
      isMuted: function () { return muted; },
      toggle: function () {
        muted = !muted;
        try { localStorage.setItem("oct.riot-flow.muted", muted ? "1" : "0"); } catch (e) {}
        if (master) master.gain.value = muted ? 0 : VOL;
        if (!muted) unlock();
        return muted;
      }
    };
  })();

  /* ---- canvas / geometry --------------------------------------------------------------- */
  var cvs = document.getElementById("game"), ctx = cvs.getContext("2d");
  var W = cvs.width, H = cvs.height;                    // 480 x 600
  var STREET_TOP = 300, STREET_BOTTOM = 500;             // the fight lane band (depth 0..1)
  var PLAYER_MIN = 54, PLAYER_MAX = W - 54;

  var MOVE_SPEED = 210, GRAB_MOVE_MUL = 0.6, LANE_SPEED = 0.95;
  var HP_MAX = 100, LIVES_START = 3;
  var HIT_INVULN_T = 0.55, LIFE_INVULN_T = 1.2, HITSTUN_T = 0.14;

  var LIGHT_WINDUP = 0.08, LIGHT_ACTIVE = 0.10, LIGHT_RECOVER = 0.16;
  var HEAVY_WINDUP = 0.20, HEAVY_ACTIVE = 0.12, HEAVY_RECOVER = 0.30;
  var LIGHT_REACH_X = 58, LIGHT_REACH_LANE = 0.34;
  var HEAVY_REACH_X = 66, HEAVY_REACH_LANE = 0.32;
  var GRAB_REACH_X = 42, GRAB_REACH_LANE = 0.30;

  var THROW_SPEED_X = 560, THROW_LANE_RATE = 1.6, THROW_FLIGHT_T = 0.42;
  var THROW_DAMAGE = 40, THROW_CHAIN_DMG = 16, THROW_CHAIN_R = 46;
  var DMG_LIGHT = 10, DMG_HEAVY = 22;
  var STAGGER_T = 0.42, GUARDBREAK_STAGGER_T = 0.7, DEATH_FADE_T = 0.4;

  var FLOW_MAX = 100;
  var FLOW_GAIN = { light: 6, heavy: 10, grab: 8, throwHit: 12, hazard: 25, burstHit: 0 };
  var FLOWBURST_DMG = 60;

  var WAVE_GAP = 560, SCROLL_BASE = 62;
  var BASE_HP = { rusher: 30, lobber: 26, blocker: 55, shield: 70 };
  var BASE_DMG = { rusher: 12, lobber: 14, blocker: 14, shield: 16 };
  var BOSS_BASE_HP = 520;

  var RUSH_TRIGGER_X = 54, RUSH_TRIGGER_LANE = 0.32, RUSH_TELEGRAPH_T = 0.32, RUSHER_SPEED = 90;
  var LOBBER_RANGE = 190, LOBBER_FIRE_RANGE = 260, LOBBER_SPEED = 68, LOB_TELEGRAPH_T = 0.45, LOB_COOLDOWN = 1.8, PROJ_SPEED = 230;
  var BLOCKER_SPEED = 78, BLOCK_TELEGRAPH_T = 0.36;
  var SHIELD_SPEED = 62, SHIELD_TELEGRAPH_T = 0.42;
  var ATTACK_RECOVER_T = 0.5;

  var BOSS_LUNGE_TELEGRAPH = 0.42, BOSS_LUNGE_DMG = 18, BOSS_LUNGE_RANGE_X = 90, BOSS_LUNGE_RANGE_LANE = 0.4;
  var BOSS_SLAM_TELEGRAPH = 0.9, BOSS_SLAM_DMG = 30, BOSS_SLAM_RANGE_X = 175;
  var HAZARD_WIDTH = 74;

  /* ---- DOM refs --------------------------------------------------------------------------*/
  var els = {
    score: document.getElementById("score"), best: document.getElementById("best"),
    lives: document.getElementById("lives"), stage: document.getElementById("stage"),
    hp: document.getElementById("hp"), hpbar: document.getElementById("hpbar"),
    flowpct: document.getElementById("flowpct"), flowbar: document.getElementById("flowbar"), flowtier: document.getElementById("flowtier"),
    overlay: document.getElementById("overlay"), title: document.getElementById("title"),
    tag: document.getElementById("tag"), start: document.getElementById("start"),
    shareWrap: document.getElementById("share-wrap"), share: document.getElementById("share"),
    status: document.getElementById("a11y-status")
  };

  var best = +(localStorage.getItem("oct.riot-flow.best") || 0);
  if (els.best) els.best.textContent = best;

  function haptic(pattern) { try { if (navigator && typeof navigator.vibrate === "function") navigator.vibrate(pattern); } catch (e) {} }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerpHex(a, b, t) {
    var pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    var ar = (pa >> 16) & 255, ag = (pa >> 8) & 255, ab = pa & 255;
    var br = (pb >> 16) & 255, bg = (pb >> 8) & 255, bb = pb & 255;
    var r = Math.round(ar + (br - ar) * t), g = Math.round(ag + (bg - ag) * t), b2 = Math.round(ab + (bb - ab) * t);
    return "rgb(" + r + "," + g + "," + b2 + ")";
  }

  /* ---- sprite-atlas: abstract blocky cel-fighters (procedural shape-ops, zero bitmaps) --
   * buildOps() draws one archetype's pose into a 48x58 cell; scaleOps() doubles it for the
   * boss (96x116). QA (raised-bar fail, fun 0.79/eng 7.4) called out sprites drawn too small
   * (34x44 on a 480-wide canvas) and all 4 mook archetypes reading as the same silhouette,
   * differentiated only by flat color. Fix: (a) the on-screen draw size is now ~60-80px
   * (BASE_DRAW_W/H below), and (b) every archetype gets a KIND_PROFILE (distinct torso
   * width/x, head radius, leg width) PLUS kind-specific prop ops appended by
   * appendKindProps() — a spiked mohawk read for rusher, a backpack + hand-orb read for
   * lobber, a chest-plate read for blocker, and a body-sized riot shield read for shield —
   * so the archetype is legible from silhouette alone, at a glance, before color even
   * registers. clipsFor() assembles idle/walk/attackLight/attackHeavy/hitreact/grab/
   * telegraph clips per kind+color-set. Still the SAME rig family, still deliberately
   * abstract (no face detail, no recognizable likeness) per the trademark playbook — the
   * differentiation is proportion + props, never a bitmap.
   */
  var KIND_PROFILE = {
    player:  { torsoW: 20, torsoX: 12, headR: 8, legW: 7 },
    rusher:  { torsoW: 16, torsoX: 14, headR: 7, legW: 6 },  // narrow/lean — fast & aggressive read
    lobber:  { torsoW: 17, torsoX: 14, headR: 7, legW: 6 },  // lanky — ranged-support read
    blocker: { torsoW: 27, torsoX: 8,  headR: 8, legW: 8 },  // wide/stocky — melee tank read
    shield:  { torsoW: 22, torsoX: 10, headR: 8, legW: 8 },  // bulky + shield prop widens it further
    boss:    { torsoW: 28, torsoX: 9,  headR: 10, legW: 9 }  // biggest silhouette in the cast
  };
  function R_(x, y, w, h, c) { return { op: "rect", x: x, y: y, w: w, h: h, c: c }; }
  function C_(x, y, r, c) { return { op: "circle", x: x, y: y, r: r, c: c }; }
  function P_(pts, c) { return { op: "poly", pts: pts, c: c }; }
  function L_(x1, y1, x2, y2, c, w) { return { op: "line", x1: x1, y1: y1, x2: x2, y2: y2, c: c, w: w || 1 }; }
  function hexOf(v) { return (typeof v === "number") ? (GENESIS[v] || "#fff") : v; }

  /* ---- shaded-block authoring (THE visual fix) ------------------------------------------
   * Root cause the audit called out: every part was ONE flat-fill op -> reads as plain
   * vector, not 16-bit, no matter how many times OCTAGO_RETRO gets called. block()/blob()/
   * wedge() replace that with a real cel-shaded read for every body part + prop: a dark
   * OUTLINE pass first (legible silhouette against any backdrop), the base fill, a darker
   * SHADOW band (lower/inner — away from the key light), and a lighter RIM-LIGHT band
   * (upper/outer — toward the key light) — 3 real shade steps via OCTAGO_RETRO.palette.shade
   * (paletteShade above), still 100% procedural rect/circle/poly/line ops, zero bitmaps.
   * This is the exact technique Genesis-era cel-shaded sprites used: flat color BANDS
   * standing in for light falloff, not a gradient fill (which the ops format can't express).
   */
  var SHADE_OUTLINE = -0.82, SHADE_SHADOW = -0.30, SHADE_LIGHT = 0.32, SHADE_SPEC = 0.58;
  function block(x, y, w, h, baseHex, opts) {
    opts = opts || {};
    var ops = [];
    if (opts.outline !== false) ops.push(R_(x - 1, y - 1, w + 2, h + 2, paletteShade(baseHex, SHADE_OUTLINE)));
    ops.push(R_(x, y, w, h, baseHex));
    if (opts.shadow !== false) {
      var sh = h * (opts.shadowFrac == null ? 0.4 : opts.shadowFrac);
      ops.push(R_(x, y + h - sh, w, sh, paletteShade(baseHex, SHADE_SHADOW)));
    }
    if (opts.light !== false) {
      var lw = w * (opts.lightFracW == null ? 0.55 : opts.lightFracW);
      var lh = h * (opts.lightFracH == null ? 0.34 : opts.lightFracH);
      ops.push(R_(x, y, lw, lh, paletteShade(baseHex, SHADE_LIGHT)));
    }
    return ops;
  }
  function blob(cx, cy, r, baseHex, opts) {
    opts = opts || {};
    var ops = [C_(cx, cy, r + 1.2, paletteShade(baseHex, SHADE_OUTLINE)), C_(cx, cy, r, baseHex)];
    if (opts.light !== false) ops.push(C_(cx - r * 0.32, cy - r * 0.32, r * 0.46, paletteShade(baseHex, SHADE_LIGHT)));
    if (opts.spec !== false) ops.push(C_(cx - r * 0.42, cy - r * 0.44, r * 0.18, paletteShade(baseHex, SHADE_SPEC)));
    return ops;
  }
  function wedge(pts, baseHex, opts) {
    opts = opts || {};
    var cx = 0, cy = 0, i;
    for (i = 0; i < pts.length; i++) { cx += pts[i][0]; cy += pts[i][1]; }
    cx /= pts.length; cy /= pts.length;
    var expand = opts.expand == null ? 1.22 : opts.expand;
    var outlinePts = pts.map(function (p) { return [cx + (p[0] - cx) * expand, cy + (p[1] - cy) * expand]; });
    var ops = [P_(outlinePts, paletteShade(baseHex, SHADE_OUTLINE)), P_(pts, baseHex)];
    if (opts.edge !== false) ops.push(L_(pts[0][0], pts[0][1], pts[1][0], pts[1][1], paletteShade(baseHex, SHADE_LIGHT), 1.4));
    return ops;
  }

  function appendKindProps(ops, kind, c, pose, prof) {
    var lean = pose.lean || 0, crouch = pose.crouch || 0, armFwd = pose.armFwd || 0;
    if (kind === "rusher") {
      // spiked mohawk — 3 SHADED triangles (outline+fill+lit edge each) racking up off the
      // skull, the "aggressive rusher" tell.
      var hx = 22 + lean, hy = 12 + crouch - prof.headR;
      ops.push.apply(ops, wedge([[hx - 6, hy], [hx - 2, hy - 9], [hx + 1, hy]], hexOf(c.prop)));
      ops.push.apply(ops, wedge([[hx - 1, hy], [hx + 3, hy - 11], [hx + 6, hy]], hexOf(c.prop)));
      ops.push.apply(ops, wedge([[hx + 4, hy], [hx + 8, hy - 8], [hx + 10, hy]], hexOf(c.prop)));
    } else if (kind === "lobber") {
      // ammo pouch on the back + a glowing SHADED orb (rim-light + specular dot) at the
      // throwing hand — the "ranged" tell.
      ops.push.apply(ops, block(prof.torsoX - 7 + lean, 24 + crouch, 6, 12, hexOf(c.prop), { lightFracH: 0.4 }));
      var tipx = prof.torsoX + prof.torsoW + lean + (armFwd > 0 ? 16 * armFwd : 5);
      var tipy = (armFwd > 0 ? 24 : 21) + crouch + (armFwd > 0 ? 4 : 8);
      ops.push.apply(ops, blob(tipx, tipy, 4, hexOf(c.prop)));
    } else if (kind === "blocker") {
      // riot chest-plate overlay, now with its own outline + shadow — the "armored melee
      // tank" tell.
      ops.push.apply(ops, block(prof.torsoX + 3 + lean, 23 + crouch, prof.torsoW - 6, 12, hexOf(c.prop)));
    } else if (kind === "shield") {
      // a body-sized riot shield, always up — 3 SHADED parts (was 1 flat rect + 2 flat
      // trim rects) — the unmistakable tell.
      var sx = prof.torsoX + prof.torsoW + 3 + lean;
      ops.push.apply(ops, block(sx, 10 + crouch, 9, 38, hexOf(c.torso), { shadowFrac: 0.5 }));
      ops.push.apply(ops, block(sx + 1, 12 + crouch, 7, 6, hexOf(c.prop), { shadow: false }));
      ops.push.apply(ops, block(sx + 1, 30 + crouch, 7, 4, hexOf(c.prop), { shadow: false }));
    } else if (kind === "boss") {
      // spiked SHADED pauldrons on both shoulders — reads bigger/meaner than every mook
      // archetype; prop color swaps per-phase (see COLORS.bossP2) for a phase-2 escalation cue.
      ops.push.apply(ops, wedge([[prof.torsoX - 1 + lean, 20 + crouch], [prof.torsoX - 8 + lean, 12 + crouch], [prof.torsoX + 3 + lean, 18 + crouch]], hexOf(c.prop)));
      ops.push.apply(ops, wedge([[prof.torsoX + prof.torsoW + 1 + lean, 20 + crouch], [prof.torsoX + prof.torsoW + 9 + lean, 11 + crouch], [prof.torsoX + prof.torsoW - 3 + lean, 18 + crouch]], hexOf(c.prop)));
    }
  }
  function buildOps(kind, c, pose) {
    pose = pose || {};
    var legL = pose.legL || 0, legR = pose.legR || 0, lean = pose.lean || 0;
    var armFwd = pose.armFwd || 0, crouch = pose.crouch || 0, guard = !!pose.guard, bob = pose.bob || 0;
    var prof = KIND_PROFILE[kind] || KIND_PROFILE.player;
    var tw = prof.torsoW, tx = prof.torsoX, legW = prof.legW;
    var ops = [];
    // legs — outline+base+shadow(lower, away from the light)+rim-light(upper/outer edge).
    ops.push.apply(ops, block(14 + legL, 40 + crouch, legW, 17 - crouch, hexOf(c.limb), { shadowFrac: 0.45, lightFracH: 0.28 }));
    ops.push.apply(ops, block(14 + legW + 2 + legR, 40 + crouch, legW, 17 - crouch, hexOf(c.limb), { shadowFrac: 0.55, lightFracH: 0.2 }));
    // back arm — sits behind the torso: no rim-light of its own, deeper shadow band.
    ops.push.apply(ops, block(tx - 3 + lean, 21 + crouch + bob, 5, 16, hexOf(c.limb), { light: false, shadowFrac: 0.6 }));
    // torso — the single biggest read; full 3-step shade, wide rim-light along the lit edge.
    ops.push.apply(ops, block(tx + lean, 20 + crouch + bob, tw, 20, hexOf(c.torso), { shadowFrac: 0.42, lightFracW: 0.6, lightFracH: 0.36 }));
    // head — outline+base+rim-light+a small specular dot (the "glossy cel-shaded" tell).
    ops.push.apply(ops, blob(22 + lean, 12 + crouch + bob, prof.headR, hexOf(c.skin)));
    if (guard) ops.push.apply(ops, block(tx + tw + 2 + lean, 16 + crouch, 6, 26, hexOf(c.accent), { shadowFrac: 0.5 }));
    if (armFwd > 0) {
      ops.push.apply(ops, wedge([[tx + tw + lean, 21 + crouch], [tx + tw + lean + 16 * armFwd, 24 + crouch],
        [tx + tw + lean + 16 * armFwd, 33 + crouch], [tx + tw + lean, 37 + crouch]], hexOf(c.accent), { expand: 1.12 }));
    } else {
      ops.push.apply(ops, block(tx + tw + lean, 21 + crouch, 5, 16, hexOf(c.limb), { shadowFrac: 0.35, lightFracH: 0.3 })); // forward arm at rest, lit
    }
    appendKindProps(ops, kind, c, pose, prof);
    return ops;
  }
  function scaleOps(ops, s) {
    return ops.map(function (op) {
      var o = { op: op.op, c: op.c };
      if (op.op === "rect") { o.x = op.x * s; o.y = op.y * s; o.w = op.w * s; o.h = op.h * s; }
      else if (op.op === "circle") { o.x = op.x * s; o.y = op.y * s; o.r = op.r * s; }
      else if (op.op === "poly") { o.pts = op.pts.map(function (p) { return [p[0] * s, p[1] * s]; }); }
      else if (op.op === "line") { o.x1 = op.x1 * s; o.y1 = op.y1 * s; o.x2 = op.x2 * s; o.y2 = op.y2 * s; o.w = (op.w || 1) * s; }
      return o;
    });
  }
  function clipsFor(kind, c) {
    var guardUp = kind === "blocker";
    return {
      idle: [buildOps(kind, c, { guard: guardUp })],
      walk: [
        buildOps(kind, c, { legL: -2, legR: 2, guard: guardUp, bob: 1 }), buildOps(kind, c, { guard: guardUp, bob: 0 }),
        buildOps(kind, c, { legL: 2, legR: -2, guard: guardUp, bob: 1 }), buildOps(kind, c, { guard: guardUp, bob: 0 })
      ],
      attackLight: [buildOps(kind, c, { armFwd: 0.3, lean: 1 }), buildOps(kind, c, { armFwd: 1, lean: 2 }), buildOps(kind, c, { armFwd: 0.4, lean: 1 })],
      attackHeavy: [buildOps(kind, c, { armFwd: 0.1, lean: -1, crouch: 1 }), buildOps(kind, c, { armFwd: 1.3, lean: 3 }), buildOps(kind, c, { armFwd: 0.6, lean: 1 })],
      hitreact: [buildOps(kind, c, { lean: -3 }), buildOps(kind, c, { lean: -1 })],
      grab: [buildOps(kind, c, { armFwd: 0.8, lean: 1 }), buildOps(kind, c, { armFwd: 1, lean: 2, crouch: 1 })],
      telegraph: [buildOps(kind, c, { crouch: 1, lean: -1, guard: guardUp }), buildOps(kind, c, { crouch: 2, lean: -2, guard: guardUp })]
    };
  }
  // palette indices into GENESIS: 0 void,1 ink,2 cyan,3 boldCyan,4 magenta,5 boldMagenta,
  // 6 crimson,7 boldCrimson,8 gold,9 boldGold,10 violet,11 boldViolet
  var COLORS = {
    player:  { skin: 1, torso: 3, limb: 2, accent: 9, prop: 9 },
    rusher:  { skin: 1, torso: 7, limb: 6, accent: 5, prop: 8 },   // crimson body, gold mohawk
    lobber:  { skin: 1, torso: 11, limb: 10, accent: 9, prop: 2 }, // violet body, cyan orb glow
    blocker: { skin: 1, torso: 5, limb: 4, accent: 1, prop: 9 },  // magenta body, gold plate
    shield:  { skin: 1, torso: 6, limb: 7, accent: 3, prop: 8 },  // crimson body, gold shield trim
    bossP1:  { skin: 1, torso: 10, limb: 11, accent: 9, prop: 9 },
    bossP2:  { skin: 1, torso: 6, limb: 7, accent: 9, prop: 6 }   // phase-2: prop swaps to crimson (angrier spikes)
  };
  var CELL = { w: 48, h: 58 }, BOSS_CELL = { w: 96, h: 116 };
  var ATLAS = {
    player: makeAtlas({ cell: CELL, palette: GENESIS, clips: clipsFor("player", COLORS.player) }),
    rusher: makeAtlas({ cell: CELL, palette: GENESIS, clips: clipsFor("rusher", COLORS.rusher) }),
    lobber: makeAtlas({ cell: CELL, palette: GENESIS, clips: clipsFor("lobber", COLORS.lobber) }),
    blocker: makeAtlas({ cell: CELL, palette: GENESIS, clips: clipsFor("blocker", COLORS.blocker) }),
    shield: makeAtlas({ cell: CELL, palette: GENESIS, clips: clipsFor("shield", COLORS.shield) })
  };
  function bossClips(c) {
    var base = clipsFor("boss", c), out = {};
    Object.keys(base).forEach(function (name) { out[name] = base[name].map(function (f) { return scaleOps(f, 2); }); });
    out.slam = [scaleOps(buildOps("boss", c, { crouch: 2, lean: -2 }), 2), scaleOps(buildOps("boss", c, { armFwd: 1.5, lean: 4 }), 2)];
    return out;
  }
  var BOSS_ATLAS = { p1: makeAtlas({ cell: BOSS_CELL, palette: GENESIS, clips: bossClips(COLORS.bossP1) }),
    p2: makeAtlas({ cell: BOSS_CELL, palette: GENESIS, clips: bossClips(COLORS.bossP2) }) };

  // Draw size (the #1 QA fix): mooks/player were 34x44 on a 480px canvas — bumped to 62x78
  // (well within the 55-65px target band), boss to 124x156. Pure presentation: hitboxes for
  // reach/telegraph/hazard checks all live in world-space distances (LIGHT_REACH_X etc.,
  // RUSH_TRIGGER_X etc.) and are untouched by this — only how big we DRAW the actor changed.
  var BASE_DRAW_W = 62, BASE_DRAW_H = 78, BOSS_DRAW_W = 124, BOSS_DRAW_H = 156;
  function laneScale(y) { return 0.72 + clamp(y, 0, 1) * 0.4; }
  function footY(y) { return STREET_TOP + clamp(y, 0, 1) * (STREET_BOTTOM - STREET_TOP); }

  /* ---- 4-layer deep parallax alley (the Genesis-signature depth cue) --------------------
   * far skyline -> mid tenement facades -> foreground fire-escape/hazard silhouettes ->
   * street floor. Independently-scrolling bands via OCTAGO_RETRO.parallax.create; each
   * layer's draw() only paints within its own fixed vertical band.
   */
  function windowRow(ctx, x0, y0, cols, w, h, gap, colorOn, colorOff, litFrac) {
    for (var i = 0; i < cols; i++) {
      ctx.fillStyle = (Math.random() < litFrac) ? colorOn : colorOff;
      ctx.fillRect(x0 + i * (w + gap), y0, w, h);
    }
  }
  /* Parallax fix (audit item #3): every band was a near-black flat fill or a <=0.35-alpha
   * stroke — essentially invisible against the lane. Rebuilt with the bold GENESIS ramp +
   * paletteShade bands so each layer reads as a real saturated Genesis-arcade skyline. */
  var parallax = makeParallax([
    { speed: 0.10, tileWidth: 170, draw: function (ctx, x) {
      // far skyline — saturated silhouette blocks + a warm horizon glow band + brighter/denser windows.
      ctx.fillStyle = "rgba(255,204,51,0.22)"; ctx.fillRect(x, 196, 170, 10);
      ctx.fillStyle = paletteShade(HOUSE.violet, -0.05); ctx.fillRect(x + 8, 132, 62, 120);
      ctx.fillStyle = paletteShade(HOUSE.magenta, -0.1); ctx.fillRect(x + 82, 96, 74, 156);
      windowRow(ctx, x + 16, 148, 4, 10, 12, 8, HOUSE.gold, paletteShade(HOUSE.violet, -0.3), 0.55);
      windowRow(ctx, x + 90, 112, 6, 10, 12, 6, HOUSE.cyan, paletteShade(HOUSE.magenta, -0.3), 0.45);
    } },
    { speed: 0.28, tileWidth: 130, draw: function (ctx, x) {
      // mid tenement facades — bold saturated base (was flat #1a0e3d) + a rooftop neon-sign
      // silhouette + brighter/denser window lights.
      ctx.fillStyle = paletteShade(GENESIS[10], -0.15); ctx.fillRect(x, 186, 118, 114);
      ctx.fillStyle = paletteShade(GENESIS[4], -0.1); ctx.fillRect(x + 4, 176, 20, 12);
      windowRow(ctx, x + 8, 202, 5, 12, 14, 6, HOUSE.gold, paletteShade(GENESIS[10], -0.35), 0.5);
      windowRow(ctx, x + 8, 232, 5, 12, 14, 6, HOUSE.cyan, paletteShade(GENESIS[10], -0.35), 0.32);
      ctx.fillStyle = HOUSE.magenta; ctx.globalAlpha = 0.85; ctx.fillRect(x + 92, 192, 6, 44); ctx.globalAlpha = 1;
    } },
    { speed: 0.50, tileWidth: 95, draw: function (ctx, x) {
      // foreground fire-escape — now a FILLED silhouette with a lit rail edge (was a thin
      // 0.35-alpha stroke, effectively invisible against the lane).
      ctx.fillStyle = paletteShade(HOUSE.dim, -0.2); ctx.globalAlpha = 0.9;
      ctx.fillRect(x + 8, 240, 4, 56); ctx.fillRect(x + 32, 250, 4, 46); ctx.fillRect(x + 8, 240, 28, 4); ctx.fillRect(x + 8, 268, 28, 4);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = HOUSE.magenta; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + 8, 240); ctx.lineTo(x + 8, 296); ctx.lineTo(x + 34, 296); ctx.lineTo(x + 34, 250); ctx.stroke();
      if (Math.random() < 0.02) { ctx.fillStyle = HOUSE.cyan; ctx.globalAlpha = 0.75; ctx.fillRect(x + 50, 244, 22, 8); ctx.globalAlpha = 1; }
    } },
    { speed: 1.0, tileWidth: 60, draw: function (ctx, x) {
      // street floor — brighter saturated slab (was near-black #0c0524) + a lit seam + a gold light spill.
      ctx.fillStyle = paletteShade(HOUSE.bg1, -0.05); ctx.fillRect(x, STREET_BOTTOM, 60, H - STREET_BOTTOM);
      ctx.strokeStyle = "rgba(49,224,255,0.4)"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + 30, STREET_BOTTOM); ctx.lineTo(x + 30, H); ctx.stroke();
      ctx.fillStyle = "rgba(255,204,51,0.10)"; ctx.fillRect(x, STREET_BOTTOM, 60, 6);
    } }
  ]);

  /* ---- flags.json -> monetization slots -------------------------------------------------- */
  fetch("./flags.json").then(function (r) { return r.json(); }).then(function (f) {
    var slots = (f && f.slots) || {};
    VARIANT = (f && f.experiment && f.experiment.variant) || "A";
    Object.keys(slots).forEach(function (k) {
      var on = slots[k] && slots[k].on;
      var el = document.querySelector('[data-slot="' + k + '"]');
      if (el && on) {
        el.classList.add("on");
        if (k === "cabinet_banner") emit("ad_impression", 1, "count", { network: (slots[k].network || "house") });
        if (k === "insert_coin_jar") {
          el.href = "https://ko-fi.com/octagonal";
          el.addEventListener("click", function () { emit("coin_insert", 1, "count"); emit("checkout_step", 1, "count", { step: "jar_click" }); });
        }
      }
    });
  }).catch(function () {/* flags optional */ });

  /* ---- arcade control deck (engine/arcade-controls.js) ----------------------------------- */
  var deck = null;
  (function mountDeck() {
    try {
      var mountEl = document.getElementById("controls");
      if (mountEl && window.ArcadeControls) {
        deck = window.ArcadeControls.mount({
          mount: mountEl, theme: "synthwave",
          layout: [
            { id: "move", type: "dpad", side: "left", label: "MOVE",
              keys: { up: ["ArrowUp", "KeyW"], down: ["ArrowDown", "KeyS"], left: ["ArrowLeft", "KeyA"], right: ["ArrowRight", "KeyD"] } },
            { id: "light", type: "button", side: "right", label: "LIGHT", sub: "strike",
              ariaLabel: "Light strike — fast jab", keys: ["KeyJ", "Space"] },
            { id: "heavy", type: "button", side: "right", label: "HEAVY", sub: "strike",
              ariaLabel: "Heavy strike — slower, breaks a blocker's guard", keys: ["KeyK", "ShiftLeft", "ShiftRight"] },
            { id: "grab", type: "button", side: "center", label: "GRAB", sub: "throw",
              ariaLabel: "Grab an adjacent enemy — press again with a direction to throw", keys: ["KeyL", "KeyG"] },
            { id: "flow", type: "button", side: "center", label: "FLOW", sub: "burst",
              ariaLabel: "Flow burst — free screen-clear once the meter is full", keys: ["KeyU", "KeyF"] }
          ]
        });
      }
    } catch (e) { deck = null; }
  })();

  /* ---- keyboard fallback ------------------------------------------------------------------ */
  var kb = { up: false, down: false, left: false, right: false };
  var kbEdge = { light: false, heavy: false, grab: false, flow: false };
  var KEY_UP = { ArrowUp: 1, KeyW: 1 }, KEY_DOWN = { ArrowDown: 1, KeyS: 1 }, KEY_LEFT = { ArrowLeft: 1, KeyA: 1 }, KEY_RIGHT = { ArrowRight: 1, KeyD: 1 };
  var KEY_LIGHT = { KeyJ: 1, Space: 1 }, KEY_HEAVY = { KeyK: 1, ShiftLeft: 1, ShiftRight: 1 }, KEY_GRAB = { KeyL: 1, KeyG: 1 }, KEY_FLOW = { KeyU: 1, KeyF: 1 };
  addEventListener("keydown", function (e) {
    if (KEY_UP[e.code]) { kb.up = true; e.preventDefault(); } else if (KEY_DOWN[e.code]) { kb.down = true; e.preventDefault(); }
    else if (KEY_LEFT[e.code]) { kb.left = true; e.preventDefault(); } else if (KEY_RIGHT[e.code]) { kb.right = true; e.preventDefault(); }
    else if (!e.repeat && KEY_LIGHT[e.code]) { kbEdge.light = true; e.preventDefault(); }
    else if (!e.repeat && KEY_HEAVY[e.code]) { kbEdge.heavy = true; e.preventDefault(); }
    else if (!e.repeat && KEY_GRAB[e.code]) { kbEdge.grab = true; e.preventDefault(); }
    else if (!e.repeat && KEY_FLOW[e.code]) { kbEdge.flow = true; e.preventDefault(); }
    else if (e.code === "KeyP") togglePause();
  });
  addEventListener("keyup", function (e) {
    if (KEY_UP[e.code]) kb.up = false; else if (KEY_DOWN[e.code]) kb.down = false;
    else if (KEY_LEFT[e.code]) kb.left = false; else if (KEY_RIGHT[e.code]) kb.right = false;
  });

  /* ---- state ------------------------------------------------------------------------------ */
  var S = null;
  var particles = [], shake = 0, enemies = [], projectiles = [], hazards = [];
  var floatingTexts = [], shockwaves = [];
  var _hazardId = 0, _enemyId = 0;

  function spawnDust(x, y, n, col) { if (reduce) return; for (var i = 0; i < n; i++) particles.push({ x: x, y: y, vx: (Math.random() - 0.5) * 90, vy: -Math.random() * 60 - 10, t: 1, s: 2 + Math.random() * 3, col: col || "#8f86c9" }); }
  function spawnBurst(x, y, n, col) { if (reduce) { shake = Math.max(shake, 0.35); return; } for (var i = 0; i < n; i++) { var a = Math.random() * Math.PI * 2, sp = 50 + Math.random() * 220; particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, t: 1, s: 2 + Math.random() * 4, col: col }); } }
  function updateParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i]; p.t -= dt * 1.8;
      if (p.t <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 300 * dt;
    }
    if (shake > 0) shake = Math.max(0, shake - dt * 2.4);
  }

  /* ---- floating damage numbers / hit callouts (fix #3) ----------------------------------
   * QA: "combat feedback beyond particles/hit-flash is thin — currently only in the
   * screen-reader announce() channel." These are sighted-player-facing text on the canvas;
   * the announce()/a11y-status channel is untouched (still fires in parallel, unchanged).
   * Respect prefers-reduced-motion by killing the float-up velocity (still shown, just
   * static+fade) rather than suppressing the feedback entirely — reduced-motion players
   * still deserve on-hit feedback beyond the screen-reader channel.
   */
  function spawnDamageText(x, y, text, col, big) {
    floatingTexts.push({ x: x, y: y, t: 1, vy: reduce ? 0 : -46, text: text, col: col || "#f5e6ff", size: big ? 20 : 14 });
  }
  function updateFloatingTexts(dt) {
    for (var i = floatingTexts.length - 1; i >= 0; i--) {
      var t = floatingTexts[i]; t.t -= dt * 1.1;
      if (t.t <= 0) { floatingTexts.splice(i, 1); continue; }
      t.y += t.vy * dt; t.vy += 40 * dt;
    }
  }
  function drawFloatingTexts() {
    if (!floatingTexts.length) return;
    ctx.save(); ctx.textAlign = "center"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(5,2,20,0.85)";
    for (var i = 0; i < floatingTexts.length; i++) {
      var t = floatingTexts[i];
      ctx.globalAlpha = clamp(t.t, 0, 1); ctx.font = "700 " + t.size + "px ui-monospace, Menlo, monospace";
      ctx.fillStyle = t.col;
      ctx.strokeText(t.text, t.x, t.y); ctx.fillText(t.text, t.x, t.y);
    }
    ctx.restore();
  }

  /* ---- FLOW-burst shockwave ring (fix #4) — a dedicated big moment beyond the soft radial
   * tint: an expanding stroked ring layered on top of the existing hit-stop + comboFlash
   * (neither of which is modified — this is purely an additional visual). Suppressed under
   * prefers-reduced-motion (same convention as spawnBurst above).
   */
  function spawnShockwave(x, y, col) {
    if (reduce) return; shockwaves.push({ x: x, y: y, t: 0, dur: 0.5, col: col || HOUSE.gold });
  }
  function updateShockwaves(dt) {
    for (var i = shockwaves.length - 1; i >= 0; i--) { var sw = shockwaves[i]; sw.t += dt; if (sw.t >= sw.dur) shockwaves.splice(i, 1); }
  }
  function drawShockwaves() {
    for (var i = 0; i < shockwaves.length; i++) {
      var sw = shockwaves[i], p = clamp(sw.t / sw.dur, 0, 1), r = 10 + p * 150;
      ctx.save(); ctx.globalAlpha = (1 - p) * 0.85; ctx.strokeStyle = sw.col; ctx.lineWidth = 7 * (1 - p * 0.7);
      ctx.beginPath(); ctx.arc(sw.x, sw.y, r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
  }

  function newRun() {
    enemies = []; projectiles = []; hazards = []; particles = []; floatingTexts = []; shockwaves = []; shake = 0;
    parallax.reset();
  }

  function startGame() {
    S = {
      mode: "play", score: 0, best: best, lives: LIVES_START, stage: 1, waveIndex: 1,
      hp: HP_MAX, hpMax: HP_MAX, dist: 0, locked: false, waveActive: false, bossActive: false,
      nextWaveX: WAVE_GAP * 0.65,
      px: 150, py: 0.5, facing: 1, moveMulActive: false,
      attack: { type: null, phase: null, t: 0, resolved: false }, hitstunT: 0,
      grab: { holding: null }, flow: 0, flowReady: false,
      invulnT: 0, hitFlash: 0, comboFlash: 0, lastSig: "", startTs: Date.now(), last: performance.now(),
      hitStopT: 0, warnT: 0, bossFlashT: 0
    };
    newRun();
    playerAnim = makeAnimator(ATLAS.player, { clip: "idle", fps: 7 });
    els.overlay.classList.add("hide");
    hud();
    emit("play_start", 1, "count", {});
    emit("level", 1, "count", {});
    announce("Run started. Three lives.");
    requestAnimationFrame(loop);
  }

  function addScore(n) { S.score += Math.round(n); if (els.score) els.score.textContent = S.score; }
  function flowTierMult() { return clamp(1 + Math.floor(S.flow / 20), 1, 6); }
  function gainFlow(n) {
    S.flow = clamp(S.flow + n, 0, FLOW_MAX);
    if (S.flow >= FLOW_MAX && !S.flowReady) { S.flowReady = true; Sound.play("flowReady"); haptic([12, 20, 12]); announce("Flow ready — burst is free."); }
  }
  function resetFlow() { S.flow = 0; S.flowReady = false; }

  function loseLife() {
    S.lives--;
    if (S.lives <= 0) { endGame(false); return; }
    S.hp = S.hpMax; S.invulnT = LIFE_INVULN_T; resetFlow();
    Sound.play("life"); announce(S.lives + " lives left.");
    hud();
  }

  function endGame(won) {
    S.mode = "over";
    Sound.play("over");
    var dur = Date.now() - S.startTs;
    emit("score", S.score, "count");
    emit("play_end", dur, "ms", { score: S.score, stage: S.stage, won: 0 });
    xp(S.score);
    if (S.score > best) { best = S.score; try { localStorage.setItem("oct.riot-flow.best", best); } catch (e) {} if (els.best) els.best.textContent = best; }
    var newBest = S.score >= best;
    els.title.textContent = "GAME OVER";
    els.tag.innerHTML = "score <b style='color:#20e6ff'>" + S.score + "</b> · reached stage <b>" + S.stage + "</b><br>" +
      (newBest ? "★ NEW BEST ★" : "best " + best) + " — press LIGHT to run again";
    els.start.textContent = "▶ INSERT COIN";
    els.shareWrap.style.display = "";
    announce("Game over. Final score " + S.score + ".");
    els.overlay.classList.remove("hide");
  }

  /* ---- wave / stage generation ------------------------------------------------------------ */
  function scaleForStage(base, stage) { return base * Math.pow(1.08, stage - 1); }
  function composeWave(stage, waveIndex) {
    if (stage === 1 && waveIndex === 1) return ["rusher", "rusher"];
    var n = Math.min(5, 2 + Math.floor((stage - 1) / 2) + (waveIndex >= 2 ? 1 : 0));
    var pool = ["rusher", "rusher", "lobber"];
    if (stage >= 2 || waveIndex >= 2) pool.push("blocker");
    if (stage >= 3 || waveIndex >= 3) pool.push("shield");
    var out = [];
    for (var i = 0; i < n; i++) out.push(pool[Math.floor(Math.random() * pool.length)]);
    return out;
  }
  function spawnEnemy(type, worldX, laneY, wave) {
    var hp = Math.round(scaleForStage(BASE_HP[type], S.stage));
    enemies.push({
      id: ++_enemyId, type: type, worldX: worldX, laneY: laneY, hp: hp, maxHp: hp, facing: -1,
      state: "walk", stateT: 0, throwCd: LOB_COOLDOWN * (0.6 + Math.random() * 0.6), wave: wave,
      dead: false, deathT: 0, vx: 0, vy: 0, anim: makeAnimator(ATLAS[type], { clip: "walk", fps: 6 })
    });
  }
  function spawnWave() {
    var comp = composeWave(S.stage, S.waveIndex);
    var baseX = S.dist + W * 0.62;
    comp.forEach(function (type, i) {
      spawnEnemy(type, baseX + (i % 3) * 60 + Math.random() * 40, 0.15 + Math.random() * 0.7, S.waveIndex);
    });
    var hazKinds = ["spike", "wire", "ledge"];
    var hx = S.dist + W * 0.42 + Math.random() * 70;
    hazards.push({ id: ++_hazardId, x0: hx, x1: hx + HAZARD_WIDTH, kind: hazKinds[Math.floor(Math.random() * hazKinds.length)] });
    S.waveActive = true; S.locked = true;
    announce("Wave " + S.waveIndex + " — " + comp.length + " enemies.");
  }
  function spawnBoss() {
    var hp = Math.round(scaleForStage(BOSS_BASE_HP, S.stage));
    enemies.push({
      id: ++_enemyId, type: "boss", boss: true, phase: 1, worldX: S.dist + W * 0.68, laneY: 0.5,
      hp: hp, maxHp: hp, facing: -1, state: "walk", stateT: 0, actionT: 1.2, dead: false, deathT: 0,
      anim: makeAnimator(BOSS_ATLAS.p1, { clip: "walk", fps: 6 })
    });
    S.bossActive = true; S.locked = true;
    announce("Boss incoming.");
    Sound.play("bossWarn");
  }
  function stageClear() {
    addScore(200 * S.stage);
    emit("quest_progress", 1, "count", { step: "boss_defeat", stage: S.stage });
    emit("level", S.stage + 1, "count", {});
    Sound.play("stageClear");
    haptic([14, 30, 14, 30, 20]);
    announce("Stage " + S.stage + " clear.");
    S.stage++; S.waveIndex = 1; S.bossActive = false; S.locked = false;
    S.nextWaveX = S.dist + WAVE_GAP * 0.7;
    hud();
  }

  /* ---- player actions --------------------------------------------------------------------- */
  var playerAnim = null;
  function canAct() { return S.mode === "play" && S.attack.type === null && !S.grab.holding && S.hitstunT <= 0; }
  function playerWorldX() { return S.dist + S.px; }
  function startAttack(type) {
    S.attack = { type: type, phase: "windup", t: 0, resolved: false };
    if (playerAnim) playerAnim.setClip(type === "light" ? "attackLight" : "attackHeavy", { resetFrame: true });
  }
  function tryLight() { if (canAct()) startAttack("light"); }
  function tryHeavy() { if (canAct()) startAttack("heavy"); }

  function findGrabTarget() {
    var best = null, bestD = Infinity;
    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i]; if (e.dead || e.state === "grabbed" || e.state === "thrown" || e.boss) continue;
      var dx = e.worldX - playerWorldX(), dy = e.laneY - S.py;
      if (S.facing === 1 && dx < -8) continue; if (S.facing === -1 && dx > 8) continue;
      if (Math.abs(dx) > GRAB_REACH_X || Math.abs(dy) > GRAB_REACH_LANE) continue;
      var d = Math.abs(dx) + Math.abs(dy) * 100;
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }
  function tryGrab() {
    if (S.mode !== "play") return;
    if (S.grab.holding) { throwHeld(); return; }
    if (!canAct()) return;
    var e = findGrabTarget();
    if (e) {
      e.state = "grabbed"; e.grabbedBy = true; S.grab.holding = e;
      gainFlow(FLOW_GAIN.grab); addScore(6 * flowTierMult());
      Sound.play("grabGet"); haptic(10);
      if (playerAnim) playerAnim.setClip("grab", { resetFrame: true });
    } else { Sound.play("grabWhiff"); }
  }
  function throwHeld() {
    var e = S.grab.holding; if (!e) return;
    var dx = (kb.right ? 1 : 0) - (kb.left ? 1 : 0);
    var dy = (kb.down ? 1 : 0) - (kb.up ? 1 : 0);
    if (deck) { var st = deck.state(); if (st.move) { if (Math.abs(st.move.x) > 0.2) dx = st.move.x > 0 ? 1 : -1; if (Math.abs(st.move.y) > 0.2) dy = st.move.y > 0 ? 1 : -1; } }
    if (dx === 0 && dy === 0) dx = S.facing;
    e.state = "thrown"; e.thrownT = 0; e.thrownVX = dx * THROW_SPEED_X || S.facing * THROW_SPEED_X; e.thrownVY = dy * THROW_LANE_RATE;
    e.hitSet = {};
    S.grab.holding = null;
    Sound.play("throwGo"); haptic(14);
    if (playerAnim) playerAnim.setClip("idle", { resetFrame: true });
  }
  function canFlow() { return S.mode === "play" && S.flow >= FLOW_MAX && !S.grab.holding; }
  function tryFlow() {
    if (!canFlow()) return;
    var hit = 0;
    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i]; if (e.dead || e.state === "thrown") continue;
      var dx = e.worldX - S.dist;
      if (dx > -60 && dx < W + 60) {
        applyDamageToEnemy(e, FLOWBURST_DMG, { ignoreGuard: true, source: "burst" });
        hit++;
      }
    }
    resetFlow();
    addScore(15 * hit);
    S.hitStopT = Math.max(S.hitStopT, 0.12);
    S.comboFlash = 1; shake = Math.max(shake, 0.5);
    spawnBurst(S.px, footY(S.py) - 30, 30, HOUSE.gold);
    spawnShockwave(S.px, footY(S.py) - 30, HOUSE.gold);              // fix #4: dedicated big moment
    if (hit > 0) spawnDamageText(S.px, footY(S.py) - 70, "FLOW BURST", HOUSE.gold, true);
    Sound.play("flowBurst"); haptic([20, 30, 20, 30, 40]);
    announce("Flow burst! " + hit + " enemies hit.");
    emit("quest_progress", 1, "count", { step: "flow_burst" });
  }

  /* ---- combat resolution ------------------------------------------------------------------- */
  function applyDamageToEnemy(e, dmg, opts) {
    opts = opts || {};
    if (e.dead) return false;
    var blocked = false;
    if (!opts.ignoreGuard && (e.type === "shield" || (e.type === "blocker" && opts.attackType === "light")) && e.state !== "grabbed" && e.state !== "thrown" && e.state !== "staggered") {
      if (e.type === "shield" || (e.type === "blocker" && opts.attackType !== "heavy")) { blocked = true; }
    }
    if (blocked) {
      Sound.play("blocked");
      e.worldX += (S.facing === 1 ? 6 : -6);
      spawnDust(e.worldX - S.dist, footY(e.laneY) - 20, 4, HOUSE.dim);
      spawnDamageText(e.worldX - S.dist, footY(e.laneY) - 44, "BLOCKED", HOUSE.dim);   // fix #3
      return false;
    }
    e.hp -= dmg;
    var guardBreak = e.type === "blocker" && opts.attackType === "heavy";
    if (e.hp <= 0) {
      e.hp = 0; e.dead = true; e.state = "dead"; e.deathT = DEATH_FADE_T;
      var bonus = e.boss ? 500 : (opts.hazard ? 50 : 20);
      addScore(bonus * flowTierMult());
      if (e.boss) { Sound.play("bossDown"); S.hitStopT = Math.max(S.hitStopT, 0.1); }
      spawnBurst(e.worldX - S.dist, footY(e.laneY) - 20, 16, opts.hazard ? HOUSE.gold : HOUSE.crimson);
      spawnDamageText(e.worldX - S.dist, footY(e.laneY) - 44, e.boss ? "BOSS DOWN!" : "-" + dmg, HOUSE.gold, !!e.boss); // fix #3
    } else {
      e.state = "staggered"; e.stateT = guardBreak ? GUARDBREAK_STAGGER_T : STAGGER_T;
      spawnDust(e.worldX - S.dist, footY(e.laneY) - 20, 6, HOUSE.magenta);
      spawnDamageText(e.worldX - S.dist, footY(e.laneY) - 44, "-" + dmg, guardBreak ? HOUSE.gold : "#f5e6ff"); // fix #3
      if (e.anim) e.anim.setClip("hitreact", { resetFrame: true });
    }
    return true;
  }
  function resolveAttackHits(type) {
    var reachX = type === "light" ? LIGHT_REACH_X : HEAVY_REACH_X;
    var reachLane = type === "light" ? LIGHT_REACH_LANE : HEAVY_REACH_LANE;
    var dmg = type === "light" ? DMG_LIGHT : DMG_HEAVY;
    var px = playerWorldX(); var hitAny = false;
    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i]; if (e.dead || e.state === "grabbed" || e.state === "thrown") continue;
      var dx = e.worldX - px, dy = e.laneY - S.py;
      if (S.facing === 1 && dx < -8) continue; if (S.facing === -1 && dx > 8) continue;
      if (Math.abs(dx) > reachX || Math.abs(dy) > reachLane) continue;
      var landed = applyDamageToEnemy(e, dmg, { attackType: type });
      if (landed) {
        hitAny = true;
        gainFlow(type === "light" ? FLOW_GAIN.light : FLOW_GAIN.heavy);
        addScore((type === "light" ? 8 : 16) * flowTierMult());
        Sound.play(type === "light" ? "lightHit" : "heavyHit");
        if (type === "heavy") S.hitStopT = Math.max(S.hitStopT, 0.05);
      }
    }
    if (hitAny) haptic(type === "light" ? 8 : 16);
  }

  function playerHit(dmg) {
    if (S.invulnT > 0 || S.mode !== "play") return;
    S.hp -= dmg; resetFlow();
    S.invulnT = HIT_INVULN_T; S.hitstunT = HITSTUN_T; S.hitFlash = 1; shake = Math.max(shake, 0.4);
    if (S.grab.holding) { S.grab.holding.state = "walk"; S.grab.holding = null; }
    spawnBurst(S.px, footY(S.py) - 24, 12, HOUSE.crimson);
    spawnDamageText(S.px, footY(S.py) - 50, "-" + dmg, HOUSE.crimson);  // fix #3 (both directions of combat now readable)
    Sound.play("hitPlayer"); haptic([16, 24]);
    if (playerAnim) playerAnim.setClip("hitreact", { resetFrame: true });
    if (S.hp <= 0) { S.hp = 0; loseLife(); }
    hud();
  }

  /* ---- enemy AI ---------------------------------------------------------------------------- */
  function moveEnemyToward(e, dt, speed, avoidX) {
    var dx = playerWorldX() - e.worldX, dy = S.py - e.laneY;
    var adx = Math.abs(dx), ady = Math.abs(dy);
    var faceDx = dx;
    // avoidX: once closer than this, invert horizontal travel to back off a little instead
    // of piling into melee range every frame (keeps ranged/boss spacing readable).
    if (avoidX && adx < avoidX) dx = dx > 0 ? -(avoidX - adx) : (avoidX - adx);
    var mvx = adx > 2 ? Math.sign(dx) * speed * dt : 0;
    var mvy = ady > 0.03 ? Math.sign(dy) * speed * 0.011 * dt : 0;
    e.worldX += mvx; e.laneY = clamp(e.laneY + mvy, 0, 1);
    e.facing = faceDx >= 0 ? -1 : 1; // always faces the real player direction
  }
  function resolveEnemyAttack(e) {
    var px = playerWorldX(), dx = px - e.worldX, dy = S.py - e.laneY;
    var rangeX = e.boss ? (e.slamPending ? BOSS_SLAM_RANGE_X : BOSS_LUNGE_RANGE_X) : RUSH_TRIGGER_X * 1.4;
    var rangeLane = e.boss ? (e.slamPending ? 1.0 : BOSS_LUNGE_RANGE_LANE) : RUSH_TRIGGER_LANE * 1.4;
    if (Math.abs(dx) <= rangeX && Math.abs(dy) <= rangeLane) {
      var dmg = e.boss ? (e.slamPending ? BOSS_SLAM_DMG : BOSS_LUNGE_DMG) : Math.round(scaleForStage(BASE_DMG[e.type], S.stage));
      if (e.boss && e.slamPending) { Sound.play("bossSlam"); S.hitStopT = Math.max(S.hitStopT, 0.1); }
      playerHit(dmg);
    }
    e.slamPending = false;
  }
  function updateEnemy(e, dt) {
    if (e.dead) return;
    if (e.state === "grabbed") { e.worldX = playerWorldX() + S.facing * 18; e.laneY = S.py; return; }
    if (e.state === "thrown") { updateThrown(e, dt); return; }
    if (e.state === "staggered") { e.stateT -= dt; if (e.stateT <= 0) { e.state = "walk"; if (e.anim) e.anim.setClip("walk"); } return; }
    if (e.state === "telegraph") {
      e.stateT -= dt;
      if (e.stateT <= 0) { resolveEnemyAttack(e); e.state = "attackRecover"; e.stateT = ATTACK_RECOVER_T; if (e.anim) e.anim.setClip(e.boss ? "attackHeavy" : "attackLight"); }
      return;
    }
    if (e.state === "attackRecover") { e.stateT -= dt; if (e.stateT <= 0) { e.state = "walk"; if (e.anim) e.anim.setClip("walk"); } return; }

    var dx = playerWorldX() - e.worldX, dy = S.py - e.laneY;
    if (e.boss) { updateBoss(e, dt, dx, dy); return; }
    switch (e.type) {
      case "rusher":
        moveEnemyToward(e, dt, RUSHER_SPEED);
        if (Math.abs(dx) < RUSH_TRIGGER_X && Math.abs(dy) < RUSH_TRIGGER_LANE) { e.state = "telegraph"; e.stateT = RUSH_TELEGRAPH_T; if (e.anim) e.anim.setClip("telegraph"); Sound.play("enemyTele"); }
        break;
      case "lobber":
        if (Math.abs(dx) > LOBBER_RANGE + 40) moveEnemyToward(e, dt, LOBBER_SPEED);
        else if (Math.abs(dx) < LOBBER_RANGE - 40) moveEnemyToward(e, dt, -LOBBER_SPEED);
        else e.laneY = clamp(e.laneY + Math.sign(dy) * 0.15 * dt, 0, 1);
        e.throwCd -= dt;
        if (e.throwCd <= 0 && Math.abs(dx) < LOBBER_FIRE_RANGE) {
          e.state = "telegraph"; e.stateT = LOB_TELEGRAPH_T; e.throwCd = LOB_COOLDOWN + Math.random() * 0.6; e.pendingLob = true;
          if (e.anim) e.anim.setClip("telegraph"); Sound.play("enemyTele");
        }
        break;
      case "blocker":
        moveEnemyToward(e, dt, BLOCKER_SPEED);
        if (Math.abs(dx) < RUSH_TRIGGER_X * 0.85 && Math.abs(dy) < RUSH_TRIGGER_LANE) { e.state = "telegraph"; e.stateT = BLOCK_TELEGRAPH_T; if (e.anim) e.anim.setClip("telegraph"); Sound.play("enemyTele"); }
        break;
      case "shield":
        moveEnemyToward(e, dt, SHIELD_SPEED);
        if (Math.abs(dx) < RUSH_TRIGGER_X * 0.75 && Math.abs(dy) < RUSH_TRIGGER_LANE) { e.state = "telegraph"; e.stateT = SHIELD_TELEGRAPH_T; if (e.anim) e.anim.setClip("telegraph"); Sound.play("enemyTele"); }
        break;
    }
    if (e.anim && (e.state === "walk")) e.anim.update(dt);
  }
  function fireLob(e) {
    var dx = playerWorldX() - e.worldX, dy = S.py - e.laneY;
    var dist = Math.hypot(dx, dy * 400) || 1;
    projectiles.push({ worldX: e.worldX, laneY: e.laneY, vx: (dx / dist) * PROJ_SPEED, vy: (dy / dist) * PROJ_SPEED / 400, dmg: Math.round(scaleForStage(BASE_DMG.lobber, S.stage)) });
  }
  function updateBoss(e, dt, dx, dy) {
    e.actionT -= dt;
    if (e.actionT <= 0) {
      var slam = e.phase === 2 && Math.random() < 0.55;
      if (slam) { e.state = "telegraph"; e.stateT = BOSS_SLAM_TELEGRAPH; e.slamPending = true; if (e.anim) e.anim.setClip("slam"); Sound.play("bossWarn"); S.warnT = BOSS_SLAM_TELEGRAPH; }
      else { e.state = "telegraph"; e.stateT = BOSS_LUNGE_TELEGRAPH; e.slamPending = false; if (e.anim) e.anim.setClip("telegraph"); Sound.play("enemyTele"); }
      e.actionT = e.phase === 2 ? (1.0 + Math.random() * 0.4) : (1.6 + Math.random() * 0.5);
    } else {
      moveEnemyToward(e, dt, RUSHER_SPEED * 0.62, 90);
      if (e.anim) e.anim.update(dt);
    }
    if (e.hp <= e.maxHp / 2 && e.phase === 1) {
      e.phase = 2; e.anim = makeAnimator(BOSS_ATLAS.p2, { clip: e.anim ? e.anim.clip() : "walk", fps: 7 });
      // fix #6: phase-2 escalation cue beyond the palette swap — entrance flash + bigger shake
      // + a distinct FM sting (bossPhase2, not the recycled bossWarn/telegraph tone).
      spawnBurst(e.worldX - S.dist, footY(e.laneY) - 40, 24, HOUSE.crimson);
      spawnShockwave(e.worldX - S.dist, footY(e.laneY) - 40, HOUSE.crimson);
      spawnDamageText(e.worldX - S.dist, footY(e.laneY) - 80, "ENRAGED!", HOUSE.crimson, true);
      S.bossFlashT = 1; shake = Math.max(shake, 0.8);
      Sound.play("bossPhase2"); haptic([20, 30, 20, 40]);
      announce("The boss is enraged.");
    }
  }
  function updateThrown(e, dt) {
    e.thrownT += dt;
    e.worldX += e.thrownVX * dt; e.laneY = clamp(e.laneY + e.thrownVY * dt, 0, 1);
    for (var i = 0; i < hazards.length; i++) {
      var hz = hazards[i];
      if (e.worldX >= hz.x0 && e.worldX <= hz.x1) {
        e.hp = 0; e.dead = true; e.state = "dead"; e.deathT = DEATH_FADE_T;
        addScore(50 * flowTierMult()); gainFlow(FLOW_GAIN.hazard);
        spawnBurst(e.worldX - S.dist, footY(e.laneY) - 20, 22, HOUSE.gold);
        spawnDamageText(e.worldX - S.dist, footY(e.laneY) - 44, "HAZARD!", HOUSE.gold, true); // fix #3
        Sound.play("hazardKill"); haptic([14, 24, 14]);
        emit("quest_progress", 1, "count", { step: "hazard_kill", kind: hz.kind });
        announce("Hazard takedown!");
        return;
      }
    }
    for (var j = 0; j < enemies.length; j++) {
      var other = enemies[j];
      if (other === e || other.dead || other.state === "thrown" || other.state === "grabbed") continue;
      if (e.hitSet[other.id]) continue;
      if (Math.abs(other.worldX - e.worldX) < THROW_CHAIN_R && Math.abs(other.laneY - e.laneY) < 0.3) {
        e.hitSet[other.id] = true;
        applyDamageToEnemy(other, THROW_CHAIN_DMG, { attackType: "heavy" });
        gainFlow(FLOW_GAIN.throwHit); addScore(10 * flowTierMult());
      }
    }
    if (e.thrownT >= THROW_FLIGHT_T) {
      if (!e.dead) {
        e.hp -= THROW_DAMAGE;
        gainFlow(FLOW_GAIN.throwHit);
        Sound.play("throwLand");
        if (e.hp <= 0) {
          e.hp = 0; e.dead = true; e.state = "dead"; e.deathT = DEATH_FADE_T;
          addScore(20 * flowTierMult());
          spawnBurst(e.worldX - S.dist, footY(e.laneY) - 20, 14, HOUSE.crimson);
          spawnDamageText(e.worldX - S.dist, footY(e.laneY) - 44, "-" + THROW_DAMAGE, HOUSE.crimson); // fix #3
        } else {
          e.state = "staggered"; e.stateT = STAGGER_T;
          spawnDamageText(e.worldX - S.dist, footY(e.laneY) - 44, "-" + THROW_DAMAGE, "#f5e6ff");     // fix #3
          if (e.anim) e.anim.setClip("hitreact", { resetFrame: true });
        }
      }
    }
  }
  function updateProjectiles(dt) {
    for (var i = projectiles.length - 1; i >= 0; i--) {
      var p = projectiles[i];
      p.worldX += p.vx * dt; p.laneY = clamp(p.laneY + p.vy * dt, 0, 1);
      var dx = p.worldX - playerWorldX(), dy = p.laneY - S.py;
      if (Math.abs(dx) < 16 && Math.abs(dy) < 0.14) { playerHit(p.dmg); projectiles.splice(i, 1); continue; }
      if (p.worldX < S.dist - 60 || p.worldX > S.dist + W + 60) projectiles.splice(i, 1);
    }
  }

  /* ---- main physics update ---------------------------------------------------------------- */
  function readInput() {
    var dx = 0, dy = 0, light = false, heavy = false, grab = false, flowBtn = false;
    if (deck) {
      var st = deck.state();
      if (st.move) { dx = st.move.x || 0; dy = st.move.y || 0; }
      if (st.light && st.light.justPressed) light = true;
      if (st.heavy && st.heavy.justPressed) heavy = true;
      if (st.grab && st.grab.justPressed) grab = true;
      if (st.flow && st.flow.justPressed) flowBtn = true;
      deck.frameEnd();
    }
    var kdx = (kb.right ? 1 : 0) - (kb.left ? 1 : 0), kdy = (kb.down ? 1 : 0) - (kb.up ? 1 : 0);
    if (dx === 0) dx = kdx; if (dy === 0) dy = kdy;
    if (kbEdge.light) { light = true; kbEdge.light = false; }
    if (kbEdge.heavy) { heavy = true; kbEdge.heavy = false; }
    if (kbEdge.grab) { grab = true; kbEdge.grab = false; }
    if (kbEdge.flow) { flowBtn = true; kbEdge.flow = false; }
    return { dx: dx, dy: dy, light: light, heavy: heavy, grab: grab, flow: flowBtn };
  }

  function updatePlayerMove(dt, dx, dy) {
    if (Math.abs(dx) > 0.15) S.facing = dx > 0 ? 1 : -1;
    var mul = S.grab.holding ? GRAB_MOVE_MUL : 1;
    if (S.attack.type) mul *= 0.25;
    S.px = clamp(S.px + dx * MOVE_SPEED * mul * dt, PLAYER_MIN, PLAYER_MAX);
    S.py = clamp(S.py + dy * LANE_SPEED * mul * dt, 0, 1);
  }

  function updateAttack(dt) {
    var a = S.attack; if (!a.type) return;
    a.t += dt;
    var windup = a.type === "light" ? LIGHT_WINDUP : HEAVY_WINDUP;
    var active = a.type === "light" ? LIGHT_ACTIVE : HEAVY_ACTIVE;
    var recover = a.type === "light" ? LIGHT_RECOVER : HEAVY_RECOVER;
    if (a.phase === "windup" && a.t >= windup) { a.phase = "active"; a.t = 0; }
    else if (a.phase === "active") {
      if (!a.resolved) { resolveAttackHits(a.type); a.resolved = true; }
      if (a.t >= active) { a.phase = "recover"; a.t = 0; }
    } else if (a.phase === "recover" && a.t >= recover) { S.attack = { type: null, phase: null, t: 0, resolved: false }; if (playerAnim) playerAnim.setClip("idle"); }
  }

  function checkWaveGate() {
    if (!S.locked) {
      if (S.dist >= S.nextWaveX) {
        if (S.waveIndex <= 3) spawnWave(); else spawnBoss();
      }
      return;
    }
    if (S.waveActive) {
      var live = enemies.some(function (e) { return e.wave === S.waveIndex && !e.dead; });
      if (!live) {
        S.waveActive = false; S.locked = false;
        addScore(80 * S.waveIndex);
        emit("quest_progress", 1, "count", { step: "wave_clear", wave: S.waveIndex, stage: S.stage });
        Sound.play("waveClear");
        S.waveIndex++;
        S.nextWaveX = S.dist + WAVE_GAP;
        announce("Wave clear.");
      }
    } else if (S.bossActive) {
      var bossAlive = enemies.some(function (e) { return e.boss && !e.dead; });
      if (!bossAlive) stageClear();
    }
  }

  function physics(dt) {
    var input = readInput();
    updatePlayerMove(dt, input.dx, input.dy);
    if (input.light) tryLight();
    if (input.heavy) tryHeavy();
    if (input.grab) tryGrab();
    if (input.flow) tryFlow();
    updateAttack(dt);

    if (!S.locked) S.dist += (SCROLL_BASE + S.stage * 3) * dt;
    parallax.scroll(S.locked ? 0 : (SCROLL_BASE + S.stage * 3) * dt);

    for (var i = 0; i < enemies.length; i++) updateEnemy(enemies[i], dt);
    updateProjectiles(dt);
    checkWaveGate();

    // enemy fire (lobber telegraph resolves into a projectile at exec time)
    for (var j = 0; j < enemies.length; j++) {
      var e = enemies[j];
      if (e.pendingLob && e.state === "attackRecover" && e.stateT > ATTACK_RECOVER_T - 0.02) { fireLob(e); e.pendingLob = false; }
    }

    // prune dead (after fade) / far-behind enemies
    for (var k = enemies.length - 1; k >= 0; k--) {
      var en = enemies[k];
      if (en.dead) { en.deathT -= dt; if (en.deathT <= 0) enemies.splice(k, 1); }
    }
    hazards = hazards.filter(function (hz) { return hz.x1 > S.dist - 200; });

    if (playerAnim) {
      if (!S.attack.type && !S.grab.holding) {
        var moving = Math.abs(input.dx) > 0.1 || Math.abs(input.dy) > 0.1;
        playerAnim.setClip(moving ? "walk" : "idle");
      }
      playerAnim.update(dt);
    }

    if (S.invulnT > 0) S.invulnT = Math.max(0, S.invulnT - dt);
    if (S.hitstunT > 0) S.hitstunT = Math.max(0, S.hitstunT - dt);
    if (S.warnT > 0) S.warnT = Math.max(0, S.warnT - dt);
    hud();
  }

  /* ---- rendering ---------------------------------------------------------------------------- */
  function drawSky(warmth) {
    var g = ctx.createLinearGradient(0, 0, 0, STREET_TOP + 20);
    g.addColorStop(0, lerpHex("#1a0c3e", "#3a0e14", warmth));
    g.addColorStop(0.6, lerpHex("#241154", "#4a121a", warmth));
    g.addColorStop(1, lerpHex("#170a3d", "#340f14", warmth));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, STREET_TOP + 20);
    var moonX = W * 0.78, moonY = 70;
    var mg = ctx.createRadialGradient(moonX, moonY, 4, moonX, moonY, 110);
    mg.addColorStop(0, "rgba(255,210,63,0.8)"); mg.addColorStop(1, "rgba(255,80,180,0)");
    ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(moonX, moonY, 110, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#ffe9a8"; ctx.beginPath(); ctx.arc(moonX, moonY, 26, 0, Math.PI * 2); ctx.fill();
  }
  function drawLane() {
    var g = ctx.createLinearGradient(0, STREET_TOP, 0, STREET_BOTTOM);
    g.addColorStop(0, "#160a34"); g.addColorStop(1, "#0d0524");
    ctx.fillStyle = g; ctx.fillRect(0, STREET_TOP, W, STREET_BOTTOM - STREET_TOP);
    ctx.strokeStyle = "rgba(32,230,255,0.18)"; ctx.lineWidth = 1;
    for (var i = 0; i < 5; i++) { var y = STREET_TOP + (i / 4) * (STREET_BOTTOM - STREET_TOP); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  }
  function drawHazards() {
    for (var i = 0; i < hazards.length; i++) {
      var hz = hazards[i]; var sx0 = hz.x0 - S.dist, sx1 = hz.x1 - S.dist;
      if (sx1 < -20 || sx0 > W + 20) continue;
      var col = hz.kind === "spike" ? HOUSE.crimson : hz.kind === "wire" ? HOUSE.cyan : HOUSE.gold;
      ctx.save(); ctx.globalAlpha = 0.55 + Math.sin(performance.now() / 140) * 0.15;
      ctx.fillStyle = col; ctx.fillRect(sx0, STREET_TOP, sx1 - sx0, STREET_BOTTOM - STREET_TOP);
      ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.strokeRect(sx0, STREET_TOP, sx1 - sx0, STREET_BOTTOM - STREET_TOP);
      ctx.restore();
    }
  }
  function drawActor(worldX, laneY, atlas, anim, cellDrawW, cellDrawH, flip, alpha) {
    var sx = worldX - S.dist, sy = footY(laneY);
    var scale = laneScale(laneY);
    var w = cellDrawW * scale, h = cellDrawH * scale;
    ctx.save(); ctx.globalAlpha = alpha == null ? 1 : alpha;
    anim.draw(ctx, sx - w / 2, sy - h, w, h, flip);
    ctx.restore();
    return sy;
  }
  function drawEntities() {
    var list = [{ kind: "player" }];
    for (var i = 0; i < enemies.length; i++) list.push({ kind: "enemy", e: enemies[i] });
    list.sort(function (a, b) {
      var ay = a.kind === "player" ? S.py : a.e.laneY, by = b.kind === "player" ? S.py : b.e.laneY;
      return ay - by;
    });
    for (var j = 0; j < list.length; j++) {
      var item = list[j];
      if (item.kind === "player") {
        var blink = S.invulnT > 0 && Math.floor(S.invulnT * 16) % 2 === 0;
        drawActor(playerWorldX(), S.py, ATLAS.player, playerAnim, BASE_DRAW_W, BASE_DRAW_H, S.facing === -1, blink ? 0.4 : 1);
        if (S.flowReady) {
          var sy = footY(S.py), sx = S.px;
          ctx.save(); ctx.globalAlpha = 0.55 + Math.sin(performance.now() / 100) * 0.3;
          ctx.strokeStyle = paletteShade(HOUSE.gold, 0.3); ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(sx, sy - BASE_DRAW_H * laneScale(S.py) * 0.6, BASE_DRAW_H * laneScale(S.py) * 0.7, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
      } else {
        var e = item.e;
        if (e.state === "grabbed") continue; // drawn attached to player pass below
        var alpha = e.dead ? clamp(e.deathT / DEATH_FADE_T, 0, 1) : 1;
        var atlas = e.boss ? (e.phase === 2 ? BOSS_ATLAS.p2 : BOSS_ATLAS.p1) : ATLAS[e.type];
        var dw = e.boss ? BOSS_DRAW_W : BASE_DRAW_W, dh = e.boss ? BOSS_DRAW_H : BASE_DRAW_H;
        drawActor(e.worldX, e.laneY, atlas, e.anim, dw, dh, e.facing === -1, alpha);
        if (e.state === "telegraph") {
          var wsx = e.worldX - S.dist, wsy = footY(e.laneY);
          ctx.save(); ctx.globalAlpha = 0.4 + Math.sin(performance.now() / 60) * 0.3;
          ctx.fillStyle = e.slamPending ? HOUSE.crimson : HOUSE.gold;
          ctx.beginPath(); ctx.arc(wsx, wsy - dh * laneScale(e.laneY) * 0.5, 6, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
      }
    }
    // grabbed enemy drawn riding alongside the player
    if (S.grab.holding) {
      var g = S.grab.holding;
      drawActor(playerWorldX() + S.facing * 16, S.py, ATLAS[g.type], g.anim, BASE_DRAW_W * 0.9, BASE_DRAW_H * 0.9, S.facing === -1, 1);
    }
  }
  function drawProjectiles() {
    for (var i = 0; i < projectiles.length; i++) {
      var p = projectiles[i], sx = p.worldX - S.dist, sy = footY(p.laneY) - BASE_DRAW_H * laneScale(p.laneY) * 0.5;
      if (sx < -20 || sx > W + 20) continue;
      ctx.save(); ctx.shadowColor = HOUSE.gold; ctx.shadowBlur = 10; ctx.fillStyle = HOUSE.gold;
      ctx.beginPath(); ctx.arc(sx, sy, 6, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  }
  function drawParticles() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      ctx.save(); ctx.globalAlpha = Math.max(0, p.t); ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }
  }
  function draw() {
    ctx.clearRect(0, 0, W, H);
    var sh = shake > 0 && !reduce ? shake * 6 : 0;
    ctx.save();
    if (sh) ctx.translate((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
    var warmth = S ? clamp((S.stage - 1) / 8, 0, 1) : 0;
    drawSky(warmth);
    parallax.render(ctx, W, H);
    drawLane();
    if (S) { drawHazards(); drawProjectiles(); drawEntities(); drawParticles(); drawShockwaves(); drawFloatingTexts(); }
    ctx.restore();

    if (S && S.hitFlash > 0) { ctx.fillStyle = "rgba(255,42,109," + (S.hitFlash * 0.35) + ")"; ctx.fillRect(0, 0, W, H); S.hitFlash = Math.max(0, S.hitFlash - 0.05); }
    if (S && S.comboFlash > 0) {
      ctx.save(); ctx.globalAlpha = S.comboFlash * 0.4;
      var cg = ctx.createRadialGradient(W / 2, H * 0.5, 10, W / 2, H * 0.5, W * 0.8);
      cg.addColorStop(0, "rgba(255,210,63,0.85)"); cg.addColorStop(1, "rgba(255,210,63,0)");
      ctx.fillStyle = cg; ctx.fillRect(0, 0, W, H); ctx.restore();
      S.comboFlash = Math.max(0, S.comboFlash - 0.02);
    }
    if (S && S.bossFlashT > 0) {
      // fix #6: boss phase-2 entrance flash — brighter/faster than the routine hit-flash so
      // it reads as a distinct "escalation" beat, not a bigger version of getting hit.
      ctx.fillStyle = "rgba(255,42,109," + (S.bossFlashT * 0.55) + ")"; ctx.fillRect(0, 0, W, H);
      S.bossFlashT = Math.max(0, S.bossFlashT - 0.045);
    }
    if (S && S.warnT > 0) {
      ctx.save(); ctx.globalAlpha = 0.25 + Math.sin(performance.now() / 70) * 0.15;
      ctx.strokeStyle = HOUSE.crimson; ctx.lineWidth = 10; ctx.strokeRect(4, 4, W - 8, H - 8);
      ctx.restore();
    }
  }

  /* ---- HUD / a11y --------------------------------------------------------------------------- */
  function hud() {
    if (!S) return;
    if (els.score) els.score.textContent = S.score;
    if (els.lives) els.lives.textContent = S.lives;
    if (els.stage) els.stage.textContent = S.stage;
    if (els.hp) els.hp.textContent = Math.max(0, Math.round(S.hp)) + "/" + S.hpMax;
    if (els.hpbar) { var hpPct = clamp(S.hp / S.hpMax, 0, 1); els.hpbar.style.width = (hpPct * 100) + "%"; els.hpbar.classList.toggle("low", hpPct < 0.3); }
    if (els.flowpct) els.flowpct.textContent = Math.round(S.flow) + "%";
    if (els.flowbar) { els.flowbar.style.width = clamp(S.flow, 0, 100) + "%"; els.flowbar.classList.toggle("ready", S.flowReady); }
    if (els.flowtier) { var tier = flowTierMult(); els.flowtier.textContent = "×" + tier; els.flowtier.classList.toggle("hot", tier >= 3); } // fix #5: surface the already-computed 1x-6x score multiplier
    if (els.status) {
      var sig = S.mode + "|" + S.stage + "|" + S.lives;
      if (sig !== S.lastSig && S.mode === "play") { S.lastSig = sig; announce("Stage " + S.stage + ", " + S.lives + " lives, score " + S.score + "."); }
    }
  }
  var _lastAnnounce = "";
  function announce(msg) { if (!els.status || msg === _lastAnnounce) return; _lastAnnounce = msg; els.status.textContent = msg; }

  function togglePause() {
    if (!S) return;
    if (S.mode === "play") {
      S.mode = "pause"; els.title.textContent = "PAUSED"; els.tag.innerHTML = "press P / LIGHT to resume";
      els.start.textContent = "▶ RESUME"; els.shareWrap.style.display = "none"; els.overlay.classList.remove("hide");
    } else if (S.mode === "pause") { S.mode = "play"; els.overlay.classList.add("hide"); }
  }
  function onStartPress() {
    Sound.unlock();
    if (!S || S.mode === "idle" || S.mode === "over") { startGame(); return; }
    if (S.mode === "pause") { togglePause(); return; }
  }
  if (els.start) els.start.addEventListener("click", onStartPress);
  if (els.share) els.share.addEventListener("click", share);

  function share() {
    var pid = localStorage.getItem("oct_pid") || ("g" + (Date.now() % 1e7));
    try { localStorage.setItem("oct_pid", pid); } catch (e) {}
    var sc = S ? S.score : 0;
    var url = location.origin + location.pathname + "?s=" + sc + "&p=" + encodeURIComponent(pid);
    emit("share_click", 1, "count", { score: sc });
    var text = "I scored " + sc + " in Riot Flow — beat my score? ⯃";
    if (navigator.share) { navigator.share({ title: "Riot Flow", text: text, url: url }).catch(function () {}); }
    else if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(function () {
        els.share.textContent = "✓ LINK COPIED"; setTimeout(function () { els.share.textContent = "↗ SHARE / BEAT MY SCORE"; }, 1500);
      }).catch(function () { prompt("Copy your challenge link:", url); });
    } else prompt("Copy your challenge link:", url);
  }

  /* ---- deep-link rival banner ---------------------------------------------------------------- */
  var q = new URLSearchParams(location.search);
  var rivalScore = +q.get("s") || 0, rival = q.get("p") || "";

  /* ---- main loop (variable timestep, clamped, crash-safe) ------------------------------------ */
  function loop(now) {
    if (!S) return;
    try {
      var dt = (now - S.last) / 1000; S.last = now; if (dt > 0.1) dt = 0.1;
      if (S.mode === "play") {
        if (S.__injectErr) { S.__injectErr = false; throw new Error("qa-injected loop error"); }
        if (S.hitStopT > 0) { S.hitStopT = Math.max(0, S.hitStopT - dt); }
        else { physics(dt); }
      }
      updateParticles(dt); updateFloatingTexts(dt); updateShockwaves(dt);
      draw();
      if (S.mode === "play" || S.mode === "pause") requestAnimationFrame(loop);
      else requestAnimationFrame(loopIdle);
    } catch (err) {
      emitError((err && err.message) || err, "loop");
      try { if (S && S.mode === "play") endGame(false); }
      catch (_) { try { if (S) S.mode = "over"; } catch (__) {} }
      try { requestAnimationFrame(loopIdle); } catch (_) {}
    }
  }
  function loopIdle(now) {
    if (!S) return;
    try {
      var dt = (now - S.last) / 1000; S.last = now; if (dt > 0.1) dt = 0.1;
      var lightEdge = kbEdge.light || (deck && deck.state().light && deck.state().light.justPressed);
      if (lightEdge && (S.mode === "idle" || S.mode === "over")) { kbEdge.light = false; startGame(); if (deck) deck.frameEnd(); return; }
      if (deck) deck.frameEnd();
      kbEdge.light = false; kbEdge.heavy = false; kbEdge.grab = false; kbEdge.flow = false;
      updateParticles(dt); updateFloatingTexts(dt); updateShockwaves(dt); draw();
      if (S && (S.mode === "over" || S.mode === "idle")) requestAnimationFrame(loopIdle);
    } catch (err) { emitError((err && err.message) || err, "loopIdle"); }
  }

  /* ---- QA hooks (?debug=1 / window.__RF) ------------------------------------------------------ */
  if (/[?&]debug=1/.test(location.search)) {
    window.__RF = {
      state: function () { return S; },
      errorCount: function () { return _errCount; },
      lastError: function () { return _lastErr; },
      injectError: function () { if (S) S.__injectErr = true; },
      start: function () { startGame(); },
      score: function () { return S ? S.score : 0; },
      health: function () { return S ? S.hp : 0; },
      lives: function () { return S ? S.lives : 0; },
      combo: function () { return S ? flowTierMult() : 1; },
      flow: function () { return S ? S.flow : 0; },
      stage: function () { return S ? S.stage : 0; },
      mode: function () { return S ? S.mode : "idle"; },
      light: function () { tryLight(); }, heavy: function () { tryHeavy(); },
      grab: function () { tryGrab(); }, flowBurst: function () { tryFlow(); },
      setMove: function (dx, dy) { kb.left = dx < 0; kb.right = dx > 0; kb.up = dy < 0; kb.down = dy > 0; },
      forceWave: function () { if (S) { S.nextWaveX = S.dist; S.locked = false; } },
      forceBoss: function () { if (S) { S.waveIndex = 4; S.nextWaveX = S.dist; S.locked = false; } },
      forceFlowReady: function () { if (S) { S.flow = FLOW_MAX; S.flowReady = true; } },
      enemies: function () { return enemies.slice(0, 20); },
      hazards: function () { return hazards.slice(); },
      retroActive: function () { return !!(R && R.version); },
      audioMute: function () { return Sound.isMuted(); }
    };
  }

  /* ---- boot: idle attract-mode + deep-link challenge ------------------------------------------ */
  S = { mode: "idle", last: performance.now(), stage: 1, lives: LIVES_START, score: 0, hp: HP_MAX, hpMax: HP_MAX,
    flow: 0, flowReady: false, py: 0.5, px: 150, facing: 1, dist: 0, invulnT: 0, hitFlash: 0, comboFlash: 0, warnT: 0,
    attack: { type: null }, grab: { holding: null }, locked: false, hitStopT: 0, bossFlashT: 0 };
  newRun();
  playerAnim = makeAnimator(ATLAS.player, { clip: "idle", fps: 7 });
  if (rivalScore > 0) {
    els.tag.innerHTML = "a challenger scored <b style='color:#20e6ff'>" + rivalScore + "</b> — can you beat it?<br>MOVE / LIGHT / HEAVY / GRAB / FLOW";
    emit("cross_promo_click", 1, "count", { referrer: "share", rival: rival });
  }
  draw();
  requestAnimationFrame(loopIdle);
})();
