"use strict";
/*
 * Skyflap — an original one-button flying game.
 *
 * A little sky-skiff falls under gravity. Tap, click, or press Space to
 * flap upward. Thread it through the scrolling gates: each gate cleared
 * is +1. Clip a gate, the ground, or the ceiling and the run ends.
 *
 * Vanilla JavaScript + Canvas 2D. No libraries, no assets — everything
 * is drawn with canvas paths at runtime.
 */
(function () {
  // ------------------------------------------------------------------
  // Constants
  // ------------------------------------------------------------------
  var W = 420;            // canvas width  (CSS pixels)
  var H = 640;            // canvas height (CSS pixels)
  var GROUND_H = 56;      // height of the ground strip at the bottom
  var SKY_H = H - GROUND_H;

  var BIRD_X = 96;        // the skiff never moves horizontally
  var BIRD_R = 15;        // collision radius
  var GRAVITY = 1500;     // downward acceleration, px/s^2
  var FLAP_VY = -470;     // upward velocity granted by one flap, px/s
  var MAX_FALL = 800;     // terminal fall speed, px/s

  var GATE_W = 72;        // gate pillar width
  var GATE_GAP = 154;     // vertical opening between the pillars (starting size)
  var GATE_SPEED = 172;   // leftward scroll speed, px/s (starting speed)
  var GATE_EVERY = 1.45;  // seconds between new gates
  // Difficulty ramp: every 5 gates cleared, gates scroll a little faster
  // and the gap shrinks a little, both capped at fair limits.
  var GATE_SPEED_MAX = 260; // px/s cap
  var GATE_GAP_MIN = 110;   // px floor — always comfortably wider than the bird
  var RAMP_EVERY = 5;       // gates per ramp step
  var RAMP_SPEED = 10;      // px/s added per step
  var RAMP_GAP = 6;         // px removed from the gap per step

  function rampSteps() { return Math.floor(S.score / RAMP_EVERY); }
  function gateSpeed() { return Math.min(GATE_SPEED + rampSteps() * RAMP_SPEED, GATE_SPEED_MAX); }
  function gateGap() { return Math.max(GATE_GAP - rampSteps() * RAMP_GAP, GATE_GAP_MIN); }

  var BEST_KEY = "skyflap-best";

  var COIN_R = 10;          // coin radius / pickup reach
  var COIN_POINTS = 1;      // each coin is +1 point
  var NEAR_MISS_PX = 14;    // clearance at/below this counts as a near miss
  var NEAR_MISS_POINTS = 1; // near-miss bonus

  // ------------------------------------------------------------------
  // Canvas + HUD elements
  // ------------------------------------------------------------------
  var canvas = document.getElementById("game");
  var ctx = canvas.getContext("2d");
  var scoreEl = document.getElementById("score");
  var bestEl = document.getElementById("best");
  var coinsEl = document.getElementById("coins");

  // Cached gradients (created once, reused every frame).
  var SKY_GRADIENT = ctx.createLinearGradient(0, 0, 0, H);
  SKY_GRADIENT.addColorStop(0, "#070a24");
  SKY_GRADIENT.addColorStop(0.55, "#14224d");
  SKY_GRADIENT.addColorStop(1, "#274067");
  var PILLAR_GRADIENT = ctx.createLinearGradient(0, 0, GATE_W, 0);
  PILLAR_GRADIENT.addColorStop(0, "#43a465");
  PILLAR_GRADIENT.addColorStop(0.18, "#2e7d4f");
  PILLAR_GRADIENT.addColorStop(0.85, "#256b41");
  PILLAR_GRADIENT.addColorStop(1, "#1d5734");

  // Visual-only scenery: twinkling stars and two layers of drifting
  // clouds for parallax, plus the skiff's fading motion trail.
  var sceneryStars = [];
  for (var ss = 0; ss < 70; ss++) {
    sceneryStars.push({
      x: Math.random() * W, y: Math.random() * SKY_H,
      r: Math.random() < 0.2 ? 1.7 : 1,
      phase: Math.random() * Math.PI * 2,
      speed: 1 + Math.random() * 2.6
    });
  }
  var clouds = [];
  for (var cc = 0; cc < 7; cc++) {
    clouds.push({
      x: Math.random() * W, y: 30 + Math.random() * (SKY_H - 140),
      s: 0.6 + Math.random() * 1.1,          // scale
      layer: cc % 2,                          // 0 = far/slow, 1 = near/fast
      a: 0.10 + Math.random() * 0.10
    });
  }
  var birdTrail = []; // [{ x, y, life }]

  // ------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------
  var S = {
    mode: "ready",        // "ready" | "playing" | "over"
    time: 0,              // seconds since this run state began
    birdY: SKY_H / 2,
    birdVy: 0,
    tilt: 0,              // nose angle for drawing, radians
    gates: [],            // { x, gapCenter, gap, scored, nearMiss, midChecked }
    coins: [],            // { x, y } gold coins floating between gates
    coinCount: 0,         // coins collected this run
    flashText: "",        // e.g. "CLOSE! +1" near-miss flash
    flashUntil: -1,       // S.time when the flash text fades
    spawnIn: 0,           // seconds until the next gate spawns
    score: 0,
    best: loadBest(),
    paused: false,        // only meaningful while mode === "playing"
    overAt: -1            // S.time when the run ended (restart lockout)
  };

  function loadBest() {
    try {
      var v = parseInt(window.localStorage.getItem(BEST_KEY), 10);
      return isNaN(v) ? 0 : v;
    } catch (e) {
      return 0; // storage unavailable (private mode, file://, ...)
    }
  }

  // Tiny juice: pop the HUD score readout when a gate is cleared.
  function popScore() {
    if (!scoreEl || !scoreEl.classList) return;
    scoreEl.classList.remove("pop");
    void scoreEl.offsetWidth; // restart the CSS transition
    scoreEl.classList.add("pop");
    window.setTimeout(function () { scoreEl.classList.remove("pop"); }, 140);
  }

  function saveBest() {
    try {
      window.localStorage.setItem(BEST_KEY, String(S.best));
    } catch (e) { /* keeping the best score is best-effort */ }
  }

  // ------------------------------------------------------------------
  // Run control
  // ------------------------------------------------------------------
  function reset() {
    S.mode = "ready";
    S.time = 0;
    S.birdY = SKY_H / 2;
    S.birdVy = 0;
    S.tilt = 0;
    S.gates = [];
    S.coins = [];
    S.coinCount = 0;
    S.flashText = "";
    S.flashUntil = -1;
    birdTrail = [];
    S.spawnIn = 0.6;      // first gate arrives quickly
    S.score = 0;
    S.paused = false;
    S.overAt = -1;
  }

  function togglePause() {
    // Pausing is only possible mid-run: never on the game-over screen
    // (and there's nothing to freeze on the ready screen).
    if (S.mode !== "playing") return;
    S.paused = !S.paused;
  }

  function restartRun() {
    reset();
    S.mode = "playing";
    S.birdVy = FLAP_VY;
  }

  function flap() {
    if (S.paused) return; // flap inputs must not flap or restart while paused
    if (S.mode === "ready") {
      S.mode = "playing";
      S.birdVy = FLAP_VY;
    } else if (S.mode === "playing") {
      S.birdVy = FLAP_VY;
    } else if (S.mode === "over") {
      // Small lockout so the tap that killed you doesn't instantly restart.
      if (S.time - S.overAt >= 0.4) {
        reset();
        S.mode = "playing";
        S.birdVy = FLAP_VY;
      }
    }
  }

  function gameOver() {
    S.mode = "over";
    S.overAt = S.time;
    if (S.score > S.best) {
      S.best = S.score;
      saveBest();
    }
  }

  // ------------------------------------------------------------------
  // Simulation
  // ------------------------------------------------------------------
  function spawnGate() {
    var margin = 70;
    var gap = gateGap(); // this gate keeps the gap it was spawned with
    var half = gap / 2;
    var center = margin + half + Math.random() * (SKY_H - 2 * margin - gap);
    S.gates.push({ x: W + 10, gapCenter: center, gap: gap, scored: false, nearMiss: false, midChecked: false });
    // One coin between this gate and the next, on this gate's flight line.
    S.coins.push({ x: W + 10 + GATE_W + 85, y: center });
  }

  function update(dt) {
    if (S.paused) return; // bird, gates, score, and clock all freeze
    S.time += dt;
    if (S.mode !== "playing") return;

    // Bird physics: gravity, capped fall speed, nose tilt follows velocity.
    S.birdVy = Math.min(S.birdVy + GRAVITY * dt, MAX_FALL);
    S.birdY += S.birdVy * dt;
    S.tilt = Math.max(-0.45, Math.min(1.15, S.birdVy / 700));

    // Visual only: leave a short fading trail behind the skiff.
    birdTrail.push({ x: BIRD_X - 14, y: S.birdY + 4, life: 0.32 });
    for (var ti = birdTrail.length - 1; ti >= 0; ti--) {
      birdTrail[ti].life -= dt;
      birdTrail[ti].x -= gateSpeed() * dt * 0.55;
      if (birdTrail[ti].life <= 0) birdTrail.splice(ti, 1);
    }

    // Gates: spawn on a timer, scroll left, drop once fully off-screen.
    S.spawnIn -= dt;
    if (S.spawnIn <= 0) {
      spawnGate();
      S.spawnIn = GATE_EVERY;
    }
    for (var i = S.gates.length - 1; i >= 0; i--) {
      var g = S.gates[i];
      var prevMidX = g.x + GATE_W / 2;
      g.x -= gateSpeed() * dt;
      // Near-miss check: the moment the gate's middle crosses the bird,
      // measure the bird's clearance to the nearer gap edge.
      if (!g.midChecked && prevMidX >= BIRD_X && g.x + GATE_W / 2 < BIRD_X) {
        g.midChecked = true;
        var gapTopEdge = g.gapCenter - g.gap / 2;
        var gapBottomEdge = g.gapCenter + g.gap / 2;
        var clearance = Math.min(
          (S.birdY - BIRD_R) - gapTopEdge,
          gapBottomEdge - (S.birdY + BIRD_R)
        );
        if (clearance >= 0 && clearance <= NEAR_MISS_PX) g.nearMiss = true;
      }
      if (!g.scored && g.x + GATE_W < BIRD_X - BIRD_R) {
        g.scored = true;
        S.score += 1;
        popScore();
        if (g.nearMiss) {
          S.score += NEAR_MISS_POINTS;
          S.flashText = "CLOSE! +" + NEAR_MISS_POINTS;
          S.flashUntil = S.time + 0.9;
          popScore();
        }
      }
      if (g.x + GATE_W < 0) S.gates.splice(i, 1);
    }

    // Coins: scroll with the gates, collect on contact with the bird.
    for (var ci = S.coins.length - 1; ci >= 0; ci--) {
      var coin = S.coins[ci];
      coin.x -= gateSpeed() * dt;
      var cdx = coin.x - BIRD_X;
      var cdy = coin.y - S.birdY;
      if (cdx * cdx + cdy * cdy <= (BIRD_R + COIN_R) * (BIRD_R + COIN_R)) {
        S.coins.splice(ci, 1);
        S.coinCount += 1;
        S.score += COIN_POINTS;
        popScore();
        continue;
      }
      if (coin.x + COIN_R < 0) S.coins.splice(ci, 1);
    }

    if (hitsSomething()) gameOver();
  }

  function hitsSomething() {
    // Ceiling and ground.
    if (S.birdY - BIRD_R <= 0) return true;
    if (S.birdY + BIRD_R >= SKY_H) return true;
    // Gates: circle vs. the two pillar rectangles.
    for (var i = 0; i < S.gates.length; i++) {
      var g = S.gates[i];
      if (BIRD_X + BIRD_R < g.x || BIRD_X - BIRD_R > g.x + GATE_W) continue;
      var gapTop = g.gapCenter - g.gap / 2;
      var gapBottom = g.gapCenter + g.gap / 2;
      if (S.birdY - BIRD_R < gapTop || S.birdY + BIRD_R > gapBottom) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------
  // Rendering
  // ------------------------------------------------------------------
  function drawScenery() {
    // Twinkling stars.
    ctx.fillStyle = "#dfe6ff";
    for (var i = 0; i < sceneryStars.length; i++) {
      var st = sceneryStars[i];
      ctx.globalAlpha = (st.r > 1 ? 0.9 : 0.5) *
        (0.65 + 0.35 * Math.sin(S.time * st.speed + st.phase));
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Drifting clouds, two parallax layers (far layer slower/fainter).
    ctx.fillStyle = "#cdd8ff";
    for (var j = 0; j < clouds.length; j++) {
      var c = clouds[j];
      var speed = c.layer === 0 ? 9 : 22;
      var cx = ((c.x - S.time * speed) % (W + 160) + (W + 160)) % (W + 160) - 80;
      ctx.globalAlpha = c.a * (c.layer === 0 ? 0.7 : 1);
      ctx.beginPath();
      ctx.arc(cx, c.y, 17 * c.s, 0, Math.PI * 2);
      ctx.arc(cx + 16 * c.s, c.y + 3 * c.s, 12 * c.s, 0, Math.PI * 2);
      ctx.arc(cx - 16 * c.s, c.y + 4 * c.s, 11 * c.s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawTrail() {
    ctx.fillStyle = "#ffd54f";
    for (var i = 0; i < birdTrail.length; i++) {
      var p = birdTrail[i];
      ctx.globalAlpha = Math.max(0, p.life / 0.32) * 0.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2 + p.life * 9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Deterministic impact burst shown briefly on the game-over screen.
  function drawBurst() {
    if (S.mode !== "over") return;
    var age = S.time - S.overAt;
    if (age < 0 || age > 0.8) return;
    var spread = age / 0.8;
    ctx.save();
    ctx.globalAlpha = 1 - spread;
    ctx.strokeStyle = "#ffb300";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(BIRD_X, S.birdY, 8 + spread * 46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ffd54f";
    for (var i = 0; i < 10; i++) {
      var a = (i / 10) * Math.PI * 2 + 0.35;
      var d = 12 + spread * 58;
      ctx.beginPath();
      ctx.arc(BIRD_X + Math.cos(a) * d, S.birdY + Math.sin(a) * d,
        2.6 * (1 - spread) + 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function draw() {
    // Sky (cached gradient) + scenery.
    ctx.fillStyle = SKY_GRADIENT;
    ctx.fillRect(0, 0, W, H);
    drawScenery();

    drawGates();
    drawCoins();
    drawGround();
    drawTrail();
    drawBird();
    drawBurst();

    // In-canvas prompts for the non-playing states.
    ctx.textAlign = "center";
    if (S.mode === "ready") {
      ctx.fillStyle = "#e8eaf6";
      ctx.font = "600 22px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Click or press Space to flap", W / 2, SKY_H / 2 - 64);
    } else if (S.mode === "over") {
      ctx.fillStyle = "#ffd54f";
      ctx.font = "700 40px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Game Over", W / 2, SKY_H / 2 - 40);
      ctx.fillStyle = "#e8eaf6";
      ctx.font = "600 20px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Score " + S.score + "  ·  Best " + S.best, W / 2, SKY_H / 2);
      ctx.font = "400 16px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Flap to fly again", W / 2, SKY_H / 2 + 30);
    }
    if (S.paused) {
      ctx.fillStyle = "rgba(11, 14, 26, 0.6)";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#ffd54f";
      ctx.font = "700 36px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Paused", W / 2, SKY_H / 2 - 10);
      ctx.fillStyle = "#e8eaf6";
      ctx.font = "400 16px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("Press P or Esc to resume", W / 2, SKY_H / 2 + 24);
    }

    // Near-miss flash text.
    if (S.flashText && S.time < S.flashUntil) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, (S.flashUntil - S.time) / 0.35));
      ctx.fillStyle = "#ffe082";
      ctx.font = "700 30px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(S.flashText, W / 2, 72);
      ctx.restore();
    }

    // Keep the HTML score readout in sync.
    scoreEl.textContent = String(S.score);
    bestEl.textContent = String(S.best);
    if (coinsEl) coinsEl.textContent = String(S.coinCount);
  }

  function drawCoins() {
    for (var i = 0; i < S.coins.length; i++) {
      var coin = S.coins[i];
      var bob = Math.sin(S.time * 3 + coin.x * 0.05) * 2;
      ctx.save();
      ctx.shadowColor = "rgba(255,213,79,0.85)";
      ctx.shadowBlur = 10;
      ctx.fillStyle = "#ffd54f";
      ctx.beginPath();
      ctx.arc(coin.x, coin.y + bob, COIN_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = "#e6a817";
      ctx.beginPath();
      ctx.arc(coin.x, coin.y + bob, COIN_R - 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      ctx.arc(coin.x - 3, coin.y + bob - 3, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawGates() {
    for (var i = 0; i < S.gates.length; i++) {
      var g = S.gates[i];
      var gapTop = g.gapCenter - g.gap / 2;
      var gapBottom = g.gapCenter + g.gap / 2;
      pillar(g.x, 0, gapTop);
      pillar(g.x, gapBottom, SKY_H - gapBottom);
    }
  }

  function roundedRect(x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function pillar(x, y, h) {
    if (h <= 0) return;
    // Body with a horizontal sheen gradient (translated into place).
    ctx.save();
    ctx.translate(x, 0);
    ctx.fillStyle = PILLAR_GRADIENT;
    ctx.fillRect(0, y, GATE_W, h);
    ctx.fillStyle = "rgba(255, 255, 255, 0.10)";
    ctx.fillRect(8, y, 5, h); // glossy stripe
    ctx.restore();
    // Rounded gold cap on the end that faces the gap, with a soft glow.
    var capY = y === 0 ? y + h - 16 : y;
    ctx.save();
    ctx.shadowColor = "#ffd54f";
    ctx.shadowBlur = 8;
    ctx.fillStyle = "#ffd54f";
    roundedRect(x - 3, capY, GATE_W + 6, 16, 5);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "rgba(120, 72, 0, 0.45)";
    ctx.fillRect(x - 3, y === 0 ? capY + 12 : capY, GATE_W + 6, 4);
  }

  function drawGround() {
    ctx.fillStyle = "#141a2e";
    ctx.fillRect(0, SKY_H, W, GROUND_H);
    // Scrolling hazard chevrons so the ground reads as moving.
    var off = -((S.time * 172) % 48);
    ctx.fillStyle = "rgba(255, 213, 79, 0.20)";
    for (var x = off; x < W; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, SKY_H + GROUND_H - 8);
      ctx.lineTo(x + 14, SKY_H + 12);
      ctx.lineTo(x + 28, SKY_H + GROUND_H - 8);
      ctx.lineTo(x + 20, SKY_H + GROUND_H - 8);
      ctx.lineTo(x + 14, SKY_H + 22);
      ctx.lineTo(x + 8, SKY_H + GROUND_H - 8);
      ctx.closePath();
      ctx.fill();
    }
    // Glowing top edge.
    ctx.save();
    ctx.shadowColor = "#ffd54f";
    ctx.shadowBlur = 8;
    ctx.fillStyle = "#ffd54f";
    ctx.fillRect(0, SKY_H, W, 3);
    ctx.restore();
  }

  function drawBird() {
    ctx.save();
    ctx.translate(BIRD_X, S.birdY);
    ctx.rotate(S.tilt);

    // Tail fin.
    ctx.fillStyle = "#f09c00";
    ctx.beginPath();
    ctx.moveTo(-15, -2);
    ctx.lineTo(-24, -9);
    ctx.lineTo(-22, 1);
    ctx.lineTo(-24, 8);
    ctx.closePath();
    ctx.fill();

    // Hull — a little sky-skiff drawn from paths, with a soft glow.
    ctx.save();
    ctx.shadowColor = "#ffd54f";
    ctx.shadowBlur = 12;
    ctx.fillStyle = "#ffd54f";
    ctx.beginPath();
    ctx.moveTo(20, 0);
    ctx.quadraticCurveTo(8, -13, -10, -11);
    ctx.quadraticCurveTo(-20, -8, -18, 0);
    ctx.quadraticCurveTo(-20, 9, -8, 12);
    ctx.quadraticCurveTo(10, 13, 20, 0);
    ctx.fill();
    ctx.restore();
    // Belly shading + top sheen.
    ctx.fillStyle = "rgba(200, 120, 0, 0.30)";
    ctx.beginPath();
    ctx.moveTo(-16, 4);
    ctx.quadraticCurveTo(0, 12, 17, 1);
    ctx.quadraticCurveTo(8, 11, -6, 11);
    ctx.quadraticCurveTo(-15, 10, -16, 4);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.beginPath();
    ctx.ellipse(2, -8, 8, 3, -0.25, 0, Math.PI * 2);
    ctx.fill();
    // Beak.
    ctx.fillStyle = "#ff8f00";
    ctx.beginPath();
    ctx.moveTo(18, -2);
    ctx.lineTo(27, 1);
    ctx.lineTo(18, 4);
    ctx.closePath();
    ctx.fill();

    // Wing, flapping with time while a run is live.
    var wingLift = S.mode === "playing" ? Math.sin(S.time * 26) * 4 : 0;
    ctx.fillStyle = "#ffb300";
    ctx.beginPath();
    ctx.moveTo(-2, 2);
    ctx.quadraticCurveTo(-14, 8 + wingLift, -20, 14 + wingLift);
    ctx.quadraticCurveTo(-8, 14, 2, 9);
    ctx.closePath();
    ctx.fill();

    // Eye with a glint.
    ctx.fillStyle = "#0b0e1a";
    ctx.beginPath();
    ctx.arc(9, -4, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(10, -5, 1.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Main loop — requestAnimationFrame with a clamped timestep
  // ------------------------------------------------------------------
  var lastTs = null;
  function loop(ts) {
    if (lastTs === null) lastTs = ts;
    var dt = Math.min((ts - lastTs) / 1000, 0.033);
    lastTs = ts;
    update(dt);
    draw();
    window.requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------------
  // Input — keyboard, mouse, and touch all just flap
  // ------------------------------------------------------------------
  function onFlapInput(e) {
    if (e && e.preventDefault) e.preventDefault();
    flap();
  }

  document.addEventListener("keydown", function (e) {
    if (e.code === "KeyP" || e.code === "Escape") {
      if (e && e.preventDefault) e.preventDefault();
      togglePause();
    } else if (e.code === "KeyR") {
      if (e && e.preventDefault) e.preventDefault();
      restartRun();
    } else if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      onFlapInput(e);
    }
  });
  canvas.addEventListener("pointerdown", onFlapInput);
  canvas.addEventListener("touchstart", onFlapInput, { passive: false });

  // ------------------------------------------------------------------
  // Go
  // ------------------------------------------------------------------
  reset();
  draw();
  window.requestAnimationFrame(loop);

  // Small handle for automated smoke tests (and curious consoles).
  window.Skyflap = { state: S, flap: flap, reset: reset, togglePause: togglePause, restart: restartRun };
})();
