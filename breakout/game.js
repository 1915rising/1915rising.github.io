"use strict";

/*
 * Breakout — an original implementation for 1915 Arcade.
 * Vanilla JavaScript + Canvas 2D. No libraries, no assets.
 *
 * Layout of this file:
 *   1. Constants & canvas setup
 *   2. Input (keyboard + mouse)
 *   3. Game state & level construction
 *   4. Physics & collision
 *   5. Update loop
 *   6. Rendering
 *   7. Main loop & boot
 */

/* ------------------------------------------------------------------ */
/* 1. Constants & canvas setup                                        */
/* ------------------------------------------------------------------ */

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const WIDTH = canvas.width;    // 480
const HEIGHT = canvas.height;  // 600

const PADDLE_WIDTH = 84;
const PADDLE_HEIGHT = 12;
const PADDLE_Y = HEIGHT - 32;          // top edge of the paddle
const PADDLE_KEY_SPEED = 460;          // px per second with arrow keys

const BALL_RADIUS = 7;
const BALL_BASE_SPEED = 320;           // px per second on level 1
const BALL_SPEED_PER_LEVEL = 45;       // extra speed each new level
const BALL_MAX_BOUNCE_ANGLE = Math.PI / 3; // 60 degrees from vertical

const BRICK_ROWS = 6;
const BRICK_COLS = 8;
const BRICK_GAP = 4;
const BRICK_TOP = 64;
const BRICK_SIDE = 16;
const BRICK_HEIGHT = 18;
const BRICK_WIDTH =
  (WIDTH - BRICK_SIDE * 2 - BRICK_GAP * (BRICK_COLS - 1)) / BRICK_COLS;

// One colour (and one point value) per row, top row worth the most.
const ROW_STYLES = [
  { color: "#ef5350", points: 60 },
  { color: "#ff9800", points: 50 },
  { color: "#ffd54f", points: 40 },
  { color: "#66bb6a", points: 30 },
  { color: "#42a5f5", points: 20 },
  { color: "#ab7be8", points: 10 },
];

const START_LIVES = 3;

// Power-up bricks: a marked subset drops a falling pickup when broken.
const POWERUP_BRICK_CHANCE = 0.18;
const POWERUP_TYPES = ["WIDE", "MULTI", "SLOW"];
const POWERUP_FALL_SPEED = 150;
const POWERUP_COLORS = { WIDE: "#4dd0e1", MULTI: "#ffb74d", SLOW: "#ba68c8" };
const WIDE_DURATION = 12;
const WIDE_FACTOR = 1.6;
const SLOW_DURATION = 8;
const SLOW_FACTOR = 0.6;
let powerupCycle = 0;

const BEST_KEY = "arcade-breakout-best";

function loadBest() {
  try {
    const value = parseInt(localStorage.getItem(BEST_KEY), 10);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch (err) {
    return 0; // storage unavailable (e.g. private mode) — play without it
  }
}

function saveBest() {
  try {
    localStorage.setItem(BEST_KEY, String(game.best));
  } catch (err) {
    // Storage unavailable — best simply won't persist.
  }
}

/* ------------------------------------------------------------------ */
/* 2. Input                                                           */
/* ------------------------------------------------------------------ */

const keys = { left: false, right: false };
let mouseX = null; // paddle target from the mouse, in canvas coordinates

document.addEventListener("keydown", (event) => {
  if (event.key === "ArrowLeft" || event.key === "a") keys.left = true;
  if (event.key === "ArrowRight" || event.key === "d") keys.right = true;
  if (event.key === "p" || event.key === "P" || event.key === "Escape") {
    togglePause();
    return;
  }
  if (event.key === "r" || event.key === "R") {
    if (game.state === "gameover" || game.state === "win") resetGame();
    return;
  }
  if (event.key === " ") {
    event.preventDefault();
    onActionButton();
  }
  if (event.key === "Enter") onActionButton();
});

document.addEventListener("keyup", (event) => {
  if (event.key === "ArrowLeft" || event.key === "a") keys.left = false;
  if (event.key === "ArrowRight" || event.key === "d") keys.right = false;
});

canvas.addEventListener("mousemove", (event) => {
  const rect = canvas.getBoundingClientRect();
  // Scale from CSS pixels to canvas pixels (canvas may be shrunk on mobile).
  mouseX = ((event.clientX - rect.left) / rect.width) * WIDTH;
});

canvas.addEventListener("mousedown", () => onActionButton());

canvas.addEventListener("touchmove", (event) => {
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const touch = event.touches[0];
  mouseX = ((touch.clientX - rect.left) / rect.width) * WIDTH;
}, { passive: false });

canvas.addEventListener("touchstart", (event) => {
  // Move the paddle to the tap, too, so a tap both positions and launches.
  const rect = canvas.getBoundingClientRect();
  const touch = event.touches[0];
  if (touch) {
    mouseX = ((touch.clientX - rect.left) / rect.width) * WIDTH;
  }
  onActionButton();
});

// Space / click means "launch the ball" while waiting, and "restart"
// once the game is over. While paused it just resumes, so a stray click
// to get back in never accidentally launches the ball.
function onActionButton() {
  if (game.paused) {
    game.paused = false;
    return;
  }
  if (game.state === "ready") {
    launchBall();
  } else if (game.state === "gameover" || game.state === "win") {
    resetGame();
  }
}

// Pause only applies to a live game (waiting to launch or in play), so
// it can never freeze the game-over / win screens. The ball's launch
// state is untouched: a paused "ready" ball is still waiting on resume.
function togglePause() {
  if (game.state !== "playing" && game.state !== "ready") return;
  game.paused = !game.paused;
}

/* ------------------------------------------------------------------ */
/* 3. Game state & level construction                                 */
/* ------------------------------------------------------------------ */

const game = {
  state: "ready", // "ready" | "playing" | "gameover" | "win"
  score: 0,
  best: loadBest(),
  paused: false,
  lives: START_LIVES,
  level: 1,
  paddle: { x: WIDTH / 2 - PADDLE_WIDTH / 2 },
  ball: { x: 0, y: 0, vx: 0, vy: 0, speed: BALL_BASE_SPEED },
  balls: [],   // every live ball; game.ball is always balls[0]
  pickups: [], // falling power-up pickups waiting to be caught
  effects: { wide: 0, slow: 0 }, // seconds remaining per timed effect
  bricks: [],
};

function currentPaddleWidth() {
  return game.effects.wide > 0 ? Math.round(PADDLE_WIDTH * WIDE_FACTOR) : PADDLE_WIDTH;
}

function effectiveBallSpeed(ball) {
  return ball.speed * (game.effects.slow > 0 ? SLOW_FACTOR : 1);
}

// Brief juice on a brick break: a fading flash where the brick was and
// a floating "+points" label. Both live for well under a second.
const brickFlashes = [];
const floaters = [];
const ballTrail = []; // visual only: recent ball positions for a glow trail

// --- Visual helpers (rendering only) ---
function shadeHex(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, v + amt));
  return "rgb(" + c((n >> 16) & 255) + "," + c((n >> 8) & 255) + "," + c(n & 255) + ")";
}
let bgGradCache = null;
function bgGradient() {
  if (!bgGradCache) {
    bgGradCache = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    bgGradCache.addColorStop(0, "#171d42");
    bgGradCache.addColorStop(0.6, "#10142a");
    bgGradCache.addColorStop(1, "#0a0d20");
  }
  return bgGradCache;
}
const brickGradCache = {};
function brickGradient(color, y, h) {
  let g = brickGradCache[color];
  if (!g) {
    g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, shadeHex(color, 55));
    g.addColorStop(0.45, color);
    g.addColorStop(1, shadeHex(color, -45));
    brickGradCache[color] = g;
  }
  return g;
}
function roundRectPath(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function tickEffects(dt) {
  for (let i = brickFlashes.length - 1; i >= 0; i--) {
    brickFlashes[i].life -= dt;
    if (brickFlashes[i].life <= 0) brickFlashes.splice(i, 1);
  }
  for (let i = floaters.length - 1; i >= 0; i--) {
    floaters[i].life -= dt;
    floaters[i].y -= 30 * dt;
    if (floaters[i].life <= 0) floaters.splice(i, 1);
  }
}

function buildLevel() {
  game.bricks = [];
  for (let row = 0; row < BRICK_ROWS; row++) {
    for (let col = 0; col < BRICK_COLS; col++) {
      game.bricks.push({
        x: BRICK_SIDE + col * (BRICK_WIDTH + BRICK_GAP),
        y: BRICK_TOP + row * (BRICK_HEIGHT + BRICK_GAP),
        width: BRICK_WIDTH,
        height: BRICK_HEIGHT,
        color: ROW_STYLES[row].color,
        points: ROW_STYLES[row].points,
        alive: true,
        powerup: Math.random() < POWERUP_BRICK_CHANCE
          ? POWERUP_TYPES[(powerupCycle++) % POWERUP_TYPES.length]
          : null,
      });
    }
  }
}

function ballSpeedForLevel(level) {
  return BALL_BASE_SPEED + (level - 1) * BALL_SPEED_PER_LEVEL;
}

// Park the ball on the paddle, waiting for a launch.
function resetBall() {
  ballTrail.length = 0;
  game.balls = [game.ball];
  game.pickups.length = 0;
  game.effects.wide = 0;
  game.effects.slow = 0;
  game.ball.speed = ballSpeedForLevel(game.level);
  game.ball.x = game.paddle.x + currentPaddleWidth() / 2;
  game.ball.y = PADDLE_Y - BALL_RADIUS - 1;
  game.ball.vx = 0;
  game.ball.vy = 0;
  game.state = "ready";
}

function spawnPickup(x, y, type) {
  game.pickups.push({ x: x, y: y, type: type });
}

function spawnExtraBalls() {
  const source = game.balls[0];
  if (!source) return;
  const speed = effectiveBallSpeed(source);
  for (const angle of [-0.6, 0.6]) {
    game.balls.push({
      x: source.x, y: source.y,
      vx: speed * Math.sin(angle),
      vy: -speed * Math.cos(angle),
      speed: source.speed,
    });
  }
}

function applyPickup(type) {
  if (type === "WIDE") {
    game.effects.wide = WIDE_DURATION;
  } else if (type === "SLOW") {
    if (game.effects.slow <= 0) {
      for (const b of game.balls) { b.vx *= SLOW_FACTOR; b.vy *= SLOW_FACTOR; }
    }
    game.effects.slow = SLOW_DURATION;
  } else if (type === "MULTI") {
    spawnExtraBalls();
  }
  syncHud();
}

// Timed effects count down; when SLOW lapses the balls speed back up.
function tickPowerups(dt) {
  if (game.effects.wide > 0) game.effects.wide = Math.max(0, game.effects.wide - dt);
  if (game.effects.slow > 0) {
    game.effects.slow = Math.max(0, game.effects.slow - dt);
    if (game.effects.slow <= 0) {
      for (const b of game.balls) { b.vx /= SLOW_FACTOR; b.vy /= SLOW_FACTOR; }
    }
  }
  if (game.effects.wide > 0 || game.effects.slow > 0) syncHud();
}

function updatePickups(dt) {
  const width = currentPaddleWidth();
  for (let i = game.pickups.length - 1; i >= 0; i--) {
    const pickup = game.pickups[i];
    pickup.y += POWERUP_FALL_SPEED * dt;
    const caught =
      pickup.y + 10 >= PADDLE_Y && pickup.y - 10 <= PADDLE_Y + PADDLE_HEIGHT &&
      pickup.x >= game.paddle.x - 6 && pickup.x <= game.paddle.x + width + 6;
    if (caught) {
      applyPickup(pickup.type);
      game.pickups.splice(i, 1);
    } else if (pickup.y - 12 > HEIGHT) {
      game.pickups.splice(i, 1);
    }
  }
}

function launchBall() {
  // Launch upward at a slight random angle so no two serves are alike.
  const angle = (Math.random() * 0.5 - 0.25) * BALL_MAX_BOUNCE_ANGLE;
  game.ball.vx = game.ball.speed * Math.sin(angle);
  game.ball.vy = -game.ball.speed * Math.cos(angle);
  game.state = "playing";
}

function resetGame() {
  game.score = 0;
  game.paused = false;
  brickFlashes.length = 0;
  floaters.length = 0;
  game.lives = START_LIVES;
  game.level = 1;
  game.paddle.x = WIDTH / 2 - PADDLE_WIDTH / 2;
  buildLevel();
  resetBall();
  syncHud();
}

function nextLevel() {
  game.level += 1;
  buildLevel();
  resetBall();
  syncHud();
}

/* ------------------------------------------------------------------ */
/* 4. Physics & collision                                             */
/* ------------------------------------------------------------------ */

function movePaddle(dt) {
  if (keys.left) game.paddle.x -= PADDLE_KEY_SPEED * dt;
  if (keys.right) game.paddle.x += PADDLE_KEY_SPEED * dt;

  if (mouseX !== null) {
    // Ease the paddle centre toward the mouse for a smooth feel.
    const target = mouseX - currentPaddleWidth() / 2;
    game.paddle.x += (target - game.paddle.x) * Math.min(1, dt * 22);
  }

  // Keep the paddle inside the arena.
  if (game.paddle.x < 0) game.paddle.x = 0;
  if (game.paddle.x > WIDTH - currentPaddleWidth()) {
    game.paddle.x = WIDTH - currentPaddleWidth();
  }
}

function bounceOffWalls(ball) {
  ball = ball || game.ball;
  if (ball.x - BALL_RADIUS < 0) {
    ball.x = BALL_RADIUS;
    ball.vx = Math.abs(ball.vx);
  } else if (ball.x + BALL_RADIUS > WIDTH) {
    ball.x = WIDTH - BALL_RADIUS;
    ball.vx = -Math.abs(ball.vx);
  }
  if (ball.y - BALL_RADIUS < 0) {
    ball.y = BALL_RADIUS;
    ball.vy = Math.abs(ball.vy);
  }
}

// The paddle bounce is the heart of Breakout: where the ball lands on
// the paddle decides the rebound angle, from straight up (dead centre)
// to 60 degrees off vertical (the very edge).
function bounceOffPaddle(ball) {
  ball = ball || game.ball;
  const paddle = game.paddle;
  const width = currentPaddleWidth();
  if (ball.vy <= 0) return; // only when travelling downward

  const overPaddle =
    ball.x + BALL_RADIUS > paddle.x &&
    ball.x - BALL_RADIUS < paddle.x + width &&
    ball.y + BALL_RADIUS >= PADDLE_Y &&
    ball.y + BALL_RADIUS <= PADDLE_Y + PADDLE_HEIGHT + ball.vy * 0.05 + 4;

  if (!overPaddle) return;

  const centre = paddle.x + width / 2;
  let offset = (ball.x - centre) / (width / 2);
  offset = Math.max(-1, Math.min(1, offset));

  const angle = offset * BALL_MAX_BOUNCE_ANGLE;
  const speed = effectiveBallSpeed(ball);
  ball.vx = speed * Math.sin(angle);
  ball.vy = -speed * Math.cos(angle);
  ball.y = PADDLE_Y - BALL_RADIUS - 0.5; // rest it exactly on the paddle
}

// Circle-vs-rectangle test for each live brick. On a hit the brick dies,
// the score grows, and the ball reflects along the shallower overlap
// axis so corner hits behave sensibly.
function collideBricks(ball) {
  ball = ball || game.ball;
  for (const brick of game.bricks) {
    if (!brick.alive) continue;

    const nearestX = Math.max(brick.x, Math.min(ball.x, brick.x + brick.width));
    const nearestY = Math.max(brick.y, Math.min(ball.y, brick.y + brick.height));
    const dx = ball.x - nearestX;
    const dy = ball.y - nearestY;
    if (dx * dx + dy * dy > BALL_RADIUS * BALL_RADIUS) continue;

    brick.alive = false;
    game.score += brick.points;
    brickFlashes.push({
      x: brick.x, y: brick.y, width: brick.width, height: brick.height,
      color: brick.color, life: 0.18, max: 0.18,
    });
    floaters.push({
      x: brick.x + brick.width / 2, y: brick.y,
      text: "+" + brick.points, life: 0.7, max: 0.7,
    });
    if (brick.powerup) {
      spawnPickup(brick.x + brick.width / 2, brick.y + brick.height / 2, brick.powerup);
    }
    syncHud();

    if (Math.abs(dx) > Math.abs(dy)) {
      ball.vx = dx > 0 ? Math.abs(ball.vx) : -Math.abs(ball.vx);
    } else {
      ball.vy = dy > 0 ? Math.abs(ball.vy) : -Math.abs(ball.vy);
    }

    if (game.bricks.every((b) => !b.alive)) {
      nextLevel();
    }
    return; // one brick per frame keeps the physics stable
  }
}

// A life is lost only when EVERY ball is gone (multi-ball safe).
function loseBallIfOut() {
  game.balls = game.balls.filter((b) => b.y - BALL_RADIUS <= HEIGHT);
  if (game.balls.length > 0) {
    game.ball = game.balls[0];
    return;
  }

  game.lives -= 1;
  syncHud();
  if (game.lives <= 0) {
    game.state = "gameover";
  } else {
    resetBall();
  }
}

/* ------------------------------------------------------------------ */
/* 5. Update loop                                                     */
/* ------------------------------------------------------------------ */

function update(dt) {
  if (game.paused) return; // ball, paddle and effects all freeze
  tickEffects(dt);
  movePaddle(dt);

  if (game.state === "ready") {
    // The ball rides the paddle until launched.
    game.ball.x = game.paddle.x + currentPaddleWidth() / 2;
    game.ball.y = PADDLE_Y - BALL_RADIUS - 1;
    return;
  }
  if (game.state !== "playing") return;

  tickPowerups(dt);
  updatePickups(dt);

  for (const ball of game.balls.slice()) {
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    if (ball === game.balls[0]) {
      ballTrail.push({ x: ball.x, y: ball.y });
      if (ballTrail.length > 14) ballTrail.shift();
    }
    bounceOffWalls(ball);
    bounceOffPaddle(ball);
    collideBricks(ball);
    if (game.state !== "playing") return; // e.g. next level was reached
  }
  loseBallIfOut();
}

/* ------------------------------------------------------------------ */
/* 6. Rendering                                                       */
/* ------------------------------------------------------------------ */

function draw() {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = bgGradient();
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Bricks: rounded, gradient-shaded, with a glossy top highlight.
  for (const brick of game.bricks) {
    if (!brick.alive) continue;
    ctx.fillStyle = brickGradient(brick.color, brick.y, brick.height);
    roundRectPath(brick.x, brick.y, brick.width, brick.height, 5);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.38)";
    roundRectPath(brick.x + 3, brick.y + 2, brick.width - 6, 5, 2.5);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    roundRectPath(brick.x + 3, brick.y + brick.height - 5, brick.width - 6, 3, 1.5);
    ctx.fill();
    if (brick.powerup) {
      // Marked power-up brick: glowing dot + the pickup's initial.
      ctx.save();
      ctx.shadowColor = POWERUP_COLORS[brick.powerup];
      ctx.shadowBlur = 8;
      ctx.fillStyle = POWERUP_COLORS[brick.powerup];
      ctx.beginPath();
      ctx.arc(brick.x + brick.width / 2, brick.y + brick.height / 2, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = "#10142a";
      ctx.font = "bold 9px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(brick.powerup[0], brick.x + brick.width / 2, brick.y + brick.height / 2 + 3);
    }
  }

  // Falling power-up pickups: coloured chips labelled with their effect.
  for (const pickup of game.pickups) {
    ctx.save();
    ctx.shadowColor = POWERUP_COLORS[pickup.type];
    ctx.shadowBlur = 10;
    ctx.fillStyle = POWERUP_COLORS[pickup.type];
    roundRectPath(pickup.x - 11, pickup.y - 11, 22, 22, 6);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#10142a";
    ctx.font = "bold 12px 'Segoe UI', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(pickup.type[0], pickup.x, pickup.y + 4);
  }

  // Brick-break flashes
  for (const flash of brickFlashes) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, flash.life / flash.max);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(flash.x, flash.y, flash.width, flash.height);
    ctx.restore();
  }

  // Floating score text
  ctx.textAlign = "center";
  for (const floater of floaters) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, floater.life / floater.max);
    ctx.fillStyle = "#ffd54f";
    ctx.font = "bold 14px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(floater.text, floater.x, floater.y);
    ctx.restore();
  }

  // Ball trail (fading, shrinking ghosts)
  for (let ti = 0; ti < ballTrail.length; ti++) {
    const tp = ballTrail[ti];
    const tf = ti / Math.max(1, ballTrail.length);
    ctx.save();
    ctx.globalAlpha = tf * 0.28;
    ctx.fillStyle = "#9fc3ff";
    ctx.beginPath();
    ctx.arc(tp.x, tp.y, BALL_RADIUS * (0.35 + 0.6 * tf), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Paddle: glossy gold gradient, rounded, soft glow.
  ctx.save();
  ctx.shadowColor = "rgba(255,213,79,0.55)";
  ctx.shadowBlur = 12;
  const padGrad = ctx.createLinearGradient(0, PADDLE_Y, 0, PADDLE_Y + PADDLE_HEIGHT);
  padGrad.addColorStop(0, "#fff3c4");
  padGrad.addColorStop(0.45, "#ffd54f");
  padGrad.addColorStop(1, "#e6a817");
  ctx.fillStyle = padGrad;
  roundRectPath(game.paddle.x, PADDLE_Y, currentPaddleWidth(), PADDLE_HEIGHT, 6);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  roundRectPath(game.paddle.x + 6, PADDLE_Y + 2, currentPaddleWidth() - 12, 3, 1.5);
  ctx.fill();

  // Balls: glowing radial-gradient spheres (one per live ball).
  for (const ball of game.balls) {
    ctx.save();
    ctx.shadowColor = "rgba(232,234,246,0.9)";
    ctx.shadowBlur = 16;
    const ballGrad = ctx.createRadialGradient(
      ball.x - 2, ball.y - 2, 1, ball.x, ball.y, BALL_RADIUS);
    ballGrad.addColorStop(0, "#ffffff");
    ballGrad.addColorStop(0.6, "#e8eaf6");
    ballGrad.addColorStop(1, "#aeb6d8");
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = ballGrad;
    ctx.fill();
    ctx.closePath();
    ctx.restore();
  }

  // State overlays
  ctx.textAlign = "center";
  if (game.state === "ready") {
    ctx.fillStyle = "#e8eaf6";
    ctx.font = "20px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("Press Space or click to launch", WIDTH / 2, HEIGHT / 2 + 60);
  } else if (game.state === "gameover") {
    ctx.fillStyle = "#ffd54f";
    ctx.font = "bold 40px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("GAME OVER", WIDTH / 2, HEIGHT / 2 - 10);
    ctx.fillStyle = "#e8eaf6";
    ctx.font = "20px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("Score: " + game.score, WIDTH / 2, HEIGHT / 2 + 28);
    ctx.fillText("Best: " + game.best, WIDTH / 2, HEIGHT / 2 + 56);
    ctx.fillText("Press Space or R to play again", WIDTH / 2, HEIGHT / 2 + 88);
  }

  if (game.paused) {
    ctx.fillStyle = "#ffd54f";
    ctx.font = "bold 40px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("PAUSED", WIDTH / 2, HEIGHT / 2 - 10);
    ctx.fillStyle = "#e8eaf6";
    ctx.font = "20px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("Press P or Esc to resume", WIDTH / 2, HEIGHT / 2 + 28);
  }
}

function syncHud() {
  // Best updates live the moment it's beaten, and persists immediately.
  if (game.score > game.best) {
    game.best = game.score;
    saveBest();
  }
  document.getElementById("score").textContent = String(game.score);
  document.getElementById("best").textContent = String(game.best);
  document.getElementById("level").textContent = String(game.level);
  document.getElementById("lives").textContent = String(game.lives);
  const powerEl = document.getElementById("power");
  if (powerEl) {
    const active = [];
    if (game.effects.wide > 0) active.push("WIDE " + Math.ceil(game.effects.wide) + "s");
    if (game.effects.slow > 0) active.push("SLOW " + Math.ceil(game.effects.slow) + "s");
    if (game.balls.length > 1) active.push("BALLS x" + game.balls.length);
    powerEl.textContent = active.length ? active.join(" · ") : "—";
  }
}

/* ------------------------------------------------------------------ */
/* 7. Main loop & boot                                                */
/* ------------------------------------------------------------------ */

let lastTime = 0;

function frame(timestamp) {
  // Clamp the step so a background tab can't teleport the ball.
  const dt = Math.min((timestamp - lastTime) / 1000, 0.033) || 0;
  lastTime = timestamp;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

buildLevel();
resetBall();
syncHud();
requestAnimationFrame(frame);

// Exposed for automated smoke tests (and curious players in devtools).
window.BreakoutGame = game;
