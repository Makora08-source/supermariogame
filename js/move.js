// Física de movimiento y salto usando requestAnimationFrame
const mario = document.getElementById("mario");

// Posición en píxeles (bottom/left)
let posicionX = 300;
let posicionY = 0;

// Velocidades en px/s
let vx = 0;
let vy = 0;

// Parámetros de física (ajustables)
const HORIZONTAL_SPEED = 300; // px/s
const GRAVITY = -2500; // px/s^2 (negativo => acelera hacia abajo)
const JUMP_VELOCITY = 800; // px/s impulso inicial del salto
const FALL_MULTIPLIER = 2.0; // gravedad extra al caer
const LOW_JUMP_MULTIPLIER = 3.0; // gravedad extra cuando sueltas la tecla durante subida

// Timers y flags para mejor respuesta de salto
// Buffer de salto (segundos) — permite que un salto presionado poco antes de tocar suelo se ejecute
const JUMP_BUFFER_TIME = 0.15;
// Coyote time (segundos) — permite saltar unos ms después de salir del suelo
const COYOTE_TIME = 0.12;

// Estado temporal usado por el buffer/coyote
let lastJumpPressedTime = 0; // ms timestamp en performance.now()
let lastGroundedTime = 0; // ms timestamp en performance.now()
let canJump = true;

// Doble salto
const MAX_JUMPS = 2; // número máximo de saltos consecutivos (1 = normal, 2 = doble salto)
let jumpCount = 0; // cuántos saltos se han usado desde el último contacto con el suelo

// Estado de entrada
const keys = {
    ArrowLeft: false,
    ArrowRight: false,
    ArrowUp: false,
    ArrowDown: false
};

// Eventos de teclado para entrada continua
document.addEventListener('keydown', (e) => {
    if (e.key in keys) {
        keys[e.key] = true;
        // prevenir scroll con flechas
        e.preventDefault();
    }
    // debug: registrar teclas
    try { console.debug('keydown', e.key); } catch (err) {}
    // registrar buffer de salto
    if (e.key === 'ArrowUp') {
        lastJumpPressedTime = performance.now();
        // intento de salto inmediato (más responsivo y soporta doble salto)
        tryJump();
    }
    // Toggle perreo con ArrowDown
    if (e.key === 'ArrowDown' && alive) {
        // si ya está perreando, parar; si no, iniciar perreo
        if (perreando) stopPerreo();
        else startPerreo();
        // evitar también activar el 'hold' dance
        keys.ArrowDown = false;
    }
    // H: activar aura dorada y lanzar ondas
    if ((e.key === 'h' || e.key === 'H') && alive) {
        try { startAura(); } catch (err) { console.warn('startAura failed', err); }
    }
    // G: disparar proyectil morado
    if ((e.key === 'g' || e.key === 'G') && alive) {
        try { spawnPurpleShot(); } catch (err) { console.warn('spawnPurpleShot failed', err); }
    }
});

document.addEventListener('keyup', (e) => {
    if (e.key in keys) {
        keys[e.key] = false;
        e.preventDefault();
    }
    try { console.debug('keyup', e.key); } catch (err) {}
    // evitar comportamiento hold; perreo es toggle ahora
});

// Ajustes iniciales del estilo (asegurar position absolute/relative adecuado en CSS)
const suelo = document.getElementById('suelo');
const pantalla = document.getElementById('pantalla');
if (mario) {
    mario.style.position = mario.style.position || 'absolute';
    mario.style.left = posicionX + 'px';
    // usamos 'top' en vez de 'bottom' porque el CSS define 'top' para #mario
    const sueloTop = suelo ? suelo.offsetTop : 550; // fallback al valor conocido
    const marioH = mario.offsetHeight || 35;
    mario.style.top = (sueloTop - marioH - posicionY) + 'px';
}

// Selectores de objetos sólidos (bloques) que se pueden montar
const solidSelectors = '#caja1,#caja2,#caja3,#caja4,#ladrillo1,#ladrillo2,#ladrillo3';
let solids = [];
try { solids = Array.from(document.querySelectorAll(solidSelectors)); } catch (e) { solids = []; }

// Debug: confirmar que los elementos principales se obtuvieron
try {
    console.info('move.js init', {
        mario: !!mario,
        pantalla: !!pantalla,
        suelo: !!suelo
    });
} catch (e) {}

// Enemigo 'champi' (usa el elemento #bicho ya presente en HTML/CSS)
const bicho = document.getElementById('bicho');
let bichoX = bicho ? bicho.offsetLeft : 740;
let bichoVx = -80; // px/s, empieza moviéndose a la izquierda
let bichoAlive = true;
const BICHO_LEFT = 400; // límites de patrulla (ajustables)
const BICHO_RIGHT = 860;

// Proyectiles morados (tecla G)
const PURPLE_SPEED = 520; // px/s
let projectiles = [];

function getMarioFacing() {
    try {
        // preferir input, sino comprobar transform
        if (keys.ArrowLeft) return -1;
        if (keys.ArrowRight) return 1;
        if (mario) {
            const t = mario.style.transform || '';
            if (t.indexOf('scaleX(-1)') !== -1) return -1;
        }
    } catch (e) {}
    return 1;
}

function spawnPurpleShot() {
    if (!mario || !pantalla) return;
    const mRect = mario.getBoundingClientRect();
    const parentRect = pantalla.getBoundingClientRect();
    const size = 12;
    const el = document.createElement('div');
    el.className = 'purple-shot';
    el.style.width = size + 'px';
    el.style.height = size + 'px';
    el.style.position = 'absolute';
    // position centered vertically on Mario
    const x = mRect.left - parentRect.left + (mRect.width / 2) - (size / 2);
    const y = mRect.top - parentRect.top + (mRect.height / 2) - (size / 2);
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    pantalla.appendChild(el);

    const dir = getMarioFacing();
    const vxP = dir * PURPLE_SPEED;
    const p = { el, x, y, vx: vxP };
    projectiles.push(p);
    try { console.log('purple shot spawned', { x, y, dir }); } catch (e) {}
}

// --- Enemigos múltiples (patrulla / que caen) ---
let enemies = []; // array de { id, el, type, x, y, vx, vy, alive }

function registerExistingBicho() {
    // si existe el elemento #bicho lo incluimos como enemigo gestionado
    try {
        if (bicho) {
            const rect = bicho.getBoundingClientRect();
            const e = {
                id: 'bicho',
                el: bicho,
                type: 'patrol',
                x: bicho.offsetLeft || rect.left,
                y: bicho.offsetTop || rect.top,
                vx: bichoVx,
                vy: 0,
                alive: bichoAlive,
                width: bicho.offsetWidth || 36,
                height: bicho.offsetHeight || 39
            };
            enemies.push(e);
        }
    } catch (e) {}
}

function spawnEnemy(type, opts) {
    // opts: x, y, vx
    opts = opts || {};
    const container = pantalla || document.body;
    const el = document.createElement('div');
    el.className = 'enemy';
    el.style.left = (opts.x != null ? opts.x : 760) + 'px';
    el.style.top = (opts.y != null ? opts.y : 516) + 'px';
    container.appendChild(el);
    const e = {
        id: 'enemy' + (Math.random()*100000|0),
        el,
        type: type || 'patrol',
        x: opts.x != null ? opts.x : (opts.left != null ? opts.left : (el.offsetLeft || 760)),
        y: opts.y != null ? opts.y : (el.offsetTop || 516),
        vx: opts.vx != null ? opts.vx : (type === 'patrol' ? -60 : 0),
        vy: opts.vy != null ? opts.vy : 0,
        alive: true,
        width: opts.width || (el.offsetWidth || 36),
        height: opts.height || (el.offsetHeight || 39)
    };
    enemies.push(e);
    return e;
}

function killEnemy(enemy) {
    if (!enemy || !enemy.alive) return;
    enemy.alive = false;
    try { enemy.el.classList.add('dead'); enemy.el.style.display = 'none'; } catch(e){}
    console.log('enemy killed', enemy.id);
    try { addKill(1); } catch(e) {}
    setTimeout(() => { respawnEnemy(enemy); }, 3000);
}

function respawnEnemy(enemy) {
    if (!enemy) return;
    enemy.alive = true;
    // respawn logic depends on type
    try {
        if (enemy.type === 'patrol') {
            const containerW = pantalla ? Math.max(0, pantalla.clientWidth) : (BICHO_RIGHT || 900);
            enemy.x = Math.max(0, containerW - (enemy.width || 36) - 40);
            enemy.vx = -Math.abs(enemy.vx) || -80;
            enemy.el.style.left = enemy.x + 'px';
            enemy.el.style.display = '';
            enemy.el.classList.remove('dead');
        } else if (enemy.type === 'falling') {
            // respawn above the screen and let it fall
            enemy.y = -50 - Math.random() * 120;
            enemy.vy = 0;
            enemy.el.style.top = enemy.y + 'px';
            if (enemy.x == null) enemy.x = Math.random() * ((pantalla? pantalla.clientWidth:800)-50) + 20;
            enemy.el.style.left = enemy.x + 'px';
            enemy.el.style.display = '';
            enemy.el.classList.remove('dead');
        }
    } catch (e) {}
}

// Inicializar: registrar el bicho preexistente y generar otros enemigos
registerExistingBicho();
// crear algunos enemigos extra: patrullas y que caen
try {
    // patrol to the left
    spawnEnemy('patrol', { x: 520, y: 516, vx: -70 });
    spawnEnemy('patrol', { x: 840, y: 516, vx: -90 });
    // falling enemies
    spawnEnemy('falling', { x: 200, y: -80 });
    spawnEnemy('falling', { x: 420, y: -180 });
} catch (e) {}

// Estado de vida de Mario
let alive = true;
// Invulnerabilidad (por ejemplo durante perreo o justo después de revivir)
let invulnerable = false;
// Tiempo hasta que termina la invulnerabilidad (timestamp ms) si aplica
let invulnerableEnd = null;

// Posición inicial para respawn
const START_X = posicionX;

function revive() {
    // Restaurar estado básico
    posicionX = START_X;
    posicionY = 0;
    vx = 0;
    vy = 0;
    alive = true;
    canJump = true;
    keys.ArrowLeft = keys.ArrowRight = keys.ArrowUp = false;
    if (mario) {
        mario.classList.remove('dead');
        mario.style.transform = 'scaleX(1)';
        mario.style.left = Math.max(0, posicionX) + 'px';
        const sueloTop = suelo ? suelo.offsetTop : 550;
        const marioH = mario.offsetHeight || 35;
        mario.style.top = (sueloTop - marioH - posicionY) + 'px';
        mario.style.opacity = '';
    }
    // Dar invulnerabilidad corta al revivir y parpadeo visual
    invulnerable = true;
    invulnerableEnd = Date.now() + 2000;
    if (mario) mario.classList.add('invulnerable');
    setTimeout(() => {
        // sólo quitar si no estamos invulnerables por otra razón (p.ej. perreo)
        if (!perreando) {
            invulnerable = false;
            if (mario) mario.classList.remove('invulnerable');
        }
        invulnerableEnd = perreando ? null : null;
    }, 2000);
    // Si antes del muerto Mario estaba perreando guardado, restaurar el perreo (resumir tiempo restante)
    if (perreandoSaved && perreoRemaining) {
        // reiniciar perreo con el tiempo restante
        startPerreo(perreoRemaining);
        perreandoSaved = false;
        perreoRemaining = null;
    }
    // Restaurar saltos (por si murió en el aire)
    jumpCount = 0;
    canJump = true;
}

function rectsIntersect(a, b) {
    return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
}

// Intento de salto (gestiona doble salto)
function tryJump() {
    if (!alive) return false;
    // permitir salto si no hemos usado el máximo de saltos
    if (jumpCount < MAX_JUMPS) {
        vy = JUMP_VELOCITY;
        jumpCount++;
        // si saltamos desde el suelo, marcar que ya no estamos en suelo
        canJump = false;
        // limpiar buffer
        lastJumpPressedTime = 0;
        return true;
    }
    return false;
}

// Bucle de animación con física
let lastTime = null;
let loopStarted = false;
// Baile y música
let dancing = false;
let danceAudioStop = null;

// Perreo (toggle)
let perreando = false;
let perreoAudioStop = null;
const MAX_PERREO_DURATION = 15000; // ms
let perreoTimeoutId = null;
let perreoStart = 0;
let perreandoSaved = false;
let perreoRemaining = null;

// UI elements
const perreoBtn = document.getElementById('perreoBtn');
const invulTimerEl = document.getElementById('invulTimer');
const perreoBarEl = document.getElementById('perreoBar');
const perreoFillEl = document.getElementById('perreoFill');
const killCounterEl = document.getElementById('killCounter');

// Kill counter
let killCount = 0;
function updateKillCounter() {
    try { if (killCounterEl) killCounterEl.textContent = `Kills: ${killCount}`; } catch (e) {}
}
function addKill(n=1) {
    killCount += n;
    updateKillCounter();
}

// inicializar contador visual
updateKillCounter();

function setPerreoButtonState(on) {
    if (!perreoBtn) return;
    perreoBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

// Hook the on-screen button (also support touch)
if (perreoBtn) {
    perreoBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        if (perreando) stopPerreo(); else startPerreo();
    });
    perreoBtn.addEventListener('touchstart', (ev) => {
        ev.preventDefault();
        if (perreando) stopPerreo(); else startPerreo();
    }, {passive:false});
}

function startDance() {
    if (!alive || dancing) return;
    dancing = true;
    if (mario) mario.classList.add('dance');
    danceAudioStop = playDanceMusic();
}

function stopDance() {
    if (!dancing) return;
    dancing = false;
    if (mario) mario.classList.remove('dance');
    if (danceAudioStop) {
        danceAudioStop();
        danceAudioStop = null;
    }
}

function startPerreo() {
    if (!alive || perreando) return;
    // stop normal dance if playing
    if (dancing) stopDance();
    perreando = true;
    if (mario) {
        mario.classList.add('perreo');
        // asegurar que la clase dance no interfiera
        mario.classList.remove('dance');
    }
    // activar invulnerabilidad mientras perrea
    invulnerable = true;
    invulnerableEnd = null; // indefinida mientras perreando
    if (mario) mario.classList.add('invulnerable');
    // si se pasó un remainingMs por argumento, usarlo
    let remainingMs = null;
    if (arguments.length > 0 && typeof arguments[0] === 'number') remainingMs = arguments[0];
    if (remainingMs && remainingMs > 0) {
        perreoStart = Date.now() - (MAX_PERREO_DURATION - remainingMs);
        if (perreoTimeoutId) clearTimeout(perreoTimeoutId);
        perreoTimeoutId = setTimeout(() => { stopPerreo(); }, remainingMs);
    } else {
        perreoStart = Date.now();
        if (perreoTimeoutId) clearTimeout(perreoTimeoutId);
        perreoTimeoutId = setTimeout(() => { stopPerreo(); }, MAX_PERREO_DURATION);
    }
    perreoAudioStop = playPerreoMusic();
    setPerreoButtonState(true);
}

function stopPerreo() {
    if (!perreando) return;
    perreando = false;
    if (mario) mario.classList.remove('perreo');
    if (perreoAudioStop) {
        perreoAudioStop();
        perreoAudioStop = null;
    }
    if (perreoTimeoutId) { clearTimeout(perreoTimeoutId); perreoTimeoutId = null; }
    // quitar invulnerabilidad al parar
    invulnerable = false;
    if (mario) mario.classList.remove('invulnerable');
    invulnerableEnd = null;
    setPerreoButtonState(false);
}
function loop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const dt = (timestamp - lastTime) / 1000; // delta en segundos
    lastTime = timestamp;
    if (!loopStarted) {
        loopStarted = true;
        try { console.log('game loop started'); } catch (e) {}
    }
    const nowMs = performance.now();

    // Horizontal: movimiento inmediato a velocidad constante mientras se mantiene la tecla
    vx = 0;
    if (alive) {
        if (keys.ArrowLeft) vx = -HORIZONTAL_SPEED;
        if (keys.ArrowRight) vx = HORIZONTAL_SPEED;
    }

    posicionX += vx * dt;

    // Limitar posicionX dentro de la pantalla
    if (pantalla && mario) {
        const maxX = Math.max(0, pantalla.clientWidth - (mario.offsetWidth || 25));
        posicionX = Math.max(0, Math.min(posicionX, maxX));
    } else {
        posicionX = Math.max(0, posicionX);
    }

    // Actualizar lastGroundedTime si estamos en suelo (para coyote time)
    const grounded = posicionY <= 0;
    if (grounded) {
        lastGroundedTime = nowMs;
        // al tocar suelo reiniciamos contadores de salto
        jumpCount = 0;
        canJump = true;
    }

    // Jump buffering + coyote time: si el jugador presionó salto recientemente y estuvo en suelo recientemente,
    // intentamos saltar (esto también permite buffer para saltos simples)
    if (alive && lastJumpPressedTime && (nowMs - lastJumpPressedTime) <= JUMP_BUFFER_TIME * 1000) {
        // coyote time permite saltar aunque hayamos salido del suelo hace poco
        if ((nowMs - lastGroundedTime) <= COYOTE_TIME * 1000) {
            tryJump();
            lastJumpPressedTime = 0;
        }
    }

    // Aplicar gravedad con multiplicadores para un salto más "realista"
    if (vy > 0 && !keys.ArrowUp) {
        // Subiendo pero la tecla se soltó -> hacer un salto más bajo
        vy += GRAVITY * LOW_JUMP_MULTIPLIER * dt;
    } else if (vy < 0) {
        // Cayendo -> aumentar la aceleración para caída rápida
        vy += GRAVITY * FALL_MULTIPLIER * dt;
    } else {
        vy += GRAVITY * dt;
    }

    posicionY += vy * dt;

    // Limitar posicionY para que Mario no salga por arriba del contenedor
    if (pantalla && mario) {
        const sueloTop = suelo ? suelo.offsetTop : 550;
        const marioH = mario.offsetHeight || 35;
        const maxPosY = Math.max(0, sueloTop - marioH);
        posicionY = Math.max(0, Math.min(posicionY, maxPosY));
    } else {
        posicionY = Math.max(0, posicionY);
    }

    // Colisión con el suelo (y reset de salto)
    if (posicionY <= 0) {
        posicionY = 0;
        vy = 0;
        // resetear contadores de salto al tocar suelo (double jump disponible de nuevo)
        canJump = true;
        jumpCount = 0;
    }

    // Actualizar estilos de Mario
    // guardamos el rect anterior para detectar colisiones con plataformas desde arriba
    const prevMarioRect = mario ? mario.getBoundingClientRect() : null;

    if (mario) {
        mario.style.left = Math.max(0, posicionX) + 'px';
        const sueloTop = suelo ? suelo.offsetTop : 550;
        const marioH = mario.offsetHeight || 35;
        // Convertimos la posición vertical (posicionY desde el suelo) a 'top' CSS
        mario.style.top = (sueloTop - marioH - posicionY) + 'px';
        // Girar sprite según dirección (si está vivo)
        if (alive) {
            if (vx < 0) mario.style.transform = 'scaleX(-1)';
            else if (vx > 0) mario.style.transform = 'scaleX(1)';
        }
    }

    // Después de actualizar estilos comprobamos colisiones con bloques sólidos (se puede montar)
    try {
        if (mario && solids && solids.length) {
            const newMarioRect = mario.getBoundingClientRect();
            const parentRect = pantalla ? pantalla.getBoundingClientRect() : { top: 0, left: 0 };
            const STEP_HEIGHT = 16; // px: altura máxima que Mario puede subir andando
            for (let s of solids) {
                if (!s) continue;
                // sólo considerar si el bloque es visible
                const rB = s.getBoundingClientRect();
                // ONE-WAY PLATFORM: sólo colisionar por la parte superior cuando vamos hacia abajo
                if (prevMarioRect && (prevMarioRect.bottom <= rB.top) && (newMarioRect.bottom >= rB.top) && vy <= 0) {
                    // y con solapamiento horizontal
                    if (newMarioRect.right > rB.left + 2 && newMarioRect.left < rB.right - 2) {
                        // aterrizamos sobre el bloque
                        const marioTopInParent = rB.top - parentRect.top - (mario.offsetHeight || 35);
                        // fijar posición visualmente
                        mario.style.top = marioTopInParent + 'px';
                        // ajustar posicionY consistente con sueloTop formula
                        const sueloTop = suelo ? suelo.offsetTop : 550;
                        const marioH = mario.offsetHeight || 35;
                        posicionY = sueloTop - marioH - marioTopInParent;
                        vy = 0;
                        canJump = true;
                        jumpCount = 0;
                        // romper tras la primera plataforma encontrada
                        break;
                    }
                }

                // STEP-UP: si estamos andando contra el bloque y la parte superior del bloque está a poca distancia,
                // permitimos subir (snap) al bloque para facilitar subir caminando.
                if (newMarioRect && prevMarioRect && (vx !== 0) && (posicionY >= 0)) {
                    // detectamos colisión lateral entrante
                    const movingRightIntoLeft = (prevMarioRect.right <= rB.left) && (newMarioRect.right > rB.left);
                    const movingLeftIntoRight = (prevMarioRect.left >= rB.right) && (newMarioRect.left < rB.right);
                    if ((movingRightIntoLeft || movingLeftIntoRight)) {
                        const gap = rB.top - newMarioRect.bottom; // px: distancia desde pies de Mario al tope del bloque
                        if (gap > 0 && gap <= STEP_HEIGHT) {
                            // subir al bloque
                            const marioTopInParent = rB.top - parentRect.top - (mario.offsetHeight || 35);
                            mario.style.top = marioTopInParent + 'px';
                            const sueloTop = suelo ? suelo.offsetTop : 550;
                            const marioH = mario.offsetHeight || 35;
                            posicionY = sueloTop - marioH - marioTopInParent;
                            vy = 0;
                            canJump = true;
                            jumpCount = 0;
                            // romper despues de subir
                            break;
                        }
                    }
                }
            }
        }
    } catch (e) {
        // ignore collision errors
    }

    // Actualizar enemigos gestionados dinámicamente
    try {
        if (enemies && enemies.length) {
            const containerW = pantalla ? pantalla.clientWidth : window.innerWidth;
            for (let en of enemies) {
                if (!en || !en.el) continue;
                if (!en.alive) continue;
                if (en.type === 'patrol') {
                    en.x += (en.vx || -60) * dt;
                    const ew = en.width || (en.el.offsetWidth || 36);
                    const minX = 0;
                    const maxX = Math.max(0, containerW - ew);
                    if (en.x <= minX) { en.x = minX; en.vx = Math.abs(en.vx || 60); }
                    else if (en.x >= maxX) { en.x = maxX; en.vx = -Math.abs(en.vx || 60); }
                    en.el.style.left = Math.max(0, Math.min(en.x, maxX)) + 'px';
                    if (en.vx < 0) en.el.style.transform = 'scaleX(1)'; else en.el.style.transform = 'scaleX(-1)';
                } else if (en.type === 'falling') {
                    // aplicar gravedad simple y caer hasta el suelo
                    en.vy = (en.vy || 0) + GRAVITY * dt;
                    en.y += en.vy * dt;
                    const sueloTop = suelo ? suelo.offsetTop : 550;
                    const h = en.height || (en.el.offsetHeight || 39);
                    const groundY = sueloTop - h;
                    if (en.y >= groundY) {
                        en.y = groundY;
                        en.vy = 0;
                    }
                    en.el.style.top = en.y + 'px';
                    if (en.x != null) en.el.style.left = en.x + 'px';
                }
            }
        }
    } catch (e) {}

    // Actualizar proyectiles morados
    try {
        if (projectiles && projectiles.length) {
            const parentRect = pantalla ? pantalla.getBoundingClientRect() : { left:0, right: window.innerWidth };
            for (let i = projectiles.length - 1; i >= 0; i--) {
                const p = projectiles[i];
                p.x += p.vx * dt;
                // aplicar posición
                if (p.el) p.el.style.left = p.x + 'px';
                // comprobar colisión con cualquier enemigo gestionado
                if (p.el && enemies && enemies.length) {
                    try {
                        const rP = p.el.getBoundingClientRect();
                        let hit = false;
                        for (let j = 0; j < enemies.length; j++) {
                            const en = enemies[j];
                            if (!en || !en.alive || !en.el) continue;
                            try {
                                const rE = en.el.getBoundingClientRect();
                                if (rectsIntersect(rP, rE)) {
                                    killEnemy(en);
                                    hit = true;
                                    break;
                                }
                            } catch (e) {}
                        }
                        if (hit) {
                            if (p.el && p.el.parentNode) p.el.parentNode.removeChild(p.el);
                            projectiles.splice(i,1);
                            continue;
                        }
                    } catch(e) {}
                }
                // eliminar si sale fuera de pantalla
                if (p.x + 40 < 0 || p.x - 40 > (parentRect.width || window.innerWidth)) {
                    if (p.el && p.el.parentNode) p.el.parentNode.removeChild(p.el);
                    projectiles.splice(i,1);
                }
            }
        }
    } catch (e) {}

    // Comprobar colisión con cualquier enemigo si Mario está vivo y no invulnerable
    if (alive && !invulnerable && mario && enemies && enemies.length) {
        const rM = mario.getBoundingClientRect();
        for (let en of enemies) {
            if (!en || !en.alive || !en.el) continue;
            try {
                const rE = en.el.getBoundingClientRect();
                if (rectsIntersect(rM, rE)) {
                    // Mario muere
                    if (perreando) {
                        perreoRemaining = Math.max(0, MAX_PERREO_DURATION - (Date.now() - perreoStart));
                        perreandoSaved = true;
                        stopPerreo();
                    }
                    alive = false;
                    mario.classList.add('dead');
                    try { showEpicGoomba(); } catch (e) { console.warn('goomba epic failed', e); }
                    keys.ArrowLeft = keys.ArrowRight = keys.ArrowUp = false;
                    vx = 0; vy = 0;
                    setTimeout(() => { revive(); }, 3000);
                    break;
                }
            } catch (e) {}
        }
    }

    // Actualizar HUD/invulnerabilidad
    try {
        const now = Date.now();
        if (invulTimerEl) {
            if (invulnerable) {
                if (perreando) {
                    invulTimerEl.style.display = '';
                    // mostrar tiempo restante de perreo
                    if (perreoTimeoutId && perreoStart) {
                        const elapsed = now - perreoStart;
                        const remain = Math.max(0, Math.ceil((MAX_PERREO_DURATION - elapsed) / 1000));
                        invulTimerEl.textContent = `INVUL PERREO: ${remain}s`;
                    } else {
                        invulTimerEl.textContent = `INVUL (PERREO)`;
                    }
                } else if (invulnerableEnd) {
                    const remainMs = Math.max(0, invulnerableEnd - now);
                    const remain = Math.ceil(remainMs / 1000);
                    invulTimerEl.style.display = '';
                    invulTimerEl.textContent = `INVUL: ${remain}s`;
                } else {
                    invulTimerEl.style.display = '';
                    invulTimerEl.textContent = `INVUL`;
                }
            } else {
                invulTimerEl.style.display = 'none';
            }
        }
    } catch (e) {
        // ignore hud errors
    }

    requestAnimationFrame(loop);
}

requestAnimationFrame(loop);

// Reproductor simple con WebAudio: ciclo de notas, sin archivos externos
function playDanceMusic() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const notes = [523.25, 659.25, 783.99, 987.77]; // C5, E5, G5, B5
        let idx = 0;
        const interval = 200; // ms por nota
        const intervalId = setInterval(() => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = notes[idx % notes.length];
            gain.gain.value = 0.15;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            setTimeout(() => {
                osc.stop();
            }, interval - 50);
            idx++;
        }, interval);

        return () => {
            clearInterval(intervalId);
            // cerrar contexto de audio después de un pequeño retardo
            setTimeout(() => { try { ctx.close(); } catch(e){} }, 100);
        };
    } catch (e) {
        console.warn('Audio no disponible:', e);
        return () => {};
    }
}

// Reproductor simple de perreo: bombo + caja + hi-hat (bucle a ~100-110 BPM)
function playPerreoMusic() {
    // Intentar reproducir un archivo externo en loop en 'audio/perreo.mp3'.
    // Si no existe o no se puede reproducir, caeremos al sintetizador (fallback).
    function synthPerreo() {
        try {
            const ctx = new (window.AudioContext || window.webkitAudioContext)();
            const tempo = 105; // BPM
            const interval = (60 / tempo) * 1000; // ms per beat
            let step = 0;
            const id = setInterval(() => {
                const t = ctx.currentTime;
                if (step % 4 === 0) {
                    const o = ctx.createOscillator();
                    const g = ctx.createGain();
                    o.type = 'sine';
                    o.frequency.setValueAtTime(150, t);
                    o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
                    g.gain.setValueAtTime(0.6, t);
                    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
                    o.connect(g); g.connect(ctx.destination);
                    o.start(t); o.stop(t + 0.3);
                }
                if (step % 4 === 2) {
                    const bufferSize = 2 * ctx.sampleRate;
                    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
                    const output = noiseBuffer.getChannelData(0);
                    for (let i = 0; i < bufferSize; i++) output[i] = Math.random() * 2 - 1;
                    const noise = ctx.createBufferSource();
                    noise.buffer = noiseBuffer;
                    const noiseGain = ctx.createGain();
                    noiseGain.gain.setValueAtTime(0.3, t);
                    noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
                    const band = ctx.createBiquadFilter();
                    band.type = 'bandpass';
                    band.frequency.value = 1800;
                    noise.connect(band); band.connect(noiseGain); noiseGain.connect(ctx.destination);
                    noise.start(t); noise.stop(t + 0.25);
                }
                {
                    const o = ctx.createOscillator();
                    o.type = 'triangle';
                    o.frequency.setValueAtTime(8000, t);
                    const g = ctx.createGain();
                    g.gain.setValueAtTime(0.08, t);
                    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
                    o.connect(g); g.connect(ctx.destination);
                    o.start(t); o.stop(t + 0.07);
                }
                step++;
            }, interval);

            return () => { clearInterval(id); setTimeout(() => { try { ctx.close(); } catch (e){} }, 100); };
        } catch (e) {
            console.warn('Audio no disponible (sintetizador):', e);
            return () => {};
        }
    }

    // Intentamos usar un archivo externo en 'audio/perreo.mp3'
    try {
        const audio = new Audio('audio/perreo.mp3');
        audio.loop = true;
        audio.volume = 0.8;
        let usingAudio = false;
        const synthStopFallback = { stop: null };
        const p = audio.play();
        if (p && typeof p.then === 'function') {
            p.then(() => {
                usingAudio = true;
            }).catch(() => {
                // fallo en reproducir, arrancar sintetizador
                synthStopFallback.stop = synthPerreo();
            });
            // Si después de 300ms audio no ha empezado, arrancamos el synth como fallback
            setTimeout(() => {
                if (!usingAudio && !synthStopFallback.stop) {
                    synthStopFallback.stop = synthPerreo();
                }
            }, 300);
        } else {
            // browsers older: start immediate
            usingAudio = true;
        }

        return () => {
            try {
                if (usingAudio) {
                    audio.pause();
                    audio.currentTime = 0;
                }
            } catch (e) {}
            if (synthStopFallback.stop) synthStopFallback.stop();
        };
    } catch (e) {
        // fallback synth
        return synthPerreo();
    }
}

// Muestra la imagen goomba.png con animación épica cuando Mario muere
function showEpicGoomba() {
    const container = pantalla || document.body;
    if (!container) return;

    const img = document.createElement('img');
    img.src = 'img/goomba.png';
    img.className = 'epic-goomba';
    // tamaño adaptativo
    img.style.width = '200px';
    img.style.height = 'auto';
    // posicionar en el contenedor (centrado por CSS transform)
    img.style.position = 'absolute';
    // calcular top respecto a pantalla
    try {
        const rect = container.getBoundingClientRect();
        const top = Math.max(20, rect.top + rect.height * 0.12);
        img.style.top = top + 'px';
        img.style.left = (rect.left + rect.width / 2) + 'px';
    } catch (e) {
        img.style.top = '20%';
        img.style.left = '50%';
    }

    container.appendChild(img);

    // pequeño efecto sonoro épico con WebAudio (fanfarria corta)
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const now = ctx.currentTime;
        // triada rápida
        const freqs = [660, 880, 990];
        freqs.forEach((f, i) => {
            const o = ctx.createOscillator();
            const g = ctx.createGain();
            o.type = 'sine';
            o.frequency.setValueAtTime(f, now + i * 0.06);
            g.gain.setValueAtTime(0.0001, now + i * 0.06);
            g.gain.exponentialRampToValueAtTime(0.12, now + i * 0.06 + 0.01);
            g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.22);
            o.connect(g); g.connect(ctx.destination);
            o.start(now + i * 0.06);
            o.stop(now + i * 0.06 + 0.25);
        });
        setTimeout(() => { try { ctx.close(); } catch(e){} }, 600);
    } catch (e) {
        // audio no disponible -> ignorar
    }

    // remover después de la animación
    const cleanup = () => {
        if (!img) return;
        if (img.parentNode) img.parentNode.removeChild(img);
    };

    img.addEventListener('animationend', () => {
        // dejar visible 300ms y luego fade out
        setTimeout(() => {
            img.classList.add('fade-out');
            setTimeout(cleanup, 600);
        }, 300);
    });

    // fallback por si no se dispara animationend
    setTimeout(() => {
        if (img.parentNode) {
            img.classList.add('fade-out');
            setTimeout(cleanup, 600);
        }
    }, 2200);
}

// Nota: ajustes recomendados
// - Cambia GRAVITY y JUMP_VELOCITY para ajustar la sensación de peso.
// - Si quieres coyote time (permitir saltar unos ms después de salir del suelo), añade un temporizador cuando canJump se ponga false.

// --- Aura dorada y ondas ---
// Configuración
const AURA_DURATION = 3000; // ms
const WAVE_INTERVAL = 300; // ms entre ondas
const WAVE_LIFETIME = 700; // ms duración de la animación de onda

let auraTimeout = null;
let waveIntervalId = null;

function startAura() {
    if (!mario || !pantalla) return;
    // si ya está el aura, reiniciar temporizador
    if (mario.classList.contains('mario-aura')) {
        if (auraTimeout) clearTimeout(auraTimeout);
    } else {
        mario.classList.add('mario-aura');
    }
    console.log('aura started');
    // lanzar la primera onda inmediatamente
    spawnWave();
    // luego lanzar ondas periódicas mientras dure el aura
    if (waveIntervalId) clearInterval(waveIntervalId);
    waveIntervalId = setInterval(() => { spawnWave(); }, WAVE_INTERVAL);
    // parar aura después de AURA_DURATION
    if (auraTimeout) clearTimeout(auraTimeout);
    auraTimeout = setTimeout(() => { stopAura(); }, AURA_DURATION);
}

function stopAura() {
    if (!mario) return;
    mario.classList.remove('mario-aura');
    if (waveIntervalId) { clearInterval(waveIntervalId); waveIntervalId = null; }
    if (auraTimeout) { clearTimeout(auraTimeout); auraTimeout = null; }
    console.log('aura stopped');
}

function spawnWave() {
    if (!mario || !pantalla) return;
    const mRect = mario.getBoundingClientRect();
    const parentRect = pantalla.getBoundingClientRect();
    // crear elemento onda
    const wave = document.createElement('div');
    wave.className = 'gold-wave';
    // tamaño inicial pequeño; posicionar centrado en Mario
    const size = Math.max(mRect.width, mRect.height) * 0.9;
    wave.style.width = size + 'px';
    wave.style.height = size + 'px';
    // calcular posición relativa al contenedor pantalla
    const left = mRect.left - parentRect.left + (mRect.width / 2) - (size / 2);
    const top = mRect.top - parentRect.top + (mRect.height / 2) - (size / 2);
    wave.style.left = left + 'px';
    wave.style.top = top + 'px';
    wave.style.position = 'absolute';
    wave.style.pointerEvents = 'none';
    pantalla.appendChild(wave);

    // comprobar colisiones periódicamente durante la vida de la onda
    let checkCount = 0;
    const checkInterval = 40; // ms
    const maxChecks = Math.ceil(WAVE_LIFETIME / checkInterval);
    const checker = setInterval(() => {
        checkCount++;
        try {
            const rW = wave.getBoundingClientRect();
            // comprobar todos los enemigos gestionados
            if (enemies && enemies.length) {
                for (let en of enemies) {
                    if (!en || !en.alive || !en.el) continue;
                    try {
                        const rE = en.el.getBoundingClientRect();
                        if (rectsIntersect(rW, rE)) {
                            // matar enemigo
                            try { killEnemy(en); } catch (e) {}
                        }
                    } catch (e) {}
                }
            }
        } catch (e) {}
        if (checkCount >= maxChecks) {
            clearInterval(checker);
        }
    }, checkInterval);

    // eliminar la onda después de su animación
    setTimeout(() => {
        if (wave && wave.parentNode) wave.parentNode.removeChild(wave);
    }, WAVE_LIFETIME + 80);
}

function killBicho() {
    if (!bicho || !bichoAlive) return;
    bichoAlive = false;
    try {
        bicho.classList.add('dead');
        bicho.style.display = 'none';
    } catch (e) {}
    console.log('bicho killed by wave');
    try { addKill(1); } catch(e) {}
    // detener movimiento
    // re-spawnear después de 3s
    setTimeout(() => { respawnBicho(); }, 3000);
}

function respawnBicho() {
    if (!bicho) return;
    bichoAlive = true;
    // posicionar en el borde derecho por defecto
    const containerW = pantalla ? Math.max(0, pantalla.clientWidth) : BICHO_RIGHT;
    bichoX = Math.max(0, containerW - (bicho.offsetWidth || 36) - 40);
    bichoVx = -80;
    bicho.style.display = '';
    bicho.classList.remove('dead');
    console.log('bicho respawned');
}