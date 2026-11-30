'use strict';

/* ============================================================================
 * Starfall — a tiny canvas arcade game.
 *
 * You pilot the last ship in orbit. Waves of husks fall from the top of the
 * screen; shoot them down before they reach the bottom or hit your ship.
 * Survive the wave, and the next one falls faster.
 *
 * Structure:
 *   1. Constants & canvas setup
 *   2. Input
 *   3. Entities (factory functions)
 *   4. Game state & wave control
 *   5. Update logic
 *   6. Rendering
 *   7. Main loop
 * ========================================================================== */

/* --------------------------------------------------------------------------
 * 1. Constants & canvas setup
 * ------------------------------------------------------------------------ */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const WIDTH = canvas.width;   // 480
const HEIGHT = canvas.height; // 640

const PLAYER_SPEED = 320;     // px per second
const PLAYER_RADIUS = 12;
const PLAYER_START_LIVES = 3;

const BULLET_SPEED = 520;     // px per second
const BULLET_RADIUS = 3;
const FIRE_COOLDOWN = 0.16;   // seconds between shots

const ENEMY_RADIUS = 14;
const ENEMY_BASE_SCORE = 100;

const WAVE_BREAK_TIME = 2.2;  // seconds of calm between waves

const POWERUP_DROP_CHANCE = 0.12; // chance a defeated enemy drops a power-up
const POWERUP_FALL_SPEED = 110;   // px per second
const SPREAD_DURATION = 10;       // seconds of triple shot
const COMBO_WINDOW = 2.5;         // seconds to keep a kill combo alive

// Cached background gradient (created once, reused every frame).
const SKY_GRADIENT = ctx.createLinearGradient(0, 0, 0, HEIGHT);
SKY_GRADIENT.addColorStop(0, '#04061a');
SKY_GRADIENT.addColorStop(0.55, '#0a1230');
SKY_GRADIENT.addColorStop(1, '#1b1040');

// Cached nebula glows (static positions, created once).
function makeNebula(x, y, r, rgb) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb}, 0.20)`);
  g.addColorStop(1, `rgba(${rgb}, 0)`);
  return g;
}
const NEBULA_A = makeNebula(WIDTH * 0.82, HEIGHT * 0.2, 150, '91, 61, 240');
const NEBULA_B = makeNebula(WIDTH * 0.12, HEIGHT * 0.72, 130, '30, 144, 200');

const COLORS = {
  ship: '#7fd4ff',
  shipAccent: '#ffd75e',
  bullet: '#ffe9a3',
  enemy: '#ff7a7a',
  enemyCore: '#ffb3b3',
  particle: '#ffc46b',
  text: '#dfe6f3',
  dimText: '#93a4c4',
};

/* --------------------------------------------------------------------------
 * 2. Input
 *
 * Keys are tracked in a Set so movement stays smooth while a key is held.
 * `pressed` records one-shot key presses (pause, restart) for a single frame.
 * ------------------------------------------------------------------------ */

const keysDown = new Set();
const keysPressed = new Set();

const GAME_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ',
]);

window.addEventListener('keydown', (event) => {
  if (GAME_KEYS.has(event.key)) {
    event.preventDefault(); // keep the page from scrolling on arrows/space
  }
  if (!event.repeat) {
    keysPressed.add(event.key);
  }
  keysDown.add(event.key);
});

window.addEventListener('keyup', (event) => {
  keysDown.delete(event.key);
});

/* Touch controls: dragging horizontally moves the ship to the touch x;
 * firing is automatic while a touch is held down. */
let touchActive = false;
let touchX = null;

function handleTouch(event) {
  event.preventDefault(); // avoid scrolling while playing
  const touch = event.changedTouches[0];
  if (!touch) return;
  const rect = canvas.getBoundingClientRect();
  touchX = (touch.clientX - rect.left) * (WIDTH / rect.width);
  touchActive = true;
}

canvas.addEventListener('touchstart', handleTouch, { passive: false });
canvas.addEventListener('touchmove', handleTouch, { passive: false });
canvas.addEventListener('touchend', (event) => {
  event.preventDefault();
  touchActive = false;
  touchX = null;
}, { passive: false });
canvas.addEventListener('touchcancel', () => {
  touchActive = false;
  touchX = null;
});

function isDown(...keys) {
  return keys.some((key) => keysDown.has(key));
}

function wasPressed(...keys) {
  return keys.some((key) => keysPressed.has(key));
}

/* --------------------------------------------------------------------------
 * 3. Entities
 *
 * Entities are plain objects made by small factory functions. The game keeps
 * them in arrays on the state object and filters out dead ones each frame.
 * ------------------------------------------------------------------------ */

function createPlayer() {
  return {
    x: WIDTH / 2,
    y: HEIGHT - 48,
    radius: PLAYER_RADIUS,
    fireTimer: 0,
    invulnerableTimer: 0, // brief grace period after losing a life
    hitFlashTimer: 0, // brief red flash when damage is taken
  };
}

function createBullet(x, y, vx) {
  return { x, y, vx: vx || 0, radius: BULLET_RADIUS, alive: true };
}

function createPowerup(x, y) {
  return {
    x, y,
    radius: 10,
    type: Math.random() < 0.5 ? 'shield' : 'spread',
    alive: true,
  };
}

function createEnemy(x, wave) {
  // Later waves fall faster and wobble wider.
  const fallSpeed = 90 + wave * 18 + Math.random() * 40;
  return {
    x,
    y: -ENEMY_RADIUS,
    radius: ENEMY_RADIUS,
    speed: fallSpeed,
    swayPhase: Math.random() * Math.PI * 2,
    swayAmount: 12 + Math.random() * 22,
    baseX: x,
    alive: true,
  };
}

function createParticles(x, y, count, color) {
  const particles = [];
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 40 + Math.random() * 160;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.45 + Math.random() * 0.3,
      maxLife: 0.75,
      radius: 1.5 + Math.random() * 2,
      color,
    });
  }
  return particles;
}

// The starfield is generated once and scrolled by offsetting each star's y.
function createStarfield(count) {
  const stars = [];
  for (let i = 0; i < count; i++) {
    stars.push({
      x: Math.random() * WIDTH,
      y: Math.random() * HEIGHT,
      speed: 18 + Math.random() * 55,
      radius: Math.random() < 0.85 ? 1 : 2,
      alpha: 0.3 + Math.random() * 0.7,
      twinklePhase: Math.random() * Math.PI * 2,
      twinkleSpeed: 1.5 + Math.random() * 3,
    });
  }
  return stars;
}

/* --------------------------------------------------------------------------
 * 4. Game state & wave control
 *
 * `phase` is one of:
 *   'playing'   — a wave is in progress
 *   'wavebreak' — short calm before the next wave spawns
 *   'gameover'  — waiting for the player to restart
 * Pausing is tracked separately so it can freeze any phase.
 * ------------------------------------------------------------------------ */

/* Persistent best score (localStorage). */
const BEST_SCORE_KEY = 'arcade-starfall-best';
let bestScore = 0;
try {
  bestScore = parseInt(localStorage.getItem(BEST_SCORE_KEY), 10) || 0;
} catch (err) {
  bestScore = 0;
}
const bestScoreEl = document.getElementById('best-score');

function renderBestScore() {
  if (bestScoreEl) bestScoreEl.textContent = String(bestScore);
}

function updateBestScore() {
  if (state.score > bestScore) {
    bestScore = state.score;
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(bestScore));
    } catch (err) {
      // Storage unavailable (e.g. private mode); best still shows this session.
    }
  }
  renderBestScore();
}

const state = {
  phase: 'wavebreak',
  paused: false,
  score: 0,
  lives: PLAYER_START_LIVES,
  wave: 0,
  waveTimer: 0.8, // short delay before wave 1
  enemiesToSpawn: 0,
  spawnTimer: 0,
  player: createPlayer(),
  bullets: [],
  enemies: [],
  particles: [],
  popups: [],
  powerups: [],
  shield: false,     // absorbs one hit when true
  spreadTimer: 0,    // seconds of triple shot remaining
  combo: 0,          // consecutive kills inside the combo window
  comboTimer: 0,     // seconds left before the combo resets
  stars: createStarfield(90),
};

renderBestScore();

function startWave(waveNumber) {
  state.wave = waveNumber;
  state.enemiesToSpawn = 5 + waveNumber * 3;
  state.spawnTimer = 0;
  state.phase = 'playing';
}

function resetGame() {
  state.score = 0;
  state.lives = PLAYER_START_LIVES;
  state.wave = 0;
  state.bullets = [];
  state.enemies = [];
  state.particles = [];
  state.popups = [];
  state.powerups = [];
  state.shield = false;
  state.spreadTimer = 0;
  state.combo = 0;
  state.comboTimer = 0;
  state.player = createPlayer();
  state.phase = 'wavebreak';
  state.waveTimer = 0.8;
  state.paused = false;
}

function loseLife() {
  // An active shield absorbs one hit instead of costing a life.
  if (state.shield) {
    state.shield = false;
    state.player.invulnerableTimer = 1.6;
    state.particles.push(
      ...createParticles(state.player.x, state.player.y, 18, COLORS.ship),
    );
    return;
  }
  state.player.hitFlashTimer = 0.3;
  state.lives -= 1;
  state.particles.push(
    ...createParticles(state.player.x, state.player.y, 26, COLORS.particle),
  );
  if (state.lives <= 0) {
    state.phase = 'gameover';
  } else {
    state.player.invulnerableTimer = 1.6;
  }
}

/* --------------------------------------------------------------------------
 * 5. Update logic
 * ------------------------------------------------------------------------ */

function updatePlayer(dt) {
  const player = state.player;

  if (isDown('ArrowLeft', 'a', 'A')) {
    player.x -= PLAYER_SPEED * dt;
  }
  if (isDown('ArrowRight', 'd', 'D')) {
    player.x += PLAYER_SPEED * dt;
  }
  if (touchActive && touchX !== null) {
    player.x = touchX;
  }
  // Keep the ship fully on screen.
  player.x = Math.max(player.radius, Math.min(WIDTH - player.radius, player.x));

  // Visual only: a soft exhaust trail streaming from the engine.
  if (Math.random() < 0.75) {
    state.particles.push({
      x: player.x + (Math.random() - 0.5) * 6,
      y: player.y + 14,
      vx: (Math.random() - 0.5) * 14,
      vy: 70 + Math.random() * 50,
      life: 0.28 + Math.random() * 0.18,
      maxLife: 0.46,
      radius: 1 + Math.random() * 1.6,
      color: '#6ec6ff',
    });
  }

  player.fireTimer -= dt;
  player.invulnerableTimer = Math.max(0, player.invulnerableTimer - dt);
  player.hitFlashTimer = Math.max(0, player.hitFlashTimer - dt);

  if ((isDown(' ') || touchActive) && player.fireTimer <= 0) {
    const noseY = player.y - player.radius - 4;
    state.bullets.push(createBullet(player.x, noseY));
    if (state.spreadTimer > 0) {
      state.bullets.push(createBullet(player.x, noseY, -150));
      state.bullets.push(createBullet(player.x, noseY, 150));
    }
    player.fireTimer = FIRE_COOLDOWN;
  }
}

function updateSpawning(dt) {
  if (state.enemiesToSpawn <= 0) return;

  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0) {
    const margin = ENEMY_RADIUS + 6;
    const x = margin + Math.random() * (WIDTH - margin * 2);
    state.enemies.push(createEnemy(x, state.wave));
    state.enemiesToSpawn -= 1;
    // Spawn interval shrinks slightly as waves progress.
    state.spawnTimer = Math.max(0.35, 0.9 - state.wave * 0.05);
  }
}

function updateBullets(dt) {
  for (const bullet of state.bullets) {
    bullet.y -= BULLET_SPEED * dt;
    bullet.x += (bullet.vx || 0) * dt;
    if (bullet.y < -bullet.radius || bullet.x < -bullet.radius || bullet.x > WIDTH + bullet.radius) {
      bullet.alive = false;
    }
  }
}

function updateEnemies(dt, elapsed) {
  const player = state.player;

  for (const enemy of state.enemies) {
    enemy.y += enemy.speed * dt;
    enemy.x = enemy.baseX + Math.sin(elapsed * 2 + enemy.swayPhase) * enemy.swayAmount;

    // An enemy that slips past the bottom costs a life.
    if (enemy.y - enemy.radius > HEIGHT) {
      enemy.alive = false;
      loseLife();
      if (state.phase === 'gameover') return;
      continue;
    }

    // Collision with the ship (skipped during the post-hit grace period).
    if (player.invulnerableTimer <= 0 && circlesOverlap(enemy, player)) {
      enemy.alive = false;
      loseLife();
      if (state.phase === 'gameover') return;
    }
  }
}

function updateCollisions() {
  for (const bullet of state.bullets) {
    if (!bullet.alive) continue;
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      if (circlesOverlap(bullet, enemy)) {
        bullet.alive = false;
        enemy.alive = false;
        // Combo: kills chained within COMBO_WINDOW raise the multiplier.
        state.combo = state.comboTimer > 0 ? state.combo + 1 : 1;
        state.comboTimer = COMBO_WINDOW;
        const multiplier = Math.max(1, state.combo);
        const points = (ENEMY_BASE_SCORE + state.wave * 10) * multiplier;
        state.score += points;
        updateBestScore();
        state.popups.push({
          x: enemy.x, y: enemy.y,
          text: multiplier > 1 ? `+${points} x${multiplier}` : `+${points}`,
          life: 0.8, maxLife: 0.8,
        });
        state.particles.push(
          ...createParticles(enemy.x, enemy.y, 14, COLORS.particle),
        );
        if (Math.random() < POWERUP_DROP_CHANCE) {
          state.powerups.push(createPowerup(enemy.x, enemy.y));
        }
        break; // one bullet kills at most one enemy
      }
    }
  }
}

function updatePowerups(dt) {
  for (const powerup of state.powerups) {
    powerup.y += POWERUP_FALL_SPEED * dt;
    if (powerup.y - powerup.radius > HEIGHT) {
      powerup.alive = false;
      continue;
    }
    if (circlesOverlap(powerup, state.player)) {
      powerup.alive = false;
      if (powerup.type === 'shield') state.shield = true;
      else state.spreadTimer = SPREAD_DURATION;
      state.popups.push({
        x: state.player.x, y: state.player.y - 24,
        text: powerup.type === 'shield' ? 'SHIELD' : 'SPREAD',
        life: 0.8, maxLife: 0.8,
      });
    }
  }
  state.powerups = state.powerups.filter((p) => p.alive);
}

function updatePopups(dt) {
  for (const popup of state.popups) {
    popup.y -= 42 * dt;
    popup.life -= dt;
  }
  state.popups = state.popups.filter((p) => p.life > 0);
}

function updateParticles(dt) {
  for (const particle of state.particles) {
    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.life -= dt;
  }
  state.particles = state.particles.filter((p) => p.life > 0);
}

function updateStarfield(dt) {
  for (const star of state.stars) {
    star.y += star.speed * dt;
    if (star.y > HEIGHT) {
      star.y = 0;
      star.x = Math.random() * WIDTH;
    }
  }
}

function pruneEntities() {
  state.bullets = state.bullets.filter((b) => b.alive);
  state.enemies = state.enemies.filter((e) => e.alive);
}

function circlesOverlap(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const radiusSum = a.radius + b.radius;
  return dx * dx + dy * dy < radiusSum * radiusSum;
}

function update(dt, elapsed) {
  updateStarfield(dt); // the background scrolls even on the game-over screen

  if (state.phase === 'gameover') {
    updateParticles(dt);
    updatePopups(dt);
    if (wasPressed('Enter', 'r', 'R')) {
      resetGame();
    }
    return;
  }

  if (wasPressed('p', 'P', 'Escape')) {
    state.paused = !state.paused;
  }
  if (state.paused) return;

  if (state.phase === 'wavebreak') {
    state.waveTimer -= dt;
    updateParticles(dt);
    updatePopups(dt);
    if (state.waveTimer <= 0) {
      startWave(state.wave + 1);
    }
    return;
  }

  // phase === 'playing'
  state.spreadTimer = Math.max(0, state.spreadTimer - dt);
  state.comboTimer = Math.max(0, state.comboTimer - dt);
  if (state.comboTimer <= 0) state.combo = 0;
  updatePlayer(dt);
  updateSpawning(dt);
  updateBullets(dt);
  updateEnemies(dt, elapsed);
  updateCollisions();
  updatePowerups(dt);
  updateParticles(dt);
  updatePopups(dt);
  pruneEntities();

  // Wave cleared: everything spawned and destroyed (or slipped past).
  if (state.phase === 'playing' && state.enemiesToSpawn === 0 && state.enemies.length === 0) {
    state.phase = 'wavebreak';
    state.waveTimer = WAVE_BREAK_TIME;
  }
}

/* --------------------------------------------------------------------------
 * 6. Rendering
 * ------------------------------------------------------------------------ */

function drawBackground() {
  ctx.fillStyle = SKY_GRADIENT;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  // Two faint nebula glows for depth (cached radial gradients).
  ctx.fillStyle = NEBULA_A;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = NEBULA_B;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

function drawStarfield() {
  ctx.fillStyle = '#ffffff';
  for (const star of state.stars) {
    // Twinkle: alpha breathes on each star's own phase; bigger stars
    // (the near, fast layer) twinkle less and read as parallax foreground.
    const twinkle = 0.72 + 0.28 * Math.sin(elapsedTime * star.twinkleSpeed + star.twinklePhase);
    ctx.globalAlpha = star.alpha * twinkle;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
    ctx.fill();
    if (star.radius > 1) { // sparkle cross on the brightest stars
      ctx.globalAlpha = star.alpha * twinkle * 0.5;
      ctx.fillRect(star.x - 3.5, star.y - 0.5, 7, 1);
      ctx.fillRect(star.x - 0.5, star.y - 3.5, 1, 7);
    }
  }
  ctx.globalAlpha = 1;
}

function drawPowerups() {
  ctx.textAlign = 'center';
  for (const powerup of state.powerups) {
    const isShield = powerup.type === 'shield';
    ctx.save();
    ctx.shadowColor = isShield ? COLORS.ship : '#ff7ae0';
    ctx.shadowBlur = 10;
    ctx.fillStyle = isShield ? COLORS.ship : '#ff7ae0';
    ctx.beginPath();
    ctx.arc(powerup.x, powerup.y, powerup.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#0a1230';
    ctx.font = '700 10px system-ui, sans-serif';
    ctx.fillText(isShield ? 'SH' : '3x', powerup.x, powerup.y + 3.5);
  }
}

function drawPlayer() {
  const { x, y } = state.player;

  // Shield: a bright ring around the ship while it can absorb a hit.
  if (state.shield) {
    ctx.save();
    ctx.strokeStyle = COLORS.ship;
    ctx.shadowColor = COLORS.ship;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Blink while invulnerable so the player can see the grace period.
  if (state.player.invulnerableTimer > 0 && Math.floor(state.player.invulnerableTimer * 12) % 2 === 0) {
    return;
  }

  // Engine flame (glowing, flickering).
  ctx.save();
  ctx.shadowColor = '#ff9a3d';
  ctx.shadowBlur = 12;
  ctx.fillStyle = '#ff9a3d';
  ctx.beginPath();
  ctx.moveTo(x - 5, y + 10);
  ctx.lineTo(x, y + 21 + Math.random() * 7);
  ctx.lineTo(x + 5, y + 10);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = COLORS.shipAccent;
  ctx.beginPath();
  ctx.moveTo(x - 2.5, y + 10);
  ctx.lineTo(x, y + 16 + Math.random() * 4);
  ctx.lineTo(x + 2.5, y + 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Hull: a sleek dart with swept wings, soft glow, and a shaded belly.
  ctx.save();
  ctx.shadowColor = COLORS.ship;
  ctx.shadowBlur = 10;
  ctx.fillStyle = COLORS.ship;
  ctx.beginPath();
  ctx.moveTo(x, y - 17);
  ctx.quadraticCurveTo(x + 4, y - 6, x + 13, y + 9);
  ctx.quadraticCurveTo(x + 6, y + 8, x + 3, y + 5);
  ctx.lineTo(x - 3, y + 5);
  ctx.quadraticCurveTo(x - 6, y + 8, x - 13, y + 9);
  ctx.quadraticCurveTo(x - 4, y - 6, x, y - 17);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // Wing accents.
  ctx.fillStyle = '#3f8fd2';
  ctx.beginPath();
  ctx.moveTo(x + 12, y + 8);
  ctx.lineTo(x + 5, y + 2);
  ctx.lineTo(x + 4, y + 6);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - 12, y + 8);
  ctx.lineTo(x - 5, y + 2);
  ctx.lineTo(x - 4, y + 6);
  ctx.closePath();
  ctx.fill();

  // Cockpit with a bright glint.
  ctx.fillStyle = COLORS.shipAccent;
  ctx.beginPath();
  ctx.arc(x, y - 4, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.beginPath();
  ctx.arc(x - 1, y - 5.5, 1.2, 0, Math.PI * 2);
  ctx.fill();

  // Brief hit flash when damage is taken.
  if (state.player.hitFlashTimer > 0) {
    ctx.globalAlpha = Math.min(0.65, state.player.hitFlashTimer * 2.2);
    ctx.fillStyle = '#ff5252';
    ctx.beginPath();
    ctx.arc(x, y, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function drawPopups() {
  ctx.textAlign = 'center';
  ctx.font = '700 14px system-ui, sans-serif';
  for (const popup of state.popups) {
    ctx.globalAlpha = Math.max(0, popup.life / popup.maxLife);
    ctx.fillStyle = COLORS.shipAccent;
    ctx.fillText(popup.text, popup.x, popup.y);
  }
  ctx.globalAlpha = 1;
}

function drawBullets() {
  // Glowing energy bolts: a bright capsule with a white-hot core.
  ctx.save();
  ctx.shadowColor = COLORS.bullet;
  ctx.shadowBlur = 8;
  ctx.fillStyle = COLORS.bullet;
  for (const bullet of state.bullets) {
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, bullet.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(bullet.x - bullet.radius, bullet.y + 2);
    ctx.lineTo(bullet.x, bullet.y - bullet.radius - 5);
    ctx.lineTo(bullet.x + bullet.radius, bullet.y + 2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  for (const bullet of state.bullets) {
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawEnemies() {
  for (const enemy of state.enemies) {
    // Jagged husk: a rough circle drawn with a wobbling radius.
    ctx.fillStyle = COLORS.enemy;
    ctx.beginPath();
    const points = 9;
    for (let i = 0; i < points; i++) {
      const angle = (i / points) * Math.PI * 2;
      const r = enemy.radius * (0.82 + ((i * 37) % 5) * 0.07);
      const px = enemy.x + Math.cos(angle) * r;
      const py = enemy.y + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    // Shaded underside for a little volume.
    ctx.fillStyle = 'rgba(120, 20, 30, 0.35)';
    ctx.beginPath();
    ctx.arc(enemy.x, enemy.y + 4, enemy.radius * 0.72, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.fill();

    // Pulsing glowing core.
    ctx.save();
    ctx.shadowColor = '#ff5252';
    ctx.shadowBlur = 10;
    ctx.fillStyle = COLORS.enemyCore;
    ctx.beginPath();
    ctx.arc(enemy.x, enemy.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawParticles() {
  ctx.save();
  ctx.shadowColor = COLORS.particle;
  ctx.shadowBlur = 6;
  for (const particle of state.particles) {
    ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawHud() {
  ctx.fillStyle = COLORS.text;
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`Score  ${state.score}`, 14, 26);

  ctx.fillStyle = COLORS.dimText;
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`Best  ${bestScore}`, 14, 46);
  ctx.fillStyle = COLORS.text;
  ctx.font = '600 16px system-ui, sans-serif';

  ctx.textAlign = 'center';
  ctx.fillText(`Wave ${Math.max(1, state.wave)}`, WIDTH / 2, 26);

  if (state.combo >= 2) {
    ctx.fillStyle = COLORS.shipAccent;
    ctx.fillText(`Combo x${state.combo}`, WIDTH / 2, 46);
  }

  ctx.fillStyle = COLORS.dimText;
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const status = [];
  if (state.shield) status.push('Shield up');
  if (state.spreadTimer > 0) status.push(`Spread ${Math.ceil(state.spreadTimer)}s`);
  if (status.length) ctx.fillText(status.join(' · '), 14, 66);
  ctx.fillStyle = COLORS.text;
  ctx.font = '600 16px system-ui, sans-serif';

  // Lives as small ship triangles in the top-right corner.
  ctx.fillStyle = COLORS.ship;
  for (let i = 0; i < state.lives; i++) {
    const x = WIDTH - 20 - i * 22;
    const y = 20;
    ctx.beginPath();
    ctx.moveTo(x, y - 8);
    ctx.lineTo(x + 7, y + 7);
    ctx.lineTo(x - 7, y + 7);
    ctx.closePath();
    ctx.fill();
  }
}

function drawCenteredText(lines, startY, lineHeight) {
  ctx.textAlign = 'center';
  for (const [text, font, color] of lines) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(text, WIDTH / 2, startY);
    startY += lineHeight;
  }
}

function draw() {
  ctx.clearRect(0, 0, WIDTH, HEIGHT);

  drawBackground();
  drawStarfield();
  drawBullets();
  drawEnemies();
  drawPowerups();
  drawParticles();
  drawPopups();
  if (state.phase !== 'gameover') {
    drawPlayer();
  }
  drawHud();

  if (state.phase === 'wavebreak' && state.wave > 0) {
    drawCenteredText(
      [[`Wave ${state.wave + 1} incoming`, '600 24px system-ui, sans-serif', COLORS.text]],
      HEIGHT / 2,
      30,
    );
  }

  if (state.paused && state.phase !== 'gameover') {
    drawCenteredText(
      [['Paused', '600 28px system-ui, sans-serif', COLORS.text]],
      HEIGHT / 2,
      30,
    );
  }

  if (state.phase === 'gameover') {
    drawCenteredText(
      [
        ['Game Over', '700 40px system-ui, sans-serif', COLORS.text],
        [`Final score  ${state.score}`, '600 18px system-ui, sans-serif', COLORS.dimText],
        [`Best  ${bestScore}`, '600 18px system-ui, sans-serif', COLORS.dimText],
        [`Reached wave ${state.wave}`, '600 18px system-ui, sans-serif', COLORS.dimText],
        ['Press Enter to play again', '600 16px system-ui, sans-serif', COLORS.text],
      ],
      HEIGHT / 2 - 50,
      34,
    );
  }
}

/* --------------------------------------------------------------------------
 * 7. Main loop
 *
 * requestAnimationFrame drives the loop; dt is clamped so a background tab
 * or a hiccup can't teleport entities across the screen.
 * ------------------------------------------------------------------------ */

let lastTimestamp = 0;
let elapsedTime = 0;

function frame(timestamp) {
  const dt = Math.min((timestamp - lastTimestamp) / 1000, 0.05);
  lastTimestamp = timestamp;
  elapsedTime += dt;

  update(dt, elapsedTime);
  draw();

  keysPressed.clear(); // one-shot presses only live for a single frame
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
