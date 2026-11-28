import {
    initToggleButton,
    syncDualSlider,
    RealtimePlot,
    initSidebarCollapse,
    initFocusMirrorToolbar,
    initBottomSheet,
    initTabs,
    initKaTeXAutoRender,
    inlineSVGImages,
    initOnboardingModal
} from './sim-ui.js';

// =============================================================================
// 1. CONFIGURAÇÕES & ESTADO FÍSICO
// =============================================================================
const PIXELS_POR_METRO = 50; // Escala: 50px = 1 metro
const ESCALA_FORCA_PX_POR_N = 5.0; // Escala unificada: 5px por Newton para forças físicas (P e F_arrasto)

const state = {
    isRunning: false,    // Inicia estritamente pausada (idle)
    speed: 1.0,
    time: 0.0,
    g: 9.8,              // m/s²
    restituicao: 0.75,   // adimensional [0, 1]
    arrasto: 0.02,       // kg/s
    atrito: 0.20,        // coeficiente de atrito cinético com o solo [0, 1]
    massa: 2.0,          // kg
    raio: 28             // px
};

// Objeto Físico
const ball = {
    x: 200,
    y: 120,
    vx: 0,
    vy: 0,
    theta: 0,           // ângulo de rotação (rad, sentido horário)
    omega: 0,           // velocidade angular (rad/s, sentido horário)
    isDragging: false,
    dragPointerId: null,
    dragHistory: []
};

// Canvas e Contexto
const canvas = document.getElementById('simulacao');
const ctx = canvas.getContext('2d');

let plotEnergia = null;
let playControl = null;

// =============================================================================
// 2. REDIMENSIONAMENTO FLUIDO DO CANVAS
// =============================================================================
function resizeCanvas() {
    if (!canvas || !canvas.parentElement) return;
    const prevH = getCanvasLogicalHeight();
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);

    if (w > 0 && h > 0 && (canvas.width !== w * dpr || canvas.height !== h * dpr)) {
        const wasOnGround = prevH > 0 && Math.abs(ball.y - (prevH - state.raio)) <= 2 && Math.abs(ball.vy) < 1;

        canvas.width = w * dpr;
        canvas.height = h * dpr;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // Manter a bola dentro dos limites válidos (e colada ao solo se já estava em repouso no chão)
        ball.x = Math.max(state.raio, Math.min(w - state.raio, ball.x));
        if (wasOnGround) {
            ball.y = h - state.raio;
        } else {
            ball.y = Math.max(state.raio, Math.min(h - state.raio, ball.y));
        }
    }
}

function getCanvasLogicalWidth() {
    return canvas.clientWidth || (canvas.width / (window.devicePixelRatio || 1));
}

function getCanvasLogicalHeight() {
    return canvas.clientHeight || (canvas.height / (window.devicePixelRatio || 1));
}

// =============================================================================
// 3. FÍSICA E INTEGRAÇÃO TEMPORAL (EDO)
// =============================================================================
/**
 * Integra posição, velocidade e rotação via Runge-Kutta de 4ª ordem (RK4).
 * Em contato contínuo com o piso (onFloor), modela explicitamente a velocidade do ponto
 * de contato v_c = v_x - ω·R:
 *   - Deslizamento (v_c ≠ 0): atrito cinético F_at = -sgn(v_c)·μN promove rotação até v_c = 0.
 *   - Rolamento puro (v_c = 0): ponto de contato em repouso relativo ao solo (v_x = ω·R).
 */
function rk4Integrate(x, y, vx, vy, theta, omega, stepDt, onFloor, r, gPixels, kDrag, aFriction) {
    if (stepDt <= 0) return { x, y, vx, vy, theta, omega };

    if (!onFloor) {
        const dvx1 = -kDrag * vx;
        const dvy1 = gPixels - kDrag * vy;

        const halfDt = 0.5 * stepDt;
        const vx2 = vx + halfDt * dvx1;
        const vy2 = vy + halfDt * dvy1;
        const dvx2 = -kDrag * vx2;
        const dvy2 = gPixels - kDrag * vy2;

        const vx3 = vx + halfDt * dvx2;
        const vy3 = vy + halfDt * dvy2;
        const dvx3 = -kDrag * vx3;
        const dvy3 = gPixels - kDrag * vy3;

        const vx4 = vx + stepDt * dvx3;
        const vy4 = vy + stepDt * dvy3;
        const dvx4 = -kDrag * vx4;
        const dvy4 = gPixels - kDrag * vy4;

        const sixth = stepDt / 6;
        return {
            x: x + sixth * (vx + 2 * vx2 + 2 * vx3 + vx4),
            y: y + sixth * (vy + 2 * vy2 + 2 * vy3 + vy4),
            vx: vx + sixth * (dvx1 + 2 * dvx2 + 2 * dvx3 + dvx4),
            vy: vy + sixth * (dvy1 + 2 * dvy2 + 2 * dvy3 + dvy4),
            theta: theta + omega * stepDt,
            omega
        };
    }

    // Contato contínuo com o piso (y fixo, vy = 0)
    const stepPureRolling = (x0, vx0, th0, dtVal) => {
        if (dtVal <= 0) return { x: x0, y, vx: vx0, vy: 0, theta: th0, omega: vx0 / r };
        if (Math.abs(vx0) < 0.05) {
            return { x: x0, y, vx: 0, vy: 0, theta: th0, omega: 0 };
        }

        const rollDir = Math.sign(vx0);
        const dragDemand = (2 / 7) * kDrag * Math.abs(vx0);

        if (aFriction + 1e-9 >= dragDemand) {
            // Atrito estático sustenta rolamento puro: dvx/dt = -(5/7) kDrag vx, ω = vx / R
            const kRoll = (5 / 7) * kDrag;
            const dvx1 = -kRoll * vx0;
            const h = 0.5 * dtVal;
            const vx2 = vx0 + h * dvx1;
            const dvx2 = -kRoll * vx2;
            const vx3 = vx0 + h * dvx2;
            const dvx3 = -kRoll * vx3;
            const vx4 = vx0 + dtVal * dvx3;
            const dvx4 = -kRoll * vx4;
            const sixth = dtVal / 6;
            const vxNew = vx0 + sixth * (dvx1 + 2 * dvx2 + 2 * dvx3 + dvx4);
            const xNew = x0 + sixth * (vx0 + 2 * vx2 + 2 * vx3 + vx4);
            const thetaNew = th0 + (xNew - x0) / r;

            if (Math.abs(vxNew) < 0.05 || vxNew * vx0 <= 0) {
                return { x: xNew, y, vx: 0, vy: 0, theta: thetaNew, omega: 0 };
            }
            return { x: xNew, y, vx: vxNew, vy: 0, theta: thetaNew, omega: vxNew / r };
        }

        // Atrito máximo saturado sob arrasto forte (inclui μ = 0)
        const aMax = rollDir * aFriction;
        const alphaMax = (-2.5 * aMax) / r;
        const h = 0.5 * dtVal;
        const dvx1 = -kDrag * vx0 + aMax;
        const vx2 = vx0 + h * dvx1;
        const dvx2 = -kDrag * vx2 + aMax;
        const vx3 = vx0 + h * dvx2;
        const dvx3 = -kDrag * vx3 + aMax;
        const vx4 = vx0 + dtVal * dvx3;
        const dvx4 = -kDrag * vx4 + aMax;
        const sixth = dtVal / 6;
        const vxNew = vx0 + sixth * (dvx1 + 2 * dvx2 + 2 * dvx3 + dvx4);
        const xNew = x0 + sixth * (vx0 + 2 * vx2 + 2 * vx3 + vx4);
        const omega0 = vx0 / r;
        const omegaNew = omega0 + alphaMax * dtVal;
        const thetaNew = th0 + omega0 * dtVal + 0.5 * alphaMax * dtVal * dtVal;
        if (vxNew * vx0 <= 0) {
            return { x: xNew, y, vx: 0, vy: 0, theta: thetaNew, omega: 0 };
        }
        return { x: xNew, y, vx: vxNew, vy: 0, theta: thetaNew, omega: omegaNew };
    };

    const vc = vx - omega * r;

    // 1) Rolamento puro (ponto de contato estacionário: v_c = 0)
    if (Math.abs(vc) <= 1e-3) {
        return stepPureRolling(x, vx, theta, stepDt);
    }

    // 2) Solo liso (μ = 0): sem torque tangencial
    if (aFriction <= 1e-9) {
        const h = 0.5 * stepDt;
        const dvx1 = -kDrag * vx;
        const vx2 = vx + h * dvx1;
        const dvx2 = -kDrag * vx2;
        const vx3 = vx + h * dvx2;
        const dvx3 = -kDrag * vx3;
        const vx4 = vx + stepDt * dvx3;
        const dvx4 = -kDrag * vx4;
        const sixth = stepDt / 6;
        return {
            x: x + sixth * (vx + 2 * vx2 + 2 * vx3 + vx4),
            y,
            vx: vx + sixth * (dvx1 + 2 * dvx2 + 2 * dvx3 + dvx4),
            vy: 0,
            theta: theta + omega * stepDt,
            omega
        };
    }

    // 3) Deslizamento sobre o solo (v_c ≠ 0): F_at = -sgn(v_c)·μN acelera rotação e freia translação
    const slipDir = Math.sign(vc);
    const aAt = -slipDir * aFriction;
    const alpha = (-2.5 * aAt) / r;

    const stepSliding = (dtVal) => {
        const h = 0.5 * dtVal;
        const dvx1 = -kDrag * vx + aAt;
        const om1 = omega;
        const vx2 = vx + h * dvx1;
        const om2 = omega + h * alpha;
        const dvx2 = -kDrag * vx2 + aAt;
        const vx3 = vx + h * dvx2;
        const om3 = omega + h * alpha;
        const dvx3 = -kDrag * vx3 + aAt;
        const vx4 = vx + dtVal * dvx3;
        const om4 = omega + dtVal * alpha;
        const dvx4 = -kDrag * vx4 + aAt;
        const sixth = dtVal / 6;
        return {
            x: x + sixth * (vx + 2 * vx2 + 2 * vx3 + vx4),
            vx: vx + sixth * (dvx1 + 2 * dvx2 + 2 * dvx3 + dvx4),
            theta: theta + sixth * (om1 + 2 * om2 + 2 * om3 + om4),
            omega: omega + alpha * dtVal
        };
    };

    const res = stepSliding(stepDt);
    const vcNew = res.vx - res.omega * r;

    // Transição exata deslizamento → rolamento puro quando v_c cruza zero
    if (vcNew * vc <= 0) {
        let lo = 0;
        let hi = stepDt;
        for (let i = 0; i < 10; i++) {
            const mid = 0.5 * (lo + hi);
            const st = stepSliding(mid);
            if ((st.vx - st.omega * r) * vc > 0) lo = mid;
            else hi = mid;
        }
        const tRoll = 0.5 * (lo + hi);
        const midState = stepSliding(tRoll);
        return stepPureRolling(midState.x, midState.vx, midState.theta, Math.max(0, stepDt - tRoll));
    }

    return { x: res.x, y, vx: res.vx, vy: 0, theta: res.theta, omega: res.omega };
}

function stepPhysics(dt) {
    if (ball.isDragging) return;

    const w = getCanvasLogicalWidth();
    const h = getCanvasLogicalHeight();
    const r = state.raio;
    const leftX = r;
    const rightX = Math.max(r, w - r);
    const ceilY = r;
    const floorY = Math.max(r, h - r);

    ball.x = Math.max(leftX, Math.min(rightX, ball.x));
    ball.y = Math.max(ceilY, Math.min(floorY, ball.y));

    const gPixels = state.g * PIXELS_POR_METRO;
    const kDrag = state.arrasto / state.massa;
    const aFriction = state.atrito * gPixels; // F_at = μN = μmg => a_at = μg

    // Sub-stepping numérico com RK4 + instante exato de impacto (TOI)
    const subSteps = 4;
    const subDt = dt / subSteps;

    const bisectHit = (dtMax, onFloor, crossedFn) => {
        let lo = 0;
        let hi = dtMax;
        for (let i = 0; i < 12; i++) {
            const mid = 0.5 * (lo + hi);
            const st = rk4Integrate(
                ball.x, ball.y, ball.vx, ball.vy, ball.theta, ball.omega,
                mid, onFloor, r, gPixels, kDrag, aFriction
            );
            if (crossedFn(st)) hi = mid;
            else lo = mid;
        }
        return hi;
    };

    // Resolução de impacto rígido com restituição normal e impulso tangencial de Coulomb (I = 2/5 mR²)
    const resolveSurfaceImpact = (nx, ny, mu) => {
        const tx = -ny;
        const ty = nx;
        const vn = ball.vx * nx + ball.vy * ny;
        if (vn >= 0) return;

        const vt = (ball.vx * tx + ball.vy * ty) - ball.omega * r;
        const jn = -(1 + state.restituicao) * vn;
        const jtStick = -(2 / 7) * vt;
        const jtMax = mu * jn;
        const jt = Math.max(-jtMax, Math.min(jtMax, jtStick));

        ball.vx += jn * nx + jt * tx;
        ball.vy += jn * ny + jt * ty;
        ball.omega -= (2.5 * jt) / r;
    };

    for (let s = 0; s < subSteps; s++) {
        let remainingDt = subDt;

        for (let iter = 0; iter < 4 && remainingDt > 1e-7; iter++) {
            const onFloor = (ball.y >= floorY - 1e-4) && (Math.abs(ball.vy) < 1e-6) && (gPixels > 0);
            const trial = rk4Integrate(
                ball.x, ball.y, ball.vx, ball.vy, ball.theta, ball.omega,
                remainingDt, onFloor, r, gPixels, kDrag, aFriction
            );

            const hitFloor = !onFloor && trial.y > floorY && (ball.vy > 0 || trial.vy > 0 || gPixels > 0);
            const hitCeil = trial.y < ceilY && (ball.vy < 0 || trial.vy < 0);
            const hitLeft = trial.x < leftX && (ball.vx < 0 || trial.vx < 0);
            const hitRight = trial.x > rightX && (ball.vx > 0 || trial.vx > 0);

            if (!hitFloor && !hitCeil && !hitLeft && !hitRight) {
                ball.x = Math.max(leftX, Math.min(rightX, trial.x));
                ball.y = onFloor ? floorY : Math.max(ceilY, Math.min(floorY, trial.y));
                ball.vx = trial.vx;
                ball.vy = onFloor ? 0 : trial.vy;
                ball.theta = trial.theta;
                ball.omega = trial.omega;
                break;
            }

            let minT = remainingDt;
            let hitType = null;

            if (hitFloor) {
                const t = bisectHit(remainingDt, onFloor, (st) => st.y > floorY);
                if (t <= minT) { minT = t; hitType = 'floor'; }
            }
            if (hitCeil) {
                const t = bisectHit(remainingDt, onFloor, (st) => st.y < ceilY);
                if (t < minT) { minT = t; hitType = 'ceil'; }
            }
            if (hitLeft) {
                const t = bisectHit(remainingDt, onFloor, (st) => st.x < leftX);
                if (t < minT) { minT = t; hitType = 'left'; }
            }
            if (hitRight) {
                const t = bisectHit(remainingDt, onFloor, (st) => st.x > rightX);
                if (t < minT) { minT = t; hitType = 'right'; }
            }

            const hit = rk4Integrate(
                ball.x, ball.y, ball.vx, ball.vy, ball.theta, ball.omega,
                minT, onFloor, r, gPixels, kDrag, aFriction
            );
            ball.x = Math.max(leftX, Math.min(rightX, hit.x));
            ball.y = onFloor ? floorY : Math.max(ceilY, Math.min(floorY, hit.y));
            ball.vx = hit.vx;
            ball.vy = onFloor ? 0 : hit.vy;
            ball.theta = hit.theta;
            ball.omega = hit.omega;

            if (hitType === 'floor') {
                ball.y = floorY;
                resolveSurfaceImpact(0, -1, state.atrito);
                if (state.restituicao === 0 || (state.restituicao < 1 && gPixels > 0 && (ball.vy * ball.vy) / (2 * gPixels) < 0.5)) {
                    ball.vy = 0;
                }
            } else if (hitType === 'ceil') {
                ball.y = ceilY;
                resolveSurfaceImpact(0, 1, 0);
            } else if (hitType === 'left') {
                ball.x = leftX;
                resolveSurfaceImpact(1, 0, 0);
            } else if (hitType === 'right') {
                ball.x = rightX;
                resolveSurfaceImpact(-1, 0, 0);
            }

            remainingDt -= minT;
            if (minT <= 1e-9) break;
        }
    }
}

// Calcula grandezas físicas e telemetria
function computeMetrics() {
    const h = getCanvasLogicalHeight();
    const r = state.raio;

    // Altura em metros relativa ao solo
    const alturaPx = Math.max(0, h - r - ball.y);
    const alturaM = alturaPx / PIXELS_POR_METRO;

    // Velocidade escalar em m/s
    const velPx = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy);
    const velM = velPx / PIXELS_POR_METRO;

    // Energias instantâneas (Joules) — esfera maciça I = (2/5) m R²
    const raioM = r / PIXELS_POR_METRO;
    const I = 0.4 * state.massa * raioM * raioM;
    const Ktrans = 0.5 * state.massa * velM * velM;
    const Krot = 0.5 * I * ball.omega * ball.omega;
    const K = Ktrans + Krot;
    const U = state.massa * state.g * alturaM;
    const E = K + U;

    return { alturaM, velM, omega: ball.omega, Ktrans, Krot, K, U, E };
}

// =============================================================================
// 4. RENDERIZAÇÃO GRÁFICA & PASS DE APRESENTAÇÃO DESACOPLADO
// =============================================================================
function drawArrow(ctx, fromX, fromY, toX, toY, color, width = 3.8, headLength = 13, baseTuck = 0) {
    const dx = toX - fromX;
    const dy = toY - fromY;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;

    const angle = Math.atan2(dy, dx);
    const hl = Math.min(headLength, len, Math.max(5, len * 0.65));
    const shaftWidth = Math.min(width, Math.max(2, hl * 0.75));
    const startX = fromX - baseTuck * Math.cos(angle);
    const startY = fromY - baseTuck * Math.sin(angle);
    const shaftEndX = toX - hl * 0.72 * Math.cos(angle);
    const shaftEndY = toY - hl * 0.72 * Math.sin(angle);

    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = shaftWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(7, 11, 22, 0.72)';
    ctx.shadowBlur = 4;

    // Linha principal
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.stroke();

    // Cabeça da seta
    ctx.beginPath();
    ctx.moveTo(toX, toY);
    ctx.lineTo(toX - hl * Math.cos(angle - Math.PI / 6.2), toY - hl * Math.sin(angle - Math.PI / 6.2));
    ctx.lineTo(toX - hl * Math.cos(angle + Math.PI / 6.2), toY - hl * Math.sin(angle + Math.PI / 6.2));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

/**
 * Desenha um vetor deslocado até a casca da esfera exclusivamente para renderização:
 *   1) obtém módulo e ângulo a partir das componentes (vecX, vecY)
 *   2) desloca a origem para a casca usando o ângulo e o raio
 *   3) desenha a seta da casca até (casca + vetor)
 */
function drawVectorFromShell(ctx, cx, cy, radius, vecX, vecY, color, width = 3.8, headLength = 13) {
    const mag = Math.hypot(vecX, vecY);
    if (mag < 1) return null;

    const angle = Math.atan2(vecY, vecX);
    const shellX = cx + radius * Math.cos(angle);
    const shellY = cy + radius * Math.sin(angle);
    const tipX = shellX + vecX;
    const tipY = shellY + vecY;

    drawArrow(ctx, shellX, shellY, tipX, tipY, color, width, headLength, 2);
    return { shellX, shellY, tipX, tipY, angle, mag };
}

function drawVectorLabel(ctx, anchorX, anchorY, {
    symbol,
    subscript = '',
    value,
    color,
    align = 'left',
    canvasW,
    canvasH
}) {
    const mainFont = '600 12px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    const subFont = '600 9px "JetBrains Mono", ui-monospace, monospace';
    const rightPart = `| = ${value}`;

    ctx.save();
    ctx.font = mainFont;
    const wLeft = ctx.measureText('|').width;
    const wSym = ctx.measureText(symbol).width;
    const wRight = ctx.measureText(rightPart).width;

    let wSub = 0;
    if (subscript) {
        ctx.font = subFont;
        wSub = ctx.measureText(subscript).width;
    }

    const padX = 8;
    const boxW = wLeft + wSym + wSub + wRight + padX * 2;
    const boxH = 24;

    let rx = anchorX;
    if (align === 'right') rx = anchorX - boxW;
    else if (align === 'center') rx = anchorX - boxW / 2;
    let ry = anchorY - boxH / 2;

    rx = Math.max(8, Math.min(canvasW - boxW - 8, rx));
    ry = Math.max(8, Math.min(canvasH - boxH - 8, ry));

    // Pill translúcida de alto contraste
    ctx.fillStyle = 'rgba(7, 11, 22, 0.86)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(rx, ry, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    // Tipografia do módulo vetorial: |v⃗| = ...
    const cy = ry + boxH / 2 + 1.5;
    let cursorX = rx + padX;

    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = mainFont;

    ctx.fillText('|', cursorX, cy);
    cursorX += wLeft;

    const symX = cursorX;
    ctx.fillText(symbol, symX, cy);

    // Seta vetorial desenhada diretamente acima do símbolo
    const arrowY = cy - 8;
    const arrowStart = symX + 0.5;
    const arrowEnd = symX + Math.max(6, wSym - 0.5);
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(arrowStart, arrowY);
    ctx.lineTo(arrowEnd, arrowY);
    ctx.moveTo(arrowEnd - 2.6, arrowY - 2);
    ctx.lineTo(arrowEnd, arrowY);
    ctx.lineTo(arrowEnd - 2.6, arrowY + 2);
    ctx.stroke();

    cursorX += wSym;

    if (subscript) {
        ctx.font = subFont;
        ctx.fillText(subscript, cursorX, cy + 3);
        cursorX += wSub;
    }

    ctx.font = mainFont;
    ctx.fillText(rightPart, cursorX, cy);
    ctx.restore();
}

function render() {
    const w = getCanvasLogicalWidth();
    const h = getCanvasLogicalHeight();
    const r = state.raio;

    ctx.clearRect(0, 0, w, h);

    // 1. Grade sutil de referência métrica
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    for (let y = h; y >= 0; y -= PIXELS_POR_METRO) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
    }

    // 2. Linha do solo com gradiente de profundidade
    const groundGrad = ctx.createLinearGradient(0, h - 8, 0, h);
    groundGrad.addColorStop(0, 'rgba(56, 189, 248, 0.6)');
    groundGrad.addColorStop(1, 'rgba(56, 189, 248, 0.1)');
    ctx.fillStyle = groundGrad;
    ctx.fillRect(0, h - 6, w, 6);

    // 3. Sombra projetada no piso
    const distSolo = Math.max(0, h - r - ball.y);
    const shadowScale = Math.max(0.2, 1 - distSolo / 350);
    const shadowAlpha = Math.max(0.08, 0.45 * (1 - distSolo / 350));
    ctx.beginPath();
    ctx.ellipse(ball.x, h - 2, r * shadowScale * 1.2, 5 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(0, 0, 0, ${shadowAlpha.toFixed(2)})`;
    ctx.fill();

    // 4. Vetores Físicos (Peso, Normal, Atrito, Arrasto e Velocidade)
    // Cada vetor é calculado apenas em suas componentes físicas; o deslocamento até a casca ocorre só no desenho
    const vectorLabels = [];
    const velM_x = ball.vx / PIXELS_POR_METRO;
    const velM_y = ball.vy / PIXELS_POR_METRO;

    // Pré-cálculo das componentes visuais de Peso e Velocidade
    const Fg = state.massa * state.g;
    const fgMag = Fg > 0.01 ? Math.min(150, Fg * ESCALA_FORCA_PX_POR_N) : 0;
    const isOnFloor = !ball.isDragging && ball.y >= h - r - 0.5 && Math.abs(ball.vy) < 1 && Fg > 0.01;

    const speed = Math.hypot(ball.vx, ball.vy);
    const showVel = !ball.isDragging && speed > 5;
    const angleVel = showVel ? Math.atan2(ball.vy, ball.vx) : 0;
    const velMag = showVel ? Math.min(140, Math.max(14, speed * 0.15)) : 0;
    const velVecX = velMag * Math.cos(angleVel);
    const velVecY = velMag * Math.sin(angleVel);

    const drawPeso = () => {
        if (Fg <= 0.01) return;
        const drawn = drawVectorFromShell(ctx, ball.x, ball.y, r, 0, fgMag, '#f43f5e', 4.0, 14);
        if (!drawn) return;
        vectorLabels.push({
            anchorX: ball.x + 12,
            anchorY: Math.min(drawn.tipY - 6, h - 18),
            symbol: 'P',
            value: `${Fg.toFixed(1)} N`,
            color: '#f43f5e',
            align: 'left'
        });
    };

    const drawNormal = () => {
        if (!isOnFloor) return;
        const drawn = drawVectorFromShell(ctx, ball.x, ball.y, r, 0, -fgMag, '#22c55e', 4.0, 14);
        if (!drawn) return;
        vectorLabels.push({
            anchorX: ball.x + 12,
            anchorY: Math.max(18, drawn.tipY + 6),
            symbol: 'N',
            value: `${Fg.toFixed(1)} N`,
            color: '#22c55e',
            align: 'left'
        });
    };

    const drawVelocidade = () => {
        if (!showVel) return;
        const drawn = drawVectorFromShell(ctx, ball.x, ball.y, r, velVecX, velVecY, '#facc15', 3.6, 12);
        if (!drawn) return;
        const speedM = speed / PIXELS_POR_METRO;
        const nearlyCollinearDown = Math.abs(ball.vx) < 45 && ball.vy > 0;
        const velAlign = nearlyCollinearDown
            ? 'right'
            : (Math.cos(angleVel) >= 0 ? 'left' : 'right');
        const velOffsetX = nearlyCollinearDown ? -12 : (velAlign === 'left' ? 10 : -10);
        vectorLabels.push({
            anchorX: drawn.tipX + velOffsetX,
            anchorY: drawn.tipY,
            symbol: 'v',
            value: `${speedM.toFixed(1)} m/s`,
            color: '#facc15',
            align: velAlign
        });
    };

    const nearlyCollinearDown = showVel && Fg > 0.01 && Math.abs(ball.vx) < 45 && ball.vy > 0;
    if (nearlyCollinearDown && velMag > fgMag) {
        drawVelocidade();
        drawPeso();
    } else {
        drawPeso();
        drawVelocidade();
    }
    drawNormal();

    // Força de Arrasto (F_arr = -b * v) e Atrito Cinético com o Solo (F_at = μ * N)
    // Compartilham rigorosamente ESCALA_FORCA_PX_POR_N do peso para fidelidade visual
    const Fdrag_x = -state.arrasto * velM_x;
    const Fdrag_y = -state.arrasto * velM_y;
    const FdragMag = Math.hypot(Fdrag_x, Fdrag_y);
    const hasDrag = FdragMag > 0.005;
    const angleDrag = hasDrag ? Math.atan2(Fdrag_y, Fdrag_x) : 0;
    const dragMag = hasDrag ? Math.min(150, FdragMag * ESCALA_FORCA_PX_POR_N) : 0;

    const vc = ball.vx - ball.omega * r;
    let hasFriction = false;
    let Fat = 0;
    let fricDirX = 0;

    if (isOnFloor && state.atrito > 0) {
        if (Math.abs(vc) > 1.5) {
            // Deslizamento: atrito cinético opõe-se ao movimento do ponto de contato (v_c ≠ 0)
            hasFriction = true;
            Fat = state.atrito * Fg;
            fricDirX = -Math.sign(vc);
        } else if (Math.abs(ball.vx) > 2 && state.arrasto > 0) {
            // Rolamento puro sob arrasto do ar: atrito estático sustenta v_c = 0
            Fat = Math.min(state.atrito * Fg, (2 / 7) * state.arrasto * Math.abs(velM_x));
            if (Fat > 0.01) {
                hasFriction = true;
                fricDirX = Math.sign(ball.vx);
            }
        }
    }

    const fatMag = hasFriction ? Math.min(150, Fat * ESCALA_FORCA_PX_POR_N) : 0;

    const drawArrasto = () => {
        if (!hasDrag) return;
        const dragVecX = dragMag * Math.cos(angleDrag);
        const dragVecY = dragMag * Math.sin(angleDrag);
        const drawn = drawVectorFromShell(ctx, ball.x, ball.y, r, dragVecX, dragVecY, '#38bdf8', 4.0, 13);
        if (!drawn) return;

        const dragAlign = Math.cos(angleDrag) >= 0 ? 'left' : 'right';
        const sameHorizAsFric = hasFriction && Math.abs(ball.vy) < 1 && Math.sign(Fdrag_x) === fricDirX;
        vectorLabels.push({
            anchorX: drawn.tipX + (dragAlign === 'left' ? 10 : -10),
            anchorY: sameHorizAsFric ? drawn.tipY + 15 : drawn.tipY - 8,
            symbol: 'F',
            subscript: 'arr',
            value: `${FdragMag.toFixed(2)} N`,
            color: '#38bdf8',
            align: dragAlign
        });
    };

    const drawAtrito = () => {
        if (!hasFriction) return;
        const drawn = drawVectorFromShell(ctx, ball.x, ball.y, r, fricDirX * fatMag, 0, '#fb923c', 4.0, 13);
        if (!drawn) return;

        const fricAlign = fricDirX >= 0 ? 'left' : 'right';
        const sameHorizAsDrag = hasDrag && Math.abs(ball.vy) < 1 && Math.sign(Fdrag_x) === fricDirX;
        vectorLabels.push({
            anchorX: drawn.tipX + (fricAlign === 'left' ? 10 : -10),
            anchorY: sameHorizAsDrag ? drawn.tipY - 15 : drawn.tipY - 8,
            symbol: 'F',
            subscript: 'at',
            value: `${Fat.toFixed(1)} N`,
            color: '#fb923c',
            align: fricAlign
        });
    };

    if (hasDrag && hasFriction && Math.abs(ball.vy) < 1 && Math.sign(Fdrag_x) === fricDirX && fatMag > dragMag) {
        drawAtrito();
        drawArrasto();
    } else {
        drawArrasto();
        drawAtrito();
    }

    // 5. Renderização da Esfera Física com Efeito Glow e Marcações de Rotação
    const ballGrad = ctx.createRadialGradient(
        ball.x - r * 0.35, ball.y - r * 0.35, r * 0.1,
        ball.x, ball.y, r
    );

    if (ball.isDragging) {
        ballGrad.addColorStop(0, '#ffffff');
        ballGrad.addColorStop(0.4, '#38bdf8');
        ballGrad.addColorStop(1, '#0284c7');
    } else {
        ballGrad.addColorStop(0, '#fef08a');
        ballGrad.addColorStop(0.35, '#facc15');
        ballGrad.addColorStop(0.85, '#ca8a04');
        ballGrad.addColorStop(1, '#713f12');
    }

    // Glow suave
    ctx.shadowColor = ball.isDragging ? 'rgba(56, 189, 248, 0.6)' : 'rgba(250, 204, 21, 0.45)';
    ctx.shadowBlur = ball.isDragging ? 22 : 14;

    ctx.beginPath();
    ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2);
    ctx.fillStyle = ballGrad;
    ctx.fill();

    // Marcações de orientação girando conforme ball.theta
    ctx.shadowBlur = 0;
    ctx.save();
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, Math.max(1, r - 1), 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(ball.x, ball.y);
    ctx.rotate(ball.theta);

    const markColor = ball.isDragging ? 'rgba(12, 74, 110, 0.38)' : 'rgba(113, 63, 18, 0.35)';
    const spokeColor = ball.isDragging ? 'rgba(12, 74, 110, 0.72)' : 'rgba(113, 63, 18, 0.68)';

    ctx.strokeStyle = markColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.42, r, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, r, r * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Raio indicador e ponto de borda para leitura imediata do giro
    ctx.strokeStyle = spokeColor;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(r * 0.82, 0);
    ctx.stroke();

    ctx.fillStyle = spokeColor;
    ctx.beginPath();
    ctx.arc(r * 0.68, 0, Math.max(2.5, r * 0.11), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Contorno estético
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = ball.isDragging ? '#bae6fd' : '#fef08a';
    ctx.stroke();

    // 6. Pills de rótulo dos vetores desenhados por cima da esfera
    for (const lbl of vectorLabels) {
        drawVectorLabel(ctx, lbl.anchorX, lbl.anchorY, {
            ...lbl,
            canvasW: w,
            canvasH: h
        });
    }
}

function updateReadouts() {
    const metrics = computeMetrics();
    const elVel = document.getElementById('readout-vel');
    const elAlt = document.getElementById('readout-altura');
    const elOmega = document.getElementById('readout-omega');
    const elK = document.getElementById('readout-energia-k');
    const elKrot = document.getElementById('readout-energia-krot');
    const elU = document.getElementById('readout-energia-u');
    const elE = document.getElementById('readout-energia-total');
    const plotVal = document.getElementById('plot-valor-e');

    if (elVel) elVel.textContent = `${metrics.velM.toFixed(2)} m/s`;
    if (elAlt) elAlt.textContent = `${metrics.alturaM.toFixed(2)} m`;
    if (elOmega) elOmega.textContent = `${metrics.omega.toFixed(2)} rad/s`;
    if (elK) elK.textContent = `${metrics.Ktrans.toFixed(1)} J`;
    if (elKrot) elKrot.textContent = `${metrics.Krot.toFixed(1)} J`;
    if (elU) elU.textContent = `${metrics.U.toFixed(1)} J`;
    if (elE) elE.textContent = `${metrics.E.toFixed(1)} J`;
    if (plotVal) plotVal.textContent = `${metrics.E.toFixed(1)} J`;
}

function updateVisualScene() {
    render();
    updateReadouts();
}

// =============================================================================
// 5. INTERAÇÃO TÁTIL UNIFICADA VIA POINTER EVENTS (TOUCH & MOUSE)
// =============================================================================
function setupPointerEvents() {
    function getPointerPos(e) {
        const rect = canvas.getBoundingClientRect();
        return {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
    }

    function isInsideBall(pos) {
        const dx = pos.x - ball.x;
        const dy = pos.y - ball.y;
        return (dx * dx + dy * dy) <= (state.raio * 1.3) ** 2;
    }

    canvas.addEventListener('pointerdown', (e) => {
        const pos = getPointerPos(e);
        if (isInsideBall(pos)) {
            ball.isDragging = true;
            ball.dragPointerId = e.pointerId;
            ball.vx = 0;
            ball.vy = 0;
            ball.omega = 0;
            ball.dragHistory = [{ x: pos.x, y: pos.y, t: performance.now() }];
            canvas.setPointerCapture(e.pointerId);
            canvas.style.cursor = 'grabbing';
            updateVisualScene();
        }
    });

    canvas.addEventListener('pointermove', (e) => {
        const pos = getPointerPos(e);

        if (ball.isDragging && e.pointerId === ball.dragPointerId) {
            const w = getCanvasLogicalWidth();
            const h = getCanvasLogicalHeight();
            const r = state.raio;

            ball.x = Math.max(r, Math.min(w - r, pos.x));
            ball.y = Math.max(r, Math.min(h - r, pos.y));

            const now = performance.now();
            ball.dragHistory.push({ x: ball.x, y: ball.y, t: now });

            // Manter apenas os últimos 80ms de histórico
            while (ball.dragHistory.length > 2 && (now - ball.dragHistory[0].t) > 80) {
                ball.dragHistory.shift();
            }

            updateVisualScene();
        } else {
            canvas.style.cursor = isInsideBall(pos) ? 'grab' : 'default';
        }
    });

    const endDrag = (e) => {
        if (!ball.isDragging || e.pointerId !== ball.dragPointerId) return;
        ball.isDragging = false;
        ball.dragPointerId = null;
        canvas.style.cursor = 'default';

        if (ball.dragHistory.length >= 2) {
            const first = ball.dragHistory[0];
            const last = ball.dragHistory[ball.dragHistory.length - 1];
            const dtSec = Math.max(0.016, (last.t - first.t) / 1000);

            // Calcula velocidade de arremesso
            ball.vx = (last.x - first.x) / dtSec;
            ball.vy = (last.y - first.y) / dtSec;

            // Limitar velocidade máxima de arremesso para estabilidade numérica
            const maxSpeed = 2500;
            const curSpeed = Math.hypot(ball.vx, ball.vy);
            if (curSpeed > maxSpeed) {
                ball.vx = (ball.vx / curSpeed) * maxSpeed;
                ball.vy = (ball.vy / curSpeed) * maxSpeed;
            }
        }
        ball.dragHistory = [];
        updateVisualScene();
    };

    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
}

// Reposiciona a bola no topo central
function resetBall() {
    const w = getCanvasLogicalWidth();
    ball.x = w / 2;
    ball.y = 100;
    ball.vx = 0;
    ball.vy = 0;
    ball.theta = 0;
    ball.omega = 0;
}

// =============================================================================
// 6. INTEGRAÇÃO COM DESIGN SYSTEM 2.0 (sim-ui.js)
// =============================================================================
function setupUI() {
    // Modo Foco Desktop (F)
    initSidebarCollapse({
        layoutSelector: '.sim-layout',
        collapseBtnSelector: '#btn-collapse-sidebar',
        expandBtnSelector: '#btn-expand-sidebar',
        onResize: () => {
            resizeCanvas();
            updateVisualScene();
        }
    });

    // Painel Flutuante Mobile
    initBottomSheet({
        panelSelector: '.controls-panel',
        triggerSelector: '#btn-mobile-settings',
        defaultState: 'peek'
    });

    // Barra flutuante de contexto para Modo Foco
    initFocusMirrorToolbar({
        toolbarTarget: '#focus-context-toolbar',
        scopeSelector: '.controls-panel'
    });

    // Modal de Instruções Iniciais / Guia Rápido
    initOnboardingModal('#modal-onboarding', {
        triggerSelector: '#btn-open-onboarding'
    });

    // Barra Flutuante de Transporte: Play / Pause com toggle canônico
    playControl = initToggleButton('#btn-play-sim', (active) => {
        state.isRunning = active;
        const statusBadge = document.getElementById('footer-status-badge');
        const statusEl = document.getElementById('footer-status-text');
        if (statusBadge) {
            if (active) {
                statusBadge.classList.remove('idle');
            } else {
                statusBadge.classList.add('idle');
            }
        }
        if (statusEl) {
            statusEl.textContent = active ? 'Simulação Ativa' : 'Pausada (Em Espera)';
        }
    });

    // Botão de Avanço Passo a Passo (Passo Único Δt)
    document.getElementById('btn-step-sim')?.addEventListener('click', () => {
        if (state.isRunning && playControl) {
            playControl.setState(0, true);
        }
        const dtStep = 0.016 * state.speed;
        stepPhysics(dtStep);
        state.time += dtStep;

        const timerEl = document.getElementById('footer-sim-timer');
        if (timerEl) timerEl.textContent = `t = ${state.time.toFixed(2)}s`;

        const metrics = computeMetrics();
        if (plotEnergia) {
            plotEnergia.push(metrics.E, state.time);
        }
        updateVisualScene();
    });

    // Botões de Reinício (Pausa e repõe a esfera — Padrão DS 2.0)
    const handleReset = () => {
        if (state.isRunning && playControl) {
            playControl.setState(0, true);
        }
        const statusEl = document.getElementById('footer-status-text');
        if (statusEl) statusEl.textContent = 'Simulação Pronta';
        state.time = 0;
        resetBall();
        const timerEl = document.getElementById('footer-sim-timer');
        if (timerEl) timerEl.textContent = 't = 0.00s';
        if (plotEnergia) {
            plotEnergia.clear();
        }
        updateVisualScene();
    };
    document.getElementById('btn-reset-sim')?.addEventListener('click', handleReset);
    document.getElementById('btn-quick-reset')?.addEventListener('click', handleReset);

    // Botão Cíclico de Velocidade na Barra Flutuante [0.5, 1.0, 2.0, 5.0]×
    const speedCycleSteps = [0.5, 1.0, 2.0, 5.0];
    const btnSpeedCycle = document.getElementById('btn-speed-cycle');
    if (btnSpeedCycle) {
        btnSpeedCycle.addEventListener('click', () => {
            const currentIdx = speedCycleSteps.indexOf(state.speed);
            const nextSpeed = speedCycleSteps[(currentIdx + 1) % speedCycleSteps.length];
            state.speed = nextSpeed;
            btnSpeedCycle.dataset.speed = nextSpeed.toFixed(1);
            btnSpeedCycle.textContent = `${nextSpeed.toFixed(1)}×`;
        });
    }

    // Sliders Sincronizados com Feedback Visual Imediato
    syncDualSlider('#slider-gravidade', '#num-gravidade', (val) => {
        state.g = val;
        updateVisualScene();
    });

    syncDualSlider('#slider-restituicao', '#num-restituicao', (val) => {
        state.restituicao = val;
        updateVisualScene();
    });

    syncDualSlider('#slider-arrasto', '#num-arrasto', (val) => {
        state.arrasto = val;
        updateVisualScene();
    });

    syncDualSlider('#slider-atrito', '#num-atrito', (val) => {
        state.atrito = val;
        updateVisualScene();
    });

    syncDualSlider('#slider-massa', '#num-massa', (val) => {
        state.massa = val;
        state.raio = Math.max(16, Math.min(45, Math.round(28 * Math.cbrt(state.massa / 2.0))));
        const w = getCanvasLogicalWidth();
        const h = getCanvasLogicalHeight();
        ball.x = Math.max(state.raio, Math.min(w - state.raio, ball.x));
        ball.y = Math.max(state.raio, Math.min(h - state.raio, ball.y));
        updateVisualScene();
    });

    // Navegação de Abas via Design System
    initTabs();

    // Inicialização do Mini-Gráfico RealtimePlot para Energia Mecânica
    plotEnergia = new RealtimePlot('#canvas-plot-energia', {
        maxPoints: 100,
        minVal: 0,
        maxVal: 400,
        autoScale: true,
        minSpan: 5.0,
        maxLabelSelector: '#plot-max-label',
        minLabelSelector: '#plot-min-label',
        color: '#facc15'
    });
}

// =============================================================================
// 7. LOOP PRINCIPAL DE ANIMAÇÃO
// =============================================================================
let lastTime = performance.now();

function animate(currentTime) {
    requestAnimationFrame(animate);

    // Otimização de Abas em Background
    if (document.hidden) {
        lastTime = currentTime;
        return;
    }

    const dt = Math.min((currentTime - lastTime) / 1000, 0.05);
    lastTime = currentTime;

    // REGRA DE OURO: EDO e plotagem executam estritamente quando rodando
    if (state.isRunning) {
        stepPhysics(dt * state.speed);
        state.time += dt * state.speed;

        const timerEl = document.getElementById('footer-sim-timer');
        if (timerEl) timerEl.textContent = `t = ${state.time.toFixed(2)}s`;

        const metrics = computeMetrics();
        if (plotEnergia) {
            plotEnergia.push(metrics.E, state.time);
        }
        updateVisualScene();
    } else if (ball.isDragging) {
        updateVisualScene();
    }
}

// =============================================================================
// 8. INICIALIZAÇÃO
// =============================================================================
window.addEventListener('DOMContentLoaded', () => {
    inlineSVGImages();
    resizeCanvas();
    window.addEventListener('resize', () => {
        resizeCanvas();
        updateVisualScene();
    });
    if (typeof ResizeObserver !== 'undefined' && canvas?.parentElement) {
        new ResizeObserver(() => {
            resizeCanvas();
            updateVisualScene();
        }).observe(canvas.parentElement);
    }
    setupPointerEvents();
    setupUI();
    resetBall();
    updateVisualScene();
    initKaTeXAutoRender(document.body);
    requestAnimationFrame(animate);
});
