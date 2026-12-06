/**
 * diffraction-model.js — Etapa 3A: Difração Física, Critério de Rayleigh e PSF Desfocada
 *
 * Módulo matemático puro (sem dependências de DOM):
 *  - Funções de Bessel J0(x) e J1(x) em JS puro (precisão ~1e-8)
 *  - PSF de Airy exata para abertura circular (ε = 0) e anular (ε = Ds/Do)
 *  - LUT radial 1D de 128 pontos da PSF desfocada via quadratura Gauss-Legendre
 *    de Fresnel/Lommel com transição suave para o disco/anel geométrico ("donut" Newtoniano)
 *  - Perfil 1D somado para estrela binária com profundidade exata do vale central (~26,5% em θ_R)
 *  - Conversão espectral aproximada comprimento de onda λ (400–700 nm) → RGB
 */

export const BESSEL_J1_FIRST_ZERO = 3.8317059702075125;
export const RAYLEIGH_FACTOR = BESSEL_J1_FIRST_ZERO / Math.PI; // ≈ 1.2196698913
export const PSF_LUT_SIZE = 128;

// Fator de calibração entre o erro de foco macroscópico na bancada (mm) e a OPD em ondas
// na ocular, preservando a escala física exata W ∝ ΔL · D_ef² / (8 f_o² λ).
export const BENCH_DEFOCUS_WAVE_SCALE = 0.055;

/**
 * Função de Bessel de primeira espécie J0(x).
 * Aproximação racional (Hart/Press) com precisão relativa ~1e-8 em todo ℝ.
 */
export function besselJ0(x) {
    const ax = Math.abs(x);
    if (ax === 0) return 1.0;
    if (ax < 8.0) {
        const y = x * x;
        const ans1 = 57568490574.0 + y * (
            -13362590354.0 + y * (
                651619640.7 + y * (
                    -11214424.18 + y * (
                        77392.33017 + y * (-184.9052456)
                    )
                )
            )
        );
        const ans2 = 57568490411.0 + y * (
            1029532985.0 + y * (
                9494680.718 + y * (
                    59272.64853 + y * (
                        267.8532712 + y * 1.0
                    )
                )
            )
        );
        return ans1 / ans2;
    }
    const z = 8.0 / ax;
    const y = z * z;
    const xx = ax - 0.785398164;
    const ans1 = 1.0 + y * (
        -0.1098628627e-2 + y * (
            0.2734510407e-4 + y * (
                -0.2073370639e-5 + y * 0.2093887211e-6
            )
        )
    );
    const ans2 = -0.1562499995e-1 + y * (
        0.1430488765e-3 + y * (
            -0.6911147651e-5 + y * (
                0.7621095161e-6 - y * 0.934945152e-7
            )
        )
    );
    return Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * ans1 - z * Math.sin(xx) * ans2);
}

/**
 * Função de Bessel de primeira espécie J1(x).
 * Aproximação racional (Hart/Press) com precisão relativa ~1e-8 em todo ℝ.
 */
export function besselJ1(x) {
    const ax = Math.abs(x);
    let ans;
    if (ax < 8.0) {
        const y = x * x;
        const ans1 = x * (
            72362614232.0 + y * (
                -7895059235.0 + y * (
                    242396853.1 + y * (
                        -2972611.439 + y * (
                            15704.48260 + y * (-30.16036606)
                        )
                    )
                )
            )
        );
        const ans2 = 144725228442.0 + y * (
            2300535178.0 + y * (
                18583304.74 + y * (
                    99447.43394 + y * (
                        376.9991397 + y * 1.0
                    )
                )
            )
        );
        ans = ans1 / ans2;
    } else {
        const z = 8.0 / ax;
        const y = z * z;
        const xx = ax - 2.356194491;
        const ans1 = 1.0 + y * (
            0.183105e-2 + y * (
                -0.3516396496e-4 + y * (
                    0.2457520174e-5 + y * (-0.240337019e-6)
                )
            )
        );
        const ans2 = 0.04687499995 + y * (
            -0.2002690873e-3 + y * (
                0.8449199096e-5 + y * (
                    -0.88228987e-6 + y * 0.105787412e-6
                )
            )
        );
        ans = Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * ans1 - z * Math.sin(xx) * ans2);
        if (x < 0) ans = -ans;
    }
    return ans;
}

/**
 * Calcula 2*J1(x)/x de forma estável próximo a x = 0.
 */
function jinc2(x) {
    const ax = Math.abs(x);
    if (ax < 1e-5) {
        const x2 = x * x;
        return 1.0 - x2 * 0.125 + x2 * x2 / 192.0;
    }
    return (2.0 * besselJ1(ax)) / ax;
}

/**
 * PSF de Airy exata em foco para abertura circular (ε = 0) ou anular (0 < ε < 0.95).
 * Normalizada para I(0; ε) = 1.
 *
 * I(u; ε) = [1 / (1 - ε²)²] · [2 J1(u)/u - ε² · 2 J1(εu)/(εu)]²
 */
export function airyPsfInFocus(u, obstructionRatio = 0) {
    const eps = Math.max(0, Math.min(0.92, Number(obstructionRatio) || 0));
    const au = Math.abs(u);
    if (eps <= 1e-6) {
        const a = jinc2(au);
        return a * a;
    }
    const eps2 = eps * eps;
    const amp = (jinc2(au) - eps2 * jinc2(eps * au)) / (1.0 - eps2);
    return amp * amp;
}

/**
 * Gera nós e pesos de quadratura de Gauss-Legendre em [-1, 1] (executa 1x no boot).
 */
function computeGaussLegendre(n) {
    const nodes = new Float64Array(n);
    const weights = new Float64Array(n);
    const half = Math.floor((n + 1) / 2);

    for (let i = 0; i < half; i++) {
        let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5));
        let pp = 1;
        for (let iter = 0; iter < 10; iter++) {
            let p1 = 1.0;
            let p2 = 0.0;
            for (let j = 1; j <= n; j++) {
                const p3 = p2;
                p2 = p1;
                p1 = ((2.0 * j - 1.0) * z * p2 - (j - 1.0) * p3) / j;
            }
            pp = n * (z * p1 - p2) / (z * z - 1.0);
            const dz = p1 / pp;
            z -= dz;
            if (Math.abs(dz) < 1e-15) break;
        }
        const w = 2.0 / ((1.0 - z * z) * pp * pp);
        nodes[i] = -z;
        nodes[n - 1 - i] = z;
        weights[i] = w;
        weights[n - 1 - i] = w;
    }
    return { nodes, weights };
}

const GL64 = computeGaussLegendre(64);

/**
 * Converte desvio axial efetivo ΔL (mm) em aberração de frente de onda W (em ondas λ).
 *
 * W = κ · (ΔL · D_ef²) / (8 · f_o² · λ)
 */
export function computeDefocusWaves(defocusMm, effectiveApertureMm, foMm, lambdaNm = 550) {
    const dL = Number(defocusMm) || 0;
    if (Math.abs(dL) < 1e-6) return 0;
    const D = Math.max(5, Number(effectiveApertureMm) || 84);
    const f = Math.max(50, Number(foMm) || 700);
    const lambdaMm = Math.max(300, Number(lambdaNm) || 550) * 1e-6;
    const rawWaves = (dL * D * D) / (8.0 * f * f * lambdaMm);
    return rawWaves * BENCH_DEFOCUS_WAVE_SCALE;
}

/**
 * Limite angular de Rayleigh exato (em segundos de arco):
 * θ_R = (j_{1,1} / π) · (λ / D_ef) · 206265 ≈ 1.2197 · (λ / D_ef) · 206265
 */
export function computeRayleighArcsec(effectiveApertureMm, lambdaNm = 550) {
    const D_m = Math.max(1e-3, (Number(effectiveApertureMm) || 84) * 1e-3);
    const lambda_m = Math.max(300, Number(lambdaNm) || 550) * 1e-9;
    return RAYLEIGH_FACTOR * (lambda_m / D_m) * 206265.0;
}

function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

function sigmoid(x) {
    if (x >= 20) return 1;
    if (x <= -20) return 0;
    return 1 / (1 + Math.exp(-x));
}

/**
 * Avalia o disco/anel geométrico desfocado suavizado com conservação exata de energia
 * ∫_0^∞ I(u) u du = 2 / (1 - ε²), reproduzindo o "donut" oco Newtoniano em ε > 0.
 */
function buildGeometricAnnulusValues(uGrid, absW, eps) {
    const n = uGrid.length;
    const vals = new Float64Array(n);
    const uOut = 4.0 * Math.PI * absW;
    const uIn = eps * uOut;
    const edgeSoft = Math.max(1.25, Math.min(2.6, 0.95 + 0.18 * Math.sqrt(absW)));
    const hasHole = eps > 0.02;

    let energyIntegral = 0;
    const du = n > 1 ? (uGrid[1] - uGrid[0]) : 1;

    for (let i = 0; i < n; i++) {
        const u = uGrid[i];
        const outerMask = sigmoid((uOut - u) / edgeSoft);
        const innerMask = hasHole ? sigmoid((u - uIn) / edgeSoft) : 1.0;

        // Sutil ondulação de Fresnel nas bordas do disco/anel
        const dOuter = uOut - u;
        const outerRipple = (dOuter > -2 && dOuter < 14)
            ? (1.0 + 0.12 * Math.cos(1.35 * Math.max(0, dOuter)) * Math.exp(-Math.abs(dOuter) * 0.24))
            : 1.0;
        let innerRipple = 1.0;
        if (hasHole) {
            const dInner = u - uIn;
            if (dInner > -2 && dInner < 12) {
                innerRipple = 1.0 + 0.10 * Math.cos(1.35 * Math.max(0, dInner)) * Math.exp(-Math.abs(dInner) * 0.26);
            }
        }

        const v = Math.max(0, outerMask * innerMask * outerRipple * innerRipple);
        vals[i] = v;
        if (i > 0) {
            energyIntegral += 0.5 * (vals[i - 1] * uGrid[i - 1] + v * u) * du;
        }
    }

    const targetEnergy = 2.0 / Math.max(0.05, 1.0 - eps * eps);
    const scale = energyIntegral > 1e-12 ? (targetEnergy / energyIntegral) : 0;
    for (let i = 0; i < n; i++) {
        vals[i] *= scale;
    }
    return vals;
}

// Cache LRU pequeno para evitar recalcular LUTs idênticas entre renderizações
const LUT_CACHE_MAX = 24;
const lutCache = new Map();

/**
 * Constrói uma LUT radial 1D de 128 pontos da PSF física I(u; W, ε).
 *  - Para |W| < 1e-3: fórmula analítica exata de Airy (circular ou anular)
 *  - Perto do foco: integral de Fresnel/Lommel via quadratura Gauss-Legendre 64 pontos
 *  - Transição suave (smoothstep) para o disco/anel geométrico conservando energia
 *    (reproduzindo o "donut" oco Newtoniano em aberturas anulares ε > 0)
 */
export function buildDefocusedPsfLut(defocusWaves = 0, obstructionRatio = 0, options = {}) {
    const absW = Math.min(18.0, Math.abs(Number(defocusWaves) || 0));
    const eps = Math.max(0, Math.min(0.92, Number(obstructionRatio) || 0));
    const size = options.size || PSF_LUT_SIZE;
    const defaultUMax = Math.max(18.0, 4.0 * Math.PI * absW + 14.0);
    const uMax = options.uMax ? Math.max(10.0, options.uMax) : defaultUMax;

    const cacheKey = `${absW.toFixed(3)}|${eps.toFixed(3)}|${uMax.toFixed(2)}|${size}`;
    const cached = lutCache.get(cacheKey);
    if (cached) return cached;

    const lut = new Float32Array(size);
    const uGrid = new Float64Array(size);
    const du = uMax / (size - 1);
    for (let i = 0; i < size; i++) {
        uGrid[i] = i * du;
    }

    if (absW < 1e-3) {
        for (let i = 0; i < size; i++) {
            lut[i] = airyPsfInFocus(uGrid[i], eps);
        }
    } else {
        // Transição suave entre a integral de Fresnel/Lommel próxima ao foco e o
        // disco/anel geométrico desfocado em maiores desvios, suprimindo o ponto
        // monocromático de Arago em u = 0 e revelando o "donut" oco Newtoniano.
        const geoStart = eps > 0.08 ? 1.15 : 1.5;
        const geoEnd = eps > 0.08 ? 2.05 : 2.7;
        const blendToGeo = smoothstep(geoStart, geoEnd, absW);
        let lommelVals = null;
        let geoVals = null;

        if (blendToGeo < 1.0) {
            lommelVals = new Float32Array(size);
            const eps2 = eps * eps;
            const halfSum = 0.5 * (1.0 + eps2);
            const halfDiff = 0.5 * (1.0 - eps2);
            const alpha = Math.PI * absW * (1.0 - eps2);

            const nGL = GL64.nodes.length;
            const rhoArr = new Float64Array(nGL);
            const wCos = new Float64Array(nGL);
            const wSin = new Float64Array(nGL);

            for (let k = 0; k < nGL; k++) {
                const xi = GL64.nodes[k];
                const wk = 0.5 * GL64.weights[k];
                const t = halfSum + halfDiff * xi;
                rhoArr[k] = Math.sqrt(Math.max(0, t));
                const phase = alpha * xi;
                wCos[k] = wk * Math.cos(phase);
                wSin[k] = wk * Math.sin(phase);
            }

            for (let i = 0; i < size; i++) {
                const u = uGrid[i];
                let re = 0;
                let im = 0;
                for (let k = 0; k < nGL; k++) {
                    const j0 = besselJ0(u * rhoArr[k]);
                    re += wCos[k] * j0;
                    im += wSin[k] * j0;
                }
                lommelVals[i] = re * re + im * im;
            }
        }

        if (blendToGeo > 0.0) {
            geoVals = buildGeometricAnnulusValues(uGrid, absW, eps);
        }

        for (let i = 0; i < size; i++) {
            const vL = lommelVals ? lommelVals[i] : 0;
            const vG = geoVals ? geoVals[i] : 0;
            lut[i] = vL * (1.0 - blendToGeo) + vG * blendToGeo;
        }
    }

    let peakValue = 0;
    let peakIndex = 0;
    for (let i = 0; i < size; i++) {
        if (lut[i] > peakValue) {
            peakValue = lut[i];
            peakIndex = i;
        }
    }

    const result = {
        lut,
        size,
        uMax,
        du,
        peakValue,
        peakU: peakIndex * du,
        centerValue: lut[0],
        defocusWaves: absW,
        obstructionRatio: eps,
        isDonut: eps > 0.08 && absW >= 1.2 && lut[0] < peakValue * 0.45
    };

    if (lutCache.size >= LUT_CACHE_MAX) {
        const firstKey = lutCache.keys().next().value;
        lutCache.delete(firstKey);
    }
    lutCache.set(cacheKey, result);
    return result;
}

/**
 * Amostra a LUT radial com interpolação linear (retorna 0 para u >= uMax).
 */
export function samplePsfLut(psfLut, u) {
    const au = Math.abs(u);
    if (au >= psfLut.uMax) return 0;
    const fIdx = au / psfLut.du;
    const idx = fIdx | 0;
    if (idx >= psfLut.size - 1) return psfLut.lut[psfLut.size - 1];
    const frac = fIdx - idx;
    return psfLut.lut[idx] + (psfLut.lut[idx + 1] - psfLut.lut[idx]) * frac;
}

/**
 * Calcula o perfil 1D somado de intensidade I(θ) = I_A(θ) + I_B(θ) para estrela binária
 * (ou perfil PSF de 1 fonte quando showDualPoints = false) e a profundidade exata do vale central.
 *
 * Em foco (W = 0, ε = 0) com Δθ = θ_R:
 *   dipFraction ≈ 0.2650 (26,5% abaixo dos picos — critério exato de Rayleigh).
 */
export function computeBinaryProfile1D({
    sepArcsec = 10.0,
    rayleighArcsec = 1.65,
    defocusWaves = 0,
    obstructionRatio = 0,
    showDualPoints = true,
    sampleCount = 161
} = {}) {
    const safeRayleigh = Math.max(0.05, Number(rayleighArcsec) || 1.65);
    const safeSep = Math.max(0, Number(sepArcsec) || 0);
    const halfSep = showDualPoints ? safeSep * 0.5 : 0;
    const absW = Math.abs(Number(defocusWaves) || 0);
    const eps = Math.max(0, Math.min(0.92, Number(obstructionRatio) || 0));

    // Garante número ímpar de amostras para que o índice central seja exatamente θ = 0
    const count = sampleCount % 2 === 1 ? sampleCount : sampleCount + 1;
    const midIdx = (count - 1) >> 1;

    const uPerArcsec = BESSEL_J1_FIRST_ZERO / safeRayleigh;
    const psfLut = buildDefocusedPsfLut(absW, eps);
    const evalPsf = (u) => (absW < 1e-3 ? airyPsfInFocus(u, eps) : samplePsfLut(psfLut, u));
    const blurRadiusArcsec = (4.0 * Math.PI * absW) / uPerArcsec;

    const marginArcsec = Math.max(
        2.35 * safeRayleigh,
        Math.min(18.0 * safeRayleigh, blurRadiusArcsec * 1.25 + 1.4 * safeRayleigh)
    );
    const thetaMax = Math.max(2.6 * safeRayleigh, halfSep + marginArcsec);

    const theta = new Float32Array(count);
    const intensityA = new Float32Array(count);
    const intensityB = new Float32Array(count);
    const intensityTotal = new Float32Array(count);

    let globalPeak = 0;
    for (let i = 0; i < count; i++) {
        const th = -thetaMax + (2.0 * thetaMax * i) / (count - 1);
        theta[i] = th;

        let iA;
        let iB = 0;
        if (showDualPoints) {
            iA = evalPsf(Math.abs(th + halfSep) * uPerArcsec);
            iB = evalPsf(Math.abs(th - halfSep) * uPerArcsec);
        } else {
            iA = evalPsf(Math.abs(th) * uPerArcsec);
        }

        const tot = iA + iB;
        intensityA[i] = iA;
        intensityB[i] = iB;
        intensityTotal[i] = tot;
        if (tot > globalPeak) globalPeak = tot;
    }

    const normScale = globalPeak > 1e-12 ? (1.0 / globalPeak) : 1.0;

    // Medição física do vale central SEMPRE exatamente em θ = 0 (midIdx), livre de
    // resolução espúria (rejeita inversão de contraste de Fresnel e "donuts" sobrepostos
    // sem nunca confundir o centro oco de um donut com o vale entre as duas estrelas).
    let dipFraction = 0;
    const valleyAtMid = intensityTotal[midIdx];
    let centerIntensity = valleyAtMid;
    let peakNearStar = valleyAtMid;

    if (showDualPoints && globalPeak > 1e-12) {
        const maxSearchTheta = Math.max(
            halfSep + 0.6 * safeRayleigh,
            halfSep + blurRadiusArcsec * 1.15 + 0.5 * safeRayleigh
        );
        let rightPeak = 0;
        let iBAtPeak = 0;
        let iAAtPeak = 0;

        for (let i = midIdx + 1; i < count; i++) {
            if (theta[i] > maxSearchTheta) break;
            if (intensityTotal[i] > rightPeak) {
                rightPeak = intensityTotal[i];
                iBAtPeak = intensityB[i];
                iAAtPeak = intensityA[i];
            }
        }

        // Também avalia exatamente em θ = +Δθ/2 para eliminar erro de grade discreta no limite de Rayleigh
        const exactIB = evalPsf(0);
        const exactIA = evalPsf(safeSep * uPerArcsec);
        const exactTot = exactIA + exactIB;
        if (exactTot >= rightPeak) {
            rightPeak = exactTot;
            iBAtPeak = exactIB;
            iAAtPeak = exactIA;
        }

        peakNearStar = Math.max(rightPeak, valleyAtMid);

        // Dois discos/donuts desfocados sobrepõem-se em θ = 0 quando o raio efetivo excede Δθ/2
        // (no regime geométrico |W| >= 1.35 o raio é 4π|W|; no regime Fresnel o núcleo efetivo é ~0.55·4π|W|)
        const singleStarCompletelyOverlaps = absW >= 1.35
            ? blurRadiusArcsec > halfSep * 1.02
            : (absW >= 0.85 && blurRadiusArcsec * 0.55 > halfSep);
        const peakIsSignificant = rightPeak >= globalPeak * 0.35;
        const defocusWeight = smoothstep(0.02, 0.25, absW);
        const peakRef = rightPeak * (1.0 - defocusWeight) + iBAtPeak * defocusWeight;
        const starBDominatesOwnPeak = iBAtPeak > iAAtPeak && peakRef > valleyAtMid;

        if (!singleStarCompletelyOverlaps && peakIsSignificant && starBDominatesOwnPeak) {
            // Em foco (W = 0): coincide exatamente com (I_pico - I_0) / I_pico (0% abaixo de Sparrow,
            // crescimento suave até 26,50% em Δθ = θ_R). Sob desfoque (W > 0): desconta a contribuição
            // cruzada do lóbulo lateral de A sobre o pico de B, garantindo degradação monotônica.
            dipFraction = Math.max(0, Math.min(1, (peakRef - valleyAtMid) / peakRef));
        }
    }

    // Normaliza as séries para [0, 1] pelo pico global para plotagem limpa
    const normA = new Float32Array(count);
    const normB = new Float32Array(count);
    const normTotal = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        normA[i] = intensityA[i] * normScale;
        normB[i] = intensityB[i] * normScale;
        normTotal[i] = intensityTotal[i] * normScale;
    }

    let resolutionStatus = 'unresolved';
    if (showDualPoints) {
        if (dipFraction >= 0.30) {
            resolutionStatus = 'resolved';
        } else if (dipFraction >= 0.16) {
            resolutionStatus = 'limit';
        }
    }

    return {
        theta,
        intensityA: normA,
        intensityB: normB,
        intensityTotal: normTotal,
        rawPeak: globalPeak,
        centerNormalized: centerIntensity * normScale,
        peakNearStarNormalized: peakNearStar * normScale,
        dipFraction,
        dipPercent: dipFraction * 100.0,
        resolutionStatus,
        thetaMax,
        sepArcsec: safeSep,
        rayleighArcsec: safeRayleigh,
        defocusWaves: absW,
        obstructionRatio: eps,
        psfLut
    };
}

/**
 * Converte comprimento de onda visível λ (400–700 nm) em cor RGB sRGB + nome da faixa.
 * Curva suave baseada na aproximação perceptual de Bruton com atenuação suave nas extremidades.
 */
export function wavelengthToRgb(lambdaNm) {
    const wl = Math.max(380, Math.min(750, Number(lambdaNm) || 550));
    let r = 0;
    let g = 0;
    let b = 0;

    if (wl >= 380 && wl < 440) {
        r = -(wl - 440) / (440 - 380);
        g = 0.0;
        b = 1.0;
    } else if (wl >= 440 && wl < 490) {
        r = 0.0;
        g = (wl - 440) / (490 - 440);
        b = 1.0;
    } else if (wl >= 490 && wl < 510) {
        r = 0.0;
        g = 1.0;
        b = -(wl - 510) / (510 - 490);
    } else if (wl >= 510 && wl < 580) {
        r = (wl - 510) / (580 - 510);
        g = 1.0;
        b = 0.0;
    } else if (wl >= 580 && wl < 645) {
        r = 1.0;
        g = -(wl - 645) / (645 - 580);
        b = 0.0;
    } else {
        r = 1.0;
        g = 0.0;
        b = 0.0;
    }

    // Atenuação perceptual nas bordas do espectro (mantida legível na UI)
    let factor = 1.0;
    if (wl < 420) {
        factor = 0.58 + 0.42 * (wl - 380) / (420 - 380);
    } else if (wl > 660) {
        factor = 0.58 + 0.42 * (750 - wl) / (750 - 660);
    }

    const gamma = 0.82;
    const R = Math.round(255 * Math.pow(Math.max(0, r * factor), gamma));
    const G = Math.round(255 * Math.pow(Math.max(0, g * factor), gamma));
    const B = Math.round(255 * Math.pow(Math.max(0, b * factor), gamma));
    const toHex = (c) => c.toString(16).padStart(2, '0');
    const hex = `#${toHex(R)}${toHex(G)}${toHex(B)}`;

    let bandLabel = 'Verde-amarelo';
    if (wl < 435) bandLabel = 'Violeta';
    else if (wl < 475) bandLabel = 'Azul';
    else if (wl < 505) bandLabel = 'Ciano';
    else if (wl < 545) bandLabel = 'Verde';
    else if (wl < 570) bandLabel = 'Verde-amarelo';
    else if (wl < 595) bandLabel = 'Amarelo';
    else if (wl < 630) bandLabel = 'Laranja';
    else bandLabel = 'Vermelho';

    return {
        r: R,
        g: G,
        b: B,
        rNorm: R / 255,
        gNorm: G / 255,
        bNorm: B / 255,
        hex,
        css: `rgb(${R}, ${G}, ${B})`,
        bandLabel
    };
}
