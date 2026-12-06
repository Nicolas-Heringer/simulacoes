/**
 * eyepiece-renderer.js — Simulador Visual da Ocular (Fases 2, 3A & 3B)
 *
 * - Estrela Binária ('binary'): renderização direta da PSF física radial 2D (Airy,
 *   obstrução anular Newtoniana, anéis de Fresnel e "donut" desfocado) em irradiância
 *   linear com tone-mapping perceptual sRGB, e canais R/G/B independentes quando há
 *   aberração cromática no Refrator.
 * - Cenas estendidas (Saturno, Lua, Pessoas, Pássaros): blur separável calibrado por
 *   θ_R(λ), atenuação de contraste por obstrução central (ε) e aberração cromática
 *   longitudinal por canal (boxBlurPassRGB) + leve escala lateral radial no Refrator.
 */

import { clampParam, computeOpticalState } from './optics-model.js';
import {
    BESSEL_J1_FIRST_ZERO,
    buildDefocusedPsfLut,
    computeDefocusWaves,
    computeRayleighArcsec,
    samplePsfLut,
    wavelengthToRgb
} from './diffraction-model.js';
import {
    TARGET_CATALOG,
    getTargetFovArcsec,
    drawTargetScene,
    formatAngleLabel
} from './target-scenes.js';

const BUF_SIZE = 260;

// Tabela rápida linear -> sRGB (4096 níveis) para tone-mapping 2D de alta velocidade
const SRGB_LUT_SIZE = 4096;
const SRGB_LUT = new Uint8Array(SRGB_LUT_SIZE);
for (let i = 0; i < SRGB_LUT_SIZE; i++) {
    const lin = i / (SRGB_LUT_SIZE - 1);
    const srgb = lin <= 0.0031308
        ? 12.92 * lin
        : 1.055 * Math.pow(lin, 1.0 / 2.4) - 0.055;
    SRGB_LUT[i] = Math.max(0, Math.min(255, Math.round(srgb * 255)));
}

function toneMapToByte(linearVal) {
    if (linearVal <= 0) return 0;
    // Compressão suave tipo Reinhard preservando contraste do vale de Rayleigh e anéis de Airy
    const mapped = linearVal / (1.0 + 0.30 * linearVal);
    const clamped = mapped >= 1.0 ? 1.0 : mapped;
    return SRGB_LUT[(clamped * (SRGB_LUT_SIZE - 1) + 0.5) | 0];
}

// 5 faixas espectrais normalizadas (soma RGB = 1,1,1) para dispersão cromática realista em banda larga
const CHROMATIC_SPECTRUM_BANDS = (() => {
    const raw = [
        { nm: 472, shiftB: 1.05, shiftR: 0,    r: 0.14, g: 0.02, b: 0.92 },
        { nm: 505, shiftB: 0.52, shiftR: 0,    r: 0.00, g: 0.16, b: 0.38 },
        { nm: 550, shiftB: 0.00, shiftR: 0,    r: 0.04, g: 0.72, b: 0.04 },
        { nm: 605, shiftB: 0.00, shiftR: 0.52, r: 0.36, g: 0.16, b: 0.00 },
        { nm: 656, shiftB: 0.00, shiftR: 1.00, r: 0.92, g: 0.02, b: 0.00 }
    ];
    let sR = 0; let sG = 0; let sB = 0;
    for (const band of raw) {
        sR += band.r; sG += band.g; sB += band.b;
    }
    return raw.map((band) => ({
        nm: band.nm,
        shiftB: band.shiftB,
        shiftR: band.shiftR,
        r: band.r / sR,
        g: band.g / sG,
        b: band.b / sB
    }));
})();

/**
 * Tone-mapping perceptual com leve dessaturação de altas luzes (evita núcleos "neon"
 * irreais quando apenas um canal espectral está em foco perfeito, mantendo halos nítidos).
 */
function writeToneMappedChromatic(data, idx, r, g, b) {
    const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
    if (maxC > 0.72) {
        const bleed = Math.min(0.76, (maxC - 0.72) / (maxC + 0.65));
        r += (maxC - r) * bleed;
        g += (maxC - g) * bleed;
        b += (maxC - b) * bleed;
    }
    data[idx] = toneMapToByte(r);
    data[idx + 1] = toneMapToByte(g);
    data[idx + 2] = toneMapToByte(b);
    data[idx + 3] = 255;
}

function readEyepiecePalette() {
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

function hexAlpha(hex, alpha) {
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

function seededRand(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

// Pré-calcula estrelas de fundo determinísticas para a cena 'binary' (mesma semente 108 de target-scenes.js)
const BINARY_BG_STARS = (() => {
    const rng = seededRand(108);
    const list = [];
    for (let i = 0; i < 46; i++) {
        list.push({
            angX: (rng() - 0.5) * 190,
            angY: (rng() - 0.5) * 190,
            alpha: 0.14 + rng() * 0.34,
            r: 0.65 + rng() * 0.85
        });
    }
    return list;
})();

/**
 * Passagem separável 1D para um único canal (0 = R, 1 = G, 2 = B).
 */
function boxBlurSingleChannel(src, dst, w, h, radius, ch) {
    if (radius < 1) return;
    const win = 2 * radius + 1;
    const inv = 1 / win;
    const stride = w * 4;

    // Horizontal: src -> dst
    for (let y = 0; y < h; y++) {
        const row = y * stride + ch;
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
            const xc = k < 0 ? 0 : (k >= w ? w - 1 : k);
            sum += src[row + xc * 4];
        }
        for (let x = 0; x < w; x++) {
            dst[row + x * 4] = (sum * inv + 0.5) | 0;
            const xOut = x - radius;
            const xIn = x + radius + 1;
            const iOut = row + (xOut < 0 ? 0 : xOut) * 4;
            const iIn = row + (xIn >= w ? w - 1 : xIn) * 4;
            sum += src[iIn] - src[iOut];
        }
    }

    // Vertical: dst -> src
    for (let x = 0; x < w; x++) {
        const col = x * 4 + ch;
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
            const yc = k < 0 ? 0 : (k >= h ? h - 1 : k);
            sum += dst[yc * stride + col];
        }
        for (let y = 0; y < h; y++) {
            src[y * stride + col] = (sum * inv + 0.5) | 0;
            const yOut = y - radius;
            const yIn = y + radius + 1;
            const iOut = (yOut < 0 ? 0 : yOut) * stride + col;
            const iIn = (yIn >= h ? h - 1 : yIn) * stride + col;
            sum += dst[iIn] - dst[iOut];
        }
    }
}

/**
 * Filtro separável 1D horizontal + vertical (O(W*H) independente do raio) simultâneo para RGB.
 */
function boxBlurPass(src, dst, w, h, radius) {
    const win = 2 * radius + 1;
    const inv = 1 / win;
    const stride = w * 4;

    for (let y = 0; y < h; y++) {
        const row = y * stride;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;

        for (let k = -radius; k <= radius; k++) {
            const xClamped = k < 0 ? 0 : (k >= w ? w - 1 : k);
            const idx = row + xClamped * 4;
            rSum += src[idx];
            gSum += src[idx + 1];
            bSum += src[idx + 2];
        }

        for (let x = 0; x < w; x++) {
            const outIdx = row + x * 4;
            dst[outIdx] = (rSum * inv + 0.5) | 0;
            dst[outIdx + 1] = (gSum * inv + 0.5) | 0;
            dst[outIdx + 2] = (bSum * inv + 0.5) | 0;
            dst[outIdx + 3] = 255;

            const xOut = x - radius;
            const xIn = x + radius + 1;
            const iOut = row + (xOut < 0 ? 0 : xOut) * 4;
            const iIn = row + (xIn >= w ? w - 1 : xIn) * 4;
            rSum += src[iIn] - src[iOut];
            gSum += src[iIn + 1] - src[iOut + 1];
            bSum += src[iIn + 2] - src[iOut + 2];
        }
    }

    for (let x = 0; x < w; x++) {
        const col = x * 4;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;

        for (let k = -radius; k <= radius; k++) {
            const yClamped = k < 0 ? 0 : (k >= h ? h - 1 : k);
            const idx = yClamped * stride + col;
            rSum += dst[idx];
            gSum += dst[idx + 1];
            bSum += dst[idx + 2];
        }

        for (let y = 0; y < h; y++) {
            const outIdx = y * stride + col;
            src[outIdx] = (rSum * inv + 0.5) | 0;
            src[outIdx + 1] = (gSum * inv + 0.5) | 0;
            src[outIdx + 2] = (bSum * inv + 0.5) | 0;
            src[outIdx + 3] = 255;

            const yOut = y - radius;
            const yIn = y + radius + 1;
            const iOut = (yOut < 0 ? 0 : yOut) * stride + col;
            const iIn = (yIn >= h ? h - 1 : yIn) * stride + col;
            rSum += dst[iIn] - dst[iOut];
            gSum += dst[iIn + 1] - dst[iOut + 1];
            bSum += dst[iIn + 2] - dst[iOut + 2];
        }
    }
}

/**
 * Blur separável independente por canal R, G, B (Etapa 3B — aberração cromática longitudinal).
 */
function boxBlurPassRGB(data, tmp, w, h, sigmaR, sigmaG, sigmaB) {
    const sigmas = [sigmaR, sigmaG, sigmaB];
    for (let ch = 0; ch < 3; ch++) {
        const sigma = sigmas[ch];
        if (sigma < 0.55) continue;
        let passes = 3;
        if (sigma < 1.1) passes = 1;
        else if (sigma < 2.2) passes = 2;
        const rBox = Math.max(1, Math.min(28, Math.round(Math.sqrt(0.25 + (sigma * sigma) * (3 / passes)) - 0.5)));
        for (let p = 0; p < passes; p++) {
            boxBlurSingleChannel(data, tmp, w, h, rBox, ch);
        }
    }
}

function sampleChannelBilinear(src, w, h, fx, fy, ch) {
    const x = fx < 0 ? 0 : (fx > w - 1 ? w - 1 : fx);
    const y = fy < 0 ? 0 : (fy > h - 1 ? h - 1 : fy);
    const x0 = x | 0;
    const y0 = y | 0;
    const x1 = x0 + 1 < w ? x0 + 1 : x0;
    const y1 = y0 + 1 < h ? y0 + 1 : y0;
    const tx = x - x0;
    const ty = y - y0;
    const stride = w * 4;

    const v00 = src[y0 * stride + x0 * 4 + ch];
    const v10 = src[y0 * stride + x1 * 4 + ch];
    const v01 = src[y1 * stride + x0 * 4 + ch];
    const v11 = src[y1 * stride + x1 * 4 + ch];

    const top = v00 + (v10 - v00) * tx;
    const bot = v01 + (v11 - v01) * tx;
    return (top + (bot - top) * ty + 0.5) | 0;
}

/**
 * Aplica leve aberração cromática lateral radial (escala ligeiramente distinta para R e B).
 */
function applyLateralChromaticScale(data, size, lateralFactor, scratchCopy = null) {
    if (Math.abs(lateralFactor) < 1e-4) return;
    const copy = scratchCopy && scratchCopy.length === data.length ? scratchCopy : new Uint8ClampedArray(data.length);
    copy.set(data);
    const half = (size - 1) * 0.5;
    const scaleR = 1.0 - lateralFactor; // Vermelho ligeiramente expandido nas bordas
    const scaleB = 1.0 + lateralFactor; // Azul ligeiramente contraído nas bordas

    for (let y = 0; y < size; y++) {
        const dy = y - half;
        const row = y * size * 4;
        for (let x = 0; x < size; x++) {
            const dx = x - half;
            const idx = row + x * 4;
            data[idx] = sampleChannelBilinear(copy, size, size, half + dx * scaleR, half + dy * scaleR, 0);
            data[idx + 2] = sampleChannelBilinear(copy, size, size, half + dx * scaleB, half + dy * scaleB, 2);
        }
    }
}

/**
 * Atenuação suave de contraste em frequências médias causada pela obstrução central ε
 * de telescópios refletores Newtonianos (transferência de energia para o 1º anel de difração).
 */
function applyObstructionContrastAttenuation(data, size, obstructionRatio, scratchA = null, scratchB = null) {
    if (obstructionRatio <= 0.05) return;
    const eps2 = obstructionRatio * obstructionRatio;
    const veilStrength = Math.min(0.24, eps2 * 0.30);
    if (veilStrength <= 0.01) return;

    const veilBuf = scratchA && scratchA.length === data.length ? scratchA : new Uint8ClampedArray(data.length);
    veilBuf.set(data);
    const tmp = scratchB && scratchB.length === data.length ? scratchB : new Uint8ClampedArray(data.length);
    boxBlurPass(veilBuf, tmp, size, size, 5);
    boxBlurPass(veilBuf, tmp, size, size, 5);

    const keep = 1.0 - veilStrength;
    for (let i = 0; i < data.length; i += 4) {
        data[i] = (data[i] * keep + veilBuf[i] * veilStrength + 0.5) | 0;
        data[i + 1] = (data[i + 1] * keep + veilBuf[i + 1] * veilStrength + 0.5) | 0;
        data[i + 2] = (data[i + 2] * keep + veilBuf[i + 2] * veilStrength + 0.5) | 0;
    }
}

function applySeparableBlur(ctx, size, sigmaPx, obstructionRatio = 0, scratchA = null, scratchB = null) {
    const needBlur = sigmaPx >= 0.55;
    const needVeil = obstructionRatio > 0.05;
    if (!needBlur && !needVeil) return;

    const imgData = ctx.getImageData(0, 0, size, size);
    const data = imgData.data;

    if (needBlur) {
        const tmp = scratchA && scratchA.length === data.length ? scratchA : new Uint8ClampedArray(data.length);
        let passes = 3;
        if (sigmaPx < 1.1) passes = 1;
        else if (sigmaPx < 2.2) passes = 2;

        const rBox = Math.max(1, Math.min(28, Math.round(Math.sqrt(0.25 + (sigmaPx * sigmaPx) * (3 / passes)) - 0.5)));
        for (let p = 0; p < passes; p++) {
            boxBlurPass(data, tmp, size, size, rBox);
        }
    }

    if (needVeil) {
        applyObstructionContrastAttenuation(data, size, obstructionRatio, scratchA, scratchB);
    }

    ctx.putImageData(imgData, 0, 0);
}

export class EyepieceRenderer {
    constructor(canvas, { getParams, onChange }) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.getParams = getParams;
        this.onChange = onChange;

        this.palette = readEyepiecePalette();
        this.width = 420;
        this.height = 360;
        this.dpr = 1;

        this._offscreen = document.createElement('canvas');
        this._offscreen.width = BUF_SIZE;
        this._offscreen.height = BUF_SIZE;
        this._offCtx = this._offscreen.getContext('2d', { willReadFrequently: true });
        this._psfImgData = this._offCtx.createImageData(BUF_SIZE, BUF_SIZE);
        this._scratchA = new Uint8ClampedArray(BUF_SIZE * BUF_SIZE * 4);
        this._scratchB = new Uint8ClampedArray(BUF_SIZE * BUF_SIZE * 4);

        this._refCanvas = document.createElement('canvas');
        this._refCanvas.width = 160;
        this._refCanvas.height = 160;
        this._refCtx = this._refCanvas.getContext('2d');

        this._cacheKey = '';
        this._refCacheKey = '';
        this.eyepieceCircle = null;
        this.dragState = null;
        this.isHoveringStars = false;

        this._bindEvents();
        this.resize();
    }

    refreshPalette() {
        this.palette = readEyepiecePalette();
        this._cacheKey = '';
        this._refCacheKey = '';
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

    _bindEvents() {
        const ro = new ResizeObserver((entries) => {
            let parentChanged = false;
            for (const entry of entries) {
                if (entry.target === this.canvas.parentElement) parentChanged = true;
            }
            if (parentChanged) this.resize();
            else this.render();
        });
        if (this.canvas.parentElement) ro.observe(this.canvas.parentElement);
        const focusTb = document.getElementById('focus-context-toolbar');
        if (focusTb) ro.observe(focusTb);
        this._resizeObserver = ro;

        this.canvas.addEventListener('pointerdown', (e) => this._onPointerDown(e));
        window.addEventListener('pointermove', (e) => this._onPointerMove(e));
        window.addEventListener('pointerup', (e) => this._onPointerUp(e));
        window.addEventListener('pointercancel', (e) => this._onPointerUp(e));
    }

    _getPointer(e) {
        const rect = this.canvas.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    _canDragBinaryStars(params, pt) {
        if (params.target !== 'binary' || !params.showDualPoints || !this.eyepieceCircle) return false;
        const { cx, cy, r } = this.eyepieceCircle;
        const dist = Math.hypot(pt.x - cx, pt.y - cy);
        return dist <= r * 0.92;
    }

    _onPointerDown(e) {
        if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
        const params = this.getParams();
        const pt = this._getPointer(e);
        if (!this._canDragBinaryStars(params, pt)) return;

        e.preventDefault();
        window.getSelection?.()?.removeAllRanges?.();

        this.dragState = {
            pointerId: e.pointerId,
            startX: pt.x,
            startSep: params.angularSepArcsec
        };

        try {
            this.canvas.setPointerCapture(e.pointerId);
        } catch {
            // Ignora em navegadores sem captura sintética
        }
        this.canvas.classList.add('is-dragging');
        this._updateBinarySepFromPointer(pt);
    }

    _updateBinarySepFromPointer(pt) {
        if (!this.eyepieceCircle) return;
        const { cx, r, fovArcsec } = this.eyepieceCircle;
        const pxPerArcsec = (2 * r) / Math.max(1, fovArcsec);
        const halfSepPx = Math.max(1.5, Math.abs(pt.x - cx));
        const rawArcsec = (2 * halfSepPx) / pxPerArcsec;
        const snapped = Math.round(clampParam('angularSepArcsec', rawArcsec) * 100) / 100;
        this.onChange?.({ angularSepArcsec: snapped });
    }

    _onPointerMove(e) {
        const pt = this._getPointer(e);
        const params = this.getParams();
        if (!this.dragState) {
            const nextHover = this._canDragBinaryStars(params, pt);
            if (nextHover !== this.isHoveringStars) {
                this.isHoveringStars = nextHover;
                this.canvas.classList.toggle('is-hover-draggable', nextHover);
            }
            return;
        }
        if (e.pointerId !== this.dragState.pointerId) return;
        this._updateBinarySepFromPointer(pt);
    }

    _onPointerUp(e) {
        if (!this.dragState || e.pointerId !== this.dragState.pointerId) return;
        this.dragState = null;
        this.canvas.classList.remove('is-dragging');
    }

    /**
     * Renderização física direta da Estrela Binária via LUT radial 2D da PSF
     * em espaço de irradiância linear com tone-mapping perceptual sRGB.
     */
    _renderBinaryPsfBuffer(params, optState, fovArcsec) {
        const size = BUF_SIZE;
        const half = size * 0.5;
        const pxPerArcsec = size / Math.max(1, fovArcsec);
        const halfSepPx = params.showDualPoints ? (params.angularSepArcsec * 0.5) * pxPerArcsec : 0;

        // Mantém a mesma convenção de inversão de target-scenes.js:
        // Direita: A à esquerda (-halfSepPx), B à direita (+halfSepPx).
        // Invertida (180°): A à direita (+halfSepPx), B à esquerda (-halfSepPx).
        const invSign = params.invertEyepiece ? -1 : 1;
        const ax = half - halfSepPx * invSign;
        const ay = half;
        const bx = half + halfSepPx * invSign;
        const by = half;
        const dual = Boolean(params.showDualPoints);

        const imgData = this._psfImgData;
        const data = imgData.data;

        const lgpGain = Math.min(1.60, Math.max(0.55, Math.pow(optState.lightGatheringPower / 180, 0.25)));
        const eps = optState.obstructionRatio;

        // Estrelas de fundo projetadas em coordenadas de pixel
        const bgStarPx = [];
        for (const st of BINARY_BG_STARS) {
            const sx = half + st.angX * pxPerArcsec * invSign;
            const sy = half + st.angY * pxPerArcsec * invSign;
            if (sx < -4 || sx > size + 4 || sy < -4 || sy > size + 4) continue;
            const bGain = Math.min(1.4, Math.max(0.35, Math.sqrt(optState.lightGatheringPower / 180)));
            bgStarPx.push({
                x: sx,
                y: sy,
                lum: st.alpha * 0.08 * bGain,
                invR2: 1.0 / Math.max(0.9, (st.r + Math.min(3.5, Math.abs(optState.defocusWaves) * 0.8)) ** 2)
            });
        }

        if (optState.isChromaticActive) {
            // Etapa 3B: Integração espectral em 5 faixas (472–656 nm) com LUTs físicas independentes.
            // Produz núcleos estelares brancos nítidos com halo magenta em F_G, borda vermelha/laranja
            // em F_B e borda azul/ciano em F_R, sem salto artificial de exposição em relação ao modo Ideal.
            const bands = CHROMATIC_SPECTRUM_BANDS.map((band) => {
                const shiftMm = band.shiftB * optState.chromaticShifts.B + band.shiftR * optState.chromaticShifts.R;
                const dLMm = optState.mechDefocusMm - shiftMm;
                const wBand = computeDefocusWaves(dLMm, optState.effectiveApertureMm, params.fo, band.nm);
                const raylBand = computeRayleighArcsec(optState.effectiveApertureMm, band.nm);
                return {
                    lut: buildDefocusedPsfLut(wBand, 0),
                    uPerPx: (BESSEL_J1_FIRST_ZERO / Math.max(0.05, raylBand)) / pxPerArcsec,
                    r: band.r,
                    g: band.g,
                    b: band.b
                };
            });

            let maxBandPeak = 0.0006;
            let r0R = 0; let r0G = 0; let r0B = 0;
            for (const bl of bands) {
                if (bl.lut.peakValue > maxBandPeak) maxBandPeak = bl.lut.peakValue;
                r0R += bl.r * bl.lut.centerValue;
                r0G += bl.g * bl.lut.centerValue;
                r0B += bl.b * bl.lut.centerValue;
            }
            const effPeak = Math.max(maxBandPeak * 0.42, r0R, r0G, r0B, 0.0006);
            const defocusBoost = Math.min(110.0, 1.0 / Math.pow(effPeak, 0.78));
            const exposure = 2.05 * lgpGain * defocusBoost;

            // Espectros levemente diferenciados (quente / frio) mas ricos em todo o visível para exibir halos R/G/B
            const aR = 1.00; const aG = 0.94; const aB = 0.86;
            const bR = 0.88; const bG = 0.95; const bB = 1.00;

            const invHalfR2 = 1.0 / (size * size * 0.52);
            const b0 = bands[0]; const b1 = bands[1]; const b2 = bands[2]; const b3 = bands[3]; const b4 = bands[4];

            for (let y = 0; y < size; y++) {
                const dyA = y - ay;
                const dyA2 = dyA * dyA;
                const dyB = y - by;
                const dyB2 = dyB * dyB;
                const dyC = y - half;
                const row = y * size * 4;

                for (let x = 0; x < size; x++) {
                    const dxC = x - half;
                    const bgT = Math.min(1.0, (dxC * dxC + dyC * dyC) * invHalfR2);
                    let linR = 0.0012 * (1 - bgT) + 0.0004 * bgT;
                    let linG = 0.0024 * (1 - bgT) + 0.0009 * bgT;
                    let linB = 0.0060 * (1 - bgT) + 0.0024 * bgT;

                    const dxA = x - ax;
                    const rA = Math.sqrt(dxA * dxA + dyA2);
                    const sA0 = samplePsfLut(b0.lut, rA * b0.uPerPx);
                    const sA1 = samplePsfLut(b1.lut, rA * b1.uPerPx);
                    const sA2 = samplePsfLut(b2.lut, rA * b2.uPerPx);
                    const sA3 = samplePsfLut(b3.lut, rA * b3.uPerPx);
                    const sA4 = samplePsfLut(b4.lut, rA * b4.uPerPx);

                    linR += exposure * aR * (b0.r * sA0 + b1.r * sA1 + b2.r * sA2 + b3.r * sA3 + b4.r * sA4);
                    linG += exposure * aG * (b0.g * sA0 + b1.g * sA1 + b2.g * sA2 + b3.g * sA3 + b4.g * sA4);
                    linB += exposure * aB * (b0.b * sA0 + b1.b * sA1 + b2.b * sA2 + b3.b * sA3 + b4.b * sA4);

                    if (dual) {
                        const dxB = x - bx;
                        const rB = Math.sqrt(dxB * dxB + dyB2);
                        const sB0 = samplePsfLut(b0.lut, rB * b0.uPerPx);
                        const sB1 = samplePsfLut(b1.lut, rB * b1.uPerPx);
                        const sB2 = samplePsfLut(b2.lut, rB * b2.uPerPx);
                        const sB3 = samplePsfLut(b3.lut, rB * b3.uPerPx);
                        const sB4 = samplePsfLut(b4.lut, rB * b4.uPerPx);

                        linR += exposure * bR * (b0.r * sB0 + b1.r * sB1 + b2.r * sB2 + b3.r * sB3 + b4.r * sB4);
                        linG += exposure * bG * (b0.g * sB0 + b1.g * sB1 + b2.g * sB2 + b3.g * sB3 + b4.g * sB4);
                        linB += exposure * bB * (b0.b * sB0 + b1.b * sB1 + b2.b * sB2 + b3.b * sB3 + b4.b * sB4);
                    }

                    writeToneMappedChromatic(data, row + x * 4, linR, linG, linB);
                }
            }
        } else {
            // Etapa 3A: PSF monocromática / acromática exata em λ (circular ou anular com obstrução ε)
            const psfLut = buildDefocusedPsfLut(optState.defocusWaves, eps);
            const uPerPx = (BESSEL_J1_FIRST_ZERO / Math.max(0.05, optState.rayleighArcsec)) / pxPerArcsec;

            const defocusBoost = Math.min(140.0, 1.0 / Math.pow(Math.max(0.0005, psfLut.peakValue), 0.84));
            const exposure = 1.32 * lgpGain * defocusBoost;

            // Tonalidade natural tipo Albireo em 550 nm + mistura gradual com a cor do filtro λ
            const spec = wavelengthToRgb(optState.lambdaNm);
            const filterMix = Math.min(0.75, Math.abs(optState.lambdaNm - 550) / 115);
            const sR = 0.25 + 0.75 * spec.rNorm;
            const sG = 0.25 + 0.75 * spec.gNorm;
            const sB = 0.25 + 0.75 * spec.bNorm;

            const aR = 1.00 * (1 - filterMix) + sR * filterMix;
            const aG = 0.86 * (1 - filterMix) + sG * filterMix;
            const aB = 0.44 * (1 - filterMix) + sB * filterMix;

            const bR = 0.56 * (1 - filterMix) + Math.min(1, sR * 0.88 + 0.14) * filterMix;
            const bG = 0.88 * (1 - filterMix) + Math.min(1, sG * 0.92 + 0.10) * filterMix;
            const bB = 1.00 * (1 - filterMix) + Math.min(1, sB * 0.96 + 0.12) * filterMix;

            const invHalfR2 = 1.0 / (size * size * 0.52);

            for (let y = 0; y < size; y++) {
                const dyA = y - ay;
                const dyA2 = dyA * dyA;
                const dyB = y - by;
                const dyB2 = dyB * dyB;
                const dyC = y - half;
                const row = y * size * 4;

                for (let x = 0; x < size; x++) {
                    const dxC = x - half;
                    const bgT = Math.min(1.0, (dxC * dxC + dyC * dyC) * invHalfR2);
                    let linR = 0.0012 * (1 - bgT) + 0.0004 * bgT;
                    let linG = 0.0024 * (1 - bgT) + 0.0009 * bgT;
                    let linB = 0.0060 * (1 - bgT) + 0.0024 * bgT;

                    const dxA = x - ax;
                    const rA = Math.sqrt(dxA * dxA + dyA2);
                    const iA = samplePsfLut(psfLut, rA * uPerPx);

                    linR += exposure * aR * iA;
                    linG += exposure * aG * iA;
                    linB += exposure * aB * iA;

                    if (dual) {
                        const dxB = x - bx;
                        const rB = Math.sqrt(dxB * dxB + dyB2);
                        const iB = samplePsfLut(psfLut, rB * uPerPx);

                        linR += exposure * bR * iB;
                        linG += exposure * bG * iB;
                        linB += exposure * bB * iB;
                    }

                    const idx = row + x * 4;
                    data[idx] = toneMapToByte(linR);
                    data[idx + 1] = toneMapToByte(linG);
                    data[idx + 2] = toneMapToByte(linB);
                    data[idx + 3] = 255;
                }
            }
        }

        // Adiciona estrelas de campo sutis diretamente nos pixels locais (O(46 * 25))
        for (const st of bgStarPx) {
            const cx = Math.round(st.x);
            const cy = Math.round(st.y);
            const rad = 3;
            for (let oy = -rad; oy <= rad; oy++) {
                const py = cy + oy;
                if (py < 0 || py >= size) continue;
                for (let ox = -rad; ox <= rad; ox++) {
                    const px = cx + ox;
                    if (px < 0 || px >= size) continue;
                    const d2 = (px - st.x) * (px - st.x) + (py - st.y) * (py - st.y);
                    const add = Math.round(255 * st.lum * Math.exp(-d2 * st.invR2) * 3.2);
                    if (add <= 0) continue;
                    const idx = (py * size + px) * 4;
                    data[idx] = Math.min(255, data[idx] + add);
                    data[idx + 1] = Math.min(255, data[idx + 1] + add);
                    data[idx + 2] = Math.min(255, data[idx + 2] + Math.round(add * 1.08));
                }
            }
        }

        this._offCtx.putImageData(imgData, 0, 0);
    }

    _computeBlurSigmaPx(params, optState, fovArcsec) {
        const pxPerArcsec = BUF_SIZE / Math.max(1, fovArcsec);
        const eps = optState.obstructionRatio;
        const sigmaDiffPx = 0.42 * optState.rayleighArcsec * pxPerArcsec * (1 + 0.30 * eps * eps);

        const sigmaDefocusPx = Math.min(
            28,
            0.24 * Math.abs(optState.mechDefocusMm) * (optState.effectiveApertureMm / 100) * (700 / params.fo) * Math.sqrt(optState.absMagnification / 14)
        );

        return Math.min(30, Math.hypot(sigmaDiffPx, sigmaDefocusPx));
    }

    _applyExtendedChromaticEffects(params, optState, fovArcsec) {
        const pxPerArcsec = BUF_SIZE / Math.max(1, fovArcsec);
        const apertureFactor = (optState.effectiveApertureMm / 100) * (700 / params.fo) * Math.sqrt(optState.absMagnification / 14);

        const sigmaFor = (ch) => {
            const sDiff = 0.42 * optState.channelRayleighArcsec[ch] * pxPerArcsec;
            const sDef = Math.min(26, 0.52 * Math.abs(optState.channelDefocusMm[ch]) * apertureFactor);
            return Math.min(28, Math.hypot(sDiff, sDef));
        };

        const sigmaR = sigmaFor('R');
        const sigmaG = sigmaFor('G');
        const sigmaB = sigmaFor('B');

        const imgData = this._offCtx.getImageData(0, 0, BUF_SIZE, BUF_SIZE);
        const data = imgData.data;

        boxBlurPassRGB(data, this._scratchA, BUF_SIZE, BUF_SIZE, sigmaR, sigmaG, sigmaB);

        // Sutil aberração cromática lateral nas bordas do campo do Refrator
        const latScale = optState.chromaticModeMeta.dispersionScale * 0.011;
        applyLateralChromaticScale(data, BUF_SIZE, latScale, this._scratchB);

        this._offCtx.putImageData(imgData, 0, 0);
    }

    _ensureBlurredTargetBuffer(params, optState, fovArcsec) {
        const key = [
            params.target,
            params.mode,
            params.fo,
            params.Do,
            params.fe,
            params.mode === 'refractor' ? params.L : `${params.d1}:${params.d2}:${params.Ds}`,
            params.angularSepArcsec,
            params.lambdaNm,
            params.chromaticMode,
            params.showDualPoints ? 1 : 0,
            params.invertEyepiece ? 1 : 0
        ].join('|');

        if (key === this._cacheKey) return;
        this._cacheKey = key;

        if (params.target === 'binary') {
            this._renderBinaryPsfBuffer(params, optState, fovArcsec);
            return;
        }

        const brightnessGain = Math.min(3.5, Math.max(0.28, optState.lightGatheringPower / 180));
        drawTargetScene(this._offCtx, BUF_SIZE, params.target, params, {
            fovArcsec,
            invert: params.invertEyepiece,
            brightnessGain
        });

        if (optState.isChromaticActive) {
            this._applyExtendedChromaticEffects(params, optState, fovArcsec);
        } else {
            const sigmaPx = this._computeBlurSigmaPx(params, optState, fovArcsec);
            applySeparableBlur(this._offCtx, BUF_SIZE, sigmaPx, optState.obstructionRatio, this._scratchA, this._scratchB);
        }
    }

    _ensureReferenceBuffer(params, meta, refFovArcsec) {
        const key = [
            params.target,
            params.angularSepArcsec,
            params.showDualPoints ? 1 : 0,
            refFovArcsec.toFixed(1)
        ].join('|');

        if (key === this._refCacheKey) return;
        this._refCacheKey = key;

        drawTargetScene(this._refCtx, 160, params.target, params, {
            fovArcsec: refFovArcsec,
            invert: false,
            brightnessGain: 1.0
        });
    }

    _drawReticle(cx, cy, r) {
        const { ctx, palette } = this;
        ctx.save();
        ctx.strokeStyle = hexAlpha(palette.rose, 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - r, cy);
        ctx.lineTo(cx - 10, cy);
        ctx.moveTo(cx + 10, cy);
        ctx.lineTo(cx + r, cy);
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy - 10);
        ctx.moveTo(cx, cy + 10);
        ctx.lineTo(cx, cy + r);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    _drawScaleBar(cx, cy, r, fovArcsec) {
        const { ctx, palette } = this;
        const pxPerArcsec = (2 * r) / Math.max(1, fovArcsec);
        const candidates = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800];
        let barArcsec = candidates[0];
        for (const c of candidates) {
            const px = c * pxPerArcsec;
            if (px >= 28 && px <= r * 0.72) {
                barArcsec = c;
            }
        }
        const barPx = Math.max(20, Math.min(r * 0.75, barArcsec * pxPerArcsec));
        const y = cy + r * 0.72;
        const x1 = cx - barPx * 0.5;
        const x2 = cx + barPx * 0.5;

        ctx.save();
        ctx.fillStyle = 'rgba(7, 11, 22, 0.70)';
        ctx.beginPath();
        ctx.roundRect(x1 - 8, y - 16, barPx + 16, 24, 6);
        ctx.fill();

        ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.moveTo(x1, y - 3.5);
        ctx.lineTo(x1, y + 3.5);
        ctx.moveTo(x2, y - 3.5);
        ctx.lineTo(x2, y + 3.5);
        ctx.stroke();

        ctx.fillStyle = 'rgba(203, 213, 225, 0.92)';
        ctx.font = '500 10.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(formatAngleLabel(barArcsec), cx, y - 5);
        ctx.restore();
    }

    _drawEyepieceViewport(cx, cy, r, params, optState, fovArcsec) {
        const { ctx, palette } = this;

        this._ensureBlurredTargetBuffer(params, optState, fovArcsec);
        this.eyepieceCircle = { cx, cy, r, fovArcsec };

        ctx.save();
        // Sombra externa e bisel metálico da ocular
        ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#020617';
        ctx.beginPath();
        ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;

        // Recorte circular (field stop da ocular)
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();

        ctx.drawImage(this._offscreen, cx - r, cy - r, r * 2, r * 2);

        // Vinheta natural do field stop + escurecimento extra se houver vinhetagem no secundário
        const vigInner = optState.isVignetted ? Math.max(0.28, 0.62 - optState.vignettingFactor * 0.45) : 0.72;
        const vigEdge = optState.isVignetted ? Math.min(0.92, 0.48 + optState.vignettingFactor * 0.55) : 0.42;
        const vig = ctx.createRadialGradient(cx, cy, r * vigInner, cx, cy, r);
        vig.addColorStop(0, 'rgba(2, 6, 23, 0)');
        vig.addColorStop(1, `rgba(2, 6, 23, ${vigEdge})`);
        ctx.fillStyle = vig;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

        if (params.showReticle) {
            this._drawReticle(cx, cy, r);
        }
        this._drawScaleBar(cx, cy, r, fovArcsec);
        ctx.restore();

        // Anel externo colorido pelo estado do foco/vinhetagem (e canal cromático ativo)
        let ringColor = palette.emerald;
        if (optState.status === 'vignetted') ringColor = palette.rose;
        else if (optState.isChromaticActive && optState.activeChromaticFocusChannel === 'B') ringColor = palette.cyan;
        else if (optState.isChromaticActive && optState.activeChromaticFocusChannel === 'R') ringColor = palette.rose;
        else if (optState.status === 'defocus') ringColor = palette.orange;

        ctx.strokeStyle = hexAlpha(ringColor, 0.78);
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 1, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    _drawReferenceCard(x, y, boxSize, params, optState, meta, fovArcsec) {
        const { ctx, palette } = this;
        const refFovArcsec = meta.baseFovArcsec * meta.refFovMultiplier;
        this._ensureReferenceBuffer(params, meta, refFovArcsec);

        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.roundRect(x, y, boxSize, boxSize, 10);
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x + 2, y + 2, boxSize - 4, boxSize - 4, 8);
        ctx.clip();
        ctx.drawImage(this._refCanvas, x + 2, y + 2, boxSize - 4, boxSize - 4);

        // Círculo indicando o campo de visão real (FOV) da ocular atual
        const rPx = Math.max(5, Math.min(boxSize * 0.46, (boxSize * 0.5) * (fovArcsec / refFovArcsec)));
        const rcx = x + boxSize * 0.5;
        const rcy = y + boxSize * 0.5;
        ctx.strokeStyle = palette.cyan;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(rcx, rcy, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = hexAlpha(palette.cyan, 0.08);
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(x, y, boxSize, boxSize, 10);
        ctx.stroke();

        // Rótulo superior
        ctx.fillStyle = 'rgba(7, 11, 22, 0.80)';
        ctx.beginPath();
        ctx.roundRect(x + 6, y + 6, Math.min(boxSize - 12, 114), 19, 5);
        ctx.fill();

        ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
        ctx.font = '600 11px "Inter", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Olho nu / FOV', x + 12, y + 18.5);
        ctx.restore();
    }

    _measureTopOverlayClearance() {
        const canvasRect = this.canvas.getBoundingClientRect();
        if (!canvasRect.width || !canvasRect.height) return 0;

        let overlayBottom = 0;
        const focusTb = document.getElementById('focus-context-toolbar');
        if (focusTb && focusTb.offsetParent !== null) {
            const tbRect = focusTb.getBoundingClientRect();
            if (tbRect.width > 0 && tbRect.height > 0 && tbRect.right > canvasRect.left + 6) {
                overlayBottom = Math.max(overlayBottom, tbRect.bottom - canvasRect.top);
            }
        }

        const expandBtn = document.getElementById('btn-expand-sidebar');
        if (expandBtn && expandBtn.offsetParent !== null) {
            const ebRect = expandBtn.getBoundingClientRect();
            if (ebRect.width > 0 && ebRect.height > 0 && ebRect.left < canvasRect.right - 6) {
                overlayBottom = Math.max(overlayBottom, ebRect.bottom - canvasRect.top);
            }
        }

        return Math.max(0, overlayBottom);
    }

    _getStatsRows(params, optState, meta) {
        const { palette } = this;
        const resLabels = {
            resolved: { text: 'Resolvido', color: palette.emerald },
            limit: { text: 'Limite θ_R', color: palette.accent },
            unresolved: { text: 'Fundido', color: palette.rose }
        };
        const resInfo = resLabels[optState.resolutionStatus];

        const rows = [
            { k: 'Campo real', v: formatAngleLabel(optState.realFovArcsec), c: palette.cyan },
            { k: 'Limite θ_R', v: `${optState.rayleighArcsec.toFixed(2)}" (${optState.lambdaNm}nm)`, c: palette.accent },
            { k: 'Coleta (LGP)', v: `${Math.round(optState.lightGatheringPower)}× olho`, c: 'rgba(203, 213, 225, 0.90)' }
        ];
        if (meta.supportsPointSep && params.showDualPoints) {
            const dipStr = optState.centralDipPercent >= 0.5
                ? `${resInfo.text} (${optState.centralDipPercent.toFixed(0)}%)`
                : resInfo.text;
            rows.push({ k: 'Vale (Δθ)', v: dipStr, c: resInfo.color });
        } else if (optState.isEmptyMagnification) {
            rows.push({ k: 'Alerta', v: 'Mag. vazia', c: palette.orange });
        }
        if (optState.isChromaticActive) {
            rows.push({
                k: 'Cromática',
                v: `Δf ${optState.chromaticSpreadMm.toFixed(1)} mm`,
                c: optState.chromaticMode === 'singlet' ? palette.rose : palette.orange
            });
        }
        return rows;
    }

    _drawStatsBlock(x, y, w, rows) {
        const { ctx } = this;
        ctx.save();
        ctx.font = '500 10px "Inter", sans-serif';
        let curY = y;
        for (const row of rows) {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.84)';
            ctx.textAlign = 'left';
            ctx.fillText(row.k, x, curY);
            ctx.fillStyle = row.c;
            ctx.font = '600 10.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'right';
            ctx.fillText(row.v, x + w, curY);
            ctx.font = '500 10px "Inter", sans-serif';
            curY += 16;
        }
        ctx.restore();
    }

    render() {
        const params = this.getParams();
        const optState = computeOpticalState(params);
        const meta = TARGET_CATALOG[params.target] || TARGET_CATALOG.binary;
        const fovArcsec = getTargetFovArcsec(params.target, optState.absMagnification);

        const { ctx, dpr, width, height, palette } = this;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // Fundo do painel da ocular
        ctx.fillStyle = palette.bgCanvas;
        ctx.fillRect(0, 0, width, height);
        const bgGrad = ctx.createRadialGradient(width * 0.45, height * 0.45, 16, width * 0.5, height * 0.5, Math.max(width, height) * 0.72);
        bgGrad.addColorStop(0, hexAlpha(palette.bgInner, 0.6));
        bgGrad.addColorStop(1, palette.bgCanvas);
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);

        const stage = this.canvas.closest('#telescope-stage');
        const hasBottomToolbar = !stage
            || stage.classList.contains('layout-eyepiece')
            || stage.classList.contains('layout-split');
        const overlayBottom = this._measureTopOverlayClearance();
        const topSafe = overlayBottom > 0 ? Math.round(overlayBottom + 14) : 18;
        const bottomSafe = hasBottomToolbar ? 62 : 16;
        const sidePad = 18;
        const availW = Math.max(140, width - sidePad * 2);
        const availH = Math.max(120, height - topSafe - bottomSafe);

        const statsRows = this._getStatsRows(params, optState, meta);
        const statsH = statsRows.length * 16;
        const showBinaryHint = params.target === 'binary' && params.showDualPoints;
        const isWide = availW > availH * 1.28;

        const drawHintAt = (cx, y) => {
            ctx.font = '500 10px "Inter", sans-serif';
            ctx.fillStyle = 'rgba(148, 163, 184, 0.82)';
            const msg = width < 420
                ? 'Arraste as estrelas (Δθ)'
                : 'Arraste as estrelas na ocular para variar Δθ';
            const halfTextW = ctx.measureText(msg).width * 0.5;
            const clampedX = Math.max(halfTextW + 10, Math.min(width - halfTextW - 10, cx));
            ctx.textAlign = 'center';
            ctx.fillText(msg, clampedX, y);
        };

        if (isWide) {
            if (params.showReferenceFov) {
                const hintPad = showBinaryHint ? 14 : 0;
                const maxEyeR = Math.min((availH - hintPad) * 0.44, availW * 0.27);
                const r = Math.max(48, maxEyeR);
                const refSize = Math.max(76, Math.min(availH - statsH - 22, availW * 0.26, 148));
                const colW = Math.max(refSize, 166);
                const gap = Math.min(34, availW * 0.06);
                const totalGroupW = r * 2 + gap + colW;
                const startX = (width - totalGroupW) * 0.5;
                const eyeCx = startX + r;
                const eyeCy = topSafe + (availH - hintPad) * 0.5;

                this._drawEyepieceViewport(eyeCx, eyeCy, r, params, optState, fovArcsec);
                if (showBinaryHint) drawHintAt(eyeCx, eyeCy + r + 15);

                const rightX = eyeCx + r + gap;
                const cardX = rightX + (colW - refSize) * 0.5;
                const refY = Math.max(topSafe + 2, topSafe + (availH - (refSize + 18 + statsH)) * 0.5);
                this._drawReferenceCard(cardX, refY, refSize, params, optState, meta, fovArcsec);
                this._drawStatsBlock(rightX, refY + refSize + 18, colW, statsRows);
            } else {
                const hintPad = showBinaryHint ? 14 : 0;
                const r = Math.max(54, Math.min((availH - hintPad) * 0.45, availW * 0.42));
                const eyeCy = topSafe + (availH - hintPad) * 0.5;
                this._drawEyepieceViewport(width * 0.5, eyeCy, r, params, optState, fovArcsec);
                if (showBinaryHint) drawHintAt(width * 0.5, eyeCy + r + 15);
            }
        } else {
            if (params.showReferenceFov) {
                const hintH = (showBinaryHint && availH >= 420) ? 16 : 0;
                const gapCircleToCard = hintH ? 24 : 16;
                const gapCardToStats = 18;
                const refSize = Math.max(72, Math.min(availH * 0.24, availW * 0.40, 148));
                const maxRByH = (availH - refSize - statsH - gapCircleToCard - gapCardToStats - 6) * 0.5;
                const r = Math.max(44, Math.min(availW * 0.42, maxRByH));
                const totalH = r * 2 + gapCircleToCard + refSize + gapCardToStats + statsH;
                const startY = topSafe + Math.max(0, (availH - totalH) * 0.46);
                const eyeCx = width * 0.5;
                const eyeCy = startY + r;

                this._drawEyepieceViewport(eyeCx, eyeCy, r, params, optState, fovArcsec);
                if (hintH > 0) drawHintAt(eyeCx, eyeCy + r + 14);

                const colW = Math.max(refSize, 170);
                const colX = (width - colW) * 0.5;
                const cardX = (width - refSize) * 0.5;
                const cardY = eyeCy + r + gapCircleToCard;
                this._drawReferenceCard(cardX, cardY, refSize, params, optState, meta, fovArcsec);
                this._drawStatsBlock(colX, cardY + refSize + gapCardToStats, colW, statsRows);
            } else {
                const hintPad = showBinaryHint ? 14 : 0;
                const r = Math.max(54, Math.min(availW * 0.42, (availH - hintPad) * 0.44));
                const eyeCy = topSafe + (availH - hintPad) * 0.5;
                this._drawEyepieceViewport(width * 0.5, eyeCy, r, params, optState, fovArcsec);
                if (showBinaryHint) drawHintAt(width * 0.5, eyeCy + r + 15);
            }
        }

        ctx.restore();
    }

    destroy() {
        if (this._resizeObserver) this._resizeObserver.disconnect();
    }
}
