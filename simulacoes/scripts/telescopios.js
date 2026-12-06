/**
 * telescopios.js — Orquestrador DS 2.0 (Fases 1, 2, 3A & 3B)
 */

import {
    initToggleButton,
    syncDualSlider,
    setFieldState,
    initSidebarCollapse,
    initBottomSheet,
    initTabs,
    initOnboardingModal,
    initFocusMirrorToolbar,
    onThemeChange,
    inlineSVGImages,
    initKaTeXAutoRender
} from './sim-ui.js';

import {
    DEFAULTS,
    clampParam,
    computeOpticalState
} from './telescopios/optics-model.js';

import { wavelengthToRgb } from './telescopios/diffraction-model.js';
import { BenchRenderer } from './telescopios/bench-renderer.js';
import { TARGET_CATALOG, formatAngleLabel } from './telescopios/target-scenes.js';
import { EyepieceRenderer } from './telescopios/eyepiece-renderer.js';
import { RayleighProfilePlot } from './telescopios/rayleigh-plot.js';

// --- 1. Estado da Simulação ---
const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
const state = {
    ...DEFAULTS,
    animateLight: !prefersReducedMotion
};

const LAYOUT_CYCLE = ['split', 'bench', 'eyepiece'];
const LAYOUT_LABELS = {
    split: 'Dividido',
    bench: 'Bancada',
    eyepiece: 'Ocular'
};

let bench = null;
let eyepiece = null;
let rayleighPlot = null;
const sliders = {};
let beamModeControl = null;
let focusToolbar = null;

// --- 2. Atualização de Layout, UI, Readouts e Validação Semântica ---
function applyStageLayout() {
    const stage = document.getElementById('telescope-stage');
    if (!stage) return;

    const w = stage.parentElement?.clientWidth || stage.clientWidth || 800;
    const prevDir = stage.dataset.splitDir;
    const nextDir = w >= 880 ? 'horizontal' : 'vertical';
    stage.dataset.splitDir = nextDir;

    stage.classList.remove('layout-split', 'layout-bench', 'layout-eyepiece');
    stage.classList.add(`layout-${state.layoutMode}`);

    const labelEl = document.getElementById('btn-cycle-layout-text');
    if (labelEl) labelEl.textContent = LAYOUT_LABELS[state.layoutMode] || 'Dividido';

    const shouldAnimateBench = state.animateLight && state.layoutMode !== 'eyepiece';
    bench?.setAnimating(shouldAnimateBench);

    if (prevDir !== nextDir) {
        requestAnimationFrame(() => {
            bench?.resize();
            eyepiece?.resize();
        });
    }
}

function updateModeUI() {
    const isReflector = state.mode === 'reflector';

    document.getElementById('btn-mode-refractor')?.classList.toggle('active', !isReflector);
    document.getElementById('btn-mode-reflector')?.classList.toggle('active', isReflector);

    document.getElementById('group-refractor-L')?.classList.toggle('hidden', isReflector);
    document.getElementById('group-reflector-controls')?.classList.toggle('hidden', !isReflector);
    document.getElementById('readout-obstruction-row')?.classList.toggle('hidden', !isReflector);

    const labelFoText = document.getElementById('label-fo-text');
    if (labelFoText) {
        labelFoText.textContent = isReflector
            ? 'Focal do Primário'
            : 'Focal da Objetiva';
    }

    const meta = TARGET_CATALOG[state.target] || TARGET_CATALOG.binary;
    const hintTarget = document.getElementById('hint-target-desc');
    if (hintTarget) {
        hintTarget.textContent = `${meta.distanceLabel} — ${meta.description}`;
    }

    const hideSep = !meta.supportsPointSep;
    document.getElementById('group-angular-sep')?.classList.toggle('hidden', hideSep);
    document.getElementById('readout-dip-row')?.classList.toggle('hidden', hideSep || !state.showDualPoints);

    // Seletor de aberração cromática (3 níveis) e presets de foco R/G/B
    document.querySelectorAll('#field-chromatic-mode .segment-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.ca === state.chromaticMode);
    });
    const showChromaticPresets = !isReflector && state.chromaticMode !== 'ideal';
    document.getElementById('chromatic-focus-presets')?.classList.toggle('hidden', !showChromaticPresets);
}

function updateReadouts(optState) {
    const magEl = document.getElementById('readout-magnification');
    if (magEl) magEl.textContent = `${optState.magnification.toFixed(1)}×`;

    const pathEl = document.getElementById('readout-path-length');
    if (pathEl) pathEl.textContent = `${Math.round(optState.L)} mm`;

    const defocusEl = document.getElementById('readout-defocus');
    if (defocusEl) {
        const sign = optState.defocus > 0 ? '+' : '';
        defocusEl.textContent = optState.isInFocus
            ? '0 mm (Em Foco)'
            : `${sign}${Math.round(optState.defocus)} mm`;
        defocusEl.classList.toggle('tone-emerald', optState.isInFocus);
        defocusEl.classList.toggle('tone-orange', !optState.isInFocus);
    }

    const fnumEl = document.getElementById('readout-fnumber');
    if (fnumEl) fnumEl.textContent = `f/${optState.fNumber.toFixed(1)}`;

    const sepEl = document.getElementById('readout-angular-sep');
    if (sepEl) {
        const sepStr = Number.isInteger(state.angularSepArcsec * 10)
            ? state.angularSepArcsec.toFixed(1)
            : state.angularSepArcsec.toFixed(2);
        sepEl.textContent = state.showDualPoints
            ? `${sepStr}"`
            : '1 ponto';
    }

    const obsEl = document.getElementById('readout-obstruction');
    if (obsEl) {
        const pct = Math.round(optState.obstructionRatio * 100);
        obsEl.textContent = `${pct}%`;
        obsEl.classList.toggle('tone-orange', pct > 35);
    }

    const caSpreadEl = document.getElementById('readout-chromatic-spread');
    if (caSpreadEl) {
        caSpreadEl.classList.remove('tone-emerald', 'tone-accent', 'tone-orange', 'tone-rose');
        if (state.mode === 'reflector') {
            caSpreadEl.textContent = '0.0 mm (Espelho)';
            caSpreadEl.classList.add('tone-emerald');
        } else if (!optState.isChromaticActive) {
            caSpreadEl.textContent = '0.0 mm (Ideal)';
            caSpreadEl.classList.add('tone-emerald');
        } else {
            caSpreadEl.textContent = `${optState.chromaticSpreadMm.toFixed(1)} mm`;
            caSpreadEl.classList.add(state.chromaticMode === 'singlet' ? 'tone-rose' : 'tone-orange');
        }
    }

    // Estado semântico do seletor de aberração cromática (Etapa 3B)
    const activeCh = optState.activeChromaticFocusChannel;
    if (state.mode === 'reflector') {
        setFieldState(
            '#field-chromatic-mode',
            'disabled',
            'Espelhos refletem todas as cores igualmente — aberração cromática primária nula (Δf = 0).'
        );
    } else if (state.chromaticMode === 'ideal') {
        setFieldState(
            '#field-chromatic-mode',
            'valid',
            'Sem aberração cromática: F_B = F_G = F_R = f₀ (Δf = 0 mm).'
        );
    } else if (state.chromaticMode === 'achromat') {
        const chNote = activeCh === 'B'
            ? 'em F_B (foco azul)'
            : activeCh === 'R'
                ? 'em F_R (foco vermelho)'
                : activeCh === 'G'
                    ? 'em F_G (leve espectro secundário)'
                    : 'F_B < F_G < F_R';
        setFieldState(
            '#field-chromatic-mode',
            'ready',
            `Doublet Crown + Flint: Δf = ${optState.chromaticSpreadMm.toFixed(1)} mm — ${chNote}.`
        );
    } else {
        const chNote = activeCh === 'B'
            ? 'em F_B: foco azul, borda vermelha/laranja'
            : activeCh === 'R'
                ? 'em F_R: foco vermelho, borda azul/ciano'
                : activeCh === 'G'
                    ? 'em F_G: halo magenta (R e B desfocados)'
                    : 'F_B < F_G < F_R';
        setFieldState(
            '#field-chromatic-mode',
            'warning',
            `Lente simples Crown (V_d ≈ 58): Δf = ${optState.chromaticSpreadMm.toFixed(1)} mm — ${chNote}.`
        );
    }

    // Realce dos botões rápidos de foco espectral (Azul / Verde / Vermelho)
    document.getElementById('btn-focus-blue')?.classList.toggle('is-active', activeCh === 'B');
    document.getElementById('btn-focus-green')?.classList.toggle('is-active', activeCh === 'G');
    document.getElementById('btn-focus-red')?.classList.toggle('is-active', activeCh === 'R');

    // Telemetria da aba Observação
    const fovEl = document.getElementById('readout-fov');
    if (fovEl) fovEl.textContent = formatAngleLabel(optState.realFovArcsec);

    const rayleighEl = document.getElementById('readout-rayleigh');
    if (rayleighEl) rayleighEl.textContent = `${optState.rayleighArcsec.toFixed(2)}"`;

    const dipEl = document.getElementById('readout-central-dip');
    if (dipEl) {
        dipEl.classList.remove('tone-emerald', 'tone-accent', 'tone-orange', 'tone-rose');
        if (optState.centralDipPercent < 0.5) {
            dipEl.textContent = '0% (fundido)';
            dipEl.classList.add('tone-rose');
        } else {
            dipEl.textContent = `${optState.centralDipPercent.toFixed(1)}%`;
            if (optState.resolutionStatus === 'resolved') dipEl.classList.add('tone-emerald');
            else if (optState.resolutionStatus === 'limit') dipEl.classList.add('tone-accent');
            else dipEl.classList.add('tone-rose');
        }
    }

    const lambdaInfo = wavelengthToRgb(optState.lambdaNm);
    const hintLambda = document.getElementById('hint-lambda');
    if (hintLambda) {
        hintLambda.textContent = `${lambdaInfo.bandLabel} (${optState.lambdaNm} nm) — θ_R = ${optState.rayleighArcsec.toFixed(2)}" (menor λ melhora a resolução).`;
    }

    const btnSetRayleigh = document.getElementById('btn-set-rayleigh');
    const btnSetRayleighText = document.getElementById('btn-set-rayleigh-text');
    if (btnSetRayleigh) btnSetRayleigh.disabled = !state.showDualPoints;
    if (btnSetRayleighText) {
        btnSetRayleighText.textContent = `Ajustar Δθ = θ_R (${optState.rayleighArcsec.toFixed(2)}")`;
    }

    const lgpEl = document.getElementById('readout-lgp');
    if (lgpEl) lgpEl.textContent = `${Math.round(optState.lightGatheringPower)}× olho nu`;

    const exitPupilEl = document.getElementById('readout-exit-pupil');
    if (exitPupilEl) {
        exitPupilEl.textContent = `${optState.exitPupilMm.toFixed(1)} mm`;
        exitPupilEl.classList.toggle('tone-orange', optState.isUnderMagnified || optState.exitPupilMm < 0.5);
    }

    // Diagnóstico observacional + badge da aba Observação
    const meta = TARGET_CATALOG[state.target] || TARGET_CATALOG.binary;
    const obsBadge = document.getElementById('header-obs-badge');
    const obsBadgeText = document.getElementById('header-obs-text');
    const obsStatusEl = document.getElementById('readout-obs-status');

    let obsTone = 'tone-emerald';
    let obsSummary = 'Imagem nítida';

    if (optState.status === 'vignetted') {
        obsTone = 'tone-rose';
        obsSummary = 'Vinhetagem no feixe';
    } else if (!optState.isInFocus) {
        obsTone = 'tone-orange';
        obsSummary = 'Fora de foco (blur)';
    } else if (optState.isEmptyMagnification) {
        obsTone = 'tone-orange';
        obsSummary = `Mag. vazia (> ${Math.round(optState.maxUsefulMag)}×)`;
    } else if (meta.supportsPointSep && state.showDualPoints) {
        if (optState.resolutionStatus === 'resolved') {
            obsTone = 'tone-emerald';
            obsSummary = 'Par resolvido';
        } else if (optState.resolutionStatus === 'limit') {
            obsTone = 'tone-accent';
            obsSummary = 'Limite de Rayleigh';
        } else {
            obsTone = 'tone-rose';
            obsSummary = 'Abaixo de θ_R (fundido)';
        }
    } else if (optState.isUnderMagnified) {
        obsTone = 'tone-orange';
        obsSummary = `Pupila > 6 mm (recorte)`;
    }

    if (obsBadge) {
        obsBadge.classList.remove('tone-emerald', 'tone-accent', 'tone-orange', 'tone-rose', 'idle');
        obsBadge.classList.add(obsTone);
    }
    if (obsBadgeText) obsBadgeText.textContent = obsSummary;
    if (obsStatusEl) {
        obsStatusEl.textContent = obsSummary;
        obsStatusEl.classList.remove('tone-emerald', 'tone-accent', 'tone-orange', 'tone-rose');
        obsStatusEl.classList.add(obsTone);
    }

    // Validação semântica do slider de separação angular Δθ (pelo vale real de Rayleigh)
    if (meta.supportsPointSep) {
        if (!state.showDualPoints) {
            setFieldState('#field-angular-sep', 'disabled', 'Ative "Pontos A+B" para comparar duas fontes.');
        } else if (optState.resolutionStatus === 'resolved') {
            setFieldState(
                '#field-angular-sep',
                'valid',
                `Δθ = ${state.angularSepArcsec.toFixed(2)}" · vale central ${optState.centralDipPercent.toFixed(1)}% (fontes resolvidas).`
            );
        } else if (optState.resolutionStatus === 'limit') {
            setFieldState(
                '#field-angular-sep',
                'warning',
                `Limite de Rayleigh: vale central ${optState.centralDipPercent.toFixed(1)}% (referência 26.5% em θ_R = ${optState.rayleighArcsec.toFixed(2)}").`
            );
        } else {
            const defocusNote = !optState.isInFocus ? ' — ajuste o foco ou aumente D₀.' : ' — aumente D₀ ou reduza λ.';
            setFieldState(
                '#field-angular-sep',
                'invalid',
                `Vale central ${optState.centralDipPercent.toFixed(1)}% (abaixo do critério de Rayleigh)${defocusNote}`
            );
        }
    }

    // Badges (Cabeçalho da aba Bancada e Rodapé)
    const headerBadge = document.getElementById('header-focus-badge');
    const headerText = document.getElementById('header-focus-text');
    const footerBadge = document.getElementById('footer-status-badge');
    const footerText = document.getElementById('footer-status-text');
    const footerMeta = document.getElementById('footer-optics-meta');

    let badgeTone = 'tone-emerald';
    let badgeLabel = 'Em Foco';
    if (optState.status === 'vignetted') {
        badgeTone = 'tone-rose';
        badgeLabel = !optState.isTubeCleared ? 'Sem Folga no Tubo' : 'Vinhetagem no Secundário';
    } else if (optState.isChromaticActive && activeCh === 'B') {
        badgeTone = 'tone-cyan';
        badgeLabel = 'Foco Azul (F_B)';
    } else if (optState.isChromaticActive && activeCh === 'R') {
        badgeTone = 'tone-rose';
        badgeLabel = 'Foco Verm. (F_R)';
    } else if (optState.status === 'defocus') {
        badgeTone = 'tone-orange';
        badgeLabel = 'Desfocado';
    }

    for (const badge of [headerBadge, footerBadge]) {
        if (!badge) continue;
        badge.classList.remove('tone-emerald', 'tone-cyan', 'tone-orange', 'tone-rose', 'idle');
        badge.classList.add(badgeTone);
    }
    if (headerText) headerText.textContent = badgeLabel;
    if (footerText) footerText.textContent = badgeLabel;
    if (footerMeta) footerMeta.textContent = `M = ${optState.magnification.toFixed(1)}× · FOV ${formatAngleLabel(optState.realFovArcsec)}`;

    // Estados semânticos dos campos de distância na Bancada
    if (state.mode === 'refractor') {
        const focusHint = optState.isInFocus
            ? `Condição afocal atingida: L = f₀ + fₑ = ${optState.focusTarget} mm.`
            : `Foco ideal em ${optState.focusTarget} mm (ΔL = ${optState.defocus > 0 ? '+' : ''}${Math.round(optState.defocus)} mm).`;
        setFieldState('#field-refractor-L', optState.isInFocus ? 'valid' : 'warning', focusHint);
    } else {
        if (optState.isVignetted) {
            setFieldState(
                '#field-reflector-d1',
                'invalid',
                `Feixe (${optState.beamWidthAtSecondary.toFixed(0)} mm) maior que o secundário (${state.Ds} mm).`
            );
        } else {
            setFieldState(
                '#field-reflector-d1',
                'valid',
                `Feixe no secundário: ${optState.beamWidthAtSecondary.toFixed(0)} mm / ${state.Ds} mm.`
            );
        }

        const feReflected = state.fe > state.d2;
        const reflDist = Math.round(state.fe - state.d2);

        if (!optState.isTubeCleared) {
            setFieldState(
                '#field-reflector-d2',
                'invalid',
                `Ocular colide com o tubo (mínimo ${Math.ceil(optState.minTubeClearance)} mm).`
            );
        } else if (!optState.isInFocus) {
            const msg = feReflected
                ? `fₑ > d₂: foco Fₑ refletido ${reflDist} mm no tubo (foco em d₁ + d₂ = ${optState.focusTarget} mm).`
                : `Para foco afocal, d₁ + d₂ deve ser ${optState.focusTarget} mm.`;
            setFieldState('#field-reflector-d2', 'warning', msg);
        } else {
            const msg = feReflected
                ? `Em foco (d₁ + d₂ = ${optState.focusTarget} mm) — F₀ = Fₑ refletido ${reflDist} mm no tubo.`
                : `Em foco: d₁ + d₂ = ${optState.focusTarget} mm.`;
            setFieldState('#field-reflector-d2', 'valid', msg);
        }
    }
}

function updateVisualScene() {
    const optState = computeOpticalState(state);
    const meta = TARGET_CATALOG[state.target] || TARGET_CATALOG.binary;
    updateModeUI();
    updateReadouts(optState);
    bench?.render();
    eyepiece?.render();
    rayleighPlot?.update(state, optState, { showDualCurve: meta.supportsPointSep });
}

function syncAllSlidersFromState() {
    sliders.fo?.setValue(state.fo, false);
    sliders.Do?.setValue(state.Do, false);
    sliders.fe?.setValue(state.fe, false);
    sliders.L?.setValue(state.L, false);
    sliders.d1?.setValue(state.d1, false);
    sliders.d2?.setValue(state.d2, false);
    sliders.Ds?.setValue(state.Ds, false);
    sliders.angularSepArcsec?.setValue(state.angularSepArcsec, false);
    sliders.lambdaNm?.setValue(state.lambdaNm, false);
}

function applyChromaticChannelFocus(channel) {
    if (state.mode !== 'refractor') return;
    const optState = computeOpticalState(state);
    const shift = optState.chromaticShifts[channel] || 0;
    state.L = clampParam('L', Math.round(state.fo + state.fe + shift));
    sliders.L?.setValue(state.L, false);
    updateVisualScene();
}

function setSeparationToRayleighLimit() {
    const optState = computeOpticalState(state);
    const clamped = clampParam('angularSepArcsec', optState.rayleighArcsec);
    const rounded = Math.round(clamped * 100) / 100;
    state.angularSepArcsec = rounded;
    sliders.angularSepArcsec?.setValue(rounded, false);
    updateVisualScene();
}

function syncFlowUI() {
    const sw = document.getElementById('switch-animate-light');
    if (sw) sw.checked = state.animateLight;
    bench?.setAnimating(state.animateLight && state.layoutMode !== 'eyepiece');
}

function resetBench() {
    const currentMode = state.mode;
    const currentLayout = state.layoutMode;
    Object.assign(state, DEFAULTS, {
        mode: currentMode,
        layoutMode: currentLayout,
        animateLight: !prefersReducedMotion
    });
    bench?.resetAnchor();
    syncAllSlidersFromState();

    const targetSelect = document.getElementById('select-target');
    if (targetSelect) targetSelect.value = state.target;

    document.getElementById('switch-show-guides').checked = state.showGuides;
    document.getElementById('switch-virtual-rays').checked = state.showVirtualRays;
    document.getElementById('switch-focus-snap').checked = state.focusSnap;
    document.getElementById('switch-beam-fill').checked = state.beamFill;
    document.getElementById('switch-wavefronts').checked = state.showWavefronts;
    document.getElementById('switch-show-reference').checked = state.showReferenceFov;
    document.getElementById('switch-show-reticle').checked = state.showReticle;
    document.getElementById('switch-invert-view').checked = state.invertEyepiece;
    syncFlowUI();

    if (beamModeControl && !state.showDualPoints) {
        beamModeControl.setState(0, true);
    } else if (beamModeControl && state.showDualPoints) {
        beamModeControl.setState(1, true);
    }

    updateVisualScene();
}

// --- 3. Inicialização da UI (sim-ui.js) ---
function setupUI() {
    initSidebarCollapse({
        layoutSelector: '.sim-layout',
        collapseBtnSelector: '#btn-collapse-sidebar',
        expandBtnSelector: '#btn-expand-sidebar',
        onResize: () => {
            applyStageLayout();
            bench?.resize();
            eyepiece?.resize();
        }
    });

    initBottomSheet({
        panelSelector: '.controls-panel',
        triggerSelector: '#btn-mobile-settings',
        defaultState: 'peek'
    });

    initTabs();

    initOnboardingModal('#modal-onboarding', {
        triggerSelector: '#btn-open-onboarding'
    });

    // Seletor Refrator vs Refletor
    document.getElementById('btn-mode-refractor')?.addEventListener('click', () => {
        if (state.mode === 'refractor') return;
        state.mode = 'refractor';
        bench?.resetAnchor();
        updateVisualScene();
    });
    document.getElementById('btn-mode-reflector')?.addEventListener('click', () => {
        if (state.mode === 'reflector') return;
        state.mode = 'reflector';
        bench?.resetAnchor();
        updateVisualScene();
    });

    // Seletor de Aberração Cromática (3 níveis) e foco rápido por canal R/G/B
    document.querySelectorAll('#field-chromatic-mode .segment-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (state.mode === 'reflector' || btn.disabled) return;
            const nextCa = btn.dataset.ca;
            if (!nextCa || state.chromaticMode === nextCa) return;
            state.chromaticMode = nextCa;
            updateVisualScene();
        });
    });
    document.getElementById('btn-focus-blue')?.addEventListener('click', () => applyChromaticChannelFocus('B'));
    document.getElementById('btn-focus-green')?.addEventListener('click', () => applyChromaticChannelFocus('G'));
    document.getElementById('btn-focus-red')?.addEventListener('click', () => applyChromaticChannelFocus('R'));

    // Botão 1-clique para ajustar Δθ = θ_R (Limite de Rayleigh)
    document.getElementById('btn-set-rayleigh')?.addEventListener('click', setSeparationToRayleighLimit);

    // Recalcula canvas do gráfico 1D ao abrir a aba Observação
    document.getElementById('tab-btn-observe')?.addEventListener('click', () => {
        requestAnimationFrame(() => rayleighPlot?.resize());
    });

    // Barra flutuante inferior
    document.getElementById('btn-reset-bench')?.addEventListener('click', resetBench);

    beamModeControl = initToggleButton('#btn-toggle-beam-mode', (active) => {
        state.showDualPoints = active;
        updateVisualScene();
    });

    if (!state.animateLight) {
        const sw = document.getElementById('switch-animate-light');
        if (sw) sw.checked = false;
    }

    document.getElementById('btn-cycle-layout')?.addEventListener('click', () => {
        const idx = LAYOUT_CYCLE.indexOf(state.layoutMode);
        state.layoutMode = LAYOUT_CYCLE[(idx + 1) % LAYOUT_CYCLE.length];
        applyStageLayout();
        requestAnimationFrame(() => {
            bench?.resize();
            eyepiece?.resize();
        });
    });

    // Alvo observável (aba Observação)
    document.getElementById('select-target')?.addEventListener('change', (e) => {
        state.target = e.target.value;
        updateVisualScene();
        focusToolbar?.rebuild();
    });

    // Sliders duplos
    sliders.fo = syncDualSlider('#slider-fo', '#num-fo', (val) => {
        state.fo = val;
        updateVisualScene();
    });
    sliders.Do = syncDualSlider('#slider-do', '#num-do', (val) => {
        state.Do = val;
        updateVisualScene();
    });
    sliders.fe = syncDualSlider('#slider-fe', '#num-fe', (val) => {
        state.fe = val;
        updateVisualScene();
    });
    sliders.L = syncDualSlider('#slider-L', '#num-L', (val) => {
        state.L = val;
        updateVisualScene();
    });
    sliders.d1 = syncDualSlider('#slider-d1', '#num-d1', (val) => {
        state.d1 = val;
        updateVisualScene();
    });
    sliders.d2 = syncDualSlider('#slider-d2', '#num-d2', (val) => {
        state.d2 = val;
        updateVisualScene();
    });
    sliders.Ds = syncDualSlider('#slider-ds', '#num-ds', (val) => {
        state.Ds = val;
        updateVisualScene();
    });
    sliders.angularSepArcsec = syncDualSlider('#slider-sep', '#num-sep', (val) => {
        state.angularSepArcsec = val;
        updateVisualScene();
    });
    sliders.lambdaNm = syncDualSlider('#slider-lambda', '#num-lambda', (val) => {
        state.lambdaNm = val;
        updateVisualScene();
    });

    // Switches auxiliares da Bancada
    document.getElementById('switch-show-guides')?.addEventListener('change', (e) => {
        state.showGuides = e.target.checked;
        updateVisualScene();
    });
    document.getElementById('switch-virtual-rays')?.addEventListener('change', (e) => {
        state.showVirtualRays = e.target.checked;
        updateVisualScene();
    });
    document.getElementById('switch-focus-snap')?.addEventListener('change', (e) => {
        state.focusSnap = e.target.checked;
    });
    document.getElementById('switch-beam-fill')?.addEventListener('change', (e) => {
        state.beamFill = e.target.checked;
        updateVisualScene();
    });
    document.getElementById('switch-animate-light')?.addEventListener('change', (e) => {
        state.animateLight = e.target.checked;
        bench?.setAnimating(state.animateLight && state.layoutMode !== 'eyepiece');
        updateVisualScene();
    });
    document.getElementById('switch-wavefronts')?.addEventListener('change', (e) => {
        state.showWavefronts = e.target.checked;
        updateVisualScene();
    });

    // Switches da aba Observação
    document.getElementById('switch-show-reference')?.addEventListener('change', (e) => {
        state.showReferenceFov = e.target.checked;
        eyepiece?.render();
    });
    document.getElementById('switch-show-reticle')?.addEventListener('change', (e) => {
        state.showReticle = e.target.checked;
        eyepiece?.render();
    });
    document.getElementById('switch-invert-view')?.addEventListener('change', (e) => {
        state.invertEyepiece = e.target.checked;
        eyepiece?.render();
    });

    // Barra espelhada do Modo Foco
    focusToolbar = initFocusMirrorToolbar({
        scopeSelector: '.controls-panel',
        layoutSelector: '.sim-layout',
        onlyInFocusMode: true
    });

    onThemeChange(() => {
        bench?.refreshPalette();
        eyepiece?.refreshPalette();
    });
}

// --- 4. Boot ---
window.addEventListener('DOMContentLoaded', async () => {
    const stage = document.getElementById('telescope-stage');
    const benchCanvas = document.getElementById('benchCanvas');
    const eyepieceCanvas = document.getElementById('eyepieceCanvas');

    setupUI();
    applyStageLayout();

    if (stage) {
        const stageObserver = new ResizeObserver(() => {
            applyStageLayout();
        });
        stageObserver.observe(stage.parentElement || stage);
    }
    window.addEventListener('resize', applyStageLayout);

    bench = new BenchRenderer(benchCanvas, {
        getParams: () => state,
        onChange: (patch) => {
            Object.assign(state, patch);
            for (const [k, v] of Object.entries(patch)) {
                sliders[k]?.setValue(v, false);
            }
            const optState = computeOpticalState(state);
            const meta = TARGET_CATALOG[state.target] || TARGET_CATALOG.binary;
            updateReadouts(optState);
            eyepiece?.render();
            rayleighPlot?.update(state, optState, { showDualCurve: meta.supportsPointSep });
        }
    });

    eyepiece = new EyepieceRenderer(eyepieceCanvas, {
        getParams: () => state,
        onChange: (patch) => {
            Object.assign(state, patch);
            for (const [k, v] of Object.entries(patch)) {
                sliders[k]?.setValue(v, false);
            }
            const optState = computeOpticalState(state);
            const meta = TARGET_CATALOG[state.target] || TARGET_CATALOG.binary;
            updateReadouts(optState);
            bench?.render();
            eyepiece?.render();
            rayleighPlot?.update(state, optState, { showDualCurve: meta.supportsPointSep });
        }
    });

    rayleighPlot = new RayleighProfilePlot('#rayleighPlotCanvas', {
        statValEl: '#rayleigh-dip-val',
        statLabelEl: '#rayleigh-dip-label'
    });

    await inlineSVGImages();
    initKaTeXAutoRender(document.body);
    bench.setAnimating(state.animateLight && state.layoutMode !== 'eyepiece');
    updateVisualScene();
});
