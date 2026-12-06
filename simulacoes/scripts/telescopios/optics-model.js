/**
 * optics-model.js — Modelo Geométrico, Difração de Rayleigh e Aberração Cromática
 *
 * Módulo puro (sem dependências de DOM) para Refrator Kepleriano e Refletor Newtoniano.
 * Todas as dimensões físicas estão em milímetros (mm), exceto angularSepArcsec (arcsec)
 * e lambdaNm (nm).
 */

import {
    RAYLEIGH_FACTOR,
    computeRayleighArcsec,
    computeDefocusWaves,
    computeBinaryProfile1D
} from './diffraction-model.js';

export const LIMITS = Object.freeze({
    fo: { min: 300, max: 1200, step: 10 },
    Do: { min: 40, max: 250, step: 5 },
    fe: { min: 10, max: 150, step: 2 },
    L: { min: 300, max: 1450, step: 1 },
    d1: { min: 200, max: 1100, step: 2 },
    d2: { min: 80, max: 450, step: 2 },
    Ds: { min: 15, max: 90, step: 1 },
    angularSepArcsec: { min: 0.3, max: 30.0, step: 0.01 },
    lambdaNm: { min: 400, max: 700, step: 10 }
});

export const DEFAULTS = Object.freeze({
    mode: 'refractor',
    fo: 700,
    Do: 120,
    fe: 50,
    L: 750,
    d1: 540,
    d2: 210,
    Ds: 44,
    angularSepArcsec: 10.0,
    lambdaNm: 550,
    chromaticMode: 'ideal',
    showDualPoints: true,
    showGuides: true,
    showVirtualRays: true,
    focusSnap: true,
    beamFill: true,
    animateLight: true,
    showWavefronts: false,
    target: 'binary',
    layoutMode: 'split',
    showReferenceFov: true,
    showReticle: false,
    invertEyepiece: true
});

export const EYE_PUPIL_MM = 6.0;
export const EYEPIECE_AFOV_DEG = 52.0;
export const REFERENCE_LAMBDA_NM = 550;

export const CROWN_ABBE_NUMBER = 58.0; // Vidro Crown típico (V_d ≈ 58)
export const CHROMATIC_WAVELENGTHS_NM = Object.freeze({
    R: 656, // Linha C (Hα)
    G: 550, // Verde de referência (pico fotópico)
    B: 486  // Linha F (Hβ)
});

export const CHROMATIC_MODES = Object.freeze({
    ideal: {
        id: 'ideal',
        label: 'Ideal',
        shortLabel: 'Ideal (Sem CA)',
        abbeEffective: Infinity,
        dispersionScale: 0,
        description: 'Objetiva ideal / apocromática sem dispersão longitudinal (Δf = 0).'
    },
    achromat: {
        id: 'achromat',
        label: 'Acromático',
        shortLabel: 'Doublet Acromático',
        abbeEffective: CROWN_ABBE_NUMBER * 4.0,
        dispersionScale: 0.25,
        description: 'Doublet Crown + Flint: reduz ~4× a dispersão primária, restando leve espectro secundário.'
    },
    singlet: {
        id: 'singlet',
        label: 'Lente Simples',
        shortLabel: 'Simples (Crown V_d ≈ 58)',
        abbeEffective: CROWN_ABBE_NUMBER,
        dispersionScale: 1.0,
        description: 'Lente simples de vidro Crown (V_d ≈ 58): Δf_{R−B} ≈ f₀ / V_d com forte halo cromático.'
    }
});

export const FOCUS_TOLERANCE_MM = 2.5;
export const FOCUS_SNAP_THRESHOLD_MM = 8.0;

export { RAYLEIGH_FACTOR };

/**
 * Calcula os deslocamentos focais longitudinais δf_R, δf_G, δf_B (em mm).
 * No modo Refletor, espelhos possuem dispersão cromática primária estritamente nula.
 */
export function computeChromaticShifts(mode, chromaticMode, fo) {
    const modeKey = CHROMATIC_MODES[chromaticMode] ? chromaticMode : 'ideal';
    const modeMeta = CHROMATIC_MODES[modeKey];

    if (mode === 'reflector' || modeKey === 'ideal') {
        return {
            R: 0,
            G: 0,
            B: 0,
            spreadMm: 0,
            isActive: false,
            modeKey,
            modeMeta
        };
    }

    const baseSpread = fo / CROWN_ABBE_NUMBER;
    if (modeKey === 'achromat') {
        const dR = 0.11 * baseSpread;
        const dB = -0.14 * baseSpread;
        return {
            R: dR,
            G: 0,
            B: dB,
            spreadMm: dR - dB,
            isActive: true,
            modeKey,
            modeMeta
        };
    }

    // Lente simples de vidro Crown: Δf_{R-B} = f_o / V_d
    const halfSpread = 0.5 * baseSpread;
    return {
        R: halfSpread,
        G: 0,
        B: -halfSpread,
        spreadMm: baseSpread,
        isActive: true,
        modeKey,
        modeMeta
    };
}

function computeEffectiveMechDefocus(defocus, isChromaticActive) {
    if (isChromaticActive) {
        return Math.abs(defocus) <= 0.35 ? 0 : defocus;
    }
    const ad = Math.abs(defocus);
    if (ad <= FOCUS_TOLERANCE_MM) return 0;
    if (ad >= FOCUS_TOLERANCE_MM * 2.0) return defocus;
    const t = (ad - FOCUS_TOLERANCE_MM) / FOCUS_TOLERANCE_MM;
    const smooth = t * t * (3 - 2 * t);
    return Math.sign(defocus) * ad * smooth;
}

/**
 * Restringe um valor numérico ao intervalo [min, max].
 */
export function clampParam(key, value) {
    const lim = LIMITS[key];
    if (!lim) return value;
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULTS[key];
    return Math.min(lim.max, Math.max(lim.min, n));
}

/**
 * Mapeia a separação angular astronômica (0.5"–30.0") para um ângulo visual
 * calibrado pela magnificação, mantendo os feixes contidos no tubo e na ocular.
 */
export function mapPhysicalAngleToVisual(angularSepArcsec, absMagnification = 14) {
    const minA = LIMITS.angularSepArcsec.min;
    const maxA = LIMITS.angularSepArcsec.max;
    const t = Math.max(0, Math.min(1, (angularSepArcsec - minA) / (maxA - minA)));
    const maxFullRad = Math.min(0.052, 0.68 / Math.max(4, absMagnification));
    const minFullRad = Math.min(0.009, maxFullRad * 0.25);
    return minFullRad + (maxFullRad - minFullRad) * Math.pow(t, 0.72);
}

/**
 * Diâmetro visual da lente ocular para o diagrama da bancada (mm proporcionais).
 */
export function getEyepieceVisualDiameter(fe) {
    return Math.max(46, Math.min(96, fe * 0.65 + 42));
}

/**
 * Folga mínima do tubo Newtoniano entre o eixo óptico e a ocular lateral (mm).
 */
export function getMinTubeClearance(Do) {
    return Do * 0.5 + 24;
}

/**
 * Calcula o estado óptico geométrico completo para o arranjo atual.
 */
export function computeOpticalState(params) {
    const isReflector = params.mode === 'reflector';
    const focusTarget = params.fo + params.fe;
    const L = isReflector ? (params.d1 + params.d2) : params.L;
    const defocus = L - focusTarget;
    const isInFocus = Math.abs(defocus) <= FOCUS_TOLERANCE_MM;
    const magnification = -params.fo / params.fe;
    const absMagnification = Math.abs(magnification);
    const fNumber = params.fo / params.Do;
    const De = getEyepieceVisualDiameter(params.fe);

    const exitPupilOffset = params.fe * (1 + params.fe / params.fo);
    const visualExitPupilDist = Math.max(42, exitPupilOffset);

    const obstructionRatio = isReflector ? Math.min(0.95, params.Ds / params.Do) : 0;
    const beamWidthAtSecondary = isReflector
        ? params.Do * Math.abs(1 - params.d1 / params.fo)
        : 0;
    const isVignetted = isReflector && beamWidthAtSecondary > params.Ds + 0.5;

    const minTubeClearance = getMinTubeClearance(params.Do);
    const isTubeCleared = isReflector ? params.d2 >= minTubeClearance : true;
    const visualFullAngleRad = mapPhysicalAngleToVisual(params.angularSepArcsec, absMagnification);

    // Métricas observacionais (pupila de saída, campo real, Rayleigh e poder de coleta)
    const exitPupilMm = params.Do / absMagnification;
    const effectiveApertureMm = Math.min(params.Do, absMagnification * EYE_PUPIL_MM);
    const realFovDeg = EYEPIECE_AFOV_DEG / absMagnification;
    const realFovArcmin = realFovDeg * 60;
    const realFovArcsec = realFovDeg * 3600;
    const lambdaNm = clampParam('lambdaNm', params.lambdaNm ?? REFERENCE_LAMBDA_NM);
    const rayleighArcsec = computeRayleighArcsec(effectiveApertureMm, lambdaNm);
    const vignettingFactor = isVignetted
        ? Math.min(0.85, (beamWidthAtSecondary - params.Ds) / Math.max(1, beamWidthAtSecondary))
        : 0;
    const lightGatheringPower = Math.pow(effectiveApertureMm / EYE_PUPIL_MM, 2)
        * (1 - obstructionRatio * obstructionRatio)
        * (1 - vignettingFactor * 0.6);
    const maxUsefulMag = 2.0 * params.Do;
    const minUsefulMag = params.Do / EYE_PUPIL_MM;
    const isEmptyMagnification = absMagnification > maxUsefulMag;
    const isUnderMagnified = exitPupilMm > EYE_PUPIL_MM + 0.2;
    const defocusBlurArcsec = (params.Do / (2 * params.fo * params.fo)) * Math.abs(defocus) * 206265;

    // Etapa 3B: Aberração cromática longitudinal (estritamente 0 no Refletor)
    const chromatic = computeChromaticShifts(params.mode, params.chromaticMode ?? 'ideal', params.fo);
    const mechDefocusMm = computeEffectiveMechDefocus(defocus, chromatic.isActive);

    const channelDefocusMm = {
        R: mechDefocusMm - chromatic.R,
        G: mechDefocusMm - chromatic.G,
        B: mechDefocusMm - chromatic.B
    };
    const channelDefocusWaves = {
        R: computeDefocusWaves(channelDefocusMm.R, effectiveApertureMm, params.fo, CHROMATIC_WAVELENGTHS_NM.R),
        G: computeDefocusWaves(channelDefocusMm.G, effectiveApertureMm, params.fo, CHROMATIC_WAVELENGTHS_NM.G),
        B: computeDefocusWaves(channelDefocusMm.B, effectiveApertureMm, params.fo, CHROMATIC_WAVELENGTHS_NM.B)
    };
    const channelRayleighArcsec = {
        R: computeRayleighArcsec(effectiveApertureMm, CHROMATIC_WAVELENGTHS_NM.R),
        G: computeRayleighArcsec(effectiveApertureMm, CHROMATIC_WAVELENGTHS_NM.G),
        B: computeRayleighArcsec(effectiveApertureMm, CHROMATIC_WAVELENGTHS_NM.B)
    };

    let activeChromaticFocusChannel = null;
    if (chromatic.isActive) {
        if (Math.abs(defocus) <= 0.6) {
            activeChromaticFocusChannel = 'G';
        } else {
            const tol = Math.max(1.2, chromatic.spreadMm * 0.28);
            let bestKey = null;
            let bestErr = Infinity;
            for (const ch of ['B', 'G', 'R']) {
                const err = Math.abs(channelDefocusMm[ch]);
                if (err < bestErr) {
                    bestErr = err;
                    bestKey = ch;
                }
            }
            if (bestErr <= tol) activeChromaticFocusChannel = bestKey;
        }
    }

    // Etapa 3A: Difração física em λ e status de resolução pelo vale central real
    const defocusWaves = computeDefocusWaves(mechDefocusMm, effectiveApertureMm, params.fo, lambdaNm);
    const binaryProfile = computeBinaryProfile1D({
        sepArcsec: params.angularSepArcsec,
        rayleighArcsec,
        defocusWaves,
        obstructionRatio,
        showDualPoints: Boolean(params.showDualPoints),
        sampleCount: 121
    });
    const centralDipFraction = binaryProfile.dipFraction;
    const centralDipPercent = binaryProfile.dipPercent;
    const resolutionStatus = binaryProfile.resolutionStatus;

    let status = 'defocus';
    if (isVignetted || !isTubeCleared) {
        status = 'vignetted';
    } else if (isInFocus) {
        status = 'focus';
    }

    return {
        mode: params.mode,
        focusTarget,
        L,
        defocus,
        mechDefocusMm,
        isInFocus,
        magnification,
        absMagnification,
        fNumber,
        De,
        exitPupilOffset,
        visualExitPupilDist,
        obstructionRatio,
        beamWidthAtSecondary,
        isVignetted,
        minTubeClearance,
        isTubeCleared,
        visualFullAngleRad,
        exitPupilMm,
        effectiveApertureMm,
        realFovDeg,
        realFovArcmin,
        realFovArcsec,
        lambdaNm,
        rayleighArcsec,
        defocusWaves,
        centralDipFraction,
        centralDipPercent,
        lightGatheringPower,
        maxUsefulMag,
        minUsefulMag,
        isEmptyMagnification,
        isUnderMagnified,
        defocusBlurArcsec,
        vignettingFactor,
        chromaticMode: chromatic.modeKey,
        chromaticModeMeta: chromatic.modeMeta,
        isChromaticActive: chromatic.isActive,
        chromaticShifts: { R: chromatic.R, G: chromatic.G, B: chromatic.B },
        chromaticSpreadMm: chromatic.spreadMm,
        channelDefocusMm,
        channelDefocusWaves,
        channelRayleighArcsec,
        activeChromaticFocusChannel,
        resolutionStatus,
        status
    };
}

/**
 * Traçado espectral (R: 656 nm, G: 550 nm, B: 486 nm) para o Refrator Kepleriano.
 * Mostra o feixe branco paralelo entrando pela esquerda e se decompondo na objetiva
 * em três focos distintos F_B < F_G < F_R.
 */
export function traceRefractorChromaticRays(params, optState, options = {}) {
    const { fo, Do, fe, L } = params;
    const { De, visualExitPupilDist, chromaticShifts, chromaticSpreadMm } = optState;
    const halfDo = Do * 0.5;
    const halfDe = De * 0.5;

    const xStart = Math.min(-210, options.xIncomingStart ?? -210);
    const xExit = L + Math.max(155, visualExitPupilDist + 95);
    const yFracs = [-0.88, 0, 0.88];

    // Amplificação visual controlada para tornar F_B < F_G < F_R claramente legível na bancada
    // mantendo F_R sempre à esquerda da ocular quando em foco (evita sobreposição mesmo com fe pequeno)
    const maxPhysShift = Math.max(Math.abs(chromaticShifts.R), Math.abs(chromaticShifts.B));
    const maxVisShift = Math.min(fo * 0.12, fe * 0.56);
    const desiredGain = 4.6;
    const visualGain = maxPhysShift > 1e-6
        ? Math.min(desiredGain, maxVisShift / maxPhysShift)
        : 1.0;

    const defocus = L - (fo + fe);
    const chromBand = Math.max(12, chromaticSpreadMm * 1.5);
    const nearWeight = Math.exp(-((defocus / chromBand) ** 2));
    const exitGain = 1.0 + (visualGain - 1.0) * nearWeight;

    const incomingRays = yFracs.map((frac) => {
        const y1 = frac * halfDo;
        return {
            frac,
            isChief: frac === 0,
            incoming: { x1: xStart, y1, x2: 0, y2: y1 }
        };
    });

    const channelSpecs = [
        { id: 'B', lambdaNm: CHROMATIC_WAVELENGTHS_NM.B, label: 'F_B', colorHex: '#38bdf8', physShift: chromaticShifts.B },
        { id: 'G', lambdaNm: CHROMATIC_WAVELENGTHS_NM.G, label: 'F_G', colorHex: '#4ade80', physShift: chromaticShifts.G },
        { id: 'R', lambdaNm: CHROMATIC_WAVELENGTHS_NM.R, label: 'F_R', colorHex: '#f43f5e', physShift: chromaticShifts.R }
    ];

    const channels = channelSpecs.map((spec) => {
        const visShift = spec.physShift * visualGain;
        const fPhys = fo + spec.physShift;
        const fVis = Math.max(fo * 0.62, fo + visShift);
        const physDeltaLc = defocus - spec.physShift;
        const channelInFocus = Math.abs(physDeltaLc) <= 0.8;

        const rays = yFracs.map((frac) => {
            const y1 = frac * halfDo;
            const s1 = -y1 / fVis;
            const y2 = y1 + s1 * L;
            const clippedByEyepiece = Math.abs(y2) > halfDe;
            // Inclinação de saída coerente com o desvio físico real ΔL_c = ΔL - δf_c:
            // o canal focado (F_B, F_G ou F_R) emerge estritamente paralelo (s2 = 0).
            const s2 = (y1 * physDeltaLc * exitGain) / (fVis * fe);
            const yEnd = y2 + s2 * (xExit - L);

            let virtualBack = null;
            if (!channelInFocus && !clippedByEyepiece && frac !== 0) {
                const backLen = 135;
                virtualBack = {
                    x1: L,
                    y1: y2,
                    x2: L - backLen,
                    y2: y2 - s2 * backLen
                };
            }

            return {
                frac,
                isChief: frac === 0,
                incoming: { x1: xStart, y1, x2: 0, y2: y1 },
                internal: { x1: 0, y1, x2: L, y2 },
                exit: clippedByEyepiece ? null : { x1: L, y1: y2, x2: xExit, y2: yEnd },
                clipPoint: clippedByEyepiece ? { x: L, y: y2 } : null,
                virtualBack,
                clippedByEyepiece,
                s1,
                s2
            };
        });

        return {
            id: spec.id,
            lambdaNm: spec.lambdaNm,
            label: spec.label,
            colorHex: spec.colorHex,
            physicalShiftMm: spec.physShift,
            visualShiftMm: visShift,
            focalLengthMm: fPhys,
            visualFocalLengthMm: fVis,
            xFocus: fVis,
            rays
        };
    });

    const chB = channels[0];
    const chG = channels[1];
    const chR = channels[2];

    return {
        kind: 'refractor-chromatic',
        xStart,
        xObj: 0,
        xEye: L,
        xExit,
        xFb: chB.xFocus,
        xFg: chG.xFocus,
        xFr: chR.xFocus,
        xFe: L - fe,
        xExitPupil: L + optState.exitPupilOffset,
        halfDo,
        halfDe,
        physicalSpreadMm: chromaticSpreadMm,
        visualSpreadMm: chR.xFocus - chB.xFocus,
        visualAmplification: visualGain,
        isVisuallyAmplified: visualGain > 1.05 && chromaticSpreadMm > 0,
        incomingRays,
        channels
    };
}

/**
 * Traçado de raios para o Telescópio Refrator Kepleriano.
 * Sistema de coordenadas: +x para a direita, +y para cima; objetiva em x = 0, ocular em x = L.
 * Ponto A (acima do eixo) entra descendo (alpha < 0); Ponto B (abaixo do eixo) entra subindo (alpha > 0).
 */
export function traceRefractorRays(params, optState, options = {}) {
    const { fo, Do, fe, L, showDualPoints } = params;
    const { De, visualFullAngleRad, isInFocus, visualExitPupilDist } = optState;
    const halfDo = Do * 0.5;
    const halfDe = De * 0.5;

    const xStart = Math.min(-210, options.xIncomingStart ?? -210);
    const xExit = L + Math.max(155, visualExitPupilDist + 95);
    const yFracs = [-0.88, 0, 0.88];

    const alphaA = -visualFullAngleRad * 0.5;
    const alphaB = visualFullAngleRad * 0.5;

    const sources = [
        { id: 'A', tone: 'accent', alpha: alphaA }
    ];
    if (showDualPoints) {
        sources.push({ id: 'B', tone: 'cyan', alpha: alphaB });
    }

    const bundles = sources.map((src) => {
        const rays = yFracs.map((frac) => {
            const y1 = frac * halfDo;
            const yStart = y1 - src.alpha * (0 - xStart);
            const s1 = src.alpha - y1 / fo;
            const y2 = y1 + s1 * L;
            const clippedByEyepiece = Math.abs(y2) > halfDe;
            const s2 = s1 - y2 / fe;
            const yEnd = y2 + s2 * (xExit - L);

            let virtualBack = null;
            if (!isInFocus && !clippedByEyepiece) {
                const backLen = 150;
                virtualBack = {
                    x1: L,
                    y1: y2,
                    x2: L - backLen,
                    y2: y2 - s2 * backLen
                };
            }

            return {
                frac,
                isChief: frac === 0,
                incoming: { x1: xStart, y1: yStart, x2: 0, y2: y1 },
                internal: { x1: 0, y1, x2: L, y2 },
                exit: clippedByEyepiece ? null : { x1: L, y1: y2, x2: xExit, y2: yEnd },
                clipPoint: clippedByEyepiece ? { x: L, y: y2 } : null,
                virtualBack,
                clippedByEyepiece,
                s1,
                s2
            };
        });

        return {
            id: src.id,
            tone: src.tone,
            alpha: src.alpha,
            rays
        };
    });

    return {
        kind: 'refractor',
        xStart,
        xObj: 0,
        xEye: L,
        xExit,
        xFo: fo,
        xFe: L - fe,
        xExitPupil: L + optState.exitPupilOffset,
        imgA: { x: fo, y: fo * alphaA },
        imgB: showDualPoints ? { x: fo, y: fo * alphaB } : null,
        halfDo,
        halfDe,
        bundles
    };
}

/**
 * Traçado de raios dobrado em 2D para o Telescópio Refletor Newtoniano.
 * Coordenadas: +x para a direita, +y para cima.
 * Espelho primário em xP = fo + 80; secundário a 45° centrado em (xS, 0), xS = xP - d1;
 * ocular centrada em (xS, d2) voltada para +y.
 */
export function traceReflectorRays(params, optState, options = {}) {
    const { fo, Do, fe, d1, d2, Ds, showDualPoints } = params;
    const { De, visualFullAngleRad, isInFocus, visualExitPupilDist } = optState;
    const halfDo = Do * 0.5;
    const halfDs = Ds * 0.5;
    const halfDe = De * 0.5;

    const xP = fo + 80;
    const xS = xP - d1;
    const xMouth = xS - Math.max(115, Ds * 1.4 + 60);
    const xRayStart = Math.min(xMouth - 80, options.xIncomingStart ?? (xMouth - 80));
    const yExit = d2 + Math.max(135, visualExitPupilDist + 70);
    const yFracs = [-0.88, -0.58, -0.28, 0, 0.28, 0.58, 0.88];

    const alphaA = -visualFullAngleRad * 0.5;
    const alphaB = visualFullAngleRad * 0.5;

    const sources = [
        { id: 'A', tone: 'accent', alpha: alphaA }
    ];
    if (showDualPoints) {
        sources.push({ id: 'B', tone: 'cyan', alpha: alphaB });
    }

    const bundles = sources.map((src) => {
        const rays = yFracs.map((frac) => {
            const y1 = frac * halfDo;
            const x1 = xP - (y1 * y1) / (4 * fo);
            const yStart = y1 - src.alpha * (x1 - xRayStart);

            // Verifica obstrução central pela traseira do espelho secundário a 45°
            const tSec = (xS - xRayStart - yStart) / (1 + src.alpha);
            const xSecBlock = xRayStart + tSec;
            const ySecBlock = yStart + src.alpha * tSec;
            const blockedBySecondary = Math.abs(ySecBlock) <= halfDs && xSecBlock < x1;

            if (blockedBySecondary) {
                return {
                    frac,
                    isChief: frac === 0,
                    blockedBySecondary: true,
                    missedSecondary: false,
                    clippedByEyepiece: false,
                    incoming: { x1: xRayStart, y1: yStart, x2: xSecBlock, y2: ySecBlock },
                    shadowSegment: { x1: xSecBlock, y1: ySecBlock, x2: x1, y2: y1 },
                    toSecondary: null,
                    toEyepiece: null,
                    exit: null,
                    clipPoint: null,
                    virtualBack: null,
                    s1: 0,
                    sOut: 0
                };
            }

            // Reflexão no espelho primário parabólico (feixe segue para -x com inclinação s1)
            const s1 = src.alpha - y1 / fo;
            const denom = Math.abs(1 - s1) < 1e-4 ? 1e-4 : (1 - s1);
            const tHit = (x1 - xS + y1) / denom;
            const xHit = x1 - tHit;
            const yHit = y1 + s1 * tHit;

            const missedSecondary = Math.abs(yHit) > halfDs || tHit <= 0;
            if (missedSecondary) {
                const missLen = Math.min(d1 + 110, Math.max(80, tHit + 65));
                return {
                    frac,
                    isChief: frac === 0,
                    blockedBySecondary: false,
                    missedSecondary: true,
                    clippedByEyepiece: false,
                    incoming: { x1: xRayStart, y1: yStart, x2: x1, y2: y1 },
                    toSecondary: { x1, y1, x2: x1 - missLen, y2: y1 + s1 * missLen },
                    toEyepiece: null,
                    exit: null,
                    clipPoint: null,
                    virtualBack: null,
                    s1,
                    sOut: 0
                };
            }

            // Reflexão a 45° para cima (+y): vetor refletido é (-s1, +1)
            const dt = d2 - yHit;
            const xEye = xHit - s1 * dt;
            const u = xEye - xS;
            const clippedByEyepiece = Math.abs(u) > halfDe;
            const sIn = -s1;
            const sOut = sIn - u / fe;
            const xEnd = xEye + sOut * (yExit - d2);

            let virtualBack = null;
            if (!isInFocus && !clippedByEyepiece) {
                const backDy = 130;
                virtualBack = {
                    x1: xEye,
                    y1: d2,
                    x2: xEye - sOut * backDy,
                    y2: d2 - backDy
                };
            }

            return {
                frac,
                isChief: frac === 0,
                blockedBySecondary: false,
                missedSecondary: false,
                clippedByEyepiece,
                incoming: { x1: xRayStart, y1: yStart, x2: x1, y2: y1 },
                toSecondary: { x1, y1, x2: xHit, y2: yHit },
                toEyepiece: { x1: xHit, y1: yHit, x2: xEye, y2: d2 },
                exit: clippedByEyepiece ? null : { x1: xEye, y1: d2, x2: xEnd, y2: yExit },
                clipPoint: clippedByEyepiece ? { x: xEye, y: d2 } : null,
                virtualBack,
                s1,
                sOut
            };
        });

        return {
            id: src.id,
            tone: src.tone,
            alpha: src.alpha,
            rays
        };
    });

    const primaryFocusFoldedY = fo - d1;
    const primaryFocusInTube = primaryFocusFoldedY <= 0;
    const xPrimeFocusUnfolded = xP - fo;
    const primaryFocusPos = primaryFocusInTube
        ? { x: xPrimeFocusUnfolded, y: 0 }
        : { x: xS, y: primaryFocusFoldedY };

    const eyepieceFocusY = d2 - fe;
    const eyepieceFocusReflected = eyepieceFocusY < 0;
    const eyepieceFocusReflectedDist = eyepieceFocusReflected ? (fe - d2) : 0;
    const eyepieceFocusPos = eyepieceFocusReflected
        ? { x: xS + eyepieceFocusReflectedDist, y: 0 }
        : { x: xS, y: eyepieceFocusY };

    const imgA = primaryFocusInTube
        ? { x: xPrimeFocusUnfolded, y: fo * alphaA }
        : { x: xS - fo * alphaA, y: primaryFocusFoldedY };
    const imgB = showDualPoints
        ? (primaryFocusInTube
            ? { x: xPrimeFocusUnfolded, y: fo * alphaB }
            : { x: xS - fo * alphaB, y: primaryFocusFoldedY })
        : null;

    return {
        kind: 'reflector',
        xRayStart,
        xMouth,
        xP,
        xS,
        yEye: d2,
        yExit,
        yExitPupil: d2 + optState.exitPupilOffset,
        halfDo,
        halfDs,
        halfDe,
        primaryFocusFoldedY,
        primaryFocusInTube,
        primaryFocusPos,
        eyepieceFocusY,
        eyepieceFocusReflected,
        eyepieceFocusReflectedDist,
        eyepieceFocusPos,
        xPrimeFocusUnfolded,
        imgA,
        imgB,
        bundles
    };
}
