/**
 * bench-renderer.js — Fase 1: Bancada Óptica Interativa em Canvas 2D
 *
 * Renderiza o Refrator Kepleriano e o Refletor Newtoniano com contorno completo
 * do tubo em corte (lentes e espelhos alojados no interior), pupila de saída
 * e manipulação direta por clique e arraste via Pointer Events.
 */

import {
    FOCUS_SNAP_THRESHOLD_MM,
    clampParam,
    computeOpticalState,
    traceRefractorRays,
    traceRefractorChromaticRays,
    traceReflectorRays
} from './optics-model.js';

function readStagePalette() {
    const style = getComputedStyle(document.documentElement);
    const getVar = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
    return {
        bgCanvas: getVar('--bg-canvas', '#070b16'),
        bgInner: getVar('--bg-canvas-inner', '#0f172a'),
        accent: getVar('--stage-accent', '#facc15'),
        cyan: getVar('--stage-cyan', '#38bdf8'),
        emerald: getVar('--stage-emerald', '#22c55e'),
        rose: getVar('--stage-rose', '#f43f5e'),
        orange: getVar('--stage-orange', '#fb923c'),
        text: getVar('--stage-text', '#f8fafc'),
        textMuted: getVar('--stage-text-muted', '#94a3b8')
    };
}

function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    if (clean.length === 3) {
        const r = parseInt(clean[0] + clean[0], 16);
        const g = parseInt(clean[1] + clean[1], 16);
        const b = parseInt(clean[2] + clean[2], 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    if (clean.length >= 6) {
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const b = parseInt(clean.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return `rgba(248, 250, 252, ${alpha})`;
}

const FLOW_SPEED_MM_S = 65;
const WAVE_SPACING_MM = 120;
const PULSE_SPACING_MM = WAVE_SPACING_MM * 3; // 360 mm — sincronizado às frentes de onda

// Hierarquia tipográfica unificada do palco (Bancada & Ocular)
const STAGE_TYPE = Object.freeze({
    primaryFont: '600 11px "Inter", sans-serif',
    primaryColor: 'rgba(248, 250, 252, 0.94)',
    measureFont: '500 10.5px "JetBrains Mono", monospace',
    measureBoldFont: '600 10.5px "JetBrains Mono", monospace',
    measureColor: 'rgba(203, 213, 225, 0.85)',
    metaFont: '500 10px "Inter", sans-serif',
    metaColor: 'rgba(148, 163, 184, 0.82)'
});

export class BenchRenderer {
    constructor(canvas, { getParams, onChange, onHoverChange }) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.getParams = getParams;
        this.onChange = onChange;
        this.onHoverChange = onHoverChange;

        this.palette = readStagePalette();
        this.width = 800;
        this.height = 500;
        this.dpr = 1;

        this.viewTransform = {
            scaleX: 0.65,
            scaleY: 0.65,
            originX: 250,
            originY: 260
        };

        this.dragState = null;
        this.hoverHandle = null;
        this.hitTargets = [];
        this.benchAnchorMm = 0;

        this.animTimeSec = 0;
        this.isAnimating = false;
        this._rafId = null;
        this._lastFrameMs = 0;

        this._bindEvents();
        this.resize();
    }

    resetAnchor() {
        this.benchAnchorMm = 0;
    }

    setAnimating(active) {
        const next = Boolean(active);
        if (next === this.isAnimating) return;
        this.isAnimating = next;

        if (!next) {
            if (this._rafId !== null) {
                cancelAnimationFrame(this._rafId);
                this._rafId = null;
            }
            this.render();
            return;
        }

        this._lastFrameMs = performance.now();
        const tick = (now) => {
            if (!this.isAnimating) return;
            if (!document.hidden) {
                const dt = Math.min(0.05, Math.max(0, (now - this._lastFrameMs) / 1000));
                this.animTimeSec += dt;
                this.render();
            }
            this._lastFrameMs = now;
            this._rafId = requestAnimationFrame(tick);
        };
        this._rafId = requestAnimationFrame(tick);
    }

    refreshPalette() {
        this.palette = readStagePalette();
        this.render();
    }

    resize() {
        const parent = this.canvas.parentElement;
        if (!parent) return;
        const w = parent.clientWidth;
        const h = parent.clientHeight;
        if (w < 10 || h < 10) return;
        const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
        if (w === this.width && h === this.height && nextDpr === this.dpr) return;

        this.dpr = nextDpr;
        this.width = w;
        this.height = h;
        this.canvas.width = Math.floor(w * this.dpr);
        this.canvas.height = Math.floor(h * this.dpr);
        this.render();
    }

    _isVerticalSplitBench() {
        const stage = this.canvas.closest('#telescope-stage');
        return Boolean(
            stage
            && stage.classList.contains('layout-split')
            && stage.dataset.splitDir === 'vertical'
        );
    }

    _computeWorldBounds(params, optState) {
        const shift = this.benchAnchorMm;
        if (params.mode === 'refractor') {
            const xMin = Math.min(-165 + shift, -60);
            const xMax = Math.max(params.L + optState.visualExitPupilDist + 95, optState.focusTarget + 165) + shift;
            const halfY = Math.max(126, params.Do * 0.68 + 38);
            return { xMin, xMax, yMin: -halfY, yMax: halfY };
        }
        const xP = params.fo + 80;
        const xS = xP - params.d1;
        const xMouth = xS - Math.max(115, params.Ds * 1.4 + 60);
        const xMin = xMouth - 55 + shift;
        const xMax = Math.max(xP + 65 + shift, xP + 45);
        const yMin = -Math.max(138, params.Do * 0.64 + 54);
        const yMax = Math.max(params.d2 + optState.visualExitPupilDist + 72, params.Do * 0.5 + 240);
        return { xMin, xMax, yMin, yMax };
    }

    _updateViewTransform(params, optState) {
        if (this.dragState) return;
        const bounds = this._computeWorldBounds(params, optState);
        const isNarrow = this.width < 560;
        const compactBottom = this._isVerticalSplitBench();
        const isFocusMode = Boolean(this.canvas.closest('.sim-layout.sidebar-collapsed'));
        const padLeft = isNarrow ? 18 : 28;
        const padRight = isNarrow ? 18 : 28;
        const padTop = isFocusMode ? 74 : 26;
        const padBottom = compactBottom ? 38 : (isNarrow ? 80 : 82);

        const availW = Math.max(120, this.width - padLeft - padRight);
        const availH = Math.max(120, this.height - padTop - padBottom);
        const worldW = bounds.xMax - bounds.xMin;
        const worldH = bounds.yMax - bounds.yMin;

        // Mantém escala isotrópica no Newtoniano (espelho exato a 45°) e alongamento vertical suave no Refrator
        const yStretch = params.mode === 'refractor' ? 1.48 : 1.0;
        const scaleX = Math.min(availW / worldW, availH / (worldH * yStretch));
        const scaleY = scaleX * yStretch;

        const usedW = worldW * scaleX;
        const usedH = worldH * scaleY;
        const offsetX = padLeft + (availW - usedW) * 0.5;
        const offsetY = padTop + (availH - usedH) * 0.5;

        this.viewTransform = {
            scaleX,
            scaleY,
            originX: offsetX - bounds.xMin * scaleX,
            originY: offsetY + bounds.yMax * scaleY
        };
    }

    worldToCanvas(wx, wy) {
        const { scaleX, scaleY, originX, originY } = this.viewTransform;
        return {
            x: originX + (wx + this.benchAnchorMm) * scaleX,
            y: originY - wy * scaleY
        };
    }

    canvasToWorld(cx, cy) {
        const { scaleX, scaleY, originX, originY } = this.viewTransform;
        return {
            x: (cx - originX) / scaleX - this.benchAnchorMm,
            y: (originY - cy) / scaleY
        };
    }

    benchToCanvas(bx, by) {
        const { scaleX, scaleY, originX, originY } = this.viewTransform;
        return {
            x: originX + bx * scaleX,
            y: originY - by * scaleY
        };
    }

    canvasToBench(cx, cy) {
        const { scaleX, scaleY, originX, originY } = this.viewTransform;
        return {
            x: (cx - originX) / scaleX,
            y: (originY - cy) / scaleY
        };
    }

    _bindEvents() {
        const ro = new ResizeObserver(() => this.resize());
        if (this.canvas.parentElement) ro.observe(this.canvas.parentElement);
        this._resizeObserver = ro;

        this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
        window.addEventListener('pointermove', (e) => this._onPointerMove(e));
        window.addEventListener('pointerup', (e) => this._onPointerUp(e));
        window.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    }

    _getCanvasPoint(e) {
        const rect = this.canvas.getBoundingClientRect();
        return {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
    }

    _hitTest(cx, cy) {
        let best = null;
        let bestDist = Infinity;
        for (const t of this.hitTargets) {
            let d = Infinity;
            if (t.shape === 'rect') {
                const dx = Math.max(t.x - t.hw - cx, 0, cx - (t.x + t.hw));
                const dy = Math.max(t.y - t.hh - cy, 0, cy - (t.y + t.hh));
                d = Math.hypot(dx, dy);
            } else {
                d = Math.hypot(cx - t.x, cy - t.y) - (t.r || 26);
                d = Math.max(0, d);
            }
            if (d <= (t.pad ?? 12) && d < bestDist) {
                bestDist = d;
                best = t;
            }
        }
        return best;
    }

    _onPointerDown(e) {
        if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        window.getSelection?.()?.removeAllRanges?.();

        const pt = this._getCanvasPoint(e);
        const hit = this._hitTest(pt.x, pt.y);
        if (!hit) return;

        const params = this.getParams();
        const benchPt = this.canvasToBench(pt.x, pt.y);
        this.dragState = {
            pointerId: e.pointerId,
            kind: hit.kind,
            startCanvas: pt,
            startBench: benchPt,
            startParams: { ...params },
            startBenchAnchorMm: this.benchAnchorMm
        };

        try {
            this.canvas.setPointerCapture(e.pointerId);
        } catch {
            // Ignora em navegadores sem captura sintética
        }
        this.canvas.classList.add('is-dragging');
        this.render();
    }

    _onPointerMove(e) {
        const pt = this._getCanvasPoint(e);
        if (!this.dragState) {
            const hit = this._hitTest(pt.x, pt.y);
            const nextHover = hit ? hit.kind : null;
            if (nextHover !== this.hoverHandle) {
                this.hoverHandle = nextHover;
                this.canvas.classList.toggle('is-hover-draggable', Boolean(nextHover));
                this.onHoverChange?.(nextHover);
                this.render();
            }
            return;
        }

        if (e.pointerId !== this.dragState.pointerId) return;

        const { kind, startBench, startParams, startBenchAnchorMm } = this.dragState;
        const benchPt = this.canvasToBench(pt.x, pt.y);
        const dx = benchPt.x - startBench.x;
        const dy = benchPt.y - startBench.y;
        const focusTarget = startParams.fo + startParams.fe;
        const patch = {};

        if (startParams.mode === 'refractor') {
            if (kind === 'eyepiece') {
                let nextL = clampParam('L', startParams.L + dx);
                if (startParams.focusSnap && Math.abs(nextL - focusTarget) <= FOCUS_SNAP_THRESHOLD_MM) {
                    nextL = focusTarget;
                }
                patch.L = Math.round(nextL);
            } else if (kind === 'objective') {
                let nextL = clampParam('L', startParams.L - dx);
                if (startParams.focusSnap && Math.abs(nextL - focusTarget) <= FOCUS_SNAP_THRESHOLD_MM) {
                    nextL = focusTarget;
                }
                nextL = Math.round(nextL);
                const appliedShift = startParams.L - nextL;
                this.benchAnchorMm = startBenchAnchorMm + appliedShift;
                patch.L = nextL;
            }
        } else if (startParams.mode === 'reflector') {
            if (kind === 'eyepiece') {
                const minClear = startParams.Do * 0.5 + 24;
                let nextD2 = Math.max(minClear, clampParam('d2', startParams.d2 + dy));
                if (startParams.focusSnap && Math.abs(startParams.d1 + nextD2 - focusTarget) <= FOCUS_SNAP_THRESHOLD_MM) {
                    if (focusTarget - startParams.d1 >= minClear) {
                        nextD2 = focusTarget - startParams.d1;
                    }
                }
                patch.d2 = Math.round(nextD2);
            } else if (kind === 'secondary') {
                let nextD1 = clampParam('d1', startParams.d1 - dx);
                if (startParams.focusSnap && Math.abs(nextD1 + startParams.d2 - focusTarget) <= FOCUS_SNAP_THRESHOLD_MM) {
                    nextD1 = clampParam('d1', focusTarget - startParams.d2);
                }
                patch.d1 = Math.round(nextD1);
            } else if (kind === 'primary') {
                let nextD1 = clampParam('d1', startParams.d1 + dx);
                if (startParams.focusSnap && Math.abs(nextD1 + startParams.d2 - focusTarget) <= FOCUS_SNAP_THRESHOLD_MM) {
                    nextD1 = clampParam('d1', focusTarget - startParams.d2);
                }
                nextD1 = Math.round(nextD1);
                const appliedShift = nextD1 - startParams.d1;
                this.benchAnchorMm = startBenchAnchorMm + appliedShift;
                patch.d1 = nextD1;
            }
        }

        if (Object.keys(patch).length > 0) {
            this.onChange?.(patch);
        }
        this.render();
    }

    _onPointerUp(e) {
        if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
        this.dragState = null;
        this.canvas.classList.remove('is-dragging');
        this.render();
    }

    _drawGridAndRuler(params) {
        const { ctx, width, height, palette } = this;
        const { scaleX } = this.viewTransform;

        ctx.fillStyle = palette.bgCanvas;
        ctx.fillRect(0, 0, width, height);

        const rad = ctx.createRadialGradient(width * 0.48, height * 0.48, 20, width * 0.48, height * 0.48, Math.max(width, height) * 0.72);
        rad.addColorStop(0, hexToRgba(palette.bgInner, 0.55));
        rad.addColorStop(1, palette.bgCanvas);
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, width, height);

        const stepMm = 100;
        const stepPx = stepMm * scaleX;
        const isReflector = params.mode === 'reflector';
        const rulerOriginBenchX = isReflector ? (params.fo + 80) : 0;

        if (stepPx >= 18) {
            const topLeft = this.canvasToBench(0, 0);
            const botRight = this.canvasToBench(width, height);
            const kMin = Math.floor((topLeft.x - rulerOriginBenchX) / stepMm);
            const kMax = Math.ceil((botRight.x - rulerOriginBenchX) / stepMm);
            const y0 = Math.floor(botRight.y / stepMm) * stepMm;

            ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let k = kMin; k <= kMax; k++) {
                const bx = rulerOriginBenchX + k * stepMm;
                const p = this.benchToCanvas(bx, 0);
                ctx.moveTo(p.x, 0);
                ctx.lineTo(p.x, height);
            }
            for (let wy = y0; wy <= topLeft.y; wy += stepMm) {
                const p = this.benchToCanvas(0, wy);
                ctx.moveTo(0, p.y);
                ctx.lineTo(width, p.y);
            }
            ctx.stroke();
        }

        // Eixo óptico horizontal
        const axisY = this.benchToCanvas(0, 0).y;
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([8, 6, 2, 6]);
        ctx.beginPath();
        ctx.moveTo(16, axisY);
        ctx.lineTo(width - 16, axisY);
        ctx.stroke();
        ctx.restore();

        // Régua fixa da bancada (0 mm ancorado na posição de referência: Objetiva no Refrator, Primário no Refletor)
        if (params.showGuides) {
            const rulerY = this._isVerticalSplitBench() ? (height - 22) : (height - 74);
            const leftB = this.canvasToBench(40, rulerY).x;
            const rightB = this.canvasToBench(width - 40, rulerY).x;
            const tickStep = 50;
            const kMin = Math.ceil((leftB - rulerOriginBenchX) / tickStep);
            const kMax = Math.floor((rightB - rulerOriginBenchX) / tickStep);

            ctx.save();
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
            ctx.font = '500 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.beginPath();
            ctx.moveTo(40, rulerY);
            ctx.lineTo(width - 40, rulerY);
            ctx.stroke();

            for (let k = kMin; k <= kMax; k++) {
                const bx = rulerOriginBenchX + k * tickStep;
                const px = this.benchToCanvas(bx, 0).x;
                if (px < 44 || px > width - 44) continue;

                // No Refletor, distância cresce positivamente para a esquerda a partir do Primário (0 mm)
                const distMm = isReflector ? -k * tickStep : k * tickStep;
                const isZero = distMm === 0;
                const isMajor = distMm % 100 === 0;

                ctx.strokeStyle = isZero ? hexToRgba(palette.cyan, 0.85) : 'rgba(148, 163, 184, 0.28)';
                ctx.lineWidth = isZero ? 1.6 : 1;
                ctx.beginPath();
                ctx.moveTo(px, rulerY - (isZero ? 7 : (isMajor ? 5 : 3)));
                ctx.lineTo(px, rulerY + (isZero ? 6 : (isMajor ? 5 : 2)));
                ctx.stroke();

                if ((isMajor && stepPx >= 26) || isZero) {
                    ctx.fillStyle = isZero ? palette.cyan : 'rgba(148, 163, 184, 0.55)';
                    ctx.fillText(isZero ? '0 mm' : `${distMm}`, px, rulerY + 15);
                }
            }
            ctx.restore();
        }
    }

    _drawDimensionBar(x1Px, y1Px, x2Px, y2Px, label, color = 'rgba(148, 163, 184, 0.72)') {
        const { ctx } = this;
        const isHorizontal = Math.abs(y2Px - y1Px) < Math.abs(x2Px - x1Px);
        const len = Math.hypot(x2Px - x1Px, y2Px - y1Px);
        if (len < 28) return;

        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1;

        ctx.beginPath();
        ctx.moveTo(x1Px, y1Px);
        ctx.lineTo(x2Px, y2Px);
        if (isHorizontal) {
            ctx.moveTo(x1Px, y1Px - 4);
            ctx.lineTo(x1Px, y1Px + 4);
            ctx.moveTo(x2Px, y2Px - 4);
            ctx.lineTo(x2Px, y2Px + 4);
        } else {
            ctx.moveTo(x1Px - 4, y1Px);
            ctx.lineTo(x1Px + 4, y1Px);
            ctx.moveTo(x2Px - 4, y2Px);
            ctx.lineTo(x2Px + 4, y2Px);
        }
        ctx.stroke();

        const mx = (x1Px + x2Px) * 0.5;
        const my = (y1Px + y2Px) * 0.5;
        ctx.font = STAGE_TYPE.measureBoldFont;
        const tw = ctx.measureText(label).width + 10;

        ctx.fillStyle = 'rgba(7, 11, 22, 0.86)';
        ctx.beginPath();
        if (isHorizontal) {
            ctx.roundRect(mx - tw * 0.5, my - 8, tw, 16, 4);
        } else {
            ctx.roundRect(mx - tw - 6, my - 8, tw, 16, 4);
        }
        ctx.fill();

        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        if (isHorizontal) {
            ctx.fillText(label, mx, my + 3.5);
        } else {
            ctx.fillText(label, mx - tw * 0.5 - 6, my + 3.5);
        }
        ctx.restore();
    }

    _drawTubeWallStrip(x1, y1, x2, y2, thicknessPx, isTop) {
        const { ctx } = this;
        const p1 = this.worldToCanvas(x1, y1);
        const p2 = this.worldToCanvas(x2, y2);
        const offset = isTop ? -thicknessPx : 0;

        ctx.save();
        const topY = Math.min(p1.y, p2.y) + offset;
        const wallGrad = ctx.createLinearGradient(0, topY, 0, topY + thicknessPx);
        wallGrad.addColorStop(0, 'rgba(100, 116, 139, 0.72)');
        wallGrad.addColorStop(0.45, 'rgba(51, 65, 85, 0.92)');
        wallGrad.addColorStop(1, 'rgba(15, 23, 42, 0.96)');

        ctx.fillStyle = wallGrad;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p2.x, p2.y + (isTop ? -thicknessPx : thicknessPx));
        ctx.lineTo(p1.x, p1.y + (isTop ? -thicknessPx : thicknessPx));
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.48)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
    }

    _drawRefractorTelescopeBody(params, optState, rayData) {
        const { ctx } = this;
        const xObj = rayData.xObj;
        const xEye = rayData.xEye;
        const halfDo = params.Do * 0.5;
        const halfDe = optState.De * 0.5;

        const dewStart = xObj - 88;
        const dewEnd = xObj + 18;
        const dewInner = halfDo + 11;
        const mainInner = halfDo + 5;
        const focInner = halfDe + 6;
        const xBodyEnd = Math.max(xObj + 210, Math.min(xEye - 46, xObj + params.fo * 0.88));
        const focStart = Math.min(xBodyEnd - 24, xEye - 56);
        const focEnd = xEye + 20;

        // 1. Interior escuro do telescópio (câmara óptica)
        const dTL = this.worldToCanvas(dewStart, dewInner);
        const dBR = this.worldToCanvas(dewEnd, -dewInner);
        const mTL = this.worldToCanvas(xObj, mainInner);
        const mTR = this.worldToCanvas(xBodyEnd, mainInner * 0.82);
        const mBR = this.worldToCanvas(xBodyEnd, -mainInner * 0.82);
        const mBL = this.worldToCanvas(xObj, -mainInner);
        const fTL = this.worldToCanvas(focStart, focInner);
        const fTR = this.worldToCanvas(focEnd, focInner);
        const fBR = this.worldToCanvas(focEnd, -focInner);
        const fBL = this.worldToCanvas(focStart, -focInner);

        ctx.save();
        ctx.fillStyle = 'rgba(2, 6, 23, 0.68)';
        ctx.fillRect(dTL.x, dTL.y, dBR.x - dTL.x, dBR.y - dTL.y);

        ctx.beginPath();
        ctx.moveTo(mTL.x, mTL.y);
        ctx.lineTo(mTR.x, mTR.y);
        ctx.lineTo(mBR.x, mBR.y);
        ctx.lineTo(mBL.x, mBL.y);
        ctx.closePath();
        ctx.fill();

        ctx.fillRect(fTL.x, fTL.y, fTR.x - fTL.x, fBR.y - fTL.y);

        // Chicanas antirreflexo discretas nas paredes internas do tubo
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1.2;
        for (let frac = 0.25; frac <= 0.82; frac += 0.19) {
            const bx = xObj + (xBodyEnd - xObj) * frac;
            const by = mainInner * (1 - 0.18 * frac);
            const pTop = this.worldToCanvas(bx, by);
            const pBot = this.worldToCanvas(bx, -by);
            ctx.beginPath();
            ctx.moveTo(pTop.x, pTop.y);
            ctx.lineTo(pTop.x, pTop.y + 5);
            ctx.moveTo(pBot.x, pBot.y);
            ctx.lineTo(pBot.x, pBot.y - 5);
            ctx.stroke();
        }
        ctx.restore();

        // 2. Paredes metálicas em corte: para-sol, tubo principal e focalizador deslizante
        this._drawTubeWallStrip(dewStart, dewInner, dewEnd, dewInner, 6, true);
        this._drawTubeWallStrip(dewStart, -dewInner, dewEnd, -dewInner, 6, false);

        this._drawTubeWallStrip(xObj, mainInner, xBodyEnd, mainInner * 0.82, 7, true);
        this._drawTubeWallStrip(xObj, -mainInner, xBodyEnd, -mainInner * 0.82, 7, false);

        this._drawTubeWallStrip(focStart, focInner, focEnd, focInner, 5, true);
        this._drawTubeWallStrip(focStart, -focInner, focEnd, -focInner, 5, false);

        // Borda frontal do para-sol e colar do focalizador
        ctx.save();
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(dTL.x, dTL.y - 6);
        ctx.lineTo(dTL.x, dTL.y + 4);
        ctx.moveTo(dTL.x, dBR.y - 4);
        ctx.lineTo(dTL.x, dBR.y + 6);
        ctx.stroke();

        // Degrau traseiro do tubo principal (ombro do focalizador)
        ctx.fillStyle = 'rgba(51, 65, 85, 0.92)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.rect(mTR.x - 4, mTR.y - 7, 8, (fTL.y - mTR.y) + 7);
        ctx.rect(mBR.x - 4, fBR.y, 8, (mBR.y - fBR.y) + 7);
        ctx.fill();
        ctx.stroke();

        // Célula de fixação da objetiva no interior do tubo
        const cellTop = this.worldToCanvas(xObj, halfDo);
        const cellBot = this.worldToCanvas(xObj, -halfDo);
        ctx.fillStyle = 'rgba(71, 85, 105, 0.95)';
        ctx.fillRect(cellTop.x - 5, mTL.y, 10, Math.max(3, cellTop.y - mTL.y));
        ctx.fillRect(cellBot.x - 5, cellBot.y, 10, Math.max(3, mBL.y - cellBot.y));

        // Botão de foco serrilhado sob o focalizador
        const knobPt = this.worldToCanvas(xBodyEnd - 6, -(mainInner * 0.82));
        ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.beginPath();
        ctx.arc(knobPt.x, knobPt.y + 16, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(knobPt.x, knobPt.y + 16, 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
        ctx.fill();

        // Concha ocular (eyecup) na extremidade direita
        const cupTop = this.worldToCanvas(focEnd, halfDe + 3);
        const cupBot = this.worldToCanvas(focEnd, -(halfDe + 3));
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cupTop.x, cupTop.y);
        ctx.lineTo(cupTop.x + 10, cupTop.y - 4);
        ctx.moveTo(cupBot.x, cupBot.y);
        ctx.lineTo(cupBot.x + 10, cupBot.y + 4);
        ctx.stroke();

        // Anéis de montagem + trilho dovetail sob o tubo
        const ringXs = [xObj + (xBodyEnd - xObj) * 0.28, xObj + (xBodyEnd - xObj) * 0.65];
        const barLeft = this.worldToCanvas(ringXs[0] - 24, -mainInner);
        const barRight = this.worldToCanvas(ringXs[1] + 24, -mainInner);
        const barY = Math.max(barLeft.y, barRight.y) + 12;
        ctx.fillStyle = 'rgba(51, 65, 85, 0.8)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(barLeft.x, barY, barRight.x - barLeft.x, 7, 3);
        ctx.fill();
        ctx.stroke();

        ringXs.forEach((rx) => {
            const frac = (rx - xObj) / (xBodyEnd - xObj);
            const rTop = this.worldToCanvas(rx, mainInner * (1 - 0.18 * frac));
            const rBot = this.worldToCanvas(rx, -mainInner * (1 - 0.18 * frac));
            ctx.fillStyle = 'rgba(71, 85, 105, 0.85)';
            ctx.fillRect(rTop.x - 4, rTop.y - 10, 8, 5);
            ctx.fillRect(rBot.x - 4, rBot.y + 7, 8, barY - (rBot.y + 7));
        });
        ctx.restore();
    }

    _drawReflectorTelescopeBody(params, optState, rayData) {
        const { ctx } = this;
        const { xMouth, xP, xS, yEye, halfDo } = rayData;
        const tubeInner = halfDo + 13;
        const xRear = xP + 26;
        const focInner = optState.De * 0.5 + 6;
        const focBaseY = tubeInner + 14;
        const focTopY = Math.max(focBaseY + 12, yEye + 16);

        // 1. Interior escuro do tubo principal e do tubo focalizador
        const mTL = this.worldToCanvas(xMouth, tubeInner);
        const mBR = this.worldToCanvas(xRear, -tubeInner);
        const fTL = this.worldToCanvas(xS - focInner, focTopY);
        const fBR = this.worldToCanvas(xS + focInner, tubeInner);

        ctx.save();
        ctx.fillStyle = 'rgba(2, 6, 23, 0.68)';
        ctx.fillRect(mTL.x, mTL.y, mBR.x - mTL.x, mBR.y - mTL.y);
        ctx.fillRect(fTL.x, fTL.y, fBR.x - fTL.x, fBR.y - fTL.y);

        // Chicanas internas discretas
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
        ctx.lineWidth = 1.2;
        for (let frac = 0.22; frac <= 0.82; frac += 0.2) {
            const bx = xMouth + (xP - xMouth) * frac;
            if (Math.abs(bx - xS) < focInner + 12) continue;
            const pTop = this.worldToCanvas(bx, tubeInner);
            const pBot = this.worldToCanvas(bx, -tubeInner);
            ctx.beginPath();
            ctx.moveTo(pTop.x, pTop.y);
            ctx.lineTo(pTop.x, pTop.y + 4);
            ctx.moveTo(pBot.x, pBot.y);
            ctx.lineTo(pBot.x, pBot.y - 4);
            ctx.stroke();
        }
        ctx.restore();

        // 2. Paredes superiores interrompidas pela abertura do focalizador
        const gapL = xS - focInner;
        const gapR = xS + focInner;
        if (gapL > xMouth + 6) {
            this._drawTubeWallStrip(xMouth, tubeInner, gapL, tubeInner, 7, true);
        }
        if (xRear > gapR + 6) {
            this._drawTubeWallStrip(gapR, tubeInner, xRear, tubeInner, 7, true);
        }
        // Parede inferior contínua
        this._drawTubeWallStrip(xMouth, -tubeInner, xRear, -tubeInner, 7, false);

        // 3. Tampa traseira da célula do espelho primário + parafusos de colimação
        ctx.save();
        const rearTop = this.worldToCanvas(xRear, tubeInner);
        const rearBot = this.worldToCanvas(xRear, -tubeInner);
        ctx.fillStyle = 'rgba(51, 65, 85, 0.92)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.48)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.rect(rearTop.x, rearTop.y - 7, 9, (rearBot.y - rearTop.y) + 14);
        ctx.fill();
        ctx.stroke();

        // Parafusos de colimação atrás do primário
        for (const ky of [-halfDo * 0.55, halfDo * 0.55]) {
            const kp = this.worldToCanvas(xRear, ky);
            ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
            ctx.fillRect(kp.x + 9, kp.y - 3, 6, 6);
        }

        // Borda frontal reforçada do tubo
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(mTL.x, mTL.y - 7);
        ctx.lineTo(mTL.x, mTL.y + 4);
        ctx.moveTo(mTL.x, mBR.y - 4);
        ctx.lineTo(mTL.x, mBR.y + 7);
        ctx.stroke();

        // Paredes laterais do tubo focalizador vertical
        const fLTop = this.worldToCanvas(xS - focInner, focTopY);
        const fLBot = this.worldToCanvas(xS - focInner, tubeInner);
        const fRTop = this.worldToCanvas(xS + focInner, focTopY);
        const fRBot = this.worldToCanvas(xS + focInner, tubeInner);

        const wallGradL = ctx.createLinearGradient(fLTop.x - 5, 0, fLTop.x, 0);
        wallGradL.addColorStop(0, 'rgba(100, 116, 139, 0.72)');
        wallGradL.addColorStop(1, 'rgba(15, 23, 42, 0.96)');
        ctx.fillStyle = wallGradL;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.46)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(fLTop.x - 5, fLTop.y, 5, fLBot.y - fLTop.y);
        ctx.fill();
        ctx.stroke();

        const wallGradR = ctx.createLinearGradient(fRTop.x, 0, fRTop.x + 5, 0);
        wallGradR.addColorStop(0, 'rgba(15, 23, 42, 0.96)');
        wallGradR.addColorStop(1, 'rgba(100, 116, 139, 0.72)');
        ctx.fillStyle = wallGradR;
        ctx.beginPath();
        ctx.rect(fRTop.x, fRTop.y, 5, fRBot.y - fRTop.y);
        ctx.fill();
        ctx.stroke();

        // Colar base do focalizador + botão de foco
        const collarBot = this.worldToCanvas(xS, tubeInner);
        ctx.fillStyle = 'rgba(51, 65, 85, 0.92)';
        ctx.fillRect(fLBot.x - 10, collarBot.y - 24, (fRBot.x - fLBot.x) + 20, 17);
        ctx.strokeRect(fLBot.x - 10, collarBot.y - 24, (fRBot.x - fLBot.x) + 20, 17);

        ctx.beginPath();
        ctx.arc(fRBot.x + 17, collarBot.y - 16, 7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(30, 41, 59, 0.95)';
        ctx.fill();
        ctx.stroke();

        // Concha ocular (eyecup) apontando para cima
        const cupL = this.worldToCanvas(xS - optState.De * 0.5 - 3, focTopY);
        const cupR = this.worldToCanvas(xS + optState.De * 0.5 + 3, focTopY);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cupL.x, cupL.y);
        ctx.lineTo(cupL.x - 4, cupL.y - 9);
        ctx.moveTo(cupR.x, cupR.y);
        ctx.lineTo(cupR.x + 4, cupR.y - 9);
        ctx.stroke();

        // Trilho dovetail discreto na base do tubo
        const doveL = this.worldToCanvas(xMouth + (xP - xMouth) * 0.3, -tubeInner);
        const doveR = this.worldToCanvas(xMouth + (xP - xMouth) * 0.72, -tubeInner);
        ctx.fillStyle = 'rgba(51, 65, 85, 0.78)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(doveL.x, doveL.y + 14, doveR.x - doveL.x, 7, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillRect(doveL.x + 14, doveL.y + 7, 7, 7);
        ctx.fillRect(doveR.x - 21, doveR.y + 7, 7, 7);
        ctx.restore();
    }

    _drawLens(xWorld, diameterMm, label, sublabel, isActive, isInFocusHighlight, { isDoublet = false, wallClearanceMm = 11, wallThicknessPx = 6 } = {}) {
        const { ctx, palette } = this;
        const top = this.worldToCanvas(xWorld, diameterMm * 0.5);
        const bot = this.worldToCanvas(xWorld, -diameterMm * 0.5);
        const mid = this.worldToCanvas(xWorld, 0);
        const halfH = (bot.y - top.y) * 0.5;
        const curveBulge = Math.max(8, Math.min(20, halfH * 0.24));

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(mid.x, top.y);
        ctx.quadraticCurveTo(mid.x + curveBulge, mid.y, mid.x, bot.y);
        ctx.quadraticCurveTo(mid.x - curveBulge, mid.y, mid.x, top.y);
        ctx.closePath();

        const grad = ctx.createLinearGradient(mid.x - curveBulge, top.y, mid.x + curveBulge, bot.y);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.38)');
        grad.addColorStop(0.5, 'rgba(186, 230, 253, 0.16)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0.34)');
        ctx.fillStyle = grad;
        ctx.fill();

        if (isDoublet) {
            // Indicação discreta da interface cimentada Crown + Flint do doublet acromático
            ctx.save();
            ctx.clip();
            ctx.beginPath();
            ctx.moveTo(mid.x + curveBulge * 0.12, top.y);
            ctx.quadraticCurveTo(mid.x + curveBulge * 0.55, mid.y, mid.x + curveBulge * 0.12, bot.y);
            ctx.lineTo(mid.x + curveBulge * 1.1, bot.y);
            ctx.lineTo(mid.x + curveBulge * 1.1, top.y);
            ctx.closePath();
            ctx.fillStyle = 'rgba(129, 140, 248, 0.24)';
            ctx.fill();

            ctx.beginPath();
            ctx.moveTo(mid.x + curveBulge * 0.12, top.y);
            ctx.quadraticCurveTo(mid.x + curveBulge * 0.55, mid.y, mid.x + curveBulge * 0.12, bot.y);
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.restore();
        }

        ctx.strokeStyle = isActive
            ? palette.accent
            : (isInFocusHighlight ? palette.emerald : palette.cyan);
        ctx.lineWidth = isActive ? 2.6 : 1.9;
        ctx.stroke();

        // Alça de arraste e rótulos bem afastados das paredes externas do tubo
        const wallTopY = this.worldToCanvas(xWorld, diameterMm * 0.5 + wallClearanceMm).y - wallThicknessPx;
        const wallBotY = this.worldToCanvas(xWorld, -(diameterMm * 0.5 + wallClearanceMm)).y + wallThicknessPx;

        ctx.fillStyle = isActive ? palette.accent : 'rgba(248, 250, 252, 0.88)';
        ctx.beginPath();
        ctx.roundRect(mid.x - 10, wallTopY - 12, 20, 6, 3);
        ctx.fill();

        ctx.fillStyle = STAGE_TYPE.primaryColor;
        ctx.font = STAGE_TYPE.primaryFont;
        ctx.textAlign = 'center';
        ctx.fillText(label, mid.x, wallTopY - 21);
        if (sublabel) {
            ctx.fillStyle = STAGE_TYPE.measureColor;
            ctx.font = STAGE_TYPE.measureFont;
            ctx.fillText(sublabel, mid.x, wallBotY + 18);
        }
        ctx.restore();

        return {
            x: mid.x,
            y: mid.y,
            hw: Math.max(24, curveBulge + 14),
            hh: Math.max(30, Math.max(mid.y - (wallTopY - 14), wallBotY - mid.y) + 8)
        };
    }

    _drawHorizontalLens(xWorld, yWorld, diameterMm, label, sublabel, isActive, isInFocusHighlight) {
        const { ctx, palette } = this;
        const left = this.worldToCanvas(xWorld - diameterMm * 0.5, yWorld);
        const right = this.worldToCanvas(xWorld + diameterMm * 0.5, yWorld);
        const mid = this.worldToCanvas(xWorld, yWorld);
        const halfW = (right.x - left.x) * 0.5;
        const curveBulge = Math.max(7, Math.min(16, halfW * 0.25));
        const wallRightX = this.worldToCanvas(xWorld + diameterMm * 0.5 + 6, yWorld).x + 5;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(left.x, mid.y);
        ctx.quadraticCurveTo(mid.x, mid.y - curveBulge, right.x, mid.y);
        ctx.quadraticCurveTo(mid.x, mid.y + curveBulge, left.x, mid.y);
        ctx.closePath();

        const grad = ctx.createLinearGradient(left.x, mid.y - curveBulge, right.x, mid.y + curveBulge);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.38)');
        grad.addColorStop(0.5, 'rgba(186, 230, 253, 0.16)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0.34)');
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.strokeStyle = isActive
            ? palette.accent
            : (isInFocusHighlight ? palette.emerald : palette.cyan);
        ctx.lineWidth = isActive ? 2.6 : 1.9;
        ctx.stroke();

        // Alça externa e tag posicionadas à direita da parede do focalizador
        ctx.fillStyle = isActive ? palette.accent : 'rgba(248, 250, 252, 0.88)';
        ctx.beginPath();
        ctx.roundRect(wallRightX + 10, mid.y - 9, 6, 18, 3);
        ctx.fill();

        ctx.fillStyle = STAGE_TYPE.primaryColor;
        ctx.font = STAGE_TYPE.primaryFont;
        ctx.textAlign = 'left';
        ctx.fillText(label, wallRightX + 22, mid.y - 3);
        if (sublabel) {
            ctx.fillStyle = STAGE_TYPE.measureColor;
            ctx.font = STAGE_TYPE.measureFont;
            ctx.fillText(sublabel, wallRightX + 22, mid.y + 13);
        }
        ctx.restore();

        return {
            x: mid.x,
            y: mid.y,
            hw: Math.max(28, (wallRightX + 18) - mid.x),
            hh: Math.max(24, curveBulge + 14)
        };
    }

    _drawFocalMarker(xWorld, yWorld, label, color, options = {}) {
        const {
            align = 'center',
            labelDx = 0,
            labelDy = -12,
            concentric = false,
            leader = false
        } = options;
        const { ctx } = this;
        const pt = this.worldToCanvas(xWorld, yWorld);

        ctx.save();
        if (leader && Math.hypot(labelDx, labelDy) > 6) {
            const tickEndX = pt.x + (labelDx === 0 ? 0 : Math.sign(labelDx) * (Math.abs(labelDx) - 3));
            const tickEndY = pt.y + (labelDx === 0 ? Math.sign(labelDy) * (Math.abs(labelDy) - 8) : 0);
            ctx.strokeStyle = hexToRgba(color, 0.55);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y);
            ctx.lineTo(tickEndX, tickEndY);
            ctx.stroke();
        }

        if (concentric) {
            ctx.strokeStyle = hexToRgba(color, 0.6);
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 7.2, 0, Math.PI * 2);
            ctx.stroke();
        }

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(7, 11, 22, 0.92)';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.font = STAGE_TYPE.measureBoldFont;
        ctx.textAlign = align;
        ctx.fillText(label, pt.x + labelDx, pt.y + labelDy);
        ctx.restore();
    }

    _drawIntermediateImageCue(rayData, showGuides) {
        if (!showGuides) return;
        const { ctx, palette } = this;
        ctx.save();
        if (rayData.kind === 'refractor') {
            const pTop = this.worldToCanvas(rayData.xFo, rayData.halfDo * 0.42);
            const pBot = this.worldToCanvas(rayData.xFo, -rayData.halfDo * 0.42);
            ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(pTop.x, pTop.y);
            ctx.lineTo(pBot.x, pBot.y);
            ctx.stroke();
        } else if (rayData.primaryFocusInTube) {
            const fx = rayData.primaryFocusPos.x;
            const pTop = this.worldToCanvas(fx, rayData.halfDo * 0.42);
            const pBot = this.worldToCanvas(fx, -rayData.halfDo * 0.42);
            ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(pTop.x, pTop.y);
            ctx.lineTo(pBot.x, pBot.y);
            ctx.stroke();
        } else {
            const pL = this.worldToCanvas(rayData.xS - rayData.halfDe * 0.65, rayData.primaryFocusFoldedY);
            const pR = this.worldToCanvas(rayData.xS + rayData.halfDe * 0.65, rayData.primaryFocusFoldedY);
            ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(pL.x, pL.y);
            ctx.lineTo(pR.x, pR.y);
            ctx.stroke();
        }

        const drawSpot = (ptWorld, color) => {
            if (!ptWorld) return;
            const p = this.worldToCanvas(ptWorld.x, ptWorld.y);
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
            ctx.fill();
        };
        drawSpot(rayData.imgA, palette.accent);
        drawSpot(rayData.imgB, palette.cyan);
        ctx.restore();
    }

    _drawFoldedEyepieceFocusGuide(rayData, color) {
        const { ctx } = this;
        const pEye = this.worldToCanvas(rayData.xS, rayData.yEye);
        const pCorner = this.worldToCanvas(rayData.xS, 0);
        const pFocus = this.worldToCanvas(rayData.eyepieceFocusPos.x, rayData.eyepieceFocusPos.y);

        ctx.save();
        ctx.strokeStyle = hexToRgba(color, 0.56);
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(pEye.x, pEye.y);
        ctx.lineTo(pCorner.x, pCorner.y);
        ctx.lineTo(pFocus.x, pFocus.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Indicação sutil de ângulo reto no espelho secundário a 45°
        const cornerArm = 6;
        if (Math.abs(pFocus.x - pCorner.x) >= cornerArm * 1.6 && Math.abs(pCorner.y - pEye.y) >= cornerArm * 1.6) {
            ctx.strokeStyle = hexToRgba(color, 0.45);
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(pCorner.x, pCorner.y - cornerArm);
            ctx.lineTo(pCorner.x + cornerArm, pCorner.y - cornerArm);
            ctx.lineTo(pCorner.x + cornerArm, pCorner.y);
            ctx.stroke();
        }

        ctx.fillStyle = hexToRgba(color, 0.75);
        ctx.beginPath();
        ctx.arc(pCorner.x, pCorner.y, 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    _drawEyeIcon(cx, cy, direction = 'right', isInFocus = false, showLabel = false) {
        const { ctx, palette } = this;
        ctx.save();
        ctx.translate(cx, cy);
        if (direction === 'up') ctx.rotate(-Math.PI * 0.5);

        if (isInFocus) {
            const halo = ctx.createRadialGradient(-2, 0, 2, -2, 0, 18);
            halo.addColorStop(0, hexToRgba(palette.emerald, 0.38));
            halo.addColorStop(1, hexToRgba(palette.emerald, 0));
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(-2, 0, 18, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.strokeStyle = isInFocus ? palette.emerald : 'rgba(248, 250, 252, 0.78)';
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-12, 0);
        ctx.quadraticCurveTo(0, -9, 12, 0);
        ctx.quadraticCurveTo(0, 9, -12, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = palette.cyan;
        ctx.beginPath();
        ctx.arc(-2, 0, 3.6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#070b16';
        ctx.beginPath();
        ctx.arc(-2.5, 0, 1.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        if (showLabel) {
            ctx.save();
            ctx.fillStyle = isInFocus ? palette.emerald : STAGE_TYPE.metaColor;
            ctx.font = STAGE_TYPE.metaFont;
            if (direction === 'up') {
                ctx.textAlign = 'left';
                ctx.fillText('Pupila de saída', cx + 16, cy + 3);
            } else {
                const labelText = 'Pupila de saída';
                const halfW = ctx.measureText(labelText).width * 0.5;
                const labelX = Math.min(this.width - halfW - 10, Math.max(halfW + 10, cx + 6));
                ctx.textAlign = 'center';
                ctx.fillText(labelText, labelX, cy + 31);
            }
            ctx.restore();
        }
    }

    _drawSegment(seg, color, width, alpha, dashed = false) {
        if (!seg) return;
        const { ctx } = this;
        const p1 = this.worldToCanvas(seg.x1, seg.y1);
        const p2 = this.worldToCanvas(seg.x2, seg.y2);
        ctx.save();
        ctx.strokeStyle = hexToRgba(color, alpha);
        ctx.lineWidth = width;
        if (dashed) ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.restore();
    }

    _drawIncomingSegment(seg, color, width, alpha, xFadeEndWorld) {
        if (!seg) return;
        const { ctx } = this;
        const p1 = this.worldToCanvas(seg.x1, seg.y1);
        const p2 = this.worldToCanvas(seg.x2, seg.y2);
        const fadeEndPx = this.worldToCanvas(xFadeEndWorld, seg.y1).x;

        ctx.save();
        const span = p2.x - p1.x;
        if (span > 16) {
            const grad = ctx.createLinearGradient(p1.x, p1.y, p2.x, p2.y);
            const tMid = Math.max(0.05, Math.min(0.85, (fadeEndPx - p1.x) / span));
            grad.addColorStop(0, hexToRgba(color, alpha * 0.05));
            grad.addColorStop(tMid, hexToRgba(color, alpha));
            grad.addColorStop(1, hexToRgba(color, alpha));
            ctx.strokeStyle = grad;
        } else {
            ctx.strokeStyle = hexToRgba(color, alpha);
        }
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.restore();
    }

    _drawIncomingPolygonFill(pointsWorld, color, alpha, xFadeEndWorld) {
        if (!pointsWorld || pointsWorld.length < 3) return;
        const { ctx } = this;
        const minX = Math.min(...pointsWorld.map((p) => p.x));
        const maxX = Math.max(...pointsWorld.map((p) => p.x));
        const pLeft = this.worldToCanvas(minX, 0);
        const pRight = this.worldToCanvas(maxX, 0);
        const fadeEndPx = this.worldToCanvas(xFadeEndWorld, 0).x;

        ctx.save();
        const span = pRight.x - pLeft.x;
        if (span > 16) {
            const grad = ctx.createLinearGradient(pLeft.x, 0, pRight.x, 0);
            const tMid = Math.max(0.05, Math.min(0.85, (fadeEndPx - pLeft.x) / span));
            grad.addColorStop(0, hexToRgba(color, 0));
            grad.addColorStop(tMid, hexToRgba(color, alpha));
            grad.addColorStop(1, hexToRgba(color, alpha));
            ctx.fillStyle = grad;
        } else {
            ctx.fillStyle = hexToRgba(color, alpha);
        }
        ctx.beginPath();
        pointsWorld.forEach((wp, i) => {
            const p = this.worldToCanvas(wp.x, wp.y);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    _buildRayPolyline(ray, kind) {
        const pts = [{ x: ray.incoming.x1, y: ray.incoming.y1 }, { x: ray.incoming.x2, y: ray.incoming.y2 }];
        if (kind === 'refractor') {
            if (ray.internal) pts.push({ x: ray.internal.x2, y: ray.internal.y2 });
            if (ray.exit) pts.push({ x: ray.exit.x2, y: ray.exit.y2 });
        } else if (!ray.blockedBySecondary) {
            if (ray.toSecondary) pts.push({ x: ray.toSecondary.x2, y: ray.toSecondary.y2 });
            if (!ray.missedSecondary) {
                if (ray.toEyepiece) pts.push({ x: ray.toEyepiece.x2, y: ray.toEyepiece.y2 });
                if (ray.exit) pts.push({ x: ray.exit.x2, y: ray.exit.y2 });
            }
        }

        const cumLen = [0];
        for (let i = 1; i < pts.length; i++) {
            const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
            cumLen.push(cumLen[i - 1] + d);
        }
        return { pts, cumLen, totalLen: cumLen[cumLen.length - 1] };
    }

    _samplePolylineAt(pts, cumLen, s) {
        if (s <= 0) return pts[0];
        const total = cumLen[cumLen.length - 1];
        if (s >= total) return pts[pts.length - 1];
        for (let i = 1; i < cumLen.length; i++) {
            if (s <= cumLen[i]) {
                const segLen = cumLen[i] - cumLen[i - 1] || 1;
                const t = (s - cumLen[i - 1]) / segLen;
                return {
                    x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
                    y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t
                };
            }
        }
        return pts[pts.length - 1];
    }

    _drawBundlePulses(bundle, bundleIndex, kind, color, { subtle = false } = {}) {
        const { ctx } = this;
        const TAIL_LEN_MM = 18;
        const phaseOffset = bundleIndex * (PULSE_SPACING_MM * 0.5);
        const travel = (this.animTimeSec * FLOW_SPEED_MM_S + phaseOffset) % PULSE_SPACING_MM;
        const baseAlpha = subtle ? 0.32 : 0.50;

        ctx.save();
        for (const ray of bundle.rays) {
            if (ray.blockedBySecondary || ray.missedSecondary) continue;
            const poly = this._buildRayPolyline(ray, kind);
            if (poly.totalLen < 20) continue;

            const wavefrontShift = -ray.incoming.y1 * Math.sin(bundle.alpha);
            const rawStart = ((travel + wavefrontShift) % PULSE_SPACING_MM + PULSE_SPACING_MM) % PULSE_SPACING_MM;

            for (let sHead = rawStart; sHead < poly.totalLen + TAIL_LEN_MM; sHead += PULSE_SPACING_MM) {
                const headClamped = Math.min(poly.totalLen, sHead);
                const tailStart = Math.max(0, sHead - TAIL_LEN_MM);
                if (headClamped <= tailStart + 1) continue;

                // Suaviza entrada na borda esquerda e extinção no fim do percurso
                const fadeIn = Math.min(1, sHead / 60);
                const fadeOut = sHead > poly.totalLen - 20
                    ? Math.max(0, 1 - (sHead - (poly.totalLen - 20)) / 28)
                    : 1;
                const intensity = fadeIn * fadeOut;
                if (intensity <= 0.03) continue;

                // Traço sutil seguindo o caminho do raio
                const steps = 2;
                ctx.lineCap = 'round';
                ctx.lineWidth = 1.6;
                for (let k = 0; k < steps; k++) {
                    const sA = tailStart + ((headClamped - tailStart) * k) / steps;
                    const sB = tailStart + ((headClamped - tailStart) * (k + 1)) / steps;
                    const wA = this._samplePolylineAt(poly.pts, poly.cumLen, sA);
                    const wB = this._samplePolylineAt(poly.pts, poly.cumLen, sB);
                    const cA = this.worldToCanvas(wA.x, wA.y);
                    const cB = this.worldToCanvas(wB.x, wB.y);
                    const frac = (k + 1) / steps;
                    ctx.strokeStyle = hexToRgba(color, intensity * baseAlpha * 0.36 * frac);
                    ctx.beginPath();
                    ctx.moveTo(cA.x, cA.y);
                    ctx.lineTo(cB.x, cB.y);
                    ctx.stroke();
                }

                // Ponto discreto na mesma cor do feixe (sem halo branco forte)
                if (sHead <= poly.totalLen) {
                    const headW = this._samplePolylineAt(poly.pts, poly.cumLen, sHead);
                    const headC = this.worldToCanvas(headW.x, headW.y);

                    ctx.fillStyle = hexToRgba(color, intensity * baseAlpha * 0.14);
                    ctx.beginPath();
                    ctx.arc(headC.x, headC.y, 3.2, 0, Math.PI * 2);
                    ctx.fill();

                    ctx.fillStyle = hexToRgba(color, intensity * baseAlpha);
                    ctx.beginPath();
                    ctx.arc(headC.x, headC.y, 1.9, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        }
        ctx.restore();
    }

    _drawChevronOnSegment(seg, t, color, alpha = 0.85) {
        if (!seg) return;
        const { ctx } = this;
        const p1 = this.worldToCanvas(seg.x1, seg.y1);
        const p2 = this.worldToCanvas(seg.x2, seg.y2);
        const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (len < 22) return;

        const mx = p1.x + (p2.x - p1.x) * t;
        const my = p1.y + (p2.y - p1.y) * t;
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const size = 5;

        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.strokeStyle = hexToRgba(color, alpha);
        ctx.lineWidth = 1.35;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-size, -size * 0.72);
        ctx.lineTo(0, 0);
        ctx.lineTo(-size, size * 0.72);
        ctx.stroke();
        ctx.restore();
    }

    _drawStaticDirectionChevrons(bundle, kind, color) {
        const { palette } = this;
        for (const ray of bundle.rays) {
            if (kind === 'refractor') {
                if (!ray.isChief && Math.abs(ray.frac) < 0.8) continue;
                this._drawChevronOnSegment(ray.incoming, 0.52, color, 0.62);
                this._drawChevronOnSegment(ray.internal, 0.42, color, 0.60);
                if (ray.exit) this._drawChevronOnSegment(ray.exit, 0.65, color, 0.66);
            } else {
                const isMainOuter = Math.abs(Math.abs(ray.frac) - 0.88) < 0.05;
                if (!ray.isChief && !isMainOuter) continue;
                this._drawChevronOnSegment(ray.incoming, 0.35, color, 0.58);
                if (ray.blockedBySecondary) continue;
                this._drawChevronOnSegment(ray.incoming, 0.78, color, 0.58);
                if (ray.missedSecondary) {
                    this._drawChevronOnSegment(ray.toSecondary, 0.55, palette.rose, 0.60);
                    continue;
                }
                this._drawChevronOnSegment(ray.toSecondary, 0.52, color, 0.60);
                this._drawChevronOnSegment(ray.toEyepiece, 0.48, color, 0.62);
                if (ray.exit) this._drawChevronOnSegment(ray.exit, 0.65, color, 0.68);
            }
        }
    }

    _strokeWorldPolyline(worldPts, color, alpha, width = 1.2) {
        if (!worldPts || worldPts.length < 2) return;
        const { ctx } = this;
        ctx.save();
        ctx.strokeStyle = hexToRgba(color, alpha);
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        worldPts.forEach((wp, idx) => {
            const p = this.worldToCanvas(wp.x, wp.y);
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
        ctx.restore();
    }

    _drawClippedSamples(sampleCount, sampleFn, clipFn, color, alpha, width = 1.2) {
        let run = [];
        const flush = () => {
            if (run.length >= 2) this._strokeWorldPolyline(run, color, alpha, width);
            run = [];
        };
        for (let i = 0; i <= sampleCount; i++) {
            const pt = sampleFn(i / sampleCount);
            if (pt && clipFn(pt.x, pt.y)) {
                run.push(pt);
            } else {
                flush();
            }
        }
        flush();
    }

    _drawWaveArc(center, radius, phiStart, phiEnd, color, alpha, clipFn, samples = 20) {
        if (radius <= 2) return;
        this._drawClippedSamples(
            samples,
            (t) => {
                const phi = phiStart + (phiEnd - phiStart) * t;
                return {
                    x: center.x + radius * Math.cos(phi),
                    y: center.y + radius * Math.sin(phi)
                };
            },
            clipFn,
            color,
            alpha
        );
    }

    _drawRefractorWavefronts(bundle, bundleIndex, rayData, params, color) {
        const travel = (this.animTimeSec * FLOW_SPEED_MM_S + bundleIndex * (WAVE_SPACING_MM * 0.5)) % WAVE_SPACING_MM;
        const baseAlpha = bundleIndex === 0 ? 0.38 : 0.32;

        const rays = bundle.rays;
        const rTop = rays[0];
        const rBot = rays[rays.length - 1];
        const alpha = bundle.alpha;
        const ux = Math.cos(alpha);
        const uy = Math.sin(alpha);
        const nx = -uy;
        const ny = ux;

        const xStart = rTop.incoming.x1;
        const xObj = rayData.xObj;
        const xEye = rayData.xEye;
        const xExit = rayData.xExit;
        const halfWidth = rayData.halfDo * 0.88 * ux;

        // A. Frentes planas de entrada (x < xObj)
        const sObj = (xObj - xStart) / ux;
        for (let s = travel; s <= sObj + 12; s += WAVE_SPACING_MM) {
            const cx = xStart + s * ux;
            const cy = cx * Math.tan(alpha);
            const fadeIn = Math.min(1, s / 75);
            this._drawClippedSamples(
                14,
                (t) => {
                    const w = -halfWidth + 2 * halfWidth * t;
                    return { x: cx + w * nx, y: cy + w * ny };
                },
                (wx) => wx >= xStart && wx <= xObj,
                color,
                baseAlpha * fadeIn
            );
        }

        // B. Frentes esféricas internas (xObj <= x <= xEye) centradas no foco F₀
        const F = { x: params.fo, y: params.fo * alpha };
        const sFocus = sObj + Math.hypot(xObj - F.x, -F.y);
        const sEye = sObj + Math.hypot(xEye - xObj, 0);
        const deltaTop = Math.atan2(rTop.internal.y1 - F.y, F.x - xObj);
        const deltaBot = Math.atan2(rBot.internal.y1 - F.y, F.x - xObj);
        const clipInternal = (wx) => wx >= xObj && wx <= xEye;

        for (let s = travel; s <= sEye + 140; s += WAVE_SPACING_MM) {
            if (s < sObj - 12) continue;
            if (s < sFocus - 3) {
                const R = sFocus - s;
                this._drawWaveArc(F, R, Math.PI - deltaBot, Math.PI - deltaTop, color, baseAlpha, clipInternal);
            } else if (s > sFocus + 3 && s <= sEye + 60) {
                const R = s - sFocus;
                this._drawWaveArc(F, R, -deltaTop, -deltaBot, color, baseAlpha, clipInternal);
            }
        }

        // C. Frentes de saída (x >= xEye): planas em foco, esféricas se desfocado
        if (!rTop.exit || !rBot.exit) return;
        const ds = rTop.s2 - rBot.s2;
        const exitLen = xExit - xEye;
        const clipExit = (wx) => wx >= xEye && wx <= xExit;

        if (Math.abs(ds) < 1e-4) {
            const sExit = rTop.s2;
            const normE = Math.hypot(1, sExit) || 1;
            const ex = 1 / normE;
            const ey = sExit / normE;
            const enx = -ey;
            const eny = ex;
            const halfSpan = Math.abs(rTop.exit.y1 - rBot.exit.y1) * 0.5 * ex;
            const midY0 = (rTop.exit.y1 + rBot.exit.y1) * 0.5;
            const sStartExit = Math.ceil((sEye - travel) / WAVE_SPACING_MM) * WAVE_SPACING_MM + travel;
            const maxS = sEye + exitLen / ex;

            for (let s = sStartExit; s <= maxS; s += WAVE_SPACING_MM) {
                const dsExit = s - sEye;
                if (dsExit < 0) continue;
                const cx = xEye + dsExit * ex;
                const cy = midY0 + dsExit * ey;
                const fadeOut = Math.max(0, Math.min(1, (xExit - cx) / 55));
                this._drawClippedSamples(
                    10,
                    (t) => {
                        const w = -halfSpan + 2 * halfSpan * t;
                        return { x: cx + w * enx, y: cy + w * eny };
                    },
                    clipExit,
                    color,
                    baseAlpha * fadeOut
                );
            }
        } else {
            const tF = (rBot.exit.y1 - rTop.exit.y1) / ds;
            const Fexit = { x: xEye + tF, y: rTop.exit.y1 + rTop.s2 * tF };
            const sStartExit = Math.ceil((sEye - travel) / WAVE_SPACING_MM) * WAVE_SPACING_MM + travel;

            if (tF > 0) {
                const sFocusExit = sEye + Math.hypot(Fexit.x - xEye, Fexit.y - (rTop.exit.y1 + rBot.exit.y1) * 0.5);
                const dTop = Math.atan2(rTop.exit.y1 - Fexit.y, Fexit.x - xEye);
                const dBot = Math.atan2(rBot.exit.y1 - Fexit.y, Fexit.x - xEye);
                for (let s = sStartExit - 90; s <= sEye + exitLen + 140; s += WAVE_SPACING_MM) {
                    if (s < sFocusExit - 3) {
                        const R = sFocusExit - s;
                        this._drawWaveArc(Fexit, R, Math.PI - dBot, Math.PI - dTop, color, baseAlpha, clipExit);
                    } else if (s > sFocusExit + 3) {
                        const R = s - sFocusExit;
                        this._drawWaveArc(Fexit, R, -dTop, -dBot, color, baseAlpha, clipExit);
                    }
                }
            } else {
                const r0 = Math.hypot(xEye - Fexit.x, (rTop.exit.y1 + rBot.exit.y1) * 0.5 - Fexit.y);
                const dTop = Math.atan2(rTop.exit.y1 - Fexit.y, xEye - Fexit.x);
                const dBot = Math.atan2(rBot.exit.y1 - Fexit.y, xEye - Fexit.x);
                for (let s = sStartExit; s <= sEye + exitLen + 120; s += WAVE_SPACING_MM) {
                    const R = r0 + (s - sEye);
                    if (R <= 2) continue;
                    this._drawWaveArc(Fexit, R, dBot, dTop, color, baseAlpha, clipExit);
                }
            }
        }
    }

    _drawReflectorWavefronts(bundle, bundleIndex, rayData, params, color) {
        const travel = (this.animTimeSec * FLOW_SPEED_MM_S + bundleIndex * (WAVE_SPACING_MM * 0.5)) % WAVE_SPACING_MM;
        const baseAlpha = bundleIndex === 0 ? 0.36 : 0.30;

        const rays = bundle.rays;
        const rTop = rays[0];
        const rBot = rays[rays.length - 1];
        const alpha = bundle.alpha;
        const ux = Math.cos(alpha);
        const uy = Math.sin(alpha);
        const nx = -uy;
        const ny = ux;

        const { xRayStart, xP, xS, yEye, yExit, halfDo, halfDs } = rayData;
        const halfWidth = halfDo * 0.88 * ux;
        const sP = (xP - xRayStart) / ux;

        // A. Frentes planas de entrada (recortam a sombra central do secundário)
        for (let s = travel; s <= sP + 20; s += WAVE_SPACING_MM) {
            const cx = xRayStart + s * ux;
            const cy = (cx - xP) * Math.tan(alpha);
            const fadeIn = Math.min(1, s / 75);
            this._drawClippedSamples(
                22,
                (t) => {
                    const w = -halfWidth + 2 * halfWidth * t;
                    return { x: cx + w * nx, y: cy + w * ny };
                },
                (wx, wy) => {
                    const xMirror = xP - (wy * wy) / (4 * params.fo);
                    const inSecShadow = wx + wy >= xS && Math.abs(wy) <= halfDs;
                    return wx >= xRayStart && wx <= xMirror && !inSecShadow;
                },
                color,
                baseAlpha * fadeIn
            );
        }

        // B. Frentes esféricas refletidas do Primário até o Secundário a 45°
        const F_unfolded = { x: xP - params.fo, y: params.fo * alpha };
        const sFocus = sP + params.fo;
        const sSec = sP + params.d1;
        const clipTubeRefl = (wx, wy) => {
            const xMirror = xP - (wy * wy) / (4 * params.fo);
            return wx <= xMirror && wx + wy >= xS;
        };

        const activeReflRays = rays.filter((r) => !r.blockedBySecondary && r.toSecondary);
        const upperRays = activeReflRays.filter((r) => r.frac > 0);
        const lowerRays = activeReflRays.filter((r) => r.frac < 0);

        const drawReflSector = (list, s) => {
            if (list.length < 2) return;
            const ra = list[0];
            const rb = list[list.length - 1];
            if (s < sFocus - 3) {
                const R = sFocus - s;
                const phiA = Math.atan2(ra.toSecondary.y1 - F_unfolded.y, ra.toSecondary.x1 - F_unfolded.x);
                const phiB = Math.atan2(rb.toSecondary.y1 - F_unfolded.y, rb.toSecondary.x1 - F_unfolded.x);
                this._drawWaveArc(F_unfolded, R, phiA, phiB, color, baseAlpha, clipTubeRefl, 14);
            } else if (s > sFocus + 3 && s <= sSec + 60) {
                const R = s - sFocus;
                const dA = Math.atan2(ra.toSecondary.y1 - F_unfolded.y, ra.toSecondary.x1 - F_unfolded.x);
                const dB = Math.atan2(rb.toSecondary.y1 - F_unfolded.y, rb.toSecondary.x1 - F_unfolded.x);
                this._drawWaveArc(F_unfolded, R, Math.PI + dA, Math.PI + dB, color, baseAlpha, clipTubeRefl, 14);
            }
        };

        for (let s = travel; s <= sSec + 90; s += WAVE_SPACING_MM) {
            if (s < sP - 12) continue;
            drawReflSector(lowerRays, s);
            drawReflSector(upperRays, s);
        }

        // C. Frentes dobradas a 90° no focalizador (Secundário -> Ocular)
        const focRays = rays.filter((r) => !r.blockedBySecondary && !r.missedSecondary && r.toEyepiece);
        if (focRays.length < 2) return;
        const fL = focRays[0];
        const fR = focRays[focRays.length - 1];
        const F_folded = { x: xS - params.fo * alpha, y: params.fo - params.d1 };
        const sEye = sP + params.d1 + params.d2;
        const clipFoc = (wx, wy) => wx + wy >= xS && wy <= yEye;

        const thetaDownA = -Math.PI * 0.5 + Math.atan2(fL.toEyepiece.x1 - F_folded.x, Math.max(5, F_folded.y - fL.toEyepiece.y1));
        const thetaDownB = -Math.PI * 0.5 + Math.atan2(fR.toEyepiece.x1 - F_folded.x, Math.max(5, F_folded.y - fR.toEyepiece.y1));
        const thetaUpA = Math.PI * 0.5 - Math.atan2(fL.toEyepiece.x2 - F_folded.x, Math.max(5, fL.toEyepiece.y2 - F_folded.y));
        const thetaUpB = Math.PI * 0.5 - Math.atan2(fR.toEyepiece.x2 - F_folded.x, Math.max(5, fR.toEyepiece.y2 - F_folded.y));

        for (let s = travel; s <= sEye + 90; s += WAVE_SPACING_MM) {
            if (s < sSec - 60) continue;
            if (s < sFocus - 3) {
                const R = sFocus - s;
                this._drawWaveArc(F_folded, R, thetaDownA, thetaDownB, color, baseAlpha, clipFoc, 16);
            } else if (s > sFocus + 3 && s <= sEye + 60) {
                const R = s - sFocus;
                this._drawWaveArc(F_folded, R, thetaUpA, thetaUpB, color, baseAlpha, clipFoc, 16);
            }
        }

        // D. Frentes de saída acima da ocular (y >= yEye)
        const exitRays = focRays.filter((r) => r.exit).sort((a, b) => a.exit.x1 - b.exit.x1);
        if (exitRays.length < 2) return;
        const eL = exitRays[0];
        const eR = exitRays[exitRays.length - 1];
        const dsOut = eL.sOut - eR.sOut;
        const exitLen = yExit - yEye;
        const clipExit = (_wx, wy) => wy >= yEye && wy <= yExit;
        const sStartExit = Math.ceil((sEye - travel) / WAVE_SPACING_MM) * WAVE_SPACING_MM + travel;

        if (Math.abs(dsOut) < 1e-4) {
            const sOut = eL.sOut;
            const normE = Math.hypot(sOut, 1) || 1;
            const ex = sOut / normE;
            const ey = 1 / normE;
            const enx = -ey;
            const eny = ex;
            const halfSpan = Math.abs(eR.exit.x1 - eL.exit.x1) * 0.5 * ey;
            const midX0 = (eL.exit.x1 + eR.exit.x1) * 0.5;
            const maxS = sEye + exitLen / ey;

            for (let s = sStartExit; s <= maxS; s += WAVE_SPACING_MM) {
                const dsExit = s - sEye;
                if (dsExit < 0) continue;
                const cx = midX0 + dsExit * ex;
                const cy = yEye + dsExit * ey;
                const fadeOut = Math.max(0, Math.min(1, (yExit - cy) / 48));
                this._drawClippedSamples(
                    10,
                    (t) => {
                        const w = -halfSpan + 2 * halfSpan * t;
                        return { x: cx + w * enx, y: cy + w * eny };
                    },
                    clipExit,
                    color,
                    baseAlpha * fadeOut
                );
            }
        } else {
            const dyF = (eR.exit.x1 - eL.exit.x1) / dsOut;
            const Fexit = { x: eL.exit.x1 + eL.sOut * dyF, y: yEye + dyF };
            if (dyF > 0) {
                const sFocusExit = sEye + Math.hypot(Fexit.x - (eL.exit.x1 + eR.exit.x1) * 0.5, dyF);
                const phiDownL = -Math.PI * 0.5 + Math.atan2(eL.exit.x1 - Fexit.x, dyF);
                const phiDownR = -Math.PI * 0.5 + Math.atan2(eR.exit.x1 - Fexit.x, dyF);
                for (let s = sStartExit - 90; s <= sEye + exitLen + 120; s += WAVE_SPACING_MM) {
                    if (s < sFocusExit - 3) {
                        const R = sFocusExit - s;
                        this._drawWaveArc(Fexit, R, phiDownL, phiDownR, color, baseAlpha, clipExit, 14);
                    } else if (s > sFocusExit + 3) {
                        const R = s - sFocusExit;
                        this._drawWaveArc(Fexit, R, Math.PI + phiDownL, Math.PI + phiDownR, color, baseAlpha, clipExit, 14);
                    }
                }
            } else {
                const r0 = Math.hypot((eL.exit.x1 + eR.exit.x1) * 0.5 - Fexit.x, -dyF);
                const phiUpL = Math.PI * 0.5 - Math.atan2(eL.exit.x1 - Fexit.x, -dyF);
                const phiUpR = Math.PI * 0.5 - Math.atan2(eR.exit.x1 - Fexit.x, -dyF);
                for (let s = sStartExit; s <= sEye + exitLen + 120; s += WAVE_SPACING_MM) {
                    const R = r0 + (s - sEye);
                    if (R <= 2) continue;
                    this._drawWaveArc(Fexit, R, phiUpL, phiUpR, color, baseAlpha, clipExit, 14);
                }
            }
        }
    }

    _drawPolygonFill(pointsWorld, color, alpha) {
        if (!pointsWorld || pointsWorld.length < 3) return;
        const { ctx } = this;
        ctx.save();
        ctx.fillStyle = hexToRgba(color, alpha);
        ctx.beginPath();
        pointsWorld.forEach((wp, i) => {
            const p = this.worldToCanvas(wp.x, wp.y);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.restore();
    }

    _renderRefractor(params, optState, rayData) {
        const { ctx, palette } = this;

        // 1. Corpo do telescópio em corte (lentes alojadas no interior)
        this._drawRefractorTelescopeBody(params, optState, rayData);

        // 2. Raios e cones luminosos (chegando suavemente da borda esquerda do palco)
        const xFadeEndRef = rayData.xObj - 88;
        rayData.bundles.forEach((bundle, bundleIndex) => {
            const color = bundle.tone === 'accent' ? palette.accent : palette.cyan;
            const rays = bundle.rays;
            const rTop = rays[0];
            const rBot = rays[rays.length - 1];

            if (params.beamFill) {
                this._drawIncomingPolygonFill(
                    [
                        { x: rTop.incoming.x1, y: rTop.incoming.y1 },
                        { x: rTop.incoming.x2, y: rTop.incoming.y2 },
                        { x: rBot.incoming.x2, y: rBot.incoming.y2 },
                        { x: rBot.incoming.x1, y: rBot.incoming.y1 }
                    ],
                    color,
                    0.036,
                    xFadeEndRef
                );
                this._drawPolygonFill(
                    [
                        { x: rTop.internal.x1, y: rTop.internal.y1 },
                        { x: rTop.internal.x2, y: rTop.internal.y2 },
                        { x: rBot.internal.x2, y: rBot.internal.y2 },
                        { x: rBot.internal.x1, y: rBot.internal.y1 }
                    ],
                    color,
                    0.050
                );
                if (rTop.exit && rBot.exit) {
                    this._drawPolygonFill(
                        [
                            { x: rTop.exit.x1, y: rTop.exit.y1 },
                            { x: rTop.exit.x2, y: rTop.exit.y2 },
                            { x: rBot.exit.x2, y: rBot.exit.y2 },
                            { x: rBot.exit.x1, y: rBot.exit.y1 }
                        ],
                        color,
                        0.045
                    );
                }
            }

            for (const r of rays) {
                const lw = r.isChief ? 1.65 : 1.15;
                const alpha = r.isChief ? 0.78 : 0.56;
                this._drawIncomingSegment(r.incoming, color, lw, alpha, xFadeEndRef);
                this._drawSegment(r.internal, color, lw, alpha);
                if (r.exit) {
                    this._drawSegment(r.exit, color, lw, alpha);
                } else if (r.clipPoint) {
                    const cp = this.worldToCanvas(r.clipPoint.x, r.clipPoint.y);
                    ctx.save();
                    ctx.fillStyle = hexToRgba(palette.rose, 0.75);
                    ctx.beginPath();
                    ctx.arc(cp.x, cp.y, 2.5, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                }
                if (params.showVirtualRays && r.virtualBack) {
                    this._drawSegment(r.virtualBack, color, 1.15, 0.28, true);
                }
            }

            if (params.showWavefronts) {
                this._drawRefractorWavefronts(bundle, bundleIndex, rayData, params, color);
            }

            if (params.animateLight) {
                this._drawBundlePulses(bundle, bundleIndex, 'refractor', color, { subtle: params.showWavefronts });
            } else {
                this._drawStaticDirectionChevrons(bundle, 'refractor', color);
            }
        });

        // 3. Lentes no interior do corpo
        const objActive = this.dragState?.kind === 'objective' || this.hoverHandle === 'objective';
        const eyeActive = this.dragState?.kind === 'eyepiece' || this.hoverHandle === 'eyepiece';

        const objBox = this._drawLens(
            rayData.xObj,
            params.Do,
            'Objetiva',
            `f₀=${params.fo} · D₀=${params.Do}`,
            objActive,
            false,
            { wallClearanceMm: 11, wallThicknessPx: 6 }
        );
        this.hitTargets.push({ kind: 'objective', shape: 'rect', ...objBox, pad: 8 });

        const eyeBox = this._drawLens(
            rayData.xEye,
            optState.De,
            'Ocular',
            `fₑ=${params.fe} mm`,
            eyeActive,
            optState.isInFocus,
            { wallClearanceMm: 6, wallThicknessPx: 5 }
        );
        this.hitTargets.push({ kind: 'eyepiece', shape: 'rect', ...eyeBox, pad: 8 });

        // 4. Plano focal intermediário, marcadores focais sobre o eixo óptico e cota L
        if (params.showGuides) {
            this._drawIntermediateImageCue(rayData, true);
            if (optState.isInFocus) {
                this._drawFocalMarker(rayData.xFo, 0, 'F₀ = Fₑ', palette.emerald, {
                    labelDy: -13,
                    concentric: true
                });
            } else {
                this._drawFocalMarker(rayData.xFo, 0, 'F₀', palette.emerald, {
                    labelDy: -13
                });
                this._drawFocalMarker(rayData.xFe, 0, 'Fₑ', palette.orange, {
                    labelDy: 20
                });
            }

            const dimY = this._isVerticalSplitBench() ? (this.height - 44) : (this.height - 96);
            const pObj = this.worldToCanvas(rayData.xObj, 0);
            const pEye = this.worldToCanvas(rayData.xEye, 0);
            this._drawDimensionBar(pObj.x, dimY, pEye.x, dimY, `L = ${Math.round(params.L)} mm`, hexToRgba(palette.cyan, 0.78));
        }

        // 5. Olho observador posicionado na pupila de saída
        const eyeIconPt = this.worldToCanvas(rayData.xEye + optState.visualExitPupilDist, 0);
        this._drawEyeIcon(eyeIconPt.x, eyeIconPt.y, 'right', optState.isInFocus, params.showGuides);
    }

    _drawChromaticWavefronts(rayData, params) {
        const travel = (this.animTimeSec * FLOW_SPEED_MM_S) % WAVE_SPACING_MM;
        const { xStart, xObj, xEye, halfDo } = rayData;
        const halfWidth = halfDo * 0.88;
        const sObj = xObj - xStart;

        // A. Frentes planas brancas chegando antes da objetiva
        for (let s = travel; s <= sObj + 8; s += WAVE_SPACING_MM) {
            const wx = xStart + s;
            if (wx < xStart || wx > xObj) continue;
            const fadeIn = Math.min(1, s / 75);
            this._strokeWorldPolyline(
                [{ x: wx, y: -halfWidth }, { x: wx, y: halfWidth }],
                '#f8fafc',
                0.34 * fadeIn,
                1.25
            );
        }

        // B. Frentes esféricas coloridas (B, G, R) convergindo para seus respectivos focos
        const clipInternal = (wx) => wx >= xObj && wx <= xEye;
        const sEye = sObj + (xEye - xObj);
        for (const ch of rayData.channels) {
            const F = { x: ch.xFocus, y: 0 };
            const sFocus = sObj + ch.xFocus;
            const halfAngle = Math.atan2(halfWidth, Math.max(20, ch.xFocus - xObj));

            for (let s = travel; s <= sEye + 100; s += WAVE_SPACING_MM) {
                if (s < sObj - 12) continue;
                if (s < sFocus - 3) {
                    const R = sFocus - s;
                    this._drawWaveArc(F, R, Math.PI - halfAngle, Math.PI + halfAngle, ch.colorHex, 0.30, clipInternal, 16);
                } else if (s > sFocus + 3 && s <= sEye + 60) {
                    const R = s - sFocus;
                    this._drawWaveArc(F, R, -halfAngle, halfAngle, ch.colorHex, 0.28, clipInternal, 16);
                }
            }
        }
    }

    _drawChromaticPulses(rayData, { subtle = false } = {}) {
        const { ctx } = this;
        const TAIL_LEN_MM = 18;
        const travel = (this.animTimeSec * FLOW_SPEED_MM_S) % PULSE_SPACING_MM;
        const baseAlpha = subtle ? 0.34 : 0.56;

        const drawPulseOnPolyline = (pts, cumLen, color, sHead, sMinDraw = 0) => {
            const totalLen = cumLen[cumLen.length - 1];
            const headClamped = Math.min(totalLen, sHead);
            const tailStart = Math.max(sMinDraw, sHead - TAIL_LEN_MM);
            if (headClamped <= tailStart + 1) return;

            const fadeIn = Math.min(1, sHead / 60);
            const fadeOut = sHead > totalLen - 20
                ? Math.max(0, 1 - (sHead - (totalLen - 20)) / 28)
                : 1;
            const intensity = fadeIn * fadeOut;
            if (intensity <= 0.03) return;

            ctx.lineCap = 'round';
            ctx.lineWidth = 1.65;
            for (let k = 0; k < 2; k++) {
                const sA = tailStart + ((headClamped - tailStart) * k) / 2;
                const sB = tailStart + ((headClamped - tailStart) * (k + 1)) / 2;
                const wA = this._samplePolylineAt(pts, cumLen, sA);
                const wB = this._samplePolylineAt(pts, cumLen, sB);
                const cA = this.worldToCanvas(wA.x, wA.y);
                const cB = this.worldToCanvas(wB.x, wB.y);
                ctx.strokeStyle = hexToRgba(color, intensity * baseAlpha * 0.42 * ((k + 1) / 2));
                ctx.beginPath();
                ctx.moveTo(cA.x, cA.y);
                ctx.lineTo(cB.x, cB.y);
                ctx.stroke();
            }

            if (sHead <= totalLen && sHead >= sMinDraw) {
                const headW = this._samplePolylineAt(pts, cumLen, sHead);
                const headC = this.worldToCanvas(headW.x, headW.y);
                ctx.fillStyle = hexToRgba(color, intensity * baseAlpha * 0.18);
                ctx.beginPath();
                ctx.arc(headC.x, headC.y, 3.4, 0, Math.PI * 2);
                ctx.fill();

                ctx.fillStyle = hexToRgba(color, intensity * baseAlpha);
                ctx.beginPath();
                ctx.arc(headC.x, headC.y, 2.0, 0, Math.PI * 2);
                ctx.fill();
            }
        };

        ctx.save();
        // 1. Pulsos brancos no feixe incidente (xStart -> xObj)
        for (const inc of rayData.incomingRays) {
            const pts = [
                { x: inc.incoming.x1, y: inc.incoming.y1 },
                { x: inc.incoming.x2, y: inc.incoming.y2 }
            ];
            const segLen = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            const cumLen = [0, segLen];
            for (let sHead = travel; sHead < segLen + TAIL_LEN_MM; sHead += PULSE_SPACING_MM) {
                drawPulseOnPolyline(pts, cumLen, '#f8fafc', sHead, 0);
            }
        }

        // 2. Pulsos decompostos em B, G, R a partir da objetiva (em fase com a entrada branca)
        const incLen = rayData.xObj - rayData.xStart;
        for (const ch of rayData.channels) {
            for (const r of ch.rays) {
                if (r.isChief) continue;
                const poly = this._buildRayPolyline(r, 'refractor');
                for (let sHead = travel; sHead < poly.totalLen + TAIL_LEN_MM; sHead += PULSE_SPACING_MM) {
                    if (sHead < incLen) continue;
                    drawPulseOnPolyline(poly.pts, poly.cumLen, ch.colorHex, sHead, incLen);
                }
            }
        }

        // 3. Pulso branco no raio central não desviado após a objetiva
        const chiefRay = rayData.channels[1]?.rays?.find((r) => r.isChief);
        if (chiefRay) {
            const poly = this._buildRayPolyline(chiefRay, 'refractor');
            for (let sHead = travel; sHead < poly.totalLen + TAIL_LEN_MM; sHead += PULSE_SPACING_MM) {
                if (sHead < incLen) continue;
                drawPulseOnPolyline(poly.pts, poly.cumLen, '#f8fafc', sHead, incLen);
            }
        }
        ctx.restore();
    }

    _renderRefractorChromatic(params, optState, rayData) {
        const { ctx, palette } = this;

        // 1. Corpo do telescópio refrator em corte
        this._drawRefractorTelescopeBody(params, optState, rayData);

        const xFadeEndRef = rayData.xObj - 88;
        const incTop = rayData.incomingRays[0].incoming;
        const incBot = rayData.incomingRays[rayData.incomingRays.length - 1].incoming;

        // 2. Feixe branco paralelo incidente (x < 0)
        if (params.beamFill) {
            this._drawIncomingPolygonFill(
                [
                    { x: incTop.x1, y: incTop.y1 },
                    { x: incTop.x2, y: incTop.y2 },
                    { x: incBot.x2, y: incBot.y2 },
                    { x: incBot.x1, y: incBot.y1 }
                ],
                '#f8fafc',
                0.048,
                xFadeEndRef
            );
        }
        for (const inc of rayData.incomingRays) {
            this._drawIncomingSegment(inc.incoming, '#f8fafc', inc.isChief ? 1.65 : 1.25, inc.isChief ? 0.76 : 0.60, xFadeEndRef);
            if (!params.animateLight) {
                this._drawChevronOnSegment(inc.incoming, 0.54, '#f8fafc', 0.62);
            }
        }

        // 3. Decomposição espectral na objetiva: feixes Vermelho (656 nm), Azul (486 nm) e Verde (550 nm)
        const drawOrder = [rayData.channels[2], rayData.channels[0], rayData.channels[1]]; // R, B, G
        for (const ch of drawOrder) {
            const color = ch.colorHex;
            const rTop = ch.rays[0];
            const rBot = ch.rays[ch.rays.length - 1];

            if (params.beamFill) {
                this._drawPolygonFill(
                    [
                        { x: rTop.internal.x1, y: rTop.internal.y1 },
                        { x: rTop.internal.x2, y: rTop.internal.y2 },
                        { x: rBot.internal.x2, y: rBot.internal.y2 },
                        { x: rBot.internal.x1, y: rBot.internal.y1 }
                    ],
                    color,
                    0.036
                );
                if (rTop.exit && rBot.exit) {
                    this._drawPolygonFill(
                        [
                            { x: rTop.exit.x1, y: rTop.exit.y1 },
                            { x: rTop.exit.x2, y: rTop.exit.y2 },
                            { x: rBot.exit.x2, y: rBot.exit.y2 },
                            { x: rBot.exit.x1, y: rBot.exit.y1 }
                        ],
                        color,
                        0.032
                    );
                }
            }

            for (const r of ch.rays) {
                if (r.isChief) continue;
                const isFocusedCh = optState.activeChromaticFocusChannel === ch.id;
                const lw = isFocusedCh ? 1.6 : 1.2;
                const alpha = isFocusedCh ? 0.80 : 0.58;
                this._drawSegment(r.internal, color, lw, alpha);
                if (r.exit) {
                    this._drawSegment(r.exit, color, lw, alpha);
                } else if (r.clipPoint) {
                    const cp = this.worldToCanvas(r.clipPoint.x, r.clipPoint.y);
                    ctx.save();
                    ctx.fillStyle = hexToRgba(palette.rose, 0.75);
                    ctx.beginPath();
                    ctx.arc(cp.x, cp.y, 2.4, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                }
                if (params.showVirtualRays && r.virtualBack) {
                    this._drawSegment(r.virtualBack, color, 1.1, 0.26, true);
                }
                if (!params.animateLight) {
                    this._drawChevronOnSegment(r.internal, 0.42, color, 0.60);
                    if (r.exit) this._drawChevronOnSegment(r.exit, 0.65, color, 0.64);
                }
            }
        }

        // Raio central (sobre o eixo óptico — não sofre dispersão angular na lente delgada)
        const chiefG = rayData.channels[1]?.rays?.find((r) => r.isChief);
        if (chiefG) {
            this._drawSegment(chiefG.internal, '#f8fafc', 1.4, 0.56);
            if (chiefG.exit) this._drawSegment(chiefG.exit, '#f8fafc', 1.4, 0.56);
        }

        if (params.showWavefronts) {
            this._drawChromaticWavefronts(rayData, params);
        }
        if (params.animateLight) {
            this._drawChromaticPulses(rayData, { subtle: params.showWavefronts });
        }

        // 4. Lentes no interior do corpo (com detalhe de doublet cimentado no modo acromático)
        const objActive = this.dragState?.kind === 'objective' || this.hoverHandle === 'objective';
        const eyeActive = this.dragState?.kind === 'eyepiece' || this.hoverHandle === 'eyepiece';

        const objLabel = params.chromaticMode === 'achromat' ? 'Doublet' : 'Objetiva';
        const objSub = params.chromaticMode === 'achromat'
            ? `Crown+Flint · f₀=${params.fo}`
            : `Crown V_d≈58 · f₀=${params.fo}`;

        const objBox = this._drawLens(
            rayData.xObj,
            params.Do,
            objLabel,
            objSub,
            objActive,
            false,
            { isDoublet: params.chromaticMode === 'achromat', wallClearanceMm: 11, wallThicknessPx: 6 }
        );
        this.hitTargets.push({ kind: 'objective', shape: 'rect', ...objBox, pad: 8 });

        const eyeBox = this._drawLens(
            rayData.xEye,
            optState.De,
            'Ocular',
            `fₑ=${params.fe} mm`,
            eyeActive,
            optState.isInFocus,
            { wallClearanceMm: 6, wallThicknessPx: 5 }
        );
        this.hitTargets.push({ kind: 'eyepiece', shape: 'rect', ...eyeBox, pad: 8 });

        // 5. Marcadores focais cromáticos sobre o eixo (F_B < F_G < F_R) e cota L
        if (params.showGuides) {
            const pFb = this.worldToCanvas(rayData.xFb, 0);
            const pFr = this.worldToCanvas(rayData.xFr, 0);
            const pEyePt = this.worldToCanvas(rayData.xEye, 0);
            const dxBR = Math.abs(pFr.x - pFb.x);
            const dxREye = pEyePt.x - pFr.x;
            const tight = dxBR < 36;
            const nearEye = dxREye < 24;

            // Segmento axial ligando F_B a F_R para destacar o intervalo de aberração longitudinal
            ctx.save();
            ctx.strokeStyle = 'rgba(248, 250, 252, 0.38)';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(pFb.x, pFb.y);
            ctx.lineTo(pFr.x, pFr.y);
            ctx.stroke();
            ctx.restore();

            this._drawFocalMarker(rayData.xFb, 0, 'F_B', '#38bdf8', {
                align: tight ? 'right' : 'center',
                labelDx: tight ? -7 : -3,
                labelDy: -14,
                concentric: optState.activeChromaticFocusChannel === 'B',
                leader: tight
            });
            this._drawFocalMarker(rayData.xFg, 0, 'F_G', '#4ade80', {
                align: 'center',
                labelDx: 0,
                labelDy: 20,
                concentric: optState.activeChromaticFocusChannel === 'G'
            });
            this._drawFocalMarker(rayData.xFr, 0, 'F_R', '#f43f5e', {
                align: nearEye ? 'right' : (tight ? 'left' : 'center'),
                labelDx: nearEye ? -5 : (tight ? 7 : 3),
                labelDy: nearEye ? -26 : -14,
                concentric: optState.activeChromaticFocusChannel === 'R',
                leader: tight || nearEye
            });

            if (optState.activeChromaticFocusChannel === null && Math.abs(rayData.xFe - rayData.xFg) > 10) {
                this._drawFocalMarker(rayData.xFe, 0, 'Fₑ', palette.orange, {
                    align: 'center',
                    labelDy: 35,
                    leader: true
                });
            }

            const dimY = this._isVerticalSplitBench() ? (this.height - 44) : (this.height - 96);
            const pObj = this.worldToCanvas(rayData.xObj, 0);
            this._drawDimensionBar(pObj.x, dimY, pEyePt.x, dimY, `L = ${Math.round(params.L)} mm`, hexToRgba(palette.cyan, 0.78));
        }

        // 6. Olho observador na pupila de saída
        const eyeIconPt = this.worldToCanvas(rayData.xEye + optState.visualExitPupilDist, 0);
        this._drawEyeIcon(eyeIconPt.x, eyeIconPt.y, 'right', optState.isInFocus, params.showGuides);
    }

    _renderReflector(params, optState, rayData) {
        const { ctx, palette } = this;
        const { xMouth, xP, xS, yEye, halfDo, halfDs } = rayData;

        // 1. Contorno realista do telescópio Newtoniano em corte
        this._drawReflectorTelescopeBody(params, optState, rayData);

        // Eixo vertical do focalizador
        ctx.save();
        const focAxisBot = this.worldToCanvas(xS, 0);
        const focAxisTop = this.worldToCanvas(xS, rayData.yExit - 8);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
        ctx.lineWidth = 1.15;
        ctx.setLineDash([6, 5, 2, 5]);
        ctx.beginPath();
        ctx.moveTo(focAxisBot.x, focAxisBot.y);
        ctx.lineTo(focAxisTop.x, focAxisTop.y);
        ctx.stroke();
        ctx.restore();

        // 2. Raios luminosos (chegando da borda esquerda do palco, 7 raios por fonte)
        rayData.bundles.forEach((bundle, bundleIndex) => {
            const color = bundle.tone === 'accent' ? palette.accent : palette.cyan;
            const rays = bundle.rays;

            if (params.beamFill) {
                const upperUnblocked = rays.filter((r) => r.frac > 0 && !r.blockedBySecondary && !r.missedSecondary);
                const lowerUnblocked = rays.filter((r) => r.frac < 0 && !r.blockedBySecondary && !r.missedSecondary);

                const fillConePair = (list) => {
                    if (list.length < 2) return;
                    const rA = list[0];
                    const rB = list[list.length - 1];
                    this._drawIncomingPolygonFill(
                        [
                            { x: rA.incoming.x1, y: rA.incoming.y1 },
                            { x: rA.incoming.x2, y: rA.incoming.y2 },
                            { x: rB.incoming.x2, y: rB.incoming.y2 },
                            { x: rB.incoming.x1, y: rB.incoming.y1 }
                        ],
                        color,
                        0.034,
                        xMouth
                    );
                    this._drawPolygonFill(
                        [
                            { x: rA.toSecondary.x1, y: rA.toSecondary.y1 },
                            { x: rA.toSecondary.x2, y: rA.toSecondary.y2 },
                            { x: rB.toSecondary.x2, y: rB.toSecondary.y2 },
                            { x: rB.toSecondary.x1, y: rB.toSecondary.y1 }
                        ],
                        color,
                        0.040
                    );
                    if (rA.exit && rB.exit) {
                        this._drawPolygonFill(
                            [
                                { x: rA.exit.x1, y: rA.exit.y1 },
                                { x: rA.exit.x2, y: rA.exit.y2 },
                                { x: rB.exit.x2, y: rB.exit.y2 },
                                { x: rB.exit.x1, y: rB.exit.y1 }
                            ],
                            color,
                            0.036
                        );
                    }
                };
                fillConePair(lowerUnblocked);
                fillConePair(upperUnblocked);
            }

            for (const r of rays) {
                const lw = r.isChief ? 1.6 : 1.15;
                const alpha = r.isChief ? 0.76 : 0.54;

                if (r.blockedBySecondary) {
                    this._drawIncomingSegment(r.incoming, color, lw, 0.30, xMouth);
                    this._drawSegment(r.shadowSegment, palette.textMuted, 1, 0.12, true);
                    continue;
                }

                this._drawIncomingSegment(r.incoming, color, lw, alpha, xMouth);
                if (r.missedSecondary) {
                    this._drawSegment(r.toSecondary, palette.rose, 1.2, 0.55, true);
                    continue;
                }
                this._drawSegment(r.toSecondary, color, lw, alpha);
                this._drawSegment(r.toEyepiece, color, lw, alpha);
                if (r.exit) {
                    this._drawSegment(r.exit, color, lw, alpha);
                } else if (r.clipPoint) {
                    const cp = this.worldToCanvas(r.clipPoint.x, r.clipPoint.y);
                    ctx.save();
                    ctx.fillStyle = hexToRgba(palette.rose, 0.75);
                    ctx.beginPath();
                    ctx.arc(cp.x, cp.y, 2.5, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                }
                if (params.showVirtualRays && r.virtualBack) {
                    this._drawSegment(r.virtualBack, color, 1.1, 0.28, true);
                }
            }

            if (params.showWavefronts) {
                this._drawReflectorWavefronts(bundle, bundleIndex, rayData, params, color);
            }

            if (params.animateLight) {
                this._drawBundlePulses(bundle, bundleIndex, 'reflector', color, { subtle: params.showWavefronts });
            } else {
                this._drawStaticDirectionChevrons(bundle, 'reflector', color);
            }
        });

        // 3. Espelho Primário Parabólico alojado dentro da célula traseira
        const primActive = this.dragState?.kind === 'primary' || this.hoverHandle === 'primary';
        const primSamples = 18;
        const primBackThickness = 10;
        const primMidPt = this.worldToCanvas(xP, 0);
        const primTopPt = this.worldToCanvas(xP - (halfDo * halfDo) / (4 * params.fo), halfDo);
        const primBotPt = this.worldToCanvas(xP - (halfDo * halfDo) / (4 * params.fo), -halfDo);

        ctx.save();
        ctx.beginPath();
        for (let i = 0; i <= primSamples; i++) {
            const y = -halfDo + (i / primSamples) * (2 * halfDo);
            const x = xP - (y * y) / (4 * params.fo);
            const p = this.worldToCanvas(x, y);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        }
        const backRightTop = this.worldToCanvas(xP + primBackThickness, halfDo);
        const backRightBot = this.worldToCanvas(xP + primBackThickness, -halfDo);
        ctx.lineTo(backRightTop.x, backRightTop.y);
        ctx.lineTo(backRightBot.x, backRightBot.y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(148, 163, 184, 0.24)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.beginPath();
        for (let i = 0; i <= primSamples; i++) {
            const y = -halfDo + (i / primSamples) * (2 * halfDo);
            const x = xP - (y * y) / (4 * params.fo);
            const p = this.worldToCanvas(x, y);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = primActive ? palette.accent : palette.cyan;
        ctx.lineWidth = primActive ? 3.2 : 2.5;
        ctx.stroke();

        // Rótulos externos ao tubo (com folga das paredes metálicas)
        const primTubeTopY = this.worldToCanvas(xP, halfDo + 13).y - 7;
        const primTubeBotY = this.worldToCanvas(xP, -(halfDo + 13)).y + 7;
        ctx.fillStyle = STAGE_TYPE.primaryColor;
        ctx.font = STAGE_TYPE.primaryFont;
        ctx.textAlign = 'center';
        ctx.fillText('Primário', primMidPt.x + 8, primTubeTopY - 12);
        ctx.fillStyle = STAGE_TYPE.measureColor;
        ctx.font = STAGE_TYPE.measureFont;
        ctx.fillText(`f₀=${params.fo} · D₀=${params.Do}`, primMidPt.x + 8, primTubeBotY + 18);
        ctx.restore();

        this.hitTargets.push({
            kind: 'primary',
            shape: 'rect',
            x: primMidPt.x + 4,
            y: primMidPt.y,
            hw: 28,
            hh: Math.max(32, (primBotPt.y - primTopPt.y) * 0.5 + 12),
            pad: 8
        });

        // 4. Espelho Secundário Plano a 45° suspenso no interior por hastes da aranha
        const secActive = this.dragState?.kind === 'secondary' || this.hoverHandle === 'secondary';
        const secTopLeft = this.worldToCanvas(xS - halfDs, halfDs);
        const secBotRight = this.worldToCanvas(xS + halfDs, -halfDs);
        const secCenter = this.worldToCanvas(xS, 0);
        const tubeBotWall = this.worldToCanvas(xS, -(halfDo + 13));

        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(secCenter.x, secCenter.y);
        ctx.lineTo(tubeBotWall.x, tubeBotWall.y);
        ctx.stroke();

        ctx.strokeStyle = optState.isVignetted ? palette.rose : (secActive ? palette.accent : palette.cyan);
        ctx.lineWidth = secActive ? 4.2 : 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(secTopLeft.x, secTopLeft.y);
        ctx.lineTo(secBotRight.x, secBotRight.y);
        ctx.stroke();

        // Rótulo do secundário posicionado abaixo da parede do tubo para não poluir o feixe
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(secCenter.x, tubeBotWall.y + 7);
        ctx.lineTo(secCenter.x, tubeBotWall.y + 20);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = optState.isVignetted ? palette.rose : STAGE_TYPE.primaryColor;
        ctx.font = STAGE_TYPE.primaryFont;
        ctx.textAlign = 'center';
        ctx.fillText(`Sec. 45° (${params.Ds} mm)`, secCenter.x, tubeBotWall.y + 32);
        ctx.restore();

        this.hitTargets.push({
            kind: 'secondary',
            shape: 'circle',
            x: secCenter.x,
            y: secCenter.y,
            r: Math.max(24, Math.hypot(secBotRight.x - secTopLeft.x, secBotRight.y - secTopLeft.y) * 0.55),
            pad: 10
        });

        // 5. Ocular alojada no topo do focalizador
        const eyeActive = this.dragState?.kind === 'eyepiece' || this.hoverHandle === 'eyepiece';
        const eyeBox = this._drawHorizontalLens(
            xS,
            yEye,
            optState.De,
            'Ocular',
            `fₑ=${params.fe} mm`,
            eyeActive,
            optState.isInFocus
        );
        this.hitTargets.push({ kind: 'eyepiece', shape: 'rect', ...eyeBox, pad: 8 });

        // 6. Plano focal intermediário, marcadores focais (inclusive Fₑ refletido no secundário quando fₑ > d₂) e cotas d₁ / d₂
        if (params.showGuides) {
            this._drawIntermediateImageCue(rayData, true);

            if (rayData.eyepieceFocusReflected) {
                this._drawFoldedEyepieceFocusGuide(rayData, optState.isInFocus ? palette.emerald : palette.orange);
            }

            if (optState.isInFocus) {
                if (rayData.primaryFocusInTube) {
                    this._drawFocalMarker(rayData.primaryFocusPos.x, 0, 'F₀ = Fₑ', palette.emerald, {
                        labelDy: -13,
                        concentric: true
                    });
                } else {
                    this._drawFocalMarker(xS, rayData.primaryFocusPos.y, 'F₀ = Fₑ', palette.emerald, {
                        align: 'left',
                        labelDx: 15,
                        labelDy: 3.5,
                        concentric: true,
                        leader: true
                    });
                }
            } else {
                if (rayData.primaryFocusInTube) {
                    this._drawFocalMarker(rayData.primaryFocusPos.x, 0, 'F₀', palette.emerald, {
                        labelDy: -13
                    });
                } else {
                    this._drawFocalMarker(xS, rayData.primaryFocusPos.y, 'F₀', palette.emerald, {
                        align: 'left',
                        labelDx: 15,
                        labelDy: 3.5,
                        leader: true
                    });
                }

                if (rayData.eyepieceFocusReflected) {
                    this._drawFocalMarker(rayData.eyepieceFocusPos.x, 0, 'Fₑ', palette.orange, {
                        labelDy: 20
                    });
                } else {
                    this._drawFocalMarker(xS, rayData.eyepieceFocusPos.y, 'Fₑ', palette.orange, {
                        align: 'right',
                        labelDx: -15,
                        labelDy: 3.5,
                        leader: true
                    });
                }
            }

            // Cotas horizontais d₁ (Secundário ↔ Primário) e vertical d₂ (Eixo ↔ Ocular)
            const dimY = this._isVerticalSplitBench() ? (this.height - 44) : (this.height - 96);
            const pSec = this.worldToCanvas(xS, 0);
            const pPrim = this.worldToCanvas(xP, 0);
            this._drawDimensionBar(pSec.x, dimY, pPrim.x, dimY, `d₁ = ${Math.round(params.d1)} mm`, hexToRgba(palette.cyan, 0.78));

            const focInner = optState.De * 0.5 + 6;
            const d2X = this.worldToCanvas(xS - focInner, 0).x - 16;
            const pAxisY = this.worldToCanvas(xS, 0).y;
            const pEyeY = this.worldToCanvas(xS, yEye).y;
            this._drawDimensionBar(d2X, pAxisY, d2X, pEyeY, `d₂ = ${Math.round(params.d2)} mm`, hexToRgba(palette.accent, 0.78));
        }

        // 7. Olho observador na pupila de saída acima da ocular
        const eyeIconPt = this.worldToCanvas(xS, yEye + optState.visualExitPupilDist);
        this._drawEyeIcon(eyeIconPt.x, eyeIconPt.y, 'up', optState.isInFocus, params.showGuides);
    }

    _drawStageLegend(_params, optState) {
        if (!this.dragState) return;
        const { ctx, width, palette } = this;
        const isFocusMode = Boolean(this.canvas.closest('.sim-layout.sidebar-collapsed'));

        ctx.save();
        const dragLabel = `L = ${Math.round(optState.L)} mm · ${optState.isInFocus ? 'Em Foco' : `ΔL = ${optState.defocus > 0 ? '+' : ''}${Math.round(optState.defocus)} mm`}`;

        ctx.font = STAGE_TYPE.measureBoldFont;
        const dw = ctx.measureText(dragLabel).width + 22;
        const dx = (width - dw) * 0.5;
        const dy = isFocusMode ? 68 : 14;

        ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
        ctx.strokeStyle = optState.isInFocus ? palette.emerald : palette.accent;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(dx, dy, dw, 24, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = optState.isInFocus ? palette.emerald : STAGE_TYPE.primaryColor;
        ctx.textAlign = 'center';
        ctx.fillText(dragLabel, width * 0.5, dy + 15.5);
        ctx.restore();
    }

    render() {
        const params = this.getParams();
        const optState = computeOpticalState(params);
        this._updateViewTransform(params, optState);

        const xIncomingStart = this.canvasToWorld(0, 0).x - 24;
        let rayData;
        if (params.mode === 'reflector') {
            rayData = traceReflectorRays(params, optState, { xIncomingStart });
        } else if (optState.isChromaticActive) {
            rayData = traceRefractorChromaticRays(params, optState, { xIncomingStart });
        } else {
            rayData = traceRefractorRays(params, optState, { xIncomingStart });
        }

        this.hitTargets = [];
        const { ctx, dpr } = this;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        this._drawGridAndRuler(params);

        if (rayData.kind === 'reflector') {
            this._renderReflector(params, optState, rayData);
        } else if (rayData.kind === 'refractor-chromatic') {
            this._renderRefractorChromatic(params, optState, rayData);
        } else {
            this._renderRefractor(params, optState, rayData);
        }

        this._drawStageLegend(params, optState, rayData);
        ctx.restore();
    }

    destroy() {
        if (this._resizeObserver) this._resizeObserver.disconnect();
        if (this._rafId !== null) cancelAnimationFrame(this._rafId);
    }
}
