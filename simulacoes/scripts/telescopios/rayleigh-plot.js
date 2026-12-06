/**
 * rayleigh-plot.js — Etapa 3A: Gráfico 1D do Perfil de Intensidade (Critério de Rayleigh)
 *
 * Renderiza I_A(θ) e I_B(θ) tracejadas e a soma I_total(θ) contínua dentro de um
 * card canônico .sim-plot-card do DS 2.0, com adaptação automática a tema claro/escuro
 * via getThemeColors() e onThemeChange().
 */

import { getThemeColors, onThemeChange } from '../sim-ui.js';
import { computeBinaryProfile1D, wavelengthToRgb } from './diffraction-model.js';

function spectralStrokeForTheme(lambdaNm, isLight) {
    const c = wavelengthToRgb(lambdaNm);
    let { r, g, b } = c;

    if (isLight) {
        // Garante contraste alto (>= 4.5:1) sobre fundo claro papel (#fafaf9)
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const scale = lum > 0.42 ? (0.42 / lum) : 0.78;
        r = Math.round(r * scale);
        g = Math.round(g * scale);
        b = Math.round(b * scale);
    } else {
        // Eleva levemente extremos violeta/vermelho escuro sobre fundo escuro
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        if (lum < 0.35) {
            const boost = 0.35 - lum;
            r = Math.min(255, Math.round(r + boost * 170));
            g = Math.min(255, Math.round(g + boost * 130));
            b = Math.min(255, Math.round(b + boost * 190));
        }
    }

    return {
        r,
        g,
        b,
        solid: `rgb(${r}, ${g}, ${b})`,
        fillTop: `rgba(${r}, ${g}, ${b}, ${isLight ? 0.20 : 0.24})`,
        fillBot: `rgba(${r}, ${g}, ${b}, 0.0)`
    };
}

export class RayleighProfilePlot {
    constructor(canvas, { statValEl = null, statLabelEl = null } = {}) {
        this.canvas = typeof canvas === 'string' ? document.querySelector(canvas) : canvas;
        this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
        this.statValEl = typeof statValEl === 'string' ? document.querySelector(statValEl) : statValEl;
        this.statLabelEl = typeof statLabelEl === 'string' ? document.querySelector(statLabelEl) : statLabelEl;

        this.width = 0;
        this.height = 0;
        this.dpr = 1;
        this._lastData = null;

        this._onResize = () => this.resize();
        window.addEventListener('resize', this._onResize);
        this._unsubTheme = onThemeChange(() => this.render());

        this._resizeObserver = null;
        if (typeof ResizeObserver !== 'undefined' && this.canvas?.parentElement) {
            this._resizeObserver = new ResizeObserver(this._onResize);
            this._resizeObserver.observe(this.canvas.parentElement);
        }

        this.resize();
    }

    resize() {
        if (!this.canvas) return;
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 10) return;

        const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
        this.dpr = nextDpr;
        this.width = rect.width;
        this.height = rect.height;
        this.canvas.width = Math.floor(rect.width * nextDpr);
        this.canvas.height = Math.floor(rect.height * nextDpr);
        this.render();
    }

    update(params, optState, { showDualCurve = true } = {}) {
        const dualActive = Boolean(showDualCurve && params.showDualPoints);
        const profile = computeBinaryProfile1D({
            sepArcsec: params.angularSepArcsec,
            rayleighArcsec: optState.rayleighArcsec,
            defocusWaves: optState.defocusWaves,
            obstructionRatio: optState.obstructionRatio,
            showDualPoints: dualActive,
            sampleCount: 161
        });

        this._lastData = {
            profile,
            lambdaNm: optState.lambdaNm,
            dualActive,
            isInFocus: optState.isInFocus
        };

        this._updateHeaderStats(profile, dualActive);
        this.render();
    }

    _updateHeaderStats(profile, dualActive) {
        if (this.statLabelEl) {
            this.statLabelEl.textContent = dualActive ? 'Vale:' : 'Modo:';
        }
        if (!this.statValEl) return;

        this.statValEl.classList.remove('tone-emerald', 'tone-accent', 'tone-orange', 'tone-rose', 'tone-cyan');

        if (!dualActive) {
            this.statValEl.textContent = profile.psfLut.isDonut ? 'PSF (Donut)' : 'PSF 1 fonte';
            this.statValEl.classList.add('tone-cyan');
            return;
        }

        const pct = profile.dipPercent;
        if (pct < 0.5) {
            this.statValEl.textContent = '0% (fundido)';
            this.statValEl.classList.add('tone-rose');
        } else {
            this.statValEl.textContent = `${pct.toFixed(1)}%`;
            if (profile.resolutionStatus === 'resolved') {
                this.statValEl.classList.add('tone-emerald');
            } else if (profile.resolutionStatus === 'limit') {
                this.statValEl.classList.add('tone-accent');
            } else {
                this.statValEl.classList.add('tone-rose');
            }
        }
    }

    render() {
        if (!this.ctx || !this.width || !this.height || !this._lastData) return;

        const { ctx, width, height, dpr } = this;
        const { profile, lambdaNm, dualActive } = this._lastData;
        const tc = getThemeColors();
        const isLight = tc.theme === 'light';

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const padL = 8;
        const padR = 8;
        const padT = 20;
        const padB = 18;
        const plotW = Math.max(20, width - padL - padR);
        const plotH = Math.max(20, height - padT - padB);

        const thetaMax = profile.thetaMax || 1;
        const mapX = (th) => padL + ((th + thetaMax) / (2 * thetaMax)) * plotW;
        const mapY = (val) => padT + (1 - Math.max(0, Math.min(1.06, val))) * plotH;

        // 1. Grade horizontal e eixo de base
        ctx.strokeStyle = tc.plotGrid;
        ctx.lineWidth = 1;
        for (const frac of [0.25, 0.5, 0.75]) {
            const gy = mapY(frac);
            ctx.beginPath();
            ctx.moveTo(padL, gy);
            ctx.lineTo(width - padR, gy);
            ctx.stroke();
        }

        // Eixo horizontal de base (I = 0) e eixo central (θ = 0)
        ctx.strokeStyle = tc.plotAxis;
        ctx.beginPath();
        ctx.moveTo(padL, mapY(0));
        ctx.lineTo(width - padR, mapY(0));
        ctx.stroke();

        ctx.save();
        ctx.strokeStyle = tc.plotGrid;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(mapX(0), padT);
        ctx.lineTo(mapX(0), mapY(0));
        ctx.stroke();
        ctx.restore();

        // 2. Linha de referência do critério de Rayleigh (vale = 26,5% → nível 0,735)
        if (dualActive) {
            const rayleighLevelY = mapY(0.735);
            ctx.save();
            ctx.strokeStyle = isLight ? 'rgba(180, 83, 9, 0.35)' : 'rgba(250, 204, 21, 0.30)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(padL, rayleighLevelY);
            ctx.lineTo(width - padR, rayleighLevelY);
            ctx.stroke();

            ctx.fillStyle = tc.plotText;
            ctx.font = '500 8.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'right';
            ctx.fillText('73.5%', width - padR - 2, rayleighLevelY - 3);
            ctx.restore();
        }

        // 3. Marcadores verticais das posições ±Δθ/2 (ou ±θ_R para 1 fonte)
        ctx.save();
        ctx.font = '600 8.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        if (dualActive) {
            const halfSep = profile.sepArcsec * 0.5;
            const xA = mapX(-halfSep);
            const xB = mapX(halfSep);
            const colorA = isLight ? '#b45309' : '#facc15';
            const colorB = tc.cyan;

            ctx.strokeStyle = isLight ? 'rgba(180, 83, 9, 0.38)' : 'rgba(250, 204, 21, 0.36)';
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(xA, padT);
            ctx.lineTo(xA, mapY(0));
            ctx.stroke();

            ctx.strokeStyle = isLight ? 'rgba(3, 105, 161, 0.38)' : 'rgba(56, 189, 248, 0.36)';
            ctx.beginPath();
            ctx.moveTo(xB, padT);
            ctx.lineTo(xB, mapY(0));
            ctx.stroke();
            ctx.setLineDash([]);

            if (Math.abs(xB - xA) >= 16) {
                ctx.fillStyle = colorA;
                ctx.fillText('A', xA, height - 4);
                ctx.fillStyle = colorB;
                ctx.fillText('B', xB, height - 4);
            }
        } else {
            const xR1 = mapX(-profile.rayleighArcsec);
            const xR2 = mapX(profile.rayleighArcsec);
            ctx.strokeStyle = tc.plotAxis;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(xR1, padT + 6);
            ctx.lineTo(xR1, mapY(0));
            ctx.moveTo(xR2, padT + 6);
            ctx.lineTo(xR2, mapY(0));
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.fillStyle = tc.plotText;
            ctx.fillText('−θ_R', xR1, height - 4);
            ctx.fillText('+θ_R', xR2, height - 4);
        }
        ctx.restore();

        // 4. Curvas individuais tracejadas I_A(θ) e I_B(θ)
        const { theta, intensityA, intensityB, intensityTotal } = profile;
        const n = theta.length;

        const strokeCurve = (arr, color, lineWidth, dashed = false) => {
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = lineWidth;
            if (dashed) ctx.setLineDash([4, 3]);
            ctx.beginPath();
            for (let i = 0; i < n; i++) {
                const x = mapX(theta[i]);
                const y = mapY(arr[i]);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.restore();
        };

        if (dualActive) {
            const colA = isLight ? 'rgba(180, 83, 9, 0.72)' : 'rgba(250, 204, 21, 0.68)';
            const colB = isLight ? 'rgba(3, 105, 161, 0.72)' : 'rgba(56, 189, 248, 0.68)';
            strokeCurve(intensityA, colA, 1.25, true);
            strokeCurve(intensityB, colB, 1.25, true);
        }

        // 5. Preenchimento sutil e curva somada sólida I_total(θ)
        const spec = spectralStrokeForTheme(lambdaNm, isLight);

        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
            const x = mapX(theta[i]);
            const y = mapY(intensityTotal[i]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.lineTo(mapX(theta[n - 1]), mapY(0));
        ctx.lineTo(mapX(theta[0]), mapY(0));
        ctx.closePath();

        const areaGrad = ctx.createLinearGradient(0, padT, 0, mapY(0));
        areaGrad.addColorStop(0, spec.fillTop);
        areaGrad.addColorStop(1, spec.fillBot);
        ctx.fillStyle = areaGrad;
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = spec.solid;
        ctx.lineWidth = 2.0;
        if (!isLight) {
            ctx.shadowColor = spec.solid;
            ctx.shadowBlur = 5;
        }
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
            const x = mapX(theta[i]);
            const y = mapY(intensityTotal[i]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();

        // 6. Indicador do vale central no eixo θ = 0
        if (dualActive && profile.dipFraction > 0.015) {
            const cx = mapX(0);
            const yPeak = mapY(profile.peakNearStarNormalized);
            const yValley = mapY(profile.centerNormalized);
            let dipColor = tc.rose;
            if (profile.resolutionStatus === 'resolved') dipColor = tc.emerald;
            else if (profile.resolutionStatus === 'limit') dipColor = isLight ? '#b45309' : '#facc15';

            ctx.save();
            ctx.strokeStyle = dipColor;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(cx, yPeak);
            ctx.lineTo(cx, yValley);
            ctx.stroke();

            ctx.fillStyle = dipColor;
            ctx.beginPath();
            ctx.arc(cx, yValley, 2.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        // 7. Barra de referência de largura θ_R no canto superior esquerdo + escala inferior
        const rBarPx = Math.max(8, Math.min(plotW * 0.42, (profile.rayleighArcsec / (2 * thetaMax)) * plotW));
        const bx1 = padL + 4;
        const bx2 = bx1 + rBarPx;
        const by = 9;

        ctx.save();
        ctx.strokeStyle = tc.plotText;
        ctx.fillStyle = tc.plotText;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(bx1, by);
        ctx.lineTo(bx2, by);
        ctx.moveTo(bx1, by - 2.5);
        ctx.lineTo(bx1, by + 2.5);
        ctx.moveTo(bx2, by - 2.5);
        ctx.lineTo(bx2, by + 2.5);
        ctx.stroke();

        ctx.font = '600 8.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`θ_R=${profile.rayleighArcsec.toFixed(2)}" · ${lambdaNm} nm`, bx2 + 5, by + 3);

        ctx.font = '500 8.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`−${thetaMax.toFixed(1)}"`, padL + 1, height - 4);
        ctx.textAlign = 'right';
        ctx.fillText(`+${thetaMax.toFixed(1)}"`, width - padR - 1, height - 4);
        ctx.restore();

        ctx.restore();
    }

    destroy() {
        window.removeEventListener('resize', this._onResize);
        if (this._unsubTheme) this._unsubTheme();
        if (this._resizeObserver) this._resizeObserver.disconnect();
    }
}
