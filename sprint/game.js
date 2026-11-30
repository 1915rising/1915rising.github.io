"use strict";

/* =====================================================================
   SPRINT — an endless runner.
   You auto-run along the ground. Jump the blocks, duck the bars.
   The world speeds up the farther you get. One hit ends the run.

   Plain Canvas 2D, no libraries, no assets: the runner and the
   obstacles are all simple shapes drawn at runtime.

   Sections:
     1. Constants & canvas
     2. Input
     3. Runner
     4. Obstacles
     5. State & run control
     6. Update logic
     7. Rendering
     8. Main loop
   ===================================================================== */

/* ---------------------------------------------------------------------
   1. Constants & canvas
   --------------------------------------------------------------------- */

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const VIEW_W = canvas.width;          // 800
const VIEW_H = canvas.height;         // 300
const GROUND_Y = VIEW_H - 52;         // y of the ground surface

const GRAVITY = 2400;                 // px/s^2 pulling the runner down
const JUMP_VELOCITY = 880;            // px/s initial upward speed
const JUMP_HOLD_TIME = 0.18;          // s of reduced gravity while held
const JUMP_HOLD_GRAVITY = 0.32;       // gravity multiplier during hold
const FAST_FALL = 2600;               // extra px/s^2 when ducking mid-air

const START_SPEED = 330;              // px/s world scroll at run start
const MAX_SPEED = 760;                // px/s scroll cap
const SPEED_RAMP = 6.5;               // px/s gained per second survived

const PX_PER_METER = 46;              // distance score conversion

/* ---------------------------------------------------------------------
   2. Input
   A Set of currently held key codes, plus a one-shot "pressed" set
   consumed by the update step each frame.
   --------------------------------------------------------------------- */

const held = new Set();
const pressed = new Set();

const JUMP_KEYS = ["Space", "ArrowUp", "KeyW"];
const DUCK_KEYS = ["ArrowDown", "KeyS"];
const RESTART_KEYS = ["KeyR", "Enter"];
const PAUSE_KEYS = ["KeyP", "Escape"];

function onKeyDown(e) {
  // Pause toggle (only mid-run). Swallow the inputs held at the moment
  // of toggling so nothing jumps/ducks on pause or resume.
  if (PAUSE_KEYS.includes(e.code)) {
    if (phase === "running" && !e.repeat) {
      e.preventDefault();
      paused = !paused;
      held.clear();
      pressed.clear();
    }
    return;
  }
  if (
    JUMP_KEYS.includes(e.code) ||
    DUCK_KEYS.includes(e.code) ||
    RESTART_KEYS.includes(e.code)
  ) {
    e.preventDefault();
  }
  if (!e.repeat) pressed.add(e.code);
  held.add(e.code);
}

function onKeyUp(e) {
  held.delete(e.code);
}

function onPointerDown(e) {
  e.preventDefault();
  pressed.add("Space");
  held.add("Space");
}

function onPointerUp() {
  held.delete("Space");
}

window.addEventListener("keydown", onKeyDown);
window.addEventListener("keyup", onKeyUp);
canvas.addEventListener("mousedown", onPointerDown);
window.addEventListener("mouseup", onPointerUp);
canvas.addEventListener("touchstart", onTouchStart, { passive: false });
canvas.addEventListener("touchmove", onTouchMove, { passive: false });
canvas.addEventListener("touchend", onTouchEnd, { passive: false });
canvas.addEventListener("touchcancel", onTouchCancel, { passive: false });

/* Touch controls: tap = jump (a touch is also a press-and-hold, so
   holding gives a higher jump, same as Space), swipe up = jump,
   swipe down = duck. A swipe is a start-to-end (or mid-touch) vertical
   delta past SWIPE_MIN_PX; anything smaller counts as a tap. */
const SWIPE_MIN_PX = 24;
let touchStartX = null;
let touchStartY = null;
let touchSwiped = false;      // this touch already became a swipe-duck
let touchDuckUntil = 0;       // timestamp a swipe-down duck pulse ends

function onTouchStart(e) {
  e.preventDefault();
  const t = e.changedTouches[0];
  if (!t) return;
  touchStartX = t.clientX;
  touchStartY = t.clientY;
  touchSwiped = false;
  // Immediate press: tap = jump, and holding keeps the jump held.
  pressed.add("Space");
  held.add("Space");
}

function onTouchMove(e) {
  e.preventDefault();
  if (touchStartY === null || touchSwiped) return;
  const t = e.changedTouches[0];
  if (!t) return;
  const dy = t.clientY - touchStartY;
  if (dy >= SWIPE_MIN_PX) {
    // Swipe down: trade the jump press for a duck held while touching.
    touchSwiped = true;
    pressed.delete("Space");
    held.delete("Space");
    pressed.add("ArrowDown");
    held.add("ArrowDown");
  }
  // Swipe up needs nothing extra: the touch press already jumped,
  // and keeping the finger down keeps the jump held.
}

function onTouchEnd(e) {
  e.preventDefault();
  const t = e.changedTouches[0];
  if (t && touchStartY !== null && !touchSwiped) {
    const dy = t.clientY - touchStartY;
    const dx = t.clientX - touchStartX;
    if (dy >= SWIPE_MIN_PX) {
      // Fast flick down that ended before a touchmove fired: duck
      // briefly so the runner still ducks / fast-falls.
      touchDuckUntil = performance.now() + 300;
    }
    // dy <= -SWIPE_MIN_PX is a swipe up, and a tap is a small delta:
    // both are jumps, already triggered by the touchstart press.
    void dx;
  }
  held.delete("Space");
  held.delete("ArrowDown");
  touchStartX = null;
  touchStartY = null;
  touchSwiped = false;
}

function onTouchCancel(e) {
  e.preventDefault();
  held.delete("Space");
  held.delete("ArrowDown");
  touchStartX = null;
  touchStartY = null;
  touchSwiped = false;
}

function jumpHeld() {
  return JUMP_KEYS.some((k) => held.has(k));
}

function duckHeld() {
  return (
    DUCK_KEYS.some((k) => held.has(k)) || performance.now() < touchDuckUntil
  );
}

function restartPressed() {
  return RESTART_KEYS.some((k) => pressed.has(k));
}

function jumpPressed() {
  return JUMP_KEYS.some((k) => pressed.has(k));
}

/* ---------------------------------------------------------------------
   3. Runner
   Fixed x position; the world scrolls past. Height changes when
   ducking, which is what lets it slip under floating bars.
   --------------------------------------------------------------------- */

const RUNNER_X = 120;
const RUNNER_W = 26;
const RUNNER_H_STAND = 46;
const RUNNER_H_DUCK = 27;

const runner = {
  y: 0,               // height of the runner's feet above the ground
  vy: 0,              // vertical velocity, px/s (up is positive)
  grounded: true,
  ducking: false,
  jumpsUsed: 0,       // jumps spent since leaving the ground (max 2: double jump)
  jumpHold: 0,        // time spent in the variable-jump hold window
  runPhase: 0,        // leg-swing animation phase

  height() {
    return this.ducking ? RUNNER_H_DUCK : RUNNER_H_STAND;
  },

  // Axis-aligned hitbox in world coordinates (y grows downward).
  box() {
    const h = this.height();
    return {
      x: RUNNER_X + 3,
      y: GROUND_Y - this.y - h,
      w: RUNNER_W - 6,
      h: h,
    };
  },

  jump() {
    this.vy = JUMP_VELOCITY;
    this.grounded = false;
    this.ducking = false;
    this.jumpHold = 0;
    this.jumpsUsed += 1;
  },

  reset() {
    this.y = 0;
    this.vy = 0;
    this.grounded = true;
    this.ducking = false;
    this.jumpsUsed = 0;
    this.jumpHold = 0;
    this.runPhase = 0;
  },
};

/* ---------------------------------------------------------------------
   4. Obstacles
   Two kinds:
     - "block": sits on the ground, jump it.
     - "bar":   floats at head height; a standing runner hits it,
                a ducking runner passes underneath.
   --------------------------------------------------------------------- */

let obstacles = [];
let spawnTimer = 0;

function spawnObstacle(speed) {
  const kind = Math.random() < 0.62 ? "block" : "bar";
  if (kind === "block") {
    const w = 24 + Math.random() * 22;
    const h = 28 + Math.random() * 26;
    obstacles.push({ kind, x: VIEW_W + 40, w, h });
  } else {
    const w = 46 + Math.random() * 30;
    const h = 13;
    // Bottom edge sits between duck height and stand height.
    const clearance = RUNNER_H_DUCK + 9;
    obstacles.push({ kind, x: VIEW_W + 40, w, h, clearance });
  }
  // Next spawn: a gap the runner can always clear at current speed,
  // plus a random extra stretch.
  const minGap = 250 + speed * 0.42;
  const gap = minGap + Math.random() * 320;
  spawnTimer = gap / speed;
}

/* ---------------------------------------------------------------------
   4b. Coins
   Gold coins drift in at jump-arc heights. Running or jumping through
   one collects it: +COIN_POINTS bonus points and +1 on the coin
   counter (kept separate from the distance score / best).
   --------------------------------------------------------------------- */

const COIN_R = 9;
const COIN_POINTS = 10;
const COIN_HEIGHTS = [52, 88, 122];   // px above the ground: low, mid, high arc
let coins = [];
let coinTimer = 0;
let coinsCollected = 0;
let bonusPoints = 0;

function spawnCoin() {
  const h = COIN_HEIGHTS[Math.floor(Math.random() * COIN_HEIGHTS.length)];
  coins.push({ x: VIEW_W + 40, y: GROUND_Y - h, taken: false });
  coinTimer = 1.1 + Math.random() * 1.3;
}

/* ---------------------------------------------------------------------
   5. State & run control
   phase: "ready" -> "running" -> "over" (then back to "running")
   --------------------------------------------------------------------- */

// --- Visual-only dust particles kicked up while running ---
const dustParticles = [];
function spawnDust() {
  if (phase !== "running" || paused || !runner.grounded) return;
  if (Math.random() > 0.45) return;
  dustParticles.push({
    x: RUNNER_X + 4 + Math.random() * 10,
    y: GROUND_Y - 2,
    vx: -(40 + Math.random() * 70),
    vy: -(15 + Math.random() * 45),
    life: 0.45 + Math.random() * 0.3,
    max: 0.75,
    r: 2 + Math.random() * 3.5,
  });
}
function tickDust(dt) {
  spawnDust();
  for (let i = dustParticles.length - 1; i >= 0; i--) {
    const p = dustParticles[i];
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy -= 30 * dt;
    if (p.life <= 0) dustParticles.splice(i, 1);
  }
  if (dustParticles.length > 40) dustParticles.splice(0, dustParticles.length - 40);
}
// Static starfield (visual only, fixed positions).
const STARS = [];
for (let si = 0; si < 70; si++) {
  STARS.push({ x: Math.random() * 800, y: Math.random() * 170, r: Math.random() * 1.4 + 0.4, tw: Math.random() * Math.PI * 2 });
}

let phase = "ready";
let paused = false;
let speed = START_SPEED;
let distancePx = 0;
let bestMeters = loadBest();
let lastMilestone = 0;        // highest 500 m milestone already celebrated
let milestoneText = "";
let milestoneTimer = 0;       // seconds left on the milestone popup

function loadBest() {
  try {
    return Number(localStorage.getItem("sprint-best")) || 0;
  } catch (err) {
    return 0;
  }
}

function saveBest() {
  try {
    localStorage.setItem("sprint-best", String(bestMeters));
  } catch (err) {
    /* storage unavailable (private mode etc.) — best just won't persist */
  }
}

function scoreMeters() {
  return Math.floor(distancePx / PX_PER_METER);
}

function startRun() {
  runner.reset();
  obstacles = [];
  coins = [];
  coinTimer = 1.4;
  coinsCollected = 0;
  bonusPoints = 0;
  speed = START_SPEED;
  distancePx = 0;
  spawnTimer = 0.9;
  paused = false;
  lastMilestone = 0;
  milestoneText = "";
  milestoneTimer = 0;
  touchDuckUntil = 0;
  phase = "running";
}

function endRun() {
  phase = "over";
  const m = scoreMeters();
  if (m > bestMeters) {
    bestMeters = m;
    saveBest();
  }
}

/* ---------------------------------------------------------------------
   6. Update logic
   --------------------------------------------------------------------- */

function update(dt) {
  // Paused: runner, obstacles, speed and distance all freeze, and any
  // jump/duck pressed meanwhile is discarded rather than buffered.
  if (paused) {
    pressed.clear();
    return;
  }

  if (phase === "ready" || phase === "over") {
    if (jumpPressed() || restartPressed()) startRun();
    pressed.clear();
    return;
  }

  // --- world speed & distance ---
  speed = Math.min(MAX_SPEED, speed + SPEED_RAMP * dt);
  distancePx += speed * dt;

  // --- distance milestones (popup juice) ---
  const milestone = Math.floor(scoreMeters() / 500) * 500;
  if (milestone > 0 && milestone > lastMilestone) {
    lastMilestone = milestone;
    milestoneText = milestone + "m!";
    milestoneTimer = 1.2;
  }
  if (milestoneTimer > 0) milestoneTimer -= dt;

  // --- runner vertical motion ---
  const ducking = duckHeld();
  if (jumpPressed() && runner.grounded) runner.jump();
  // Double jump: one extra jump press while airborne.
  else if (jumpPressed() && !runner.grounded && runner.jumpsUsed < 2) runner.jump();

  if (!runner.grounded) {
    let g = GRAVITY;
    if (runner.vy > 0 && jumpHeld() && runner.jumpHold < JUMP_HOLD_TIME) {
      g *= JUMP_HOLD_GRAVITY;             // variable jump height
      runner.jumpHold += dt;
    }
    if (ducking) g += FAST_FALL;          // slam down when ducking mid-air
    runner.vy -= g * dt;
    runner.y += runner.vy * dt;
    if (runner.y <= 0) {
      runner.y = 0;
      runner.vy = 0;
      runner.grounded = true;
      runner.jumpsUsed = 0;
    }
  }
  runner.ducking = runner.grounded && ducking;
  runner.runPhase += dt * (6 + speed / 55);
  tickDust(dt); // visual only

  // --- obstacles ---
  spawnTimer -= dt;
  if (spawnTimer <= 0) spawnObstacle(speed);
  for (const ob of obstacles) ob.x -= speed * dt;
  obstacles = obstacles.filter((ob) => ob.x + ob.w > -60);

  // --- coins ---
  coinTimer -= dt;
  if (coinTimer <= 0) spawnCoin();
  for (const coin of coins) coin.x -= speed * dt;
  coins = coins.filter((coin) => !coin.taken && coin.x + COIN_R > -20);

  // --- collisions ---
  const rb = runner.box();
  // Coin pickup: coin centre inside the runner box (slightly expanded).
  for (const coin of coins) {
    if (
      coin.x > rb.x - COIN_R && coin.x < rb.x + rb.w + COIN_R &&
      coin.y > rb.y - COIN_R && coin.y < rb.y + rb.h + COIN_R
    ) {
      coin.taken = true;
      coinsCollected += 1;
      bonusPoints += COIN_POINTS;
    }
  }
  for (const ob of obstacles) {
    const obBox = obstacleBox(ob);
    if (boxesOverlap(rb, obBox)) {
      endRun();
      break;
    }
  }

  pressed.clear();
}

function obstacleBox(ob) {
  if (ob.kind === "block") {
    return { x: ob.x, y: GROUND_Y - ob.h, w: ob.w, h: ob.h };
  }
  // bar: floats so its underside is `clearance` above the ground
  return { x: ob.x, y: GROUND_Y - ob.clearance - ob.h, w: ob.w, h: ob.h };
}

function boxesOverlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

/* ---------------------------------------------------------------------
   7. Rendering
   --------------------------------------------------------------------- */

let skyGradCache = null;
function drawBackground() {
  // Gradient sky (cached).
  if (!skyGradCache) {
    skyGradCache = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    skyGradCache.addColorStop(0, "#1b2350");
    skyGradCache.addColorStop(0.55, "#12173a");
    skyGradCache.addColorStop(1, "#0e1230");
  }
  ctx.fillStyle = skyGradCache;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  // Stars with a gentle twinkle.
  const tNow = performance.now() / 900;
  for (const s of STARS) {
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(tNow + s.tw));
    ctx.fillStyle = "#dfe6ff";
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // Moon with a soft halo.
  ctx.save();
  ctx.shadowColor = "rgba(255,243,196,0.7)";
  ctx.shadowBlur = 24;
  ctx.fillStyle = "#fff3c4";
  ctx.beginPath();
  ctx.arc(VIEW_W - 110, 52, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Parallax layer 1 (slowest): distant skyline.
  ctx.fillStyle = "#171e47";
  const off1 = (distancePx * 0.12) % 200;
  for (let x = -off1; x < VIEW_W; x += 200) {
    ctx.fillRect(x + 8, GROUND_Y - 132, 58, 132);
    ctx.fillRect(x + 84, GROUND_Y - 96, 44, 96);
    ctx.fillRect(x + 142, GROUND_Y - 114, 28, 114);
  }
  // Parallax layer 2: nearer skyline with lit windows.
  ctx.fillStyle = "#12173a";
  const offset = (distancePx * 0.25) % 160;
  for (let x = -offset; x < VIEW_W; x += 160) {
    ctx.fillRect(x + 10, GROUND_Y - 120, 52, 120);
    ctx.fillRect(x + 78, GROUND_Y - 88, 40, 88);
    ctx.fillRect(x + 128, GROUND_Y - 104, 24, 104);
    ctx.fillStyle = "rgba(255,213,79,0.5)";
    ctx.fillRect(x + 20, GROUND_Y - 100, 5, 6);
    ctx.fillRect(x + 38, GROUND_Y - 78, 5, 6);
    ctx.fillRect(x + 88, GROUND_Y - 66, 5, 6);
    ctx.fillStyle = "#12173a";
  }
  // Parallax layer 3 (fastest): low foreground silhouettes.
  ctx.fillStyle = "rgba(8,10,24,0.55)";
  const off3 = (distancePx * 0.55) % 120;
  for (let x = -off3; x < VIEW_W; x += 120) {
    ctx.fillRect(x + 16, GROUND_Y - 26, 34, 26);
    ctx.fillRect(x + 74, GROUND_Y - 18, 22, 18);
  }
}

let groundGradCache = null;
function drawGround() {
  if (!groundGradCache) {
    groundGradCache = ctx.createLinearGradient(0, GROUND_Y, 0, VIEW_H);
    groundGradCache.addColorStop(0, "#232a5c");
    groundGradCache.addColorStop(0.25, "#1b2148");
    groundGradCache.addColorStop(1, "#11142e");
  }
  ctx.fillStyle = groundGradCache;
  ctx.fillRect(0, GROUND_Y, VIEW_W, VIEW_H - GROUND_Y);
  ctx.save();
  ctx.shadowColor = "rgba(255,213,79,0.65)";
  ctx.shadowBlur = 8;
  ctx.fillStyle = "#ffd54f";
  ctx.fillRect(0, GROUND_Y, VIEW_W, 3);
  ctx.restore();
  // Scrolling ground ticks.
  ctx.fillStyle = "#39406e";
  const offset = distancePx % 48;
  for (let x = -offset; x < VIEW_W; x += 48) {
    ctx.fillRect(x, GROUND_Y + 18, 22, 4);
  }
}

function drawRunner() {
  const baseY = GROUND_Y - runner.y;      // runner's feet, screen y
  const h = runner.height();
  const topY = baseY - h;

  ctx.save();
  if (phase === "over") {
    // Tipped over: draw the body rotated flat on the ground.
    ctx.translate(RUNNER_X + RUNNER_W / 2, GROUND_Y - 8);
    ctx.rotate(-Math.PI / 2.4);
    ctx.translate(-RUNNER_W / 2, -RUNNER_H_STAND);
    drawRunnerBody(0, 0, RUNNER_H_STAND, false);
    ctx.restore();
    return;
  }
  drawRunnerBody(RUNNER_X, topY, h, runner.ducking);
  ctx.restore();

  // Legs (only meaningful while upright).
  if (runner.grounded && phase === "running") {
    const swing = Math.sin(runner.runPhase) * 8;
    ctx.strokeStyle = "#e8eaf6";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(RUNNER_X + 9, baseY - 14);
    ctx.lineTo(RUNNER_X + 9 + swing, baseY);
    ctx.moveTo(RUNNER_X + 17, baseY - 14);
    ctx.lineTo(RUNNER_X + 17 - swing, baseY);
    ctx.stroke();
  } else if (!runner.grounded) {
    // Tucked legs mid-jump.
    ctx.strokeStyle = "#e8eaf6";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(RUNNER_X + 9, baseY - 12);
    ctx.lineTo(RUNNER_X + 5, baseY - 2);
    ctx.moveTo(RUNNER_X + 17, baseY - 12);
    ctx.lineTo(RUNNER_X + 22, baseY - 3);
    ctx.stroke();
  }
}

// Body + head at an (x, y) top-left with the given total height.
function drawRunnerBody(x, y, h, ducking) {
  // Torso: rounded, gradient-shaded.
  const torsoH = Math.max(10, h - 16);
  const tg = ctx.createLinearGradient(0, y, 0, y + h);
  tg.addColorStop(0, "#81d4fa");
  tg.addColorStop(0.55, "#4fc3f7");
  tg.addColorStop(1, "#0288d1");
  ctx.fillStyle = tg;
  roundRectPathS(x + 4, y + (h - torsoH), RUNNER_W - 8, torsoH, 5);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.35)";
  roundRectPathS(x + 7, y + (h - torsoH) + 2, RUNNER_W - 14, 4, 2);
  ctx.fill();
  // Head: glossy circle perched at the top, pushed forward when ducking.
  const headR = 8;
  const headX = x + RUNNER_W / 2 + (ducking ? 5 : 0);
  const headY = y + headR - 1;
  const hg = ctx.createRadialGradient(headX - 2, headY - 3, 1, headX, headY, headR);
  hg.addColorStop(0, "#fff8d6");
  hg.addColorStop(0.6, "#ffd54f");
  hg.addColorStop(1, "#e6a817");
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(headX, headY, headR, 0, Math.PI * 2);
  ctx.fill();
  // Eye.
  ctx.fillStyle = "#263238";
  ctx.beginPath();
  ctx.arc(headX + 3, headY - 1, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

function roundRectPathS(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function drawObstacles() {
  for (const ob of obstacles) {
    const b = obstacleBox(ob);
    if (ob.kind === "block") {
      const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
      g.addColorStop(0, "#ff8a80");
      g.addColorStop(0.5, "#ef5350");
      g.addColorStop(1, "#c62828");
      ctx.fillStyle = g;
      roundRectPathS(b.x, b.y, b.w, b.h, 4);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      roundRectPathS(b.x + 3, b.y + 2, b.w - 6, 5, 2);
      ctx.fill();
      ctx.fillStyle = "#7f1010";
      ctx.fillRect(b.x, b.y + b.h - 4, b.w, 4);
    } else {
      const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
      g.addColorStop(0, "#ce93d8");
      g.addColorStop(0.5, "#ab47bc");
      g.addColorStop(1, "#7b1fa2");
      ctx.fillStyle = g;
      roundRectPathS(b.x, b.y, b.w, b.h, 4);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      roundRectPathS(b.x + 3, b.y + 2, b.w - 6, 4, 2);
      ctx.fill();
      ctx.fillStyle = "#4a1063";
      ctx.fillRect(b.x, b.y + b.h - 4, b.w, 4);
      // Support struts down toward the ground for readability.
      ctx.fillStyle = "rgba(171,71,188,0.35)";
      ctx.fillRect(b.x + 3, b.y + b.h, 3, GROUND_Y - (b.y + b.h));
      ctx.fillRect(b.x + b.w - 6, b.y + b.h, 3, GROUND_Y - (b.y + b.h));
    }
  }
}
function drawCoins() {
  const spin = Math.abs(Math.sin(performance.now() / 280));
  for (const coin of coins) {
    ctx.save();
    ctx.shadowColor = "rgba(255,213,79,0.8)";
    ctx.shadowBlur = 10;
    ctx.fillStyle = "#ffd54f";
    ctx.beginPath();
    ctx.ellipse(coin.x, coin.y, Math.max(2.5, COIN_R * spin), COIN_R, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "rgba(230,168,23,0.9)";
    ctx.beginPath();
    ctx.ellipse(coin.x, coin.y, Math.max(1.2, (COIN_R - 3.5) * spin), COIN_R - 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}
function drawDust() {
  for (const p of dustParticles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, (p.life / p.max)) * 0.5;
    ctx.fillStyle = "#c9bfa8";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawHud() {
  ctx.fillStyle = "#e8eaf6";
  ctx.font = "bold 22px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(scoreMeters() + " m", VIEW_W - 18, 34);
  ctx.font = "14px 'Segoe UI', system-ui, sans-serif";
  ctx.fillStyle = "#9fa8c9";
  ctx.fillText("Best " + bestMeters + " m", VIEW_W - 18, 56);
  // Coin counter (bonus points are separate from the distance score).
  ctx.font = "bold 16px 'Segoe UI', system-ui, sans-serif";
  ctx.fillStyle = "#ffd54f";
  ctx.textAlign = "left";
  ctx.fillText("Coins: " + coinsCollected + "  (+" + bonusPoints + " bonus)", 18, 34);
  ctx.textAlign = "left";
}

function drawCenterMessage(title, subtitle) {
  ctx.fillStyle = "rgba(11, 14, 26, 0.72)";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.fillStyle = "#ffd54f";
  ctx.font = "bold 44px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(title, VIEW_W / 2, VIEW_H / 2 - 12);
  ctx.fillStyle = "#e8eaf6";
  ctx.font = "18px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText(subtitle, VIEW_W / 2, VIEW_H / 2 + 24);
  ctx.textAlign = "left";
}

function render() {
  ctx.clearRect(0, 0, VIEW_W, VIEW_H);
  drawBackground();
  drawGround();
  drawDust();
  drawCoins();
  drawObstacles();
  // Soft contact shadow under the runner (shrinks as it jumps).
  if (phase !== "over") {
    const shScale = Math.max(0.35, 1 - runner.y / 220);
    ctx.save();
    ctx.globalAlpha = 0.35 * shScale;
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.ellipse(RUNNER_X + RUNNER_W / 2, GROUND_Y + 7, 18 * shScale, 4.5 * shScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  drawRunner();
  drawHud();
  if (milestoneTimer > 0 && phase === "running" && !paused) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, milestoneTimer);
    ctx.fillStyle = "#ffd54f";
    ctx.font = "bold 36px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(milestoneText, VIEW_W / 2, 92);
    ctx.restore();
    ctx.textAlign = "left";
  }
  if (phase === "ready") {
    drawCenterMessage("SPRINT", "Press Space or click to start running");
  } else if (phase === "over") {
    drawCenterMessage(
      "WRECKED — " + scoreMeters() + " m",
      "Press Space, R, or Enter to run again"
    );
  } else if (paused) {
    drawCenterMessage("Paused", "Press P or Esc to resume");
  }
}

/* ---------------------------------------------------------------------
   8. Main loop
   requestAnimationFrame with a clamped delta so a backgrounded tab
   can't produce a physics-exploding step.
   --------------------------------------------------------------------- */

let lastTime = null;

function frame(timestamp) {
  if (lastTime === null) lastTime = timestamp;
  let dt = (timestamp - lastTime) / 1000;
  lastTime = timestamp;
  if (dt > 0.05) dt = 0.05;
  if (dt < 0) dt = 0;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
