/**
 * =============================================================================
 * SIM-UI: Biblioteca de Componentes e Controladores do Design System
 * Autor: Nicolas Heringer
 * Projeto: Plataforma de Simulações Científicas e Matemáticas
 * Arquivo: sim-ui.js (100% Modular, Reutilizável e Desacoplado)
 * =============================================================================
 */

// --- CACHE GLOBAL DE ÍCONES SVG ---
const svgCache = new Map();
const elementIconTokens = new WeakMap();

/**
 * Analisa uma string SVG validando ausência de erros de parse XML
 * @param {string} svgText
 * @returns {SVGElement|null}
 */
function parseSVGElement(svgText) {
    if (!svgText || typeof svgText !== 'string') return null;
    if (typeof DOMParser === 'undefined') return null;
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgText, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;
    return doc.querySelector('svg');
}

/**
 * Busca o conteúdo de um arquivo SVG e armazena em cache
 * @param {string} iconName - Nome do ícone em assets/icons/ (sem extensão)
 * @returns {Promise<string|null>}
 */
export async function getSVGContent(iconName) {
    const cleanName = String(iconName || '').replace(/\.svg$/i, '').trim();
    if (!cleanName) return null;
    const src = `../assets/icons/${cleanName}.svg`;
    if (svgCache.has(src)) return svgCache.get(src);
    try {
        const res = await fetch(src);
        if (!res.ok) return null;
        const text = await res.text();
        if (!text || !text.includes('<svg')) return null;
        if (typeof DOMParser !== 'undefined' && !parseSVGElement(text)) return null;
        svgCache.set(src, text);
        return text;
    } catch (e) {
        return null;
    }
}

/**
 * Substitui ou insere um ícone SVG nativo dinamicamente mantendo currentColor e classes existentes
 * @param {HTMLElement} containerEl - Elemento container (ex: botão)
 * @param {string} iconName - Nome do ícone (sem .svg)
 */
export async function setElementIcon(containerEl, iconName) {
    if (!containerEl || typeof containerEl.querySelector !== 'function' || typeof containerEl.prepend !== 'function') {
        return;
    }
    const requestToken = (elementIconTokens.get(containerEl) || 0) + 1;
    elementIconTokens.set(containerEl, requestToken);

    const svgText = await getSVGContent(iconName);
    if (elementIconTokens.get(containerEl) !== requestToken) return;
    const newSvg = parseSVGElement(svgText);
    if (!newSvg) return;

    const existingIcon = containerEl.querySelector('.icon-svg');
    const preservedClasses = existingIcon
        ? (existingIcon.getAttribute('class') || 'icon-svg')
        : 'icon-svg';
    newSvg.setAttribute('class', preservedClasses);
    if (existingIcon?.hasAttribute('aria-hidden')) {
        newSvg.setAttribute('aria-hidden', existingIcon.getAttribute('aria-hidden'));
    } else {
        newSvg.setAttribute('aria-hidden', 'true');
    }

    if (existingIcon) {
        existingIcon.replaceWith(newSvg);
    } else {
        containerEl.prepend(newSvg);
    }
}

/**
 * Transforma todas as tags <img> com class="icon-svg" em código SVG inline
 * permitindo que currentColor e variáveis CSS funcionem perfeitamente.
 * @param {Document|HTMLElement|string} [root=document] - Escopo de busca opcional
 */
export async function inlineSVGImages(root = document) {
    const scope = typeof root === 'string' ? document.querySelector(root) : (root || document);
    if (!scope || typeof scope.querySelectorAll !== 'function') return;

    const images = scope.querySelectorAll('img.icon-svg');
    for (const img of images) {
        if (!img.parentNode) continue;
        const src = img.getAttribute('src');
        if (!src || !src.endsWith('.svg')) continue;

        let svgText;
        if (svgCache.has(src)) {
            svgText = svgCache.get(src);
        } else {
            try {
                const res = await fetch(src);
                if (!res.ok) continue;
                svgText = await res.text();
                if (!svgText || !svgText.includes('<svg')) continue;
                if (!parseSVGElement(svgText)) continue;
                svgCache.set(src, svgText);
            } catch (e) {
                continue;
            }
        }

        if (!img.parentNode) continue;
        const svg = parseSVGElement(svgText);
        if (svg) {
            svg.setAttribute('class', img.getAttribute('class') || 'icon-svg');
            if (img.id) svg.setAttribute('id', img.id);
            if (img.getAttribute('style')) svg.setAttribute('style', img.getAttribute('style'));
            if (img.hasAttribute('aria-hidden')) {
                svg.setAttribute('aria-hidden', img.getAttribute('aria-hidden'));
            } else if (!img.getAttribute('alt')) {
                svg.setAttribute('aria-hidden', 'true');
            }
            img.replaceWith(svg);
        }
    }
}

/**
 * Altera a cor de acento global e sincroniza seletores visuais
 * @param {string} color - Cor hexadecimal ou CSS (ex: '#facc15')
 */
export function setGlobalAccent(color) {
    document.documentElement.style.setProperty('--accent-color', color);
    document.querySelectorAll('.theme-dot-btn, .toolbar-dot').forEach(d => {
        d.classList.toggle('active', d.getAttribute('data-color') === color);
    });
}

/**
 * Inicializa um botão de alternância binária (Toggle 0/1)
 * Gerencia classes .is-active, troca automática de rótulo e ícone, sincroniza #footer-status-badge
 * (e atalho de teclado Espaço quando no dock de transporte) e dispara evento 'toggle'.
 * @param {HTMLElement|string} target - Seletor ou elemento do botão
 * @param {Function} [onToggleCallback] - Callback: (isActive, state, btnEl) => void
 * @param {Object} [options] - Opções adicionais ({ enableSpaceShortcut, syncFooterBadge })
 * @returns {Object} Controlador com .toggle(), .setState(val, triggerCallback), .getState(), .isActive()
 */
export function initToggleButton(target, onToggleCallback, options = {}) {
    const btn = typeof target === 'string' ? document.querySelector(target) : target;
    if (!btn) return null;

    const isTransportPlayBtn = btn.id === 'btn-play-sim' || Boolean(btn.closest('#canvas-transport-toolbar'));
    const enableSpaceShortcut = options.enableSpaceShortcut ?? isTransportPlayBtn;
    const syncFooterBadge = options.syncFooterBadge ?? isTransportPlayBtn;

    const textIdle = btn.getAttribute('data-text-idle') || 'Executar';
    const textActive = btn.getAttribute('data-text-active') || 'Pausar';
    const iconIdle = btn.getAttribute('data-icon-idle') || 'play';
    const iconActive = btn.getAttribute('data-icon-active') || 'pause';

    const normalizeToggleState = (value) => {
        if (typeof value === 'string') {
            const trimmed = value.trim().toLowerCase();
            return (trimmed === '1' || trimmed === 'true') ? 1 : 0;
        }
        return value ? 1 : 0;
    };

    let state = normalizeToggleState(btn.getAttribute('data-state'));
    let transitionSeq = 0;
    let latestIconPromise = Promise.resolve();

    const syncStatusBadges = (isActive) => {
        if (!syncFooterBadge) return;
        const footerBadge = document.getElementById('footer-status-badge');
        if (footerBadge) {
            footerBadge.classList.toggle('idle', !isActive);
        }
    };

    const renderStateSync = () => {
        const isActive = state === 1;
        btn.classList.toggle('is-active', isActive);
        btn.classList.toggle('active', isActive);
        btn.setAttribute('data-state', `${state}`);
        btn.setAttribute('aria-pressed', `${isActive}`);

        const textSpan = btn.querySelector('.btn-text');
        if (textSpan) {
            textSpan.textContent = isActive ? textActive : textIdle;
        }

        syncStatusBadges(isActive);
    };

    const syncIconAsync = () => {
        const isActive = state === 1;
        return setElementIcon(btn, isActive ? iconActive : iconIdle);
    };

    const applyState = (nextState, triggerCallback = false) => {
        const seq = ++transitionSeq;
        state = nextState;
        renderStateSync();
        latestIconPromise = syncIconAsync();

        if (triggerCallback) {
            btn.dispatchEvent(new CustomEvent('toggle', {
                detail: { active: nextState === 1, state: nextState },
                bubbles: true
            }));

            if (transitionSeq === seq && typeof onToggleCallback === 'function') {
                onToggleCallback(nextState === 1, nextState, btn);
            }
        }

        return latestIconPromise;
    };

    btn.addEventListener('click', (e) => {
        if (e.isTrigger || btn.disabled || btn.classList.contains('is-disabled')) return;
        applyState(state === 0 ? 1 : 0, true);
    });

    if (enableSpaceShortcut && !btn.dataset.spaceBound) {
        btn.dataset.spaceBound = 'true';
        window.addEventListener('keydown', (e) => {
            if (e.code !== 'Space' && e.key !== ' ') return;
            if (e.ctrlKey || e.altKey || e.metaKey) return;
            if (!btn.isConnected || btn.disabled || btn.classList.contains('is-disabled')) return;

            const activeEl = document.activeElement;
            const tag = activeEl ? activeEl.tagName : '';
            if (
                tag === 'INPUT' ||
                tag === 'TEXTAREA' ||
                tag === 'SELECT' ||
                tag === 'BUTTON' ||
                tag === 'A' ||
                activeEl?.isContentEditable ||
                activeEl?.getAttribute?.('role') === 'button'
            ) {
                return;
            }
            if (document.querySelector('.sim-modal-overlay:not(.hidden)')) {
                return;
            }

            e.preventDefault();
            btn.click();
        });
    }

    renderStateSync();
    latestIconPromise = syncIconAsync();

    return {
        toggle: () => btn.click(),
        setState: (newState, triggerCallback = false) => applyState(normalizeToggleState(newState), triggerCallback),
        getState: () => state,
        isActive: () => state === 1
    };
}

/**
 * Sincroniza bidirecionalmente um Slider (range) com um Input Numérico (Dual-Input)
 * Valida limites min/max no blur/change, evita disparos duplicados e notifica espelhos de Modo Foco.
 * @param {HTMLInputElement|string} sliderTarget - Seletor ou elemento do slider (range)
 * @param {HTMLInputElement|string} numTarget - Seletor ou elemento do input numérico
 * @param {Function} [onChangeCallback] - Callback: (value, sliderEl, numEl) => void
 * @returns {Object} Controlador com .getValue(), .setValue(val, triggerCallback)
 */
export function syncDualSlider(sliderTarget, numTarget, onChangeCallback) {
    const slider = typeof sliderTarget === 'string' ? document.querySelector(sliderTarget) : sliderTarget;
    const numInput = typeof numTarget === 'string' ? document.querySelector(numTarget) : numTarget;
    if (!slider || !numInput) return null;

    const parsedMin = parseFloat(slider.min);
    const parsedMax = parseFloat(slider.max);
    const min = Number.isFinite(parsedMin) ? parsedMin : 0;
    const max = Number.isFinite(parsedMax) ? parsedMax : 100;

    const formatNum = (v) => (Number.isInteger(v) ? v : parseFloat(v.toFixed(3)));
    let lastNotifiedVal = parseFloat(slider.value);
    let syncingFromNumber = false;

    const notifyMirrorSlider = () => {
        syncingFromNumber = true;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        syncingFromNumber = false;
    };

    const handleSliderInput = () => {
        if (syncingFromNumber) return;
        const val = parseFloat(slider.value);
        numInput.value = formatNum(val);
        lastNotifiedVal = val;
        if (typeof onChangeCallback === 'function') {
            onChangeCallback(val, slider, numInput);
        }
    };

    const handleNumberInput = (e) => {
        let val = parseFloat(numInput.value);
        if (Number.isNaN(val)) {
            if (e.type === 'change' || e.type === 'blur') {
                const fallback = Number.isFinite(lastNotifiedVal) ? lastNotifiedVal : min;
                numInput.value = formatNum(fallback);
                slider.value = fallback;
                notifyMirrorSlider();
            }
            return;
        }

        if (e.type === 'change' || e.type === 'blur') {
            if (val < min) val = min;
            if (val > max) val = max;
            numInput.value = formatNum(val);
        }

        const clamped = Math.max(min, Math.min(max, val));
        slider.value = clamped;
        notifyMirrorSlider();

        if ((e.type === 'change' || e.type === 'blur') && val === lastNotifiedVal) {
            return;
        }
        lastNotifiedVal = val;
        if (typeof onChangeCallback === 'function') {
            onChangeCallback(val, slider, numInput);
        }
    };

    slider.addEventListener('input', handleSliderInput);
    numInput.addEventListener('input', handleNumberInput);
    numInput.addEventListener('change', handleNumberInput);
    numInput.addEventListener('blur', handleNumberInput);

    return {
        getValue: () => parseFloat(slider.value),
        setValue: (val, triggerCallback = true) => {
            const numVal = parseFloat(val);
            if (!Number.isFinite(numVal)) return;
            const clamped = Math.max(min, Math.min(max, numVal));
            slider.value = clamped;
            numInput.value = formatNum(clamped);
            lastNotifiedVal = clamped;
            notifyMirrorSlider();
            if (triggerCallback && typeof onChangeCallback === 'function') {
                onChangeCallback(clamped, slider, numInput);
            }
        }
    };
}

/**
 * Classe controladora de Mini-Gráficos de Telemetria 2D em tempo real via HTML5 Canvas
 */
/**
 * Mapeia cores luminosas/neon de séries de gráficos 2D para equivalentes escuros de alto contraste
 * quando os mini-gráficos da barra lateral e o modal de inspeção estão no Modo Claro.
 */
const LIGHT_PLOT_COLOR_MAP = {
    '#facc15': '#b45309',
    '#eab308': '#a16207',
    '#fde047': '#b45309',
    '#fbbf24': '#b45309',
    '#38bdf8': '#0369a1',
    '#22d3ee': '#0e7490',
    '#2dd4bf': '#0f766e',
    '#22c55e': '#15803d',
    '#4ade80': '#15803d',
    '#34d399': '#047857',
    '#10b981': '#047857',
    '#a855f7': '#6b21a8',
    '#c084fc': '#6b21a8',
    '#818cf8': '#3730a3',
    '#f43f5e': '#be123c',
    '#fb7185': '#be123c',
    '#f472b6': '#be185d',
    '#fb923c': '#c2410c',
    '#f8fafc': '#1e1b4b',
    '#ffffff': '#1e1b4b',
    '#e2e8f0': '#334155',
    '#94a3b8': '#475569'
};

function normalizeHexColor(color) {
    if (typeof color !== 'string') return '';
    const c = color.trim();
    if (/^#[0-9a-fA-F]{3}$/.test(c)) {
        return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
    }
    return c;
}

function withHexAlpha(color, alphaHex, fallbackRgba) {
    const norm = normalizeHexColor(color);
    if (/^#[0-9a-fA-F]{6}$/.test(norm)) {
        return `${norm}${alphaHex}`;
    }
    return fallbackRgba;
}

function resolvePlotCurveColor(rawColor, isLight, fallbackColor) {
    const c = normalizeHexColor(rawColor || fallbackColor || '#38bdf8');
    if (!isLight) return c;
    return LIGHT_PLOT_COLOR_MAP[c.toLowerCase()] || c;
}

/**
 * Compacta um array de registros { t, ... } preservando picos (mínimo e máximo de cada par)
 * quando o histórico ultrapassa o limite de segurança de memória.
 */
function compactPlotHistory(records, valueSelector) {
    if (!Array.isArray(records) || records.length < 4) return records;
    const compacted = [];
    for (let i = 0; i < records.length; i += 2) {
        if (i + 1 >= records.length) {
            compacted.push(records[i]);
            break;
        }
        const a = records[i];
        const b = records[i + 1];
        const va = valueSelector(a);
        const vb = valueSelector(b);
        // Mantém o ponto de maior magnitude relativa no par
        compacted.push(Math.abs(vb) >= Math.abs(va) ? b : a);
    }
    return compacted;
}

/**
 * Configura os controles de "Manter registros" e "Tela cheia" dentro do .sim-plot-card
 * associado a uma instância de RealtimePlot ou MultiSeriesPlot.
 */
function attachPlotCardControls(plotInstance) {
    if (!plotInstance || !plotInstance.canvas || plotInstance.disableFullscreen) return;
    const card = plotInstance.canvas.closest('.sim-plot-card');
    const wrapper = plotInstance.canvas.closest('.plot-canvas-wrapper') || plotInstance.canvas.parentElement;
    plotInstance.card = card;

    if (wrapper && !wrapper.dataset.plotFullscreenBound) {
        wrapper.dataset.plotFullscreenBound = '1';
        wrapper.title = wrapper.title || 'Clique para expandir o gráfico em tela cheia';
        wrapper.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            plotInstance.openFullscreen();
        });
    }

    if (!card) return;

    let footer = card.querySelector('.plot-card-footer');
    if (!footer) {
        footer = document.createElement('div');
        footer.className = 'plot-card-footer';
        footer.innerHTML = `
            <button type="button" class="plot-keep-records-btn" aria-pressed="false"
                    title="Quando ativo, mantém todo o histórico temporal em vez de apenas os últimos pontos">
                <span class="keep-dot"></span>
                <span>Manter registros</span>
                <span class="keep-count"></span>
            </button>
            <button type="button" class="plot-expand-btn" title="Abrir gráfico em tela cheia">
                <img src="../assets/icons/expand.svg" class="icon-svg" alt="">
                <span>Tela cheia</span>
            </button>
        `;
        card.appendChild(footer);
        if (typeof inlineSVGImages === 'function') {
            inlineSVGImages(footer);
        }
    }

    const keepBtn = footer.querySelector('.plot-keep-records-btn');
    const expandBtn = footer.querySelector('.plot-expand-btn');
    plotInstance._keepBtn = keepBtn;
    plotInstance._keepCountEl = footer.querySelector('.keep-count');

    if (keepBtn && !keepBtn.dataset.boundKeep) {
        keepBtn.dataset.boundKeep = '1';
        keepBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            plotInstance.setKeepRecords(!plotInstance.keepRecords);
        });
    }

    if (expandBtn && !expandBtn.dataset.boundExpand) {
        expandBtn.dataset.boundExpand = '1';
        expandBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            plotInstance.openFullscreen();
        });
    }

    plotInstance._syncKeepUI();
}

export class RealtimePlot {
    /**
     * @param {HTMLCanvasElement|string} canvasTarget - Elemento canvas ou seletor CSS
     * @param {Object} [options]
     * @param {number} [options.maxPoints=80] - Quantidade máxima de pontos no buffer
     * @param {number} [options.minVal=-1.0] - Limite inferior da escala
     * @param {number} [options.maxVal=1.0] - Limite superior da escala
     * @param {string} [options.color='#38bdf8'] - Cor de fallback
     * @param {boolean} [options.keepRecords=false] - Se true, inicia mantendo todo o histórico
     * @param {number} [options.maxHistoryPoints=50000] - Teto de amostras antes de compactação
     */
    constructor(canvasTarget, options = {}) {
        this.canvas = typeof canvasTarget === 'string' ? document.querySelector(canvasTarget) : canvasTarget;
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');

        this.maxPoints = options.maxPoints || 80;
        this.data = new Array(this.maxPoints).fill(0);
        this.timeData = new Array(this.maxPoints).fill(0);
        this.validCount = 0;
        this.sampleCounter = 0;

        this.keepRecords = Boolean(options.keepRecords);
        this.maxHistoryPoints = options.maxHistoryPoints || 50000;
        this.history = [];
        this.disableFullscreen = Boolean(options.disableFullscreen);
        this.onOpenFullscreen = options.onOpenFullscreen || null;
        this.unit = options.unit || '';
        this.title = options.title || '';

        this.explicitColor = typeof options.color === 'string' && options.color.trim() !== ''
            ? options.color.trim()
            : null;
        this.color = this.explicitColor || '#38bdf8';
        this.minVal = options.minVal !== undefined ? options.minVal : -1.2;
        this.maxVal = options.maxVal !== undefined ? options.maxVal : 1.2;
        this.autoScale = Boolean(options.autoScale);
        this.minSpan = options.minSpan !== undefined ? options.minSpan : 0.1;
        this.maxLabelEl = options.maxLabelSelector
            ? (typeof options.maxLabelSelector === 'string' ? document.querySelector(options.maxLabelSelector) : options.maxLabelSelector)
            : null;
        this.minLabelEl = options.minLabelSelector
            ? (typeof options.minLabelSelector === 'string' ? document.querySelector(options.minLabelSelector) : options.minLabelSelector)
            : null;

        attachPlotCardControls(this);

        this._onResize = () => this.resize();
        this._onThemeChange = () => this.render();
        this._resizeObserver = null;

        this.resize();
        window.addEventListener('resize', this._onResize);
        window.addEventListener('themechange', this._onThemeChange);
        if (window.ResizeObserver && this.canvas.parentElement) {
            this._resizeObserver = new ResizeObserver(this._onResize);
            this._resizeObserver.observe(this.canvas.parentElement);
        }
    }

    destroy() {
        window.removeEventListener('resize', this._onResize);
        window.removeEventListener('themechange', this._onThemeChange);
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
        if (_activeViewerPlot === this) {
            _activeViewerPlot = null;
        }
    }

    _syncKeepUI() {
        if (this._keepBtn) {
            this._keepBtn.classList.toggle('is-recording', this.keepRecords);
            this._keepBtn.setAttribute('aria-pressed', this.keepRecords ? 'true' : 'false');
        }
        if (this._keepCountEl) {
            this._keepCountEl.textContent = this.keepRecords ? `(${this.history.length})` : '';
        }
    }

    setKeepRecords(enabled) {
        const next = Boolean(enabled);
        if (next === this.keepRecords) return;
        this.keepRecords = next;
        if (this.keepRecords) {
            // Copia os pontos válidos já presentes na janela de 80 pontos como base inicial
            this.history = [];
            const count = this.validCount;
            const startIdx = this.data.length - count;
            for (let i = startIdx; i < this.data.length; i++) {
                this.history.push({
                    t: this.timeData[i],
                    v: this.data[i]
                });
            }
        } else {
            // Libera o histórico excedente e restringe novamente aos últimos 80 pontos
            this.history = [];
        }
        this._syncKeepUI();
    }

    getActiveRecords() {
        if (this.keepRecords && this.history.length > 0) {
            return this.history;
        }
        const count = this.validCount > 0 ? this.validCount : this.data.length;
        const startIdx = this.data.length - count;
        const list = [];
        for (let i = startIdx; i < this.data.length; i++) {
            list.push({
                t: this.validCount > 0 ? this.timeData[i] : (i - startIdx),
                v: this.data[i]
            });
        }
        return list;
    }

    clear() {
        this.data.fill(0);
        this.timeData.fill(0);
        this.validCount = 0;
        this.sampleCounter = 0;
        this.history = [];
        this._syncKeepUI();
        this.render();
    }

    openFullscreen() {
        openPlotFullscreenModal(this);
    }

    resize() {
        if (!this.canvas) return;
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = rect.width * dpr;
        this.canvas.height = rect.height * dpr;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.scale(dpr, dpr);
        this.width = rect.width;
        this.height = rect.height;
        this.render();
    }

    push(val, time) {
        const numVal = Number(val) || 0;
        const hasExplicitTime = time !== undefined && time !== null && !Number.isNaN(Number(time));
        const t = hasExplicitTime ? Number(time) : this.sampleCounter;
        this.hasExplicitTime = this.hasExplicitTime || hasExplicitTime;
        this.sampleCounter++;

        this.data.push(numVal);
        if (this.data.length > this.maxPoints) {
            this.data.shift();
        }
        this.timeData.push(t);
        if (this.timeData.length > this.maxPoints) {
            this.timeData.shift();
        }
        if (this.validCount < this.maxPoints) {
            this.validCount++;
        }

        if (this.keepRecords) {
            this.history.push({ t, v: numVal });
            if (this.history.length > this.maxHistoryPoints) {
                this.history = compactPlotHistory(this.history, (r) => r.v);
            }
            if (this._keepCountEl) {
                this._keepCountEl.textContent = `(${this.history.length})`;
            }
        }

        this.render();
    }

    render() {
        if (!this.ctx || !this.width || !this.height) return;
        const { ctx, width, height, data } = this;

        ctx.clearRect(0, 0, width, height);

        const tc = getThemeColors();

        // Grade Central Sutil
        ctx.strokeStyle = tc.plotGrid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();

        let currentMin = this.minVal;
        let currentMax = this.maxVal;

        if (this.autoScale && data.length > 0) {
            let dMin = Infinity;
            let dMax = -Infinity;
            for (let i = 0; i < data.length; i++) {
                const v = data[i];
                if (v < dMin) dMin = v;
                if (v > dMax) dMax = v;
            }
            if (this.minVal === 0 && dMin >= 0) {
                currentMin = 0;
                currentMax = Math.max(this.minSpan, dMax * 1.18);
            } else {
                const span = Math.max(this.minSpan, dMax - dMin);
                currentMin = dMin - span * 0.12;
                currentMax = dMax + span * 0.12;
            }
        }

        if (this.maxLabelEl) {
            const prefix = currentMax > 0 ? '+' : '';
            const decimals = currentMax >= 10 ? 1 : 2;
            this.maxLabelEl.textContent = `${prefix}${currentMax.toFixed(decimals)}`;
        }
        if (this.minLabelEl) {
            const decimals = Math.abs(currentMin) >= 10 ? 1 : (currentMin === 0 ? 1 : 2);
            this.minLabelEl.textContent = currentMin.toFixed(decimals);
        }

        const range = (currentMax - currentMin) || 1;
        const getY = (v) => height - ((v - currentMin) / range) * height;
        const stepX = width / (data.length - 1);

        // Curva
        ctx.beginPath();
        data.forEach((val, i) => {
            const x = i * stepX;
            const y = Math.max(2, Math.min(height - 2, getY(val)));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });

        // 1. Preenchimento de Área com Gradiente
        ctx.save();
        ctx.lineTo(width, height);
        ctx.lineTo(0, height);
        ctx.closePath();

        const rawStroke = this.explicitColor ||
                          getComputedStyle(document.documentElement).getPropertyValue('--accent-hud').trim() ||
                          getComputedStyle(document.documentElement).getPropertyValue('--accent-color').trim() ||
                          this.color;
        const strokeColor = resolvePlotCurveColor(rawStroke, tc.theme === 'light', tc.cyan);

        const areaGrad = ctx.createLinearGradient(0, 0, 0, height);
        areaGrad.addColorStop(0, withHexAlpha(strokeColor, '44', 'rgba(56, 189, 248, 0.25)'));
        areaGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = areaGrad;
        ctx.fill();
        ctx.restore();

        // 2. Traço da Linha com Efeito Glow (suavizado no tema claro)
        ctx.save();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 2;
        ctx.shadowColor = tc.theme === 'light' ? 'transparent' : strokeColor;
        ctx.shadowBlur = tc.theme === 'light' ? 0 : 8;
        ctx.stroke();
        ctx.restore();
    }
}

/**
 * Classe controladora de Telemetria Multicanal e Espaço de Fase via HTML5 Canvas
 * Suporta múltiplas curvas simultâneas (ex: Cinética, Potencial, Total), auto-scaling,
 * eixos positivos/negativos (linha zero) e legendas dinâmicas.
 */
export class MultiSeriesPlot {
    /**
     * @param {HTMLCanvasElement|string} canvasTarget - Elemento canvas ou seletor CSS
     * @param {Object} [options]
     * @param {number} [options.maxPoints=100] - Pontos máximos no buffer
     * @param {string} [options.mode='time-series'] - 'time-series' ou 'phase-space'
     * @param {Array<Object>} [options.series] - Configuração das séries [{ id, label, color, unit }]
     * @param {number} [options.minVal] - Limite inferior manual (opcional)
     * @param {number} [options.maxVal] - Limite superior manual (opcional)
     * @param {boolean} [options.showLegend=true] - Exibir legenda dinâmica no topo
     * @param {boolean} [options.showGrid=true] - Exibir grade de referência
     */
    constructor(canvasTarget, options = {}) {
        this.canvas = typeof canvasTarget === 'string' ? document.querySelector(canvasTarget) : canvasTarget;
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');

        this.maxPoints = options.maxPoints || 100;
        this.mode = options.mode || 'time-series';
        this.series = options.series || [
            { id: 'default', label: 'Série 1', color: '#38bdf8' }
        ];
        this.showLegend = options.showLegend !== false;
        this.showGrid = options.showGrid !== false;
        this.fixedMin = options.minVal !== undefined ? options.minVal : null;
        this.fixedMax = options.maxVal !== undefined ? options.maxVal : null;

        this.buffers = {};
        this.latestValues = {};
        this.series.forEach(s => {
            this.buffers[s.id] = [];
            this.latestValues[s.id] = 0;
        });
        this.timeBuffer = [];
        this.phaseBuffer = [];
        this.sampleCounter = 0;

        this.keepRecords = Boolean(options.keepRecords);
        this.maxHistoryPoints = options.maxHistoryPoints || 50000;
        this.history = [];
        this.phaseHistory = [];
        this.disableFullscreen = Boolean(options.disableFullscreen);
        this.onOpenFullscreen = options.onOpenFullscreen || null;
        this.title = options.title || '';

        this.width = 0;
        this.height = 0;

        attachPlotCardControls(this);

        this._onResize = () => this.resize();
        this._onThemeChange = () => this.render();
        this._resizeObserver = null;

        this.resize();
        window.addEventListener('resize', this._onResize);
        window.addEventListener('themechange', this._onThemeChange);
        if (window.ResizeObserver && this.canvas.parentElement) {
            this._resizeObserver = new ResizeObserver(this._onResize);
            this._resizeObserver.observe(this.canvas.parentElement);
        }
    }

    destroy() {
        window.removeEventListener('resize', this._onResize);
        window.removeEventListener('themechange', this._onThemeChange);
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
        if (_activeViewerPlot === this) {
            _activeViewerPlot = null;
        }
    }

    _syncKeepUI() {
        const count = this.mode === 'phase-space' ? this.phaseHistory.length : this.history.length;
        if (this._keepBtn) {
            this._keepBtn.classList.toggle('is-recording', this.keepRecords);
            this._keepBtn.setAttribute('aria-pressed', this.keepRecords ? 'true' : 'false');
        }
        if (this._keepCountEl) {
            this._keepCountEl.textContent = this.keepRecords ? `(${count})` : '';
        }
    }

    setKeepRecords(enabled) {
        const next = Boolean(enabled);
        if (next === this.keepRecords) return;
        this.keepRecords = next;
        if (this.keepRecords) {
            this.history = [];
            const firstSeries = this.series[0];
            const len = firstSeries && this.buffers[firstSeries.id] ? this.buffers[firstSeries.id].length : 0;
            for (let i = 0; i < len; i++) {
                const values = {};
                this.series.forEach(s => {
                    values[s.id] = this.buffers[s.id]?.[i] ?? 0;
                });
                this.history.push({
                    t: this.timeBuffer[i] !== undefined ? this.timeBuffer[i] : i,
                    values
                });
            }
            this.phaseHistory = this.phaseBuffer.map(pt => ({ x: pt.x, p: pt.p }));
        } else {
            this.history = [];
            this.phaseHistory = [];
        }
        this._syncKeepUI();
    }

    getActiveRecords() {
        if (this.keepRecords && this.history.length > 0) {
            return this.history;
        }
        const firstSeries = this.series[0];
        const len = firstSeries && this.buffers[firstSeries.id] ? this.buffers[firstSeries.id].length : 0;
        const list = [];
        for (let i = 0; i < len; i++) {
            const values = {};
            this.series.forEach(s => {
                values[s.id] = this.buffers[s.id]?.[i] ?? 0;
            });
            list.push({
                t: this.timeBuffer[i] !== undefined ? this.timeBuffer[i] : i,
                values
            });
        }
        return list;
    }

    getActivePhaseRecords() {
        if (this.keepRecords && this.phaseHistory.length > 0) {
            return this.phaseHistory;
        }
        return this.phaseBuffer;
    }

    openFullscreen() {
        openPlotFullscreenModal(this);
    }

    resize() {
        if (!this.canvas) return;
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.canvas.width = rect.width * dpr;
        this.canvas.height = rect.height * dpr;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.scale(dpr, dpr);
        this.width = rect.width;
        this.height = rect.height;
        this.render();
    }

    push(dataRecord, time) {
        if (!dataRecord) return;
        const hasExplicitTime = time !== undefined && time !== null && !Number.isNaN(Number(time));
        const t = hasExplicitTime ? Number(time) : this.sampleCounter;
        this.hasExplicitTime = this.hasExplicitTime || hasExplicitTime;
        this.sampleCounter++;

        this.timeBuffer.push(t);
        if (this.timeBuffer.length > this.maxPoints) {
            this.timeBuffer.shift();
        }

        const snap = {};
        this.series.forEach(s => {
            if (dataRecord[s.id] !== undefined) {
                const val = Number(dataRecord[s.id]);
                this.latestValues[s.id] = val;
                this.buffers[s.id].push(val);
                if (this.buffers[s.id].length > this.maxPoints) {
                    this.buffers[s.id].shift();
                }
            }
            snap[s.id] = this.latestValues[s.id] || 0;
        });

        if (this.keepRecords) {
            this.history.push({ t, values: snap });
            if (this.history.length > this.maxHistoryPoints) {
                const primaryId = this.series[0]?.id;
                this.history = compactPlotHistory(this.history, (r) => r.values[primaryId] || 0);
            }
            this._syncKeepUI();
        }

        this.render();
    }

    pushPhasePoint(x, p) {
        const pt = { x: Number(x), p: Number(p) };
        this.phaseBuffer.push(pt);
        if (this.phaseBuffer.length > this.maxPoints * 2) {
            this.phaseBuffer.shift();
        }
        if (this.keepRecords) {
            this.phaseHistory.push(pt);
            if (this.phaseHistory.length > this.maxHistoryPoints) {
                this.phaseHistory = compactPlotHistory(this.phaseHistory, (r) => Math.hypot(r.x, r.p));
            }
            this._syncKeepUI();
        }
        this.render();
    }

    clear() {
        this.series.forEach(s => {
            this.buffers[s.id] = [];
            this.latestValues[s.id] = 0;
        });
        this.timeBuffer = [];
        this.phaseBuffer = [];
        this.history = [];
        this.phaseHistory = [];
        this.sampleCounter = 0;
        this._syncKeepUI();
        this.render();
    }

    render() {
        if (!this.ctx || !this.width || !this.height) return;
        const { ctx, width, height } = this;

        ctx.clearRect(0, 0, width, height);

        if (this.mode === 'phase-space') {
            this.renderPhaseSpace();
            return;
        }

        // --- Renderização Time-Series Multicanal ---
        let min = this.fixedMin !== null ? this.fixedMin : Infinity;
        let max = this.fixedMax !== null ? this.fixedMax : -Infinity;
        let hasData = false;

        this.series.forEach(s => {
            const buf = this.buffers[s.id];
            if (buf && buf.length > 0) {
                hasData = true;
                if (this.fixedMin === null || this.fixedMax === null) {
                    for (let i = 0; i < buf.length; i++) {
                        const v = buf[i];
                        if (this.fixedMin === null && v < min) min = v;
                        if (this.fixedMax === null && v > max) max = v;
                    }
                }
            }
        });

        if (!hasData || min === Infinity) {
            min = this.fixedMin !== null ? this.fixedMin : -1;
            max = this.fixedMax !== null ? this.fixedMax : 1;
        }

        if (min === max) {
            min -= 1;
            max += 1;
        }

        // Margem de respiro de 12%
        const span = max - min;
        const plotMin = min - span * 0.12;
        const plotMax = max + span * 0.12;
        const plotSpan = plotMax - plotMin;

        const getY = (v) => height - ((v - plotMin) / plotSpan) * height;

        const tc = getThemeColors();
        const isLight = tc.theme === 'light';

        // 1. Grade e Linha Zero
        if (this.showGrid) {
            ctx.strokeStyle = tc.plotGrid;
            ctx.lineWidth = 1;
            const gridLines = 4;
            for (let i = 1; i < gridLines; i++) {
                const y = (height / gridLines) * i;
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(width, y);
                ctx.stroke();
            }

            // Eixo zero destacado se estiver na faixa
            if (plotMin < 0 && plotMax > 0) {
                const zeroY = getY(0);
                ctx.strokeStyle = tc.plotAxis;
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(0, zeroY);
                ctx.lineTo(width, zeroY);
                ctx.stroke();
                ctx.setLineDash([]);
            }
        }

        // 2. Traçado das Séries
        this.series.forEach(s => {
            const buf = this.buffers[s.id];
            if (!buf || buf.length < 2) return;

            const stepX = width / (this.maxPoints - 1);
            const offsetIdx = this.maxPoints - buf.length;
            const curveColor = resolvePlotCurveColor(s.color, isLight, tc.cyan);

            ctx.save();
            ctx.strokeStyle = curveColor;
            ctx.lineWidth = 2;
            ctx.shadowColor = isLight ? 'transparent' : curveColor;
            ctx.shadowBlur = isLight ? 0 : 6;
            ctx.beginPath();

            for (let i = 0; i < buf.length; i++) {
                const x = (offsetIdx + i) * stepX;
                const y = Math.max(2, Math.min(height - 2, getY(buf[i])));
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.restore();
        });

        // 3. Legenda Dinâmica no Topo
        if (this.showLegend) {
            ctx.save();
            ctx.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            let legendX = 8;
            const legendY = 14;

            this.series.forEach(s => {
                const val = this.latestValues[s.id] !== undefined ? this.latestValues[s.id].toFixed(1) : '--';
                const text = `${s.label}: ${val}${s.unit || ''}`;
                const curveColor = resolvePlotCurveColor(s.color, isLight, tc.cyan);

                // Marcador circular
                ctx.fillStyle = curveColor;
                ctx.beginPath();
                ctx.arc(legendX + 4, legendY - 3, 3.5, 0, Math.PI * 2);
                ctx.fill();

                // Texto do rótulo
                ctx.fillStyle = tc.plotText;
                ctx.fillText(text, legendX + 11, legendY);

                legendX += ctx.measureText(text).width + 16;
            });
            ctx.restore();
        }
    }

    renderPhaseSpace() {
        const { ctx, width, height, phaseBuffer } = this;
        if (!phaseBuffer || phaseBuffer.length < 2) return;
        const tc = getThemeColors();

        let minX = Infinity, maxX = -Infinity;
        let minP = Infinity, maxP = -Infinity;
        for (let i = 0; i < phaseBuffer.length; i++) {
            const pt = phaseBuffer[i];
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.p < minP) minP = pt.p;
            if (pt.p > maxP) maxP = pt.p;
        }
        if (minX === maxX) { minX -= 1; maxX += 1; }
        if (minP === maxP) { minP -= 1; maxP += 1; }

        const spanX = (maxX - minX) * 1.15;
        const spanP = (maxP - minP) * 1.15;
        const midX = (minX + maxX) / 2;
        const midP = (minP + maxP) / 2;

        const getScreenX = (x) => width / 2 + ((x - midX) / spanX) * width;
        const getScreenY = (p) => height / 2 - ((p - midP) / spanP) * height;

        // Eixos de referência cruzados
        ctx.strokeStyle = tc.plotAxis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.moveTo(width / 2, 0);
        ctx.lineTo(width / 2, height);
        ctx.stroke();

        // Trajetória no espaço de fase com fade temporal
        const total = phaseBuffer.length;
        const phaseRgb = tc.theme === 'light' ? '2, 132, 199' : '56, 189, 248';
        for (let i = 1; i < total; i++) {
            const p0 = phaseBuffer[i - 1];
            const p1 = phaseBuffer[i];
            const alpha = 0.15 + 0.85 * (i / total);

            ctx.strokeStyle = `rgba(${phaseRgb}, ${alpha})`;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(getScreenX(p0.x), getScreenY(p0.p));
            ctx.lineTo(getScreenX(p1.x), getScreenY(p1.p));
            ctx.stroke();
        }

        // Ponto atual
        const last = phaseBuffer[total - 1];
        ctx.fillStyle = tc.accent;
        ctx.beginPath();
        ctx.arc(getScreenX(last.x), getScreenY(last.p), 4, 0, Math.PI * 2);
        ctx.fill();
    }
}

// =============================================================================
// VISUALIZADOR DE GRÁFICO EM TELA CHEIA (.modal-plot-viewer)
// =============================================================================
let _plotViewerModalCtrl = null;
let _activeViewerPlot = null;
let _viewerHoverRatio = null;

function pauseSimulationIfRunning(plotInstance) {
    if (plotInstance && typeof plotInstance.onOpenFullscreen === 'function') {
        plotInstance.onOpenFullscreen(plotInstance);
    }
    const btnPlay = document.querySelector('#btn-play-sim, #canvas-transport-toolbar .btn-toggle');
    if (btnPlay) {
        const isRunning = btnPlay.getAttribute('data-state') === '1' || btnPlay.classList.contains('is-active');
        if (isRunning) {
            btnPlay.click();
        }
    }
}

function getPlotMetadata(plot) {
    const card = plot.card || plot.canvas?.closest('.sim-plot-card');
    const titleEl = card?.querySelector('.plot-title');
    const titleHtml = plot.title || (titleEl ? titleEl.innerHTML : 'Telemetria em Tempo Real');
    const titleText = plot.title || (titleEl ? titleEl.textContent.trim() : 'telemetria');

    let unit = plot.unit || '';
    if (!unit && card) {
        const statValText = card.querySelector('.plot-stat-val')?.textContent?.trim() || '';
        const match = statValText.match(/[-+]?\d+(?:[.,]\d+)?\s*(.+)$/);
        if (match && match[1]) {
            unit = ` ${match[1].trim()}`;
        }
    }
    return { titleHtml, titleText, unit };
}

function ensurePlotViewerModal() {
    if (_plotViewerModalCtrl) return _plotViewerModalCtrl;

    let overlay = document.getElementById('sim-plot-viewer-modal');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'sim-plot-viewer-modal';
        overlay.className = 'sim-modal-overlay modal-plot-viewer hidden';
        overlay.setAttribute('aria-hidden', 'true');
        overlay.setAttribute('role', 'dialog');
        overlay.innerHTML = `
            <div class="sim-modal-container">
                <div class="sim-modal-header">
                    <div class="plot-viewer-header-meta">
                        <div class="sim-modal-title">
                            <img src="../assets/icons/chart-line.svg" class="icon-svg icon-accent" alt="">
                            <span id="pv-modal-title">Telemetria</span>
                        </div>
                        <div class="sim-badge idle" id="pv-modal-badge">
                            <span class="status-dot"></span>
                            <span id="pv-modal-badge-text">Últimos 80 pts</span>
                        </div>
                    </div>
                    <button type="button" class="sim-modal-close" data-modal-close title="Fechar (Esc)" aria-label="Fechar">✕</button>
                </div>
                <div class="sim-modal-body">
                    <div class="plot-viewer-stats">
                        <div class="plot-viewer-stat-box">
                            <span class="plot-viewer-stat-label">Mínimo</span>
                            <span class="plot-viewer-stat-val tone-cyan" id="pv-stat-min">0.00</span>
                        </div>
                        <div class="plot-viewer-stat-box">
                            <span class="plot-viewer-stat-label">Máximo</span>
                            <span class="plot-viewer-stat-val tone-accent" id="pv-stat-max">0.00</span>
                        </div>
                        <div class="plot-viewer-stat-box">
                            <span class="plot-viewer-stat-label">Média</span>
                            <span class="plot-viewer-stat-val tone-emerald" id="pv-stat-avg">0.00</span>
                        </div>
                        <div class="plot-viewer-stat-box">
                            <span class="plot-viewer-stat-label">Registro</span>
                            <span class="plot-viewer-stat-val" id="pv-stat-count">0 pts</span>
                        </div>
                    </div>
                    <div class="plot-viewer-canvas-wrap">
                        <canvas class="plot-viewer-canvas" id="pv-canvas"></canvas>
                    </div>
                </div>
                <div class="sim-modal-footer">
                    <div class="plot-viewer-footer-left">
                        <button type="button" class="plot-keep-records-btn" id="pv-btn-keep" aria-pressed="false">
                            <span class="keep-dot"></span>
                            <span>Manter registros</span>
                            <span class="keep-count" id="pv-keep-count"></span>
                        </button>
                        <button type="button" class="btn-secondary" id="pv-btn-clear" title="Zerar histórico acumulado">
                            <img src="../assets/icons/refresh.svg" class="icon-svg" alt="">
                            <span>Limpar</span>
                        </button>
                    </div>
                    <div class="plot-viewer-footer-right">
                        <button type="button" class="btn-secondary" id="pv-btn-csv" title="Baixar dados em CSV">
                            <span>Exportar CSV</span>
                        </button>
                        <button type="button" class="btn-secondary" id="pv-btn-png" title="Salvar imagem PNG do gráfico">
                            <span>Exportar PNG</span>
                        </button>
                        <button type="button" class="btn-primary tone-accent" data-modal-close>Fechar</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        if (typeof inlineSVGImages === 'function') {
            inlineSVGImages(overlay);
        }
    }

    const modalCtrl = initModal(overlay, {
        onClose: () => {
            _activeViewerPlot = null;
            _viewerHoverRatio = null;
        }
    });
    const pvCanvas = overlay.querySelector('#pv-canvas');

    const updateHoverFromEvent = (e) => {
        if (!pvCanvas || !_activeViewerPlot) return;
        const rect = pvCanvas.getBoundingClientRect();
        if (rect.width <= 0) return;
        const padLeft = 56;
        const padRight = 20;
        const plotW = Math.max(1, rect.width - padLeft - padRight);
        const relX = (e.clientX - rect.left - padLeft) / plotW;
        _viewerHoverRatio = Math.max(0, Math.min(1, relX));
        renderPlotViewerCanvas(_activeViewerPlot);
    };

    if (pvCanvas) {
        pvCanvas.addEventListener('pointerdown', (e) => {
            pvCanvas.setPointerCapture?.(e.pointerId);
            updateHoverFromEvent(e);
        });
        pvCanvas.addEventListener('pointermove', (e) => {
            updateHoverFromEvent(e);
        });
        pvCanvas.addEventListener('pointerleave', () => {
            _viewerHoverRatio = null;
            if (_activeViewerPlot) renderPlotViewerCanvas(_activeViewerPlot);
        });
    }

    overlay.querySelector('#pv-btn-keep')?.addEventListener('click', () => {
        if (!_activeViewerPlot) return;
        _activeViewerPlot.setKeepRecords(!_activeViewerPlot.keepRecords);
        refreshPlotViewerModal(_activeViewerPlot);
    });

    overlay.querySelector('#pv-btn-clear')?.addEventListener('click', () => {
        if (!_activeViewerPlot) return;
        _activeViewerPlot.clear();
        refreshPlotViewerModal(_activeViewerPlot);
    });

    overlay.querySelector('#pv-btn-csv')?.addEventListener('click', () => {
        if (_activeViewerPlot) exportPlotCSV(_activeViewerPlot);
    });

    overlay.querySelector('#pv-btn-png')?.addEventListener('click', () => {
        if (_activeViewerPlot) exportPlotPNG(_activeViewerPlot);
    });

    window.addEventListener('resize', () => {
        if (_activeViewerPlot && !overlay.classList.contains('hidden')) {
            renderPlotViewerCanvas(_activeViewerPlot);
        }
    });

    _plotViewerModalCtrl = { overlay, modalCtrl };
    return _plotViewerModalCtrl;
}

function refreshPlotViewerModal(plot) {
    const { overlay } = ensurePlotViewerModal();
    const { titleHtml, unit } = getPlotMetadata(plot);

    const titleEl = overlay.querySelector('#pv-modal-title');
    if (titleEl) titleEl.innerHTML = titleHtml;

    const isMulti = plot instanceof MultiSeriesPlot;
    const isPhase = isMulti && plot.mode === 'phase-space';
    const records = isPhase ? plot.getActivePhaseRecords() : plot.getActiveRecords();
    const count = records.length;

    const badge = overlay.querySelector('#pv-modal-badge');
    const badgeText = overlay.querySelector('#pv-modal-badge-text');
    if (badge && badgeText) {
        badge.classList.toggle('idle', !plot.keepRecords);
        badgeText.textContent = plot.keepRecords
            ? `Histórico Completo · ${count} pts`
            : `Últimos ${count} pts`;
    }

    const keepBtn = overlay.querySelector('#pv-btn-keep');
    const keepCount = overlay.querySelector('#pv-keep-count');
    if (keepBtn) {
        keepBtn.classList.toggle('is-recording', plot.keepRecords);
        keepBtn.setAttribute('aria-pressed', plot.keepRecords ? 'true' : 'false');
    }
    if (keepCount) {
        keepCount.textContent = plot.keepRecords ? `(${count})` : '';
    }

    // Cálculo de estatísticas (Mínimo, Máximo, Média, Intervalo)
    let minV = Infinity;
    let maxV = -Infinity;
    let sumV = 0;
    let valCount = 0;

    if (isPhase) {
        for (let i = 0; i < records.length; i++) {
            const mag = Math.hypot(records[i].x, records[i].p);
            if (mag < minV) minV = mag;
            if (mag > maxV) maxV = mag;
            sumV += mag;
            valCount++;
        }
    } else if (isMulti) {
        const primaryId = plot.series[0]?.id;
        for (let i = 0; i < records.length; i++) {
            const v = Number(records[i].values?.[primaryId] ?? 0);
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
            sumV += v;
            valCount++;
        }
    } else {
        for (let i = 0; i < records.length; i++) {
            const v = Number(records[i].v ?? 0);
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
            sumV += v;
            valCount++;
        }
    }

    if (valCount === 0) {
        minV = 0;
        maxV = 0;
    }
    const avgV = valCount > 0 ? sumV / valCount : 0;
    const seriesUnit = isMulti ? (plot.series[0]?.unit || unit) : unit;

    const minEl = overlay.querySelector('#pv-stat-min');
    const maxEl = overlay.querySelector('#pv-stat-max');
    const avgEl = overlay.querySelector('#pv-stat-avg');
    const cntEl = overlay.querySelector('#pv-stat-count');

    if (minEl) minEl.textContent = `${minV.toFixed(2)}${seriesUnit}`;
    if (maxEl) maxEl.textContent = `${maxV.toFixed(2)}${seriesUnit}`;
    if (avgEl) avgEl.textContent = `${avgV.toFixed(2)}${seriesUnit}`;
    if (cntEl) {
        if (!isPhase && records.length >= 2 && plot.hasExplicitTime) {
            const dtSpan = Math.max(0, records[records.length - 1].t - records[0].t);
            cntEl.textContent = `${count} pts (${dtSpan.toFixed(1)}s)`;
        } else {
            cntEl.textContent = `${count} amostras`;
        }
    }

    renderPlotViewerCanvas(plot);
}

function renderPlotViewerCanvas(plot) {
    if (!plot) return;
    const overlay = document.getElementById('sim-plot-viewer-modal');
    const canvas = overlay?.querySelector('#pv-canvas');
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;

    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);

    const width = rect.width;
    const height = rect.height;
    ctx.clearRect(0, 0, width, height);

    const padLeft = 56;
    const padRight = 20;
    const padTop = 24;
    const padBottom = 32;
    const plotW = Math.max(10, width - padLeft - padRight);
    const plotH = Math.max(10, height - padTop - padBottom);

    const isMulti = plot instanceof MultiSeriesPlot;
    const isPhase = isMulti && plot.mode === 'phase-space';

    if (isPhase) {
        const pts = plot.getActivePhaseRecords();
        if (pts.length < 2) return;
        let minX = Infinity, maxX = -Infinity, minP = Infinity, maxP = -Infinity;
        for (let i = 0; i < pts.length; i++) {
            if (pts[i].x < minX) minX = pts[i].x;
            if (pts[i].x > maxX) maxX = pts[i].x;
            if (pts[i].p < minP) minP = pts[i].p;
            if (pts[i].p > maxP) maxP = pts[i].p;
        }
        if (minX === maxX) { minX -= 1; maxX += 1; }
        if (minP === maxP) { minP -= 1; maxP += 1; }
        const spanX = (maxX - minX) * 1.15;
        const spanP = (maxP - minP) * 1.15;
        const midX = (minX + maxX) / 2;
        const midP = (minP + maxP) / 2;

        const sx = (x) => padLeft + plotW / 2 + ((x - midX) / spanX) * plotW;
        const sy = (p) => padTop + plotH / 2 - ((p - midP) / spanP) * plotH;

        const tc = getThemeColors();
        const phaseRgb = tc.theme === 'light' ? '2, 132, 199' : '56, 189, 248';
        ctx.strokeStyle = tc.plotAxis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, padTop + plotH / 2);
        ctx.lineTo(padLeft + plotW, padTop + plotH / 2);
        ctx.moveTo(padLeft + plotW / 2, padTop);
        ctx.lineTo(padLeft + plotW / 2, padTop + plotH);
        ctx.stroke();

        for (let i = 1; i < pts.length; i++) {
            const alpha = 0.2 + 0.8 * (i / pts.length);
            ctx.strokeStyle = `rgba(${phaseRgb}, ${alpha})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(sx(pts[i - 1].x), sy(pts[i - 1].p));
            ctx.lineTo(sx(pts[i].x), sy(pts[i].p));
            ctx.stroke();
        }
        return;
    }

    const records = plot.getActiveRecords();
    if (!records || records.length === 0) return;

    // Escala vertical automática sobre todo o registro exibido
    let dMin = Infinity;
    let dMax = -Infinity;
    if (isMulti) {
        plot.series.forEach(s => {
            for (let i = 0; i < records.length; i++) {
                const v = Number(records[i].values?.[s.id] ?? 0);
                if (v < dMin) dMin = v;
                if (v > dMax) dMax = v;
            }
        });
    } else {
        for (let i = 0; i < records.length; i++) {
            const v = Number(records[i].v ?? 0);
            if (v < dMin) dMin = v;
            if (v > dMax) dMax = v;
        }
    }

    if (!Number.isFinite(dMin) || !Number.isFinite(dMax)) {
        dMin = 0;
        dMax = 1;
    }
    const minSpan = plot.minSpan || 0.2;
    let yMin = dMin;
    let yMax = dMax;
    if (plot.minVal === 0 && dMin >= 0) {
        yMin = 0;
        yMax = Math.max(minSpan, dMax * 1.15);
    } else {
        const span = Math.max(minSpan, dMax - dMin);
        yMin = dMin - span * 0.12;
        yMax = dMax + span * 0.12;
    }
    const yRange = (yMax - yMin) || 1;

    const getX = (idx) => padLeft + (records.length > 1 ? (idx / (records.length - 1)) * plotW : plotW / 2);
    const getY = (val) => padTop + plotH - ((val - yMin) / yRange) * plotH;

    const tc = getThemeColors();
    const isLight = tc.theme === 'light';

    // 1. Grade horizontal e vertical + rótulos Y
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const hSteps = 4;
    for (let i = 0; i <= hSteps; i++) {
        const ratio = i / hSteps;
        const y = padTop + ratio * plotH;
        const val = yMax - ratio * yRange;

        ctx.strokeStyle = tc.plotGrid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
        ctx.stroke();

        ctx.fillStyle = tc.plotText;
        ctx.fillText(val.toFixed(Math.abs(yMax) >= 10 ? 1 : 2), padLeft - 8, y);
    }

    const vSteps = 5;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= vSteps; i++) {
        const ratio = i / vSteps;
        const x = padLeft + ratio * plotW;
        const idx = Math.min(records.length - 1, Math.round(ratio * (records.length - 1)));
        const tVal = records[idx]?.t ?? idx;

        ctx.strokeStyle = tc.plotGrid;
        ctx.beginPath();
        ctx.moveTo(x, padTop);
        ctx.lineTo(x, padTop + plotH);
        ctx.stroke();

        ctx.fillStyle = tc.plotText;
        const label = plot.hasExplicitTime ? `${Number(tVal).toFixed(2)}s` : `#${idx + 1}`;
        ctx.fillText(label, x, padTop + plotH + 8);
    }

    // 2. Desenho das curvas
    const rawAccentColor = plot.explicitColor ||
                           getComputedStyle(document.documentElement).getPropertyValue('--accent-hud').trim() ||
                           tc.accent ||
                           plot.color || tc.cyan;
    const accentColor = resolvePlotCurveColor(rawAccentColor, isLight, tc.cyan);

    if (isMulti) {
        plot.series.forEach(s => {
            const color = resolvePlotCurveColor(s.color, isLight, accentColor);
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.2;
            ctx.shadowColor = isLight ? 'transparent' : color;
            ctx.shadowBlur = isLight ? 0 : 6;
            ctx.beginPath();
            for (let i = 0; i < records.length; i++) {
                const x = getX(i);
                const y = getY(Number(records[i].values?.[s.id] ?? 0));
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
            ctx.restore();
        });
    } else {
        ctx.beginPath();
        for (let i = 0; i < records.length; i++) {
            const x = getX(i);
            const y = getY(Number(records[i].v ?? 0));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }

        ctx.save();
        ctx.lineTo(getX(records.length - 1), padTop + plotH);
        ctx.lineTo(getX(0), padTop + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        grad.addColorStop(0, withHexAlpha(accentColor, '33', 'rgba(56, 189, 248, 0.20)'));
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 2.2;
        ctx.shadowColor = isLight ? 'transparent' : accentColor;
        ctx.shadowBlur = isLight ? 0 : 8;
        ctx.stroke();
        ctx.restore();
    }

    // 3. Crosshair interativo de inspeção
    if (_viewerHoverRatio !== null && records.length > 0) {
        const idx = Math.max(0, Math.min(records.length - 1, Math.round(_viewerHoverRatio * (records.length - 1))));
        const cx = getX(idx);
        const rec = records[idx];

        ctx.save();
        ctx.strokeStyle = tc.plotCrosshair;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(cx, padTop);
        ctx.lineTo(cx, padTop + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        const { unit } = getPlotMetadata(plot);
        const tLabel = plot.hasExplicitTime ? `t = ${Number(rec.t).toFixed(2)}s` : `Amostra #${idx + 1}`;
        let infoText = tLabel;

        if (isMulti) {
            const parts = plot.series.map(s => {
                const v = Number(rec.values?.[s.id] ?? 0);
                const y = getY(v);
                ctx.fillStyle = resolvePlotCurveColor(s.color, isLight, accentColor);
                ctx.beginPath();
                ctx.arc(cx, y, 4.5, 0, Math.PI * 2);
                ctx.fill();
                return `${s.label}: ${v.toFixed(2)}${s.unit || ''}`;
            });
            infoText = `${tLabel}  |  ${parts.join(' · ')}`;
        } else {
            const v = Number(rec.v ?? 0);
            const cy = getY(v);
            ctx.fillStyle = accentColor;
            ctx.beginPath();
            ctx.arc(cx, cy, 5, 0, Math.PI * 2);
            ctx.fill();
            infoText = `${tLabel}  |  Valor: ${v.toFixed(3)}${unit}`;
        }

        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
        const textW = ctx.measureText(infoText).width + 18;
        const boxX = Math.max(padLeft + 4, Math.min(padLeft + plotW - textW - 4, cx - textW / 2));
        const boxY = padTop + 6;

        ctx.fillStyle = tc.plotTooltipBg;
        ctx.strokeStyle = tc.plotTooltipBorder;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, textW, 24, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = tc.plotTooltipText;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(infoText, boxX + 9, boxY + 12);
        ctx.restore();
    }
}

function slugifyPlotTitle(text) {
    return (text || 'telemetria')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'telemetria';
}

function exportPlotCSV(plot) {
    const { titleText } = getPlotMetadata(plot);
    const slug = slugifyPlotTitle(titleText);
    const isMulti = plot instanceof MultiSeriesPlot;
    const isPhase = isMulti && plot.mode === 'phase-space';

    const lines = [];
    if (isPhase) {
        const pts = plot.getActivePhaseRecords();
        lines.push('amostra,x,p');
        pts.forEach((pt, i) => {
            lines.push(`${i + 1},${pt.x},${pt.p}`);
        });
    } else if (isMulti) {
        const records = plot.getActiveRecords();
        const headers = ['amostra', plot.hasExplicitTime ? 'tempo_s' : 'indice', ...plot.series.map(s => s.id)];
        lines.push(headers.join(','));
        records.forEach((rec, i) => {
            const row = [i + 1, rec.t, ...plot.series.map(s => rec.values?.[s.id] ?? 0)];
            lines.push(row.join(','));
        });
    } else {
        const records = plot.getActiveRecords();
        lines.push(`amostra,${plot.hasExplicitTime ? 'tempo_s' : 'indice'},valor`);
        records.forEach((rec, i) => {
            lines.push(`${i + 1},${rec.t},${rec.v}`);
        });
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-registro.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

function exportPlotPNG(plot) {
    const { titleText } = getPlotMetadata(plot);
    const slug = slugifyPlotTitle(titleText);
    const pvCanvas = document.querySelector('#sim-plot-viewer-modal #pv-canvas');
    if (!pvCanvas) return;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = pvCanvas.width;
    outCanvas.height = pvCanvas.height;
    const outCtx = outCanvas.getContext('2d');

    const tc = getThemeColors();
    const baseFill = tc.theme === 'light' ? '#fafaf9' : (tc.bgMain || '#0c0a09');
    outCtx.fillStyle = baseFill;
    outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    if (tc.plotBg && tc.plotBg !== baseFill) {
        outCtx.fillStyle = tc.plotBg;
        outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    }
    outCtx.drawImage(pvCanvas, 0, 0);

    const a = document.createElement('a');
    a.href = outCanvas.toDataURL('image/png');
    a.download = `${slug}-grafico.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
}

export function openPlotFullscreenModal(plotInstance) {
    if (!plotInstance) return;
    pauseSimulationIfRunning(plotInstance);

    _activeViewerPlot = plotInstance;
    _viewerHoverRatio = null;

    const { modalCtrl } = ensurePlotViewerModal();
    if (modalCtrl) {
        modalCtrl.open();
    }
    requestAnimationFrame(() => {
        refreshPlotViewerModal(plotInstance);
    });
}

/**
 * Inicializa um modal didático de diálogo, teoria ou instruções iniciais (.sim-modal-overlay)
 * Suporta fechamento por botão [data-modal-close], clique fora e tecla Esc.
 * @param {HTMLElement|string} modalTarget - Seletor ou elemento do modal
 * @param {Object} [options] - Opções adicionais
 * @param {string|HTMLElement} [options.triggerSelector] - Botão que abre o modal ao clicar
 * @param {boolean} [options.autoOpenFirstSession=false] - Se true, abre automaticamente na 1ª visita da sessão (sessionStorage)
 * @param {string} [options.storageKey] - Chave personalizada para o sessionStorage
 * @returns {Object} Controlador com .open(), .close(), .toggle()
 */
// Pilha global de modais abertos (ordem real de abertura, independente da ordem no DOM)
const _openModalStack = [];

export function initModal(modalTarget, options = {}) {
    const modal = typeof modalTarget === 'string' ? document.querySelector(modalTarget) : modalTarget;
    if (!modal) return null;

    const {
        triggerSelector = null,
        autoOpenFirstSession = false,
        storageKey = `sim_onboarding_seen_${window.location.pathname}`,
        onOpen = null,
        onClose = null
    } = options;

    if (!modal.getAttribute('role')) {
        modal.setAttribute('role', 'dialog');
    }
    modal.setAttribute('aria-modal', 'true');

    const titleEl = modal.querySelector('.sim-modal-title');
    if (titleEl && !modal.getAttribute('aria-labelledby') && !modal.getAttribute('aria-label')) {
        if (!titleEl.id) {
            titleEl.id = `${modal.id || 'sim-modal'}-title`;
        }
        modal.setAttribute('aria-labelledby', titleEl.id);
    }

    const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const getFocusableElements = () => Array.from(modal.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
        if (el.closest('.hidden, [hidden]')) return false;
        const style = getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
    });

    let previousFocus = null;

    const open = () => {
        if (!modal.classList.contains('hidden')) return;
        previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

        const existingIdx = _openModalStack.indexOf(modal);
        if (existingIdx !== -1) _openModalStack.splice(existingIdx, 1);
        _openModalStack.push(modal);
        modal.style.zIndex = String(1000 + _openModalStack.length * 10);

        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';

        if (typeof initKaTeXAutoRender === 'function') {
            initKaTeXAutoRender(modal);
        } else if (window.renderMathInElement) {
            window.renderMathInElement(modal, {
                delimiters: [
                    { left: '$$', right: '$$', display: true },
                    { left: '$', right: '$', display: false },
                    { left: '\\(', right: '\\)', display: false },
                    { left: '\\[', right: '\\]', display: true }
                ],
                throwOnError: false
            });
        }

        const containerEl = modal.querySelector('.sim-modal-container') || modal;
        if (!containerEl.hasAttribute('tabindex')) {
            containerEl.setAttribute('tabindex', '-1');
        }
        requestAnimationFrame(() => {
            if (modal.classList.contains('hidden')) return;
            const focusables = getFocusableElements();
            const target = focusables[0] || containerEl;
            target?.focus({ preventScroll: true });
        });

        if (typeof onOpen === 'function') {
            onOpen(modal);
        }
    };

    const close = () => {
        if (modal.classList.contains('hidden')) return;
        const stackIdx = _openModalStack.indexOf(modal);
        if (stackIdx !== -1) _openModalStack.splice(stackIdx, 1);
        modal.style.zIndex = '';

        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
        if (!document.querySelector('.sim-modal-overlay:not(.hidden)')) {
            document.body.style.overflow = '';
        }
        if (autoOpenFirstSession) {
            try { sessionStorage.setItem(storageKey, '1'); } catch (_) {}
        }
        if (previousFocus && document.contains(previousFocus)) {
            previousFocus.focus({ preventScroll: true });
        }
        previousFocus = null;
        if (typeof onClose === 'function') {
            onClose(modal);
        }
    };

    modal.querySelectorAll('[data-modal-close], .sim-modal-close').forEach(btn => {
        btn.addEventListener('click', close);
    });

    modal.addEventListener('click', (e) => {
        if (e.target === modal) close();
    });

    document.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || modal.classList.contains('hidden')) return;
        const topModal = _openModalStack.length > 0
            ? _openModalStack[_openModalStack.length - 1]
            : Array.from(document.querySelectorAll('.sim-modal-overlay:not(.hidden)')).pop();
        if (topModal !== modal) return;

        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
            return;
        }

        if (e.key === 'Tab') {
            const focusables = getFocusableElements();
            if (focusables.length === 0) {
                e.preventDefault();
                return;
            }
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey) {
                if (document.activeElement === first || !modal.contains(document.activeElement)) {
                    e.preventDefault();
                    last.focus();
                }
            } else {
                if (document.activeElement === last || !modal.contains(document.activeElement)) {
                    e.preventDefault();
                    first.focus();
                }
            }
        }
    });

    if (triggerSelector) {
        const triggerBtn = typeof triggerSelector === 'string'
            ? document.querySelector(triggerSelector)
            : triggerSelector;
        if (triggerBtn) {
            triggerBtn.addEventListener('click', open);
        }
    }

    if (autoOpenFirstSession) {
        let alreadySeen = false;
        try {
            alreadySeen = sessionStorage.getItem(storageKey) === '1';
        } catch (_) {}
        if (!alreadySeen) {
            try { sessionStorage.setItem(storageKey, '1'); } catch (_) {}
            open();
        }
    }

    return {
        open,
        close,
        toggle: () => modal.classList.contains('hidden') ? open() : close()
    };
}

/**
 * Inicializa o Modal de Instruções Iniciais / Guia Rápido (.modal-onboarding)
 * Abre automaticamente apenas na primeira visita da sessão (sessionStorage) e depois sob demanda pelo botão de dica.
 * @param {HTMLElement|string} [modalTarget='#modal-onboarding']
 * @param {Object} [options]
 * @param {string|HTMLElement} [options.triggerSelector='#btn-open-onboarding']
 * @param {boolean} [options.autoOpenFirstSession=true]
 * @param {string} [options.storageKey]
 */
export function initOnboardingModal(modalTarget = '#modal-onboarding', options = {}) {
    const modalCtrl = initModal(modalTarget, {
        triggerSelector: '#btn-open-onboarding',
        autoOpenFirstSession: true,
        ...options
    });

    const modal = typeof modalTarget === 'string' ? document.querySelector(modalTarget) : modalTarget;
    if (modal) {
        initOnboardingQRCode(modal, options);
    }

    return modalCtrl;
}

/**
 * Retorna a URL pública canônica (GitHub Pages) da simulação atual.
 * Mesmo quando executado localmente (localhost, 127.0.0.1 ou protocolo file:),
 * garante que o QR Code e o botão de cópia apontem para a versão online hospedada,
 * permitindo que estudantes e dispositivos móveis escaneiem e acessem a página de imediato.
 * Se a simulação não tiver link explicitamente definido, redireciona para a home
 * do portal de simulações (https://nicolas-heringer.github.io/simulacoes/).
 * @param {string} [overrideUrl] - URL customizada opcional
 * @returns {string} URL pública canônica
 */
export function getCanonicalSimulationUrl(overrideUrl = '') {
    if (overrideUrl) return overrideUrl;
    const HOME_URL = 'https://nicolas-heringer.github.io/simulacoes/';
    if (typeof window === 'undefined') return HOME_URL;

    // Catálogo explícito de simulações homologadas
    const KNOWN_SIMULATIONS = new Set([
        'atomo_de_hidrogenio.html',
        'audio.html',
        'clima.html',
        'drude.html',
        'estacionarias2d.html',
        'fonons.html',
        'gravidade.html',
        'matrizes.html',
        'movimento.html',
        'nova_simulacao.html',
        'particulas.html',
        'quedalivre.html',
        'snell.html',
        'telescopios.html',
        'tensor_de_inercia.html',
        'ui_lab.html'
    ]);

    const pathname = window.location.pathname || '';
    const filename = pathname.split('/').filter(Boolean).pop() || '';

    // Se for uma simulação com link explicitamente definido
    if (filename && KNOWN_SIMULATIONS.has(filename)) {
        return `https://nicolas-heringer.github.io/simulacoes/simulacoes/${filename}`;
    }

    // Se for a página inicial na raiz
    if (filename === 'index.html' || filename === '') {
        return HOME_URL;
    }

    // Fallback para qualquer página não explicitamente definida
    return HOME_URL;
}

/**
 * Inicializa o recurso de geração dinâmica de QR Code para compartilhamento com alunos em sala de aula.
 * Carrega o motor de QR Code sob demanda (lazy loading) apenas quando solicitado pelo professor/usuário.
 * @param {HTMLElement|string} modalTarget - Elemento ou seletor do modal
 * @param {Object} [options]
 * @param {string} [options.url] - URL a ser codificada (padrão: URL canônica do GitHub Pages via getCanonicalSimulationUrl)
 * @returns {Object|null}
 */
export function initOnboardingQRCode(modalTarget, options = {}) {
    const modal = typeof modalTarget === 'string' ? document.querySelector(modalTarget) : modalTarget;
    if (!modal) return null;

    const btnToggle = modal.querySelector('#btn-toggle-onboarding-qr, [data-qr-toggle]');
    const panel = modal.querySelector('#onboarding-qr-panel, [data-qr-panel]');
    if (!btnToggle || !panel) return null;

    const canvas = modal.querySelector('#onboarding-qr-canvas, [data-qr-canvas]');
    const inputUrl = modal.querySelector('#onboarding-qr-url, [data-qr-url]');
    const btnCopy = modal.querySelector('#btn-copy-qr-url, [data-qr-copy]');
    const copyLabel = modal.querySelector('#btn-copy-qr-label, [data-qr-copy-label]');
    const btnToggleText = modal.querySelector('#btn-toggle-onboarding-qr-text, [data-qr-toggle-text]');

    const targetUrl = getCanonicalSimulationUrl(options.url);
    let isRendered = false;

    if (inputUrl && targetUrl) {
        inputUrl.value = targetUrl;
        inputUrl.addEventListener('click', () => inputUrl.select());
    }

    const renderQR = async () => {
        if (isRendered || !canvas || !targetUrl) return;
        try {
            const { renderQRCodeToCanvas } = await import('./qr-generator.js');
            renderQRCodeToCanvas(canvas, targetUrl, {
                errorCorrectionLevel: 'M',
                margin: 4,
                size: 180,
                darkColor: '#030712',
                lightColor: '#ffffff'
            });
            isRendered = true;
        } catch (err) {
            console.error('[sim-ui] Erro ao carregar motor de QR Code:', err);
        }
    };

    const togglePanel = () => {
        const isHidden = panel.classList.contains('hidden');
        if (isHidden) {
            panel.classList.remove('hidden');
            btnToggle.classList.add('is-active');
            if (btnToggleText) {
                btnToggleText.textContent = 'Ocultar QR Code';
            }
            renderQR();
            setTimeout(() => {
                panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 50);
        } else {
            panel.classList.add('hidden');
            btnToggle.classList.remove('is-active');
            if (btnToggleText) {
                btnToggleText.textContent = 'Conectar Alunos (QR Code)';
            }
        }
    };

    btnToggle.addEventListener('click', (e) => {
        e.preventDefault();
        togglePanel();
    });

    if (btnCopy) {
        btnCopy.addEventListener('click', async (e) => {
            e.preventDefault();
            if (!targetUrl) return;
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(targetUrl);
                } else if (inputUrl) {
                    inputUrl.select();
                    document.execCommand('copy');
                }
                if (copyLabel) copyLabel.textContent = 'Copiado! ✓';
                btnCopy.classList.add('tone-emerald');
                setTimeout(() => {
                    if (copyLabel) copyLabel.textContent = 'Copiar Link';
                    btnCopy.classList.remove('tone-emerald');
                }, 2000);
            } catch (err) {
                console.warn('[sim-ui] Falha ao copiar URL:', err);
                if (inputUrl) {
                    inputUrl.select();
                    document.execCommand('copy');
                }
            }
        });
    }

    return {
        show: () => { if (panel.classList.contains('hidden')) togglePanel(); },
        hide: () => { if (!panel.classList.contains('hidden')) togglePanel(); },
        toggle: togglePanel
    };
}

/**
 * Inicializa o controle de recolhimento lateral da barra de controles (Modo Foco)
 * Executa transição suave com redimensionamento contínuo da cena WebGL/Three.js.
 * @param {Object} [options]
 * @param {string} [options.layoutSelector='.sim-layout']
 * @param {string} [options.collapseBtnSelector='#btn-collapse-sidebar']
 * @param {string} [options.expandBtnSelector='#btn-expand-sidebar']
 * @param {Function} [options.onResize] - Callback chamado durante o resize (ex: onWindowResize)
 * @returns {Object} Controlador com .collapse(), .expand(), .toggle(), .isCollapsed()
 */
export function initSidebarCollapse({
    layoutSelector = '.sim-layout',
    collapseBtnSelector = '#btn-collapse-sidebar',
    expandBtnSelector = '#btn-expand-sidebar',
    onResize
} = {}) {
    const layout = document.querySelector(layoutSelector);
    const btnCollapse = document.querySelector(collapseBtnSelector);
    const btnExpand = document.querySelector(expandBtnSelector);
    if (!layout) return null;

    const smoothResize = () => {
        const start = performance.now();
        const duration = 350;
        const tick = (now) => {
            if (typeof onResize === 'function') onResize();
            if (now - start < duration) {
                requestAnimationFrame(tick);
            } else {
                if (typeof onResize === 'function') onResize();
            }
        };
        requestAnimationFrame(tick);
    };

    const collapse = () => {
        if (window.innerWidth <= 900) return;
        layout.classList.add('sidebar-collapsed');
        smoothResize();
    };

    const expand = () => {
        if (window.innerWidth <= 900) return;
        layout.classList.remove('sidebar-collapsed');
        smoothResize();
    };

    const toggle = () => {
        if (window.innerWidth <= 900) return;
        layout.classList.toggle('sidebar-collapsed');
        smoothResize();
    };

    if (btnCollapse) {
        btnCollapse.addEventListener('click', () => {
            if (window.innerWidth > 900) collapse();
        });
    }
    if (btnExpand) {
        btnExpand.addEventListener('click', () => {
            if (window.innerWidth > 900) expand();
        });
    }

    // Atalho de Teclado: Tecla 'F' ou '[' para alternar o painel lateral no desktop
    document.addEventListener('keydown', (e) => {
        if (window.innerWidth <= 900) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const target = e.target;
        const tag = target ? target.tagName : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
        if (document.querySelector('.sim-modal-overlay:not(.hidden)')) return;
        if (e.key === 'f' || e.key === 'F' || e.key === '[') {
            toggle();
        }
    });

    return {
        collapse,
        expand,
        toggle,
        isCollapsed: () => layout.classList.contains('sidebar-collapsed')
    };
}

/**
 * Inicializa a navegação de abas no Design System 2.0.
 * Sincroniza botões .tab-btn com os painéis .tab-pane ou .tab-content correspondentes
 * e executa auto-render do KaTeX na aba selecionada.
 * @param {HTMLElement|string} [root=document]
 * @param {Function} [onTabChange] - Callback opcional: (tabId) => void
 */
export function initTabs(root = document, onTabChange = null) {
    const el = typeof root === 'string' ? document.querySelector(root) : root;
    if (!el) return;

    const tabNavs = el.querySelectorAll('.tab-nav');
    tabNavs.forEach((nav, navIdx) => {
        nav.setAttribute('role', 'tablist');
        const buttons = nav.querySelectorAll('.tab-btn');
        const panelContainer = nav.closest('.controls-panel')?.querySelector('.panel-body') || el;
        const panes = panelContainer.querySelectorAll('.tab-pane, .tab-content');

        buttons.forEach((btn, btnIdx) => {
            btn.setAttribute('role', 'tab');
            if (!btn.id) {
                btn.id = `tab-btn-${navIdx}-${btn.dataset.tab || btnIdx}`;
            }
            if (btn.dataset.tab) {
                btn.setAttribute('aria-controls', btn.dataset.tab);
            }
        });

        panes.forEach(pane => {
            pane.setAttribute('role', 'tabpanel');
            const paneKey = pane.id || pane.dataset.tab;
            const ownerBtn = Array.from(buttons).find(b => b.dataset.tab === paneKey);
            if (ownerBtn && ownerBtn.id) {
                pane.setAttribute('aria-labelledby', ownerBtn.id);
            }
        });

        const switchTab = (targetId) => {
            if (!targetId) return;

            buttons.forEach(b => {
                const isSelected = b.dataset.tab === targetId;
                b.classList.toggle('active', isSelected);
                b.setAttribute('aria-selected', isSelected ? 'true' : 'false');
                b.setAttribute('tabindex', isSelected ? '0' : '-1');
            });

            panes.forEach(pane => {
                const matches = pane.id === targetId || pane.dataset.tab === targetId;
                if (matches) {
                    pane.classList.add('active');
                    pane.style.display = 'block';
                    pane.removeAttribute('aria-hidden');
                    if (typeof initKaTeXAutoRender === 'function') {
                        initKaTeXAutoRender(pane);
                    }
                } else {
                    pane.classList.remove('active');
                    pane.style.display = 'none';
                    pane.setAttribute('aria-hidden', 'true');
                }
            });

            if (typeof onTabChange === 'function') {
                onTabChange(targetId);
            }

            el.dispatchEvent(new CustomEvent('tabchange', {
                detail: { tabId: targetId },
                bubbles: true
            }));
        };

        buttons.forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.disabled || btn.classList.contains('disabled')) return;
                switchTab(btn.dataset.tab);
            });
        });

        nav.addEventListener('keydown', (e) => {
            const enabledBtns = Array.from(buttons).filter(b => !b.disabled && !b.classList.contains('disabled'));
            if (enabledBtns.length === 0) return;
            const currentIdx = enabledBtns.indexOf(document.activeElement);
            if (currentIdx === -1) return;

            let nextIdx = -1;
            if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % enabledBtns.length;
            else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + enabledBtns.length) % enabledBtns.length;
            else if (e.key === 'Home') nextIdx = 0;
            else if (e.key === 'End') nextIdx = enabledBtns.length - 1;

            if (nextIdx !== -1) {
                e.preventDefault();
                const nextBtn = enabledBtns[nextIdx];
                nextBtn.focus();
                switchTab(nextBtn.dataset.tab);
            }
        });

        // Sincronização inicial da aba ativa no DOM
        const activeBtn = nav.querySelector('.tab-btn.active') || buttons[0];
        if (activeBtn && activeBtn.dataset.tab) {
            switchTab(activeBtn.dataset.tab);
        }
    });
}

let viewportFixController = null;

/**
 * Inicializa o monitoramento enxuto de Viewport Mobile (visualViewport API)
 * Detecta abertura do teclado virtual (adicionando .is-keyboard-open no <html>),
 * aplica fallback de --app-height em navegadores sem suporte a 100dvh (ou com .vv-force-height)
 * e fornece métricas em tempo real de dvh, safe-area-inset e visualViewport.
 * @param {Function} [onUpdate] - Callback opcional: (metrics) => void
 * @returns {Object} Controlador com .getMetrics(), .update()
 */
export function initViewportFix(onUpdate = null) {
    const root = document.documentElement;
    const vv = window.visualViewport;
    const supportsDvh = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', '100dvh');

    const getMetrics = () => {
        const innerH = window.innerHeight;
        const innerW = window.innerWidth;
        const vvH = vv ? Math.round(vv.height) : innerH;
        const vvW = vv ? Math.round(vv.width) : innerW;
        const keyboardOpen = Boolean(vv && vv.height < innerH * 0.75);
        const cs = getComputedStyle(root);
        const safeBottom = cs.getPropertyValue('--safe-bottom').trim() || '0px';
        const safeTop = cs.getPropertyValue('--safe-top').trim() || '0px';
        return {
            innerWidth: innerW,
            innerHeight: innerH,
            visualWidth: vvW,
            visualHeight: vvH,
            supportsDvh,
            keyboardOpen,
            safeBottom,
            safeTop
        };
    };

    const update = () => {
        const metrics = getMetrics();
        root.classList.toggle('is-keyboard-open', metrics.keyboardOpen);
        if (!supportsDvh || root.classList.contains('vv-force-height')) {
            root.style.setProperty('--app-height', `${metrics.visualHeight}px`);
        }
        if (typeof onUpdate === 'function') {
            onUpdate(metrics);
        }
    };

    if (!viewportFixController) {
        if (vv) {
            vv.addEventListener('resize', update);
            vv.addEventListener('scroll', update);
        }
        window.addEventListener('resize', update);
        window.addEventListener('orientationchange', () => setTimeout(update, 200));
        viewportFixController = { getMetrics, update };
    } else if (typeof onUpdate === 'function') {
        if (vv) vv.addEventListener('resize', () => onUpdate(getMetrics()));
        window.addEventListener('resize', () => onUpdate(getMetrics()));
    }

    update();
    return { getMetrics, update };
}

/**
 * Inicializa o Painel Flutuante de Configurações para telas móveis e tablets (<= 900px)
 * Acionado pelo botão de engrenagem (#btn-mobile-settings / .canvas-btn-settings) no canto inferior direito,
 * fechando ao clicar novamente na engrenagem, clicar fora (no canvas) ou pressionar Escape.
 * Mantém a assinatura initBottomSheet para retrocompatibilidade com todas as simulações.
 * @param {Object|string} [opts] - Opções ou seletor CSS do painel
 * @param {string} [opts.panelSelector='.controls-panel']
 * @param {string} [opts.triggerSelector='#btn-mobile-settings']
 * @param {string} [opts.defaultState='peek'] - 'peek' (fechado) | 'open' / 'half' (aberto)
 * @param {Function} [opts.onStateChange] - Callback: (state) => void ('peek' quando fechado, 'half' quando aberto)
 * @returns {Object} Controlador com .setState(state), .getState(), .toggle(), .open(), .close(), .isOpen()
 */
export function initBottomSheet(opts = {}) {
    initViewportFix();
    const options = typeof opts === 'string' ? { panelSelector: opts } : (opts || {});
    const {
        panelSelector = '.controls-panel',
        triggerSelector = '#btn-mobile-settings',
        defaultState = 'peek',
        onStateChange
    } = options;

    const panel = document.querySelector(panelSelector);
    if (!panel) return null;

    // Localiza ou injeta automaticamente o botão de engrenagem dentro de .canvas-area
    let settingsBtn = document.querySelector(triggerSelector) || document.querySelector('.canvas-btn-settings');
    const canvasArea = document.querySelector('.canvas-area');
    if (!settingsBtn && canvasArea) {
        settingsBtn = document.createElement('button');
        settingsBtn.type = 'button';
        settingsBtn.id = 'btn-mobile-settings';
        settingsBtn.className = 'canvas-btn-settings';
        settingsBtn.title = 'Configurações e Parâmetros';
        settingsBtn.setAttribute('aria-label', 'Configurações e Parâmetros');
        settingsBtn.setAttribute('aria-expanded', 'false');
        canvasArea.appendChild(settingsBtn);
        setElementIcon(settingsBtn, 'gear');
    }

    let isOpen = defaultState === 'open' || defaultState === 'half' || defaultState === 'expanded';
    let currentState = isOpen ? 'half' : 'peek';

    const applyState = (state) => {
        if (window.innerWidth > 900) return;
        isOpen = state === 'open' || state === 'half' || state === 'expanded' || state === true;
        currentState = isOpen ? 'half' : 'peek';

        panel.classList.remove('sheet-peek', 'sheet-half', 'sheet-expanded');
        panel.classList.toggle('mobile-panel-open', isOpen);

        if (settingsBtn) {
            settingsBtn.classList.toggle('is-active', isOpen);
            settingsBtn.setAttribute('aria-expanded', `${isOpen}`);
        }

        if (isOpen) {
            setTimeout(() => {
                window.dispatchEvent(new Event('resize'));
            }, 60);
        }

        if (typeof onStateChange === 'function') {
            onStateChange(currentState);
        }
    };

    // Estado inicial em tela mobile (fechado por padrão)
    if (window.innerWidth <= 900) {
        applyState(defaultState);
    }

    // Ao clicar no botão de engrenagem: abre ou fecha o painel flutuante
    if (settingsBtn && !settingsBtn.dataset.mobileSettingsBound) {
        settingsBtn.dataset.mobileSettingsBound = '1';
        settingsBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (window.innerWidth > 900) return;
            applyState(isOpen ? 'peek' : 'half');
        });
    }

    // Fechar ao clicar/tocar fora do painel (no canvas) quando aberto no mobile
    if (!panel.dataset.outsideDismissBound) {
        panel.dataset.outsideDismissBound = '1';
        document.addEventListener('pointerdown', (e) => {
            if (window.innerWidth > 900 || !isOpen) return;
            const target = e.target;
            if (!target) return;
            if (
                panel.contains(target) ||
                (settingsBtn && settingsBtn.contains(target)) ||
                target.closest('#canvas-transport-toolbar') ||
                target.closest('.sim-modal-overlay')
            ) {
                return;
            }
            applyState('peek');
        });

        window.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || window.innerWidth > 900 || !isOpen) return;
            if (e.defaultPrevented || document.querySelector('.sim-modal-overlay:not(.hidden)')) return;
            applyState('peek');
        });
    }

    // Listener de redimensionamento de janela
    window.addEventListener('resize', () => {
        if (window.innerWidth > 900) {
            isOpen = false;
            currentState = 'peek';
            panel.classList.remove('sheet-peek', 'sheet-half', 'sheet-expanded', 'mobile-panel-open');
            if (settingsBtn) {
                settingsBtn.classList.remove('is-active');
                settingsBtn.setAttribute('aria-expanded', 'false');
            }
        }
    });

    return {
        setState: applyState,
        getState: () => currentState,
        isOpen: () => isOpen,
        open: () => applyState('half'),
        close: () => applyState('peek'),
        toggle: () => applyState(isOpen ? 'peek' : 'half')
    };
}

/**
 * =============================================================================
 * BARRA FLUTUANTE DE FOCO DECLARATIVA & REATIVA (Design System 2.0)
 * =============================================================================
 * Varre o painel de controles em busca de elementos marcados com [data-focus-control]
 * e monta dinamicamente uma barra de ferramentas compacta no canvas, sensível à aba ativa
 * e sincronizada de forma bi-direcional via proxies de eventos e MutationObserver.
 * 
 * Atributos HTML suportados nos elementos originais:
 * - data-focus-control: "action" | "toggle" | "select" | "slider" | "badge"
 * - data-focus-label: Rótulo curto no modo foco (ou "" para apenas ícone)
 * - data-focus-icon: Nome do ícone SVG em ../assets/icons/ (sem .svg)
 * - data-focus-order: Posição numérica de ordenação (ex: 1, 2, 3...)
 * - data-focus-tab: Aba ou modo associado ("base", "construir", etc. ou "global")
 * - data-focus-divider: "before" | "after" | "both" (insere divisores verticais)
 * - data-focus-tooltip: Dica de hover (fallback para title)
 * 
 * @param {Object} [options]
 * @param {string|HTMLElement} [options.toolbarTarget] - Seletor ou container da toolbar
 * @param {string|HTMLElement} [options.scopeSelector='.controls-panel'] - Container raiz dos controles originais
 * @param {string} [options.layoutSelector='.sim-layout'] - Seletor do layout principal
 * @param {boolean} [options.onlyInFocusMode=true] - Se visível apenas no Modo Foco
 * @param {Function} [options.onRebuild] - Callback disparado após reconstrução: (contextId, toolbarEl) => void
 * @returns {Object} Controlador com .rebuild(contextId), .getContainer(), .destroy()
 */
export function initFocusMirrorToolbar(options = {}) {
    const {
        toolbarTarget,
        scopeSelector = '.controls-panel',
        layoutSelector = '.sim-layout',
        onlyInFocusMode = true,
        onRebuild = null
    } = options;

    // 1. Localiza ou cria dinamicamente o container flutuante no canvas
    let container = null;
    if (toolbarTarget) {
        container = typeof toolbarTarget === 'string' ? document.querySelector(toolbarTarget) : toolbarTarget;
    }
    if (!container) {
        container = document.querySelector('#focus-context-toolbar, .focus-mirror-toolbar');
    }
    if (!container) {
        const canvasArea = document.querySelector('.canvas-area');
        if (canvasArea) {
            container = document.createElement('div');
            container.className = 'canvas-toolbar pos-top-left focus-mirror-toolbar';
            canvasArea.appendChild(container);
        }
    }
    if (!container) return null;

    container.classList.add('canvas-toolbar', 'pos-top-left', 'focus-mirror-toolbar');
    if (onlyInFocusMode) {
        container.classList.add('focus-mirror-only-focus');
        container.classList.remove('is-visible');
    } else {
        container.classList.remove('focus-mirror-only-focus');
        container.classList.add('is-visible');
    }

    // 1.1 Empilhamento Vertical Automático no Canto Superior Esquerdo (.canvas-top-left-stack)
    const parentCanvasArea = container.closest('.canvas-area') || document.querySelector('.canvas-area');
    if (parentCanvasArea) {
        let topLeftStack = parentCanvasArea.querySelector('.canvas-top-left-stack');
        if (!topLeftStack) {
            topLeftStack = document.createElement('div');
            topLeftStack.className = 'canvas-top-left-stack';
            parentCanvasArea.insertBefore(topLeftStack, parentCanvasArea.firstChild);
        }

        // Coleta toolbars fixas do canto superior esquerdo (ex: #theme-selector-bar, #display-toolbar)
        const fixedTopLeftBars = Array.from(
            parentCanvasArea.querySelectorAll('.canvas-toolbar.pos-top-left:not(.focus-mirror-toolbar), .theme-selector-bar')
        );
        fixedTopLeftBars.forEach(el => {
            el.style.removeProperty('top');
            el.style.removeProperty('left');
            if (el.parentElement !== topLeftStack) {
                topLeftStack.appendChild(el);
            }
        });

        // Posiciona a barra espelhada do Modo Foco logo abaixo das barras fixas
        container.style.removeProperty('top');
        container.style.removeProperty('left');
        if (container.parentElement !== topLeftStack) {
            topLeftStack.appendChild(container);
        }

        // Posiciona popovers do canto superior esquerdo (ex: #color-customizer-tooltip) logo abaixo das toolbars
        const topLeftPopovers = Array.from(
            parentCanvasArea.querySelectorAll('.sim-popover:not(.pos-top-right):not(.pos-bottom-left):not(.pos-bottom-right), .color-tooltip-popover')
        );
        topLeftPopovers.forEach(pop => {
            pop.style.removeProperty('top');
            pop.style.removeProperty('left');
            if (pop.parentElement !== topLeftStack) {
                topLeftStack.appendChild(pop);
            }
        });
    }

    // Pool de MutationObservers e AbortController ativos para evitar memory leaks
    let activeObservers = [];
    let rebuildAbortController = null;
    let rebuildSeq = 0;
    let navRebuildTimer = null;
    let lastTabChangeTs = 0;

    const cleanupObservers = () => {
        activeObservers.forEach(obs => obs.disconnect());
        activeObservers = [];
        if (rebuildAbortController) {
            rebuildAbortController.abort();
            rebuildAbortController = null;
        }
    };

    /**
     * Detecta o contexto operacional ou aba atualmente ativa na interface
     */
    const detectActiveContext = () => {
        // 1. Subpainéis visíveis no DOM (ex: matrizes.html)
        const visibleSubpane = document.querySelector('.subpane-controls:not(.hidden)');
        if (visibleSubpane && visibleSubpane.id) {
            return visibleSubpane.id.replace(/^subpane-controls-/, '').replace(/^pane-/, '');
        }

        // 2. Seletor de Modo explicitamente navegacional (.mode-selector, #mode-selector ou [data-focus-nav])
        const activeSegment = document.querySelector('.mode-selector .segment-btn.active, #mode-selector .segment-btn.active, [data-focus-nav] .segment-btn.active');
        if (activeSegment) {
            const mode = activeSegment.dataset.mode || activeSegment.dataset.tab;
            if (mode) return mode;
        }

        // 3. Abas tradicionais ativas (.tab-btn.active)
        const activeTabBtn = document.querySelector('.tab-nav .tab-btn.active');
        if (activeTabBtn && activeTabBtn.dataset.tab) {
            return activeTabBtn.dataset.tab.replace(/^tab-/, '');
        }

        // 4. Painel de aba ativo (.tab-pane.active)
        const activePane = document.querySelector('.tab-pane.active, .tab-content.active');
        if (activePane && activePane.id) {
            return activePane.id.replace(/^tab-/, '');
        }

        return 'global';
    };

    /**
     * Identifica a qual aba ou contexto um elemento pertence
     */
    const getElementContext = (el) => {
        const explicitTab = el.getAttribute('data-focus-tab') || el.getAttribute('data-focus-mode');
        if (explicitTab) return explicitTab;

        const subpane = el.closest('.subpane-controls');
        if (subpane && subpane.id) {
            return subpane.id.replace(/^subpane-controls-/, '').replace(/^pane-/, '');
        }

        const tabPane = el.closest('.tab-pane, .tab-content');
        if (tabPane && (tabPane.id || tabPane.dataset.tab)) {
            return (tabPane.id || tabPane.dataset.tab).replace(/^tab-/, '');
        }

        return 'global';
    };

    /**
     * Verifica compatibilidade entre o contexto do controle e o contexto ativo
     */
    const isContextMatching = (ctrlCtx, activeCtx) => {
        if (!ctrlCtx || ctrlCtx === 'global') return true;
        if (!activeCtx || activeCtx === 'global') return true;

        const parts = ctrlCtx.split(',').map(s => s.trim().toLowerCase());
        const act = activeCtx.trim().toLowerCase();

        return parts.some(p => p === act || act.includes(p) || p.includes(act));
    };

    /**
     * Verifica se um elemento ou um de seus ancestrais está oculto via display:none ou [hidden]
     * (exceto se o ocultamento vier apenas de uma aba inativa .tab-pane / .tab-content)
     */
    const isEffectivelyHidden = (el) => {
        let cur = el;
        while (cur && cur !== document.body) {
            if (cur.classList?.contains('tab-pane') || cur.classList?.contains('tab-content')) {
                break;
            }
            if (cur.hasAttribute?.('hidden') || cur.classList?.contains('hidden') || cur.style?.display === 'none') {
                return true;
            }
            cur = cur.parentElement;
        }
        return false;
    };

    /**
     * Reconstrói a barra de ferramentas flutuante para o contexto especificado
     */
    const rebuild = async (targetContext = null) => {
        const seq = ++rebuildSeq;
        if (navRebuildTimer) {
            clearTimeout(navRebuildTimer);
            navRebuildTimer = null;
        }
        cleanupObservers();
        container.innerHTML = '';

        const activeCtx = targetContext || detectActiveContext();
        const scope = typeof scopeSelector === 'string' ? document.querySelector(scopeSelector) : scopeSelector;
        if (!scope) return;

        // Coleta todos os elementos declarados com [data-focus-control]
        const allCandidates = Array.from(scope.querySelectorAll('[data-focus-control]'));
        
        // Filtra os que pertencem ao contexto ativo (ou globais) e não estão ocultos
        const matched = allCandidates.filter(el => {
            if (isEffectivelyHidden(el)) return false;
            const ctx = getElementContext(el);
            return isContextMatching(ctx, activeCtx);
        });

        // Ordena por data-focus-order (crescente)
        matched.sort((a, b) => {
            const orderA = parseFloat(a.getAttribute('data-focus-order') || '999');
            const orderB = parseFloat(b.getAttribute('data-focus-order') || '999');
            return orderA - orderB;
        });

        if (matched.length === 0) {
            container.style.display = 'none';
            if (typeof onRebuild === 'function') onRebuild(activeCtx, container);
            return;
        }

        container.style.display = '';

        rebuildAbortController = new AbortController();
        const { signal } = rebuildAbortController;

        // Cria os espelhos dinâmicos
        for (const orig of matched) {
            const controlType = (orig.getAttribute('data-focus-control') || '').toLowerCase() || 
                                (orig.tagName === 'SELECT' ? 'select' : 
                                 orig.tagName === 'INPUT' && orig.type === 'range' ? 'slider' : 'action');

            const divider = orig.getAttribute('data-focus-divider') || '';
            const addDivider = () => {
                const div = document.createElement('div');
                div.className = 'toolbar-divider';
                container.appendChild(div);
            };

            if (divider === 'before' || divider === 'both') {
                addDivider();
            }

            // --- CASO 1: BOTÕES DE AÇÃO E TOGGLE ---
            if (controlType === 'action' || controlType === 'toggle') {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'toolbar-btn focus-mirror-btn';

                const tooltip = orig.getAttribute('data-focus-tooltip') || orig.title || orig.getAttribute('data-text-idle') || '';
                if (tooltip) btn.title = tooltip;

                // Ícone
                const customIcon = orig.getAttribute('data-focus-icon');
                if (customIcon) {
                    const img = document.createElement('img');
                    img.src = `../assets/icons/${customIcon}.svg`;
                    img.className = 'icon-svg';
                    img.alt = '';
                    btn.appendChild(img);
                } else {
                    const iconEl = orig.querySelector('.icon-svg, svg, img');
                    if (iconEl) {
                        btn.appendChild(iconEl.cloneNode(true));
                    }
                }

                // Rótulo de Texto
                const rawLabel = orig.getAttribute('data-focus-label');
                if (rawLabel !== null) {
                    if (rawLabel.trim() !== '') {
                        const span = document.createElement('span');
                        span.className = 'focus-btn-text';
                        span.textContent = rawLabel.trim();
                        btn.appendChild(span);
                    }
                } else {
                    const origText = (orig.querySelector('.btn-text')?.textContent || orig.textContent || '').trim();
                    if (origText) {
                        const span = document.createElement('span');
                        span.className = 'focus-btn-text';
                        span.textContent = origText;
                        btn.appendChild(span);
                    }
                }

                // Sincroniza classes iniciais
                const syncButtonClasses = () => {
                    const isActive = orig.classList.contains('is-active') || orig.classList.contains('active') || orig.getAttribute('data-state') === '1';
                    btn.classList.toggle('is-active', isActive);
                    btn.classList.toggle('active', isActive);
                    if (controlType === 'toggle' || orig.hasAttribute('aria-pressed')) {
                        btn.setAttribute('aria-pressed', `${isActive}`);
                    }

                    const isDisabled = orig.disabled || orig.classList.contains('is-disabled');
                    btn.disabled = isDisabled;
                    btn.classList.toggle('is-disabled', isDisabled);
                };
                syncButtonClasses();

                // Disparo: Forwarding direto de clique para o elemento original
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    if (!orig.disabled && !orig.classList.contains('is-disabled')) {
                        orig.click();
                    }
                });

                // Observer de mutações no elemento original
                const obs = new MutationObserver(() => {
                    syncButtonClasses();

                    // Sincroniza ícone dinâmico (ex: play <-> pause em botões toggle sem data-focus-icon fixo)
                    if (!customIcon) {
                        const origIcon = orig.querySelector('.icon-svg, svg');
                        const mirrorIcon = btn.querySelector('.icon-svg, svg');
                        const origIsSvg = origIcon?.tagName?.toLowerCase() === 'svg';
                        const mirrorIsSvg = mirrorIcon?.tagName?.toLowerCase() === 'svg';
                        if (origIcon && mirrorIcon && origIcon.outerHTML !== mirrorIcon.outerHTML) {
                            // Evita regredir um <svg> já inlinado no espelho para um <img> ainda pendente no original
                            if (origIsSvg || !mirrorIsSvg) {
                                mirrorIcon.replaceWith(origIcon.cloneNode(true));
                            }
                        } else if (origIcon && !mirrorIcon) {
                            btn.prepend(origIcon.cloneNode(true));
                        }
                    }

                    // Se for toggle sem data-focus-label fixo, atualiza texto dinâmico
                    if (rawLabel === null) {
                        const newText = (orig.querySelector('.btn-text')?.textContent || orig.textContent || '').trim();
                        const span = btn.querySelector('.focus-btn-text');
                        if (span && newText && span.textContent !== newText) {
                            span.textContent = newText;
                        }
                    }
                });
                obs.observe(orig, { attributes: true, attributeFilter: ['class', 'disabled', 'data-state', 'aria-pressed'], childList: true, subtree: true });
                activeObservers.push(obs);

                container.appendChild(btn);
            }

            // --- CASO 2: SELETORES (SELECT) ---
            else if (controlType === 'select') {
                const sel = document.createElement('select');
                sel.className = 'focus-mirror-select';
                const tooltip = orig.getAttribute('data-focus-tooltip') || orig.title || '';
                if (tooltip) sel.title = tooltip;

                // Clona as opções
                Array.from(orig.options).forEach(opt => {
                    const newOpt = document.createElement('option');
                    newOpt.value = opt.value;
                    newOpt.textContent = opt.textContent;
                    newOpt.selected = opt.selected;
                    sel.appendChild(newOpt);
                });
                sel.value = orig.value;
                sel.disabled = orig.disabled || orig.classList.contains('is-disabled');

                // Clone -> Original
                sel.addEventListener('change', () => {
                    orig.value = sel.value;
                    orig.dispatchEvent(new Event('change', { bubbles: true }));
                });

                // Original -> Clone
                const onOrigChange = () => {
                    if (sel.value !== orig.value) {
                        sel.value = orig.value;
                    }
                };
                orig.addEventListener('change', onOrigChange, { signal });

                const obs = new MutationObserver(() => {
                    sel.disabled = orig.disabled || orig.classList.contains('is-disabled');
                });
                obs.observe(orig, { attributes: true, attributeFilter: ['disabled', 'class'] });
                activeObservers.push(obs);

                container.appendChild(sel);
            }

            // --- CASO 3: BADGES DE TELEMETRIA / LEITURA DINÂMICA ---
            else if (controlType === 'badge' || controlType === 'telemetry') {
                const badge = document.createElement('span');
                badge.className = 'focus-mirror-badge';
                badge.textContent = orig.textContent.trim();

                const obs = new MutationObserver(() => {
                    badge.textContent = orig.textContent.trim();
                });
                obs.observe(orig, { characterData: true, childList: true, subtree: true });
                activeObservers.push(obs);

                container.appendChild(badge);
            }

            // --- CASO 4: SLIDERS COMPACTOS ---
            else if (controlType === 'slider') {
                const sourceInput = (orig.tagName === 'INPUT' && orig.type === 'range')
                    ? orig
                    : orig.querySelector('input[type="range"]');
                if (!sourceInput) continue;

                const sliderBox = document.createElement('div');
                sliderBox.className = 'focus-mirror-slider';

                const label = orig.getAttribute('data-focus-label') || sourceInput.getAttribute('data-focus-label');
                if (label) {
                    const lblSpan = document.createElement('span');
                    lblSpan.textContent = label;
                    sliderBox.appendChild(lblSpan);
                }

                const range = document.createElement('input');
                range.type = 'range';
                range.min = (sourceInput.min !== undefined && sourceInput.min !== '') ? sourceInput.min : '0';
                range.max = (sourceInput.max !== undefined && sourceInput.max !== '') ? sourceInput.max : '100';
                range.step = sourceInput.step || '1';
                range.value = sourceInput.value;
                range.disabled = Boolean(sourceInput.disabled || orig.classList.contains('is-disabled'));
                if (label) range.setAttribute('aria-label', label);

                const dualContainer = sourceInput.closest('.sim-dual-slider') || orig.closest('.sim-dual-slider');
                const unitText = dualContainer?.querySelector('.dual-input-unit')?.textContent?.trim() || '';
                const stepStr = range.step || '1';
                const decimals = stepStr.includes('.') ? Math.min(3, stepStr.split('.')[1].length) : 0;
                const formatSliderVal = (v) => {
                    const num = parseFloat(v);
                    const formatted = Number.isFinite(num) ? num.toFixed(decimals) : `${v}`;
                    return unitText ? `${formatted} ${unitText}` : formatted;
                };

                const valSpan = document.createElement('span');
                valSpan.className = 'slider-mirror-val';
                valSpan.textContent = formatSliderVal(sourceInput.value);

                range.addEventListener('input', () => {
                    sourceInput.value = range.value;
                    valSpan.textContent = formatSliderVal(range.value);
                    sourceInput.dispatchEvent(new Event('input', { bubbles: true }));
                });
                range.addEventListener('change', () => {
                    sourceInput.value = range.value;
                    valSpan.textContent = formatSliderVal(range.value);
                    sourceInput.dispatchEvent(new Event('change', { bubbles: true }));
                });

                const onOrigInput = () => {
                    if (range.value !== sourceInput.value) {
                        range.value = sourceInput.value;
                    }
                    valSpan.textContent = formatSliderVal(sourceInput.value);
                };
                sourceInput.addEventListener('input', onOrigInput, { signal });
                sourceInput.addEventListener('change', onOrigInput, { signal });

                const syncDisabled = () => {
                    range.disabled = Boolean(sourceInput.disabled || sourceInput.classList.contains('is-disabled') || orig.classList.contains('is-disabled'));
                };
                const obs = new MutationObserver(syncDisabled);
                obs.observe(sourceInput, { attributes: true, attributeFilter: ['disabled', 'class'] });
                if (orig !== sourceInput) {
                    obs.observe(orig, { attributes: true, attributeFilter: ['class'] });
                }
                activeObservers.push(obs);

                sliderBox.appendChild(range);
                sliderBox.appendChild(valSpan);
                container.appendChild(sliderBox);
            }

            if (divider === 'after' || divider === 'both') {
                addDivider();
            }
        }

        // Inline SVGs recém-adicionados no escopo da toolbar para herdar cores
        await inlineSVGImages(container);
        if (seq !== rebuildSeq) return;

        if (typeof onRebuild === 'function') {
            onRebuild(activeCtx, container);
        }
    };

    // Listeners Automáticos de Navegação por Abas e Modos
    const handleNavClick = (e) => {
        const btn = e.target.closest('.tab-btn, .mode-selector .segment-btn, #mode-selector .segment-btn, [data-focus-nav] .segment-btn');
        if (!btn) return;
        // Evita reconstrução duplicada quando initTabs já disparou 'tabchange' sincronamente neste clique
        if (btn.classList.contains('tab-btn') && (performance.now() - lastTabChangeTs) < 50) {
            return;
        }
        if (navRebuildTimer) clearTimeout(navRebuildTimer);
        navRebuildTimer = setTimeout(() => {
            navRebuildTimer = null;
            rebuild(null);
        }, 30);
    };
    document.addEventListener('click', handleNavClick);

    const handleTabChange = (e) => {
        lastTabChangeTs = performance.now();
        const tabId = e.detail?.tabId;
        rebuild(tabId || null);
    };
    document.addEventListener('tabchange', handleTabChange);

    // Inicialização da primeira montagem
    rebuild();

    return {
        rebuild: (ctx) => rebuild(ctx),
        getContainer: () => container,
        destroy: () => {
            if (navRebuildTimer) {
                clearTimeout(navRebuildTimer);
                navRebuildTimer = null;
            }
            rebuildSeq++;
            cleanupObservers();
            document.removeEventListener('click', handleNavClick);
            document.removeEventListener('tabchange', handleTabChange);
            if (container) container.innerHTML = '';
        }
    };
}

// =============================================================================
// UTILITÁRIOS DE RENDERIZAÇÃO MATEMÁTICA (KATEX)
// =============================================================================

/**
 * Renderiza uma expressão LaTeX em um elemento DOM via KaTeX síncrono.
 * @param {HTMLElement|string} target - Elemento ou seletor CSS
 * @param {string} tex - Código LaTeX
 * @param {object} options - Opções do KaTeX (displayMode, throwOnError, etc.)
 */
export function renderMath(target, tex, options = {}) {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!el) return;
    if (window.katex && typeof window.katex.render === 'function') {
        try {
            window.katex.render(tex, el, {
                throwOnError: false,
                displayMode: false,
                ...options
            });
            return;
        } catch (e) {
            console.warn('[sim-ui] Erro ao renderizar KaTeX:', e);
        }
    }
    el.textContent = tex;
}

/**
 * Converte uma expressão LaTeX diretamente em string HTML compilada pelo KaTeX.
 * @param {string} tex - Código LaTeX
 * @param {object} options - Opções do KaTeX
 * @returns {string} HTML renderizado ou fallback em texto plano
 */
export function renderMathToString(tex, options = {}) {
    if (window.katex && typeof window.katex.renderToString === 'function') {
        try {
            return window.katex.renderToString(tex, {
                throwOnError: false,
                displayMode: false,
                ...options
            });
        } catch (e) {
            console.warn('[sim-ui] Erro ao compilar KaTeX:', e);
        }
    }
    return tex;
}

/**
 * Inicializa a renderização automática de fórmulas matemáticas KaTeX ($...$ e $$...$$).
 * Trata carregamento assíncrono do CDN com tentativas de contingência imediatas.
 * @param {HTMLElement|string} [root=document.body] - Elemento raiz para varredura
 * @param {object} [customOptions] - Opções personalizadas de delimitadores
 */
export function initKaTeXAutoRender(root = document.body, customOptions = {}) {
    const el = typeof root === 'string' ? document.querySelector(root) : root;
    if (!el) return;

    const defaultOptions = {
        delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\(', right: '\\)', display: false },
            { left: '\\[', right: '\\]', display: true }
        ],
        throwOnError: false,
        ...customOptions
    };

    const runRender = () => {
        if (typeof window.renderMathInElement === 'function') {
            try {
                window.renderMathInElement(el, defaultOptions);
            } catch (err) {
                console.warn('[sim-ui] Erro durante auto-render do KaTeX:', err);
            }
        }
    };

    if (typeof window.renderMathInElement === 'function') {
        runRender();
    } else {
        window.addEventListener('load', runRender, { once: true });
        setTimeout(runRender, 150);
        setTimeout(runRender, 500);
        setTimeout(runRender, 1200);
    }
}

/**
 * =============================================================================
 * ÁLGEBRA LINEAR & TENSORES (MatrixMath & MatrixTensorEditor)
 * =============================================================================
 */

/**
 * Normaliza matriz 2x2 para array 2x2 [[a, b], [c, d]]
 */
function normalize2x2(M) {
    if (Array.isArray(M)) return [[M[0][0], M[0][1]], [M[1][0], M[1][1]]];
    return [[M.a ?? 1, M.b ?? 0], [M.c ?? 0, M.d ?? 1]];
}

/**
 * Determinante de matriz 2x2
 */
export function det2x2(M) {
    const m = normalize2x2(M);
    return m[0][0] * m[1][1] - m[0][1] * m[1][0];
}

/**
 * Traço de matriz 2x2
 */
export function trace2x2(M) {
    const m = normalize2x2(M);
    return m[0][0] + m[1][1];
}

/**
 * Autovalores e Autovetores de matriz real 2x2
 */
export function eigen2x2(M) {
    const m = normalize2x2(M);
    const a = m[0][0], b = m[0][1], c = m[1][0], d = m[1][1];
    const tr = a + d;
    const det = a * d - b * c;
    const disc = (a - d) * (a - d) + 4 * b * c;

    if (disc < -1e-12) {
        return {
            isReal: false,
            trace: tr,
            determinant: det,
            eigenvalues: [
                { re: tr / 2, im: Math.sqrt(-disc) / 2 },
                { re: tr / 2, im: -Math.sqrt(-disc) / 2 }
            ],
            eigenvectors: []
        };
    }

    const sqrtDisc = Math.sqrt(Math.max(0, disc));
    const lambda1 = (tr + sqrtDisc) / 2;
    const lambda2 = (tr - sqrtDisc) / 2;

    if (Math.abs(b) <= 1e-9 && Math.abs(c) <= 1e-9 && Math.abs(a - d) <= 1e-9) {
        return {
            isReal: true,
            trace: tr,
            determinant: det,
            eigenvalues: [lambda1, lambda2],
            eigenvectors: [[1, 0], [0, 1]]
        };
    }

    const findVector = (lambda) => {
        let vx, vy;
        if (Math.abs(b) > 1e-9) {
            vx = b;
            vy = lambda - a;
        } else if (Math.abs(c) > 1e-9) {
            vx = lambda - d;
            vy = c;
        } else {
            if (Math.abs(lambda - a) < Math.abs(lambda - d)) {
                vx = 1; vy = 0;
            } else {
                vx = 0; vy = 1;
            }
        }
        const norm = Math.hypot(vx, vy) || 1;
        return [vx / norm, vy / norm];
    };

    return {
        isReal: true,
        trace: tr,
        determinant: det,
        eigenvalues: [lambda1, lambda2],
        eigenvectors: [findVector(lambda1), findVector(lambda2)]
    };
}

/**
 * Determinante de matriz 3x3
 */
export function det3x3(A) {
    return A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
           A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
           A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
}

/**
 * Traço de matriz 3x3
 */
export function trace3x3(A) {
    return A[0][0] + A[1][1] + A[2][2];
}

/**
 * Autovalores analíticos de matriz real simétrica 3x3 com clamp contra overflow de arco-cosseno (Smith/Cardano)
 */
export function solveEigenvaluesSymmetric3x3(A) {
    const p1 = (A[0][1] ** 2) + (A[0][2] ** 2) + (A[1][2] ** 2);
    if (p1 < 1e-14) {
        return [A[0][0], A[1][1], A[2][2]].sort((a, b) => a - b);
    }
    const q = (A[0][0] + A[1][1] + A[2][2]) / 3;
    const p2 = ((A[0][0] - q) ** 2) + ((A[1][1] - q) ** 2) + ((A[2][2] - q) ** 2) + 2 * p1;
    const p = Math.sqrt(p2 / 6);
    if (p < 1e-14) return [q, q, q];

    const B = [
        [(A[0][0] - q) / p, A[0][1] / p, A[0][2] / p],
        [A[1][0] / p, (A[1][1] - q) / p, A[1][2] / p],
        [A[2][0] / p, A[2][1] / p, (A[2][2] - q) / p]
    ];
    const detB = det3x3(B);
    const r = Math.max(-1.0, Math.min(1.0, detB / 2));
    const phi = Math.acos(r) / 3;

    const eig1 = q + 2 * p * Math.cos(phi);
    const eig3 = q + 2 * p * Math.cos(phi + (2 * Math.PI / 3));
    const eig2 = 3 * q - eig1 - eig3;

    return [eig1, eig2, eig3].sort((a, b) => a - b);
}

/**
 * Diagonalização de matriz real simétrica 3x3 via algoritmo cíclico de Jacobi
 * Retorna { values: [λ1, λ2, λ3], vectors: [[x1,y1,z1], [x2,y2,z2], [x3,y3,z3]] } (autovetores colunares ortonormais)
 */
export function diagonalizeSymmetric3x3(A_in, maxSweeps = 30) {
    const A = [
        [A_in[0][0], A_in[0][1], A_in[0][2]],
        [A_in[1][0], A_in[1][1], A_in[1][2]],
        [A_in[2][0], A_in[2][1], A_in[2][2]]
    ];
    const V = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
    ];

    for (let sweep = 0; sweep < maxSweeps; sweep++) {
        const offDiag = Math.abs(A[0][1]) + Math.abs(A[0][2]) + Math.abs(A[1][2]);
        if (offDiag < 1e-13) break;

        const pairs = [[0, 1], [0, 2], [1, 2]];
        for (const [p, q] of pairs) {
            const app = A[p][p];
            const aqq = A[q][q];
            const apq = A[p][q];
            if (Math.abs(apq) < 1e-15) continue;

            const theta = (aqq - app) / (2 * apq);
            const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(1 + theta * theta));
            const c = 1 / Math.sqrt(1 + t * t);
            const s = t * c;
            const tau = s / (1 + c);

            A[p][q] = 0;
            A[q][p] = 0;
            A[p][p] = app - t * apq;
            A[q][q] = aqq + t * apq;

            for (let i = 0; i < 3; i++) {
                if (i !== p && i !== q) {
                    const aip = A[i][p];
                    const aiq = A[i][q];
                    A[i][p] = aip - s * (aiq + tau * aip);
                    A[p][i] = A[i][p];
                    A[i][q] = aiq + s * (aip - tau * aiq);
                    A[q][i] = A[i][q];
                }
            }

            for (let i = 0; i < 3; i++) {
                const vip = V[i][p];
                const viq = V[i][q];
                V[i][p] = vip - s * (viq + tau * vip);
                V[i][q] = viq + s * (vip - tau * viq);
            }
        }
    }

    const vals = [A[0][0], A[1][1], A[2][2]];
    const indices = [0, 1, 2].sort((i, j) => vals[i] - vals[j]);
    const sortedVectors = indices.map(i => [V[0][i], V[1][i], V[2][i]]);

    // Garante base ortonormal destra (det = +1 em SO(3))
    const [v0, v1, v2] = sortedVectors;
    const crossX = v0[1] * v1[2] - v0[2] * v1[1];
    const crossY = v0[2] * v1[0] - v0[0] * v1[2];
    const crossZ = v0[0] * v1[1] - v0[1] * v1[0];
    if (crossX * v2[0] + crossY * v2[1] + crossZ * v2[2] < 0) {
        v2[0] = -v2[0];
        v2[1] = -v2[1];
        v2[2] = -v2[2];
    }

    return {
        values: indices.map(i => vals[i]),
        vectors: sortedVectors
    };
}

/**
 * Componente Reativo de Edição e Análise de Matrizes/Tensores
 */
export class MatrixTensorEditor {
    constructor(container, options = {}) {
        this.container = typeof container === 'string' ? document.querySelector(container) : container;
        this.options = {
            dim: 2,
            symmetric: false,
            step: 0.1,
            labels: null,
            initialValue: null,
            onChange: () => {},
            ...options
        };
        this.inputs = [];
        this.render();
    }

    render() {
        if (!this.container) return;
        this.container.innerHTML = '';
        this.container.classList.add('sim-matrix-tensor-editor');

        const dim = this.options.dim;
        const box = document.createElement('div');
        box.className = 'matrix-box';

        const bracketLeft = document.createElement('span');
        bracketLeft.className = 'matrix-bracket left';
        bracketLeft.textContent = '[';
        box.appendChild(bracketLeft);

        const grid = document.createElement('div');
        grid.className = `matrix-grid matrix-grid-${dim}x${dim}`;
        grid.style.display = 'grid';
        grid.style.gridTemplateColumns = `repeat(${dim}, 1fr)`;
        grid.style.gap = '8px';

        const initVal = this.options.initialValue;
        this.inputs = [];

        for (let r = 0; r < dim; r++) {
            this.inputs[r] = [];
            for (let c = 0; c < dim; c++) {
                const cell = document.createElement('div');
                cell.className = 'matrix-cell';

                const inp = document.createElement('input');
                inp.type = 'number';
                inp.step = this.options.step;
                inp.className = 'sim-input matrix-input';
                inp.dataset.row = r;
                inp.dataset.col = c;

                let defaultVal = (r === c) ? 1 : 0;
                if (initVal) {
                    if (Array.isArray(initVal) && initVal[r] && initVal[r][c] !== undefined) {
                        defaultVal = initVal[r][c];
                    } else if (dim === 2 && typeof initVal === 'object') {
                        const keys = [['a', 'b'], ['c', 'd']];
                        defaultVal = initVal[keys[r][c]] ?? defaultVal;
                    }
                }
                inp.value = defaultVal;

                inp.addEventListener('input', () => {
                    if (this.options.symmetric && r !== c) {
                        const mirror = this.inputs[c][r];
                        if (mirror) mirror.value = inp.value;
                    }
                    this.notifyChange();
                });

                cell.appendChild(inp);
                if (this.options.labels && this.options.labels[r] && this.options.labels[r][c]) {
                    const sub = document.createElement('span');
                    sub.className = 'cell-sub';
                    const rawLabel = String(this.options.labels[r][c]);
                    if (/[\\^_{}]/.test(rawLabel)) {
                        if (window.katex && typeof window.katex.render === 'function') {
                            renderMath(sub, rawLabel, { displayMode: false });
                        } else {
                            // Fallback limpo em HTML (ex: a_{11} -> a<sub>11</sub>) + upgrade KaTeX no load
                            const subMatch = rawLabel.match(/^([A-Za-z0-9]+)_\{([^}]+)\}$/);
                            if (subMatch) {
                                sub.textContent = subMatch[1];
                                const subTag = document.createElement('sub');
                                subTag.textContent = subMatch[2];
                                sub.appendChild(subTag);
                            } else {
                                sub.textContent = rawLabel;
                            }
                            window.addEventListener('load', () => {
                                if (window.katex && typeof window.katex.render === 'function') {
                                    renderMath(sub, rawLabel, { displayMode: false });
                                }
                            }, { once: true });
                        }
                    } else {
                        sub.textContent = rawLabel;
                    }
                    cell.appendChild(sub);
                }

                grid.appendChild(cell);
                this.inputs[r][c] = inp;
            }
        }

        box.appendChild(grid);

        const bracketRight = document.createElement('span');
        bracketRight.className = 'matrix-bracket right';
        bracketRight.textContent = ']';
        box.appendChild(bracketRight);

        this.container.appendChild(box);
    }

    getMatrix() {
        const dim = this.options.dim;
        const res = [];
        for (let r = 0; r < dim; r++) {
            res[r] = [];
            for (let c = 0; c < dim; c++) {
                res[r][c] = parseFloat(this.inputs[r][c].value) || 0;
            }
        }
        return res;
    }

    setMatrix(M) {
        const dim = this.options.dim;
        for (let r = 0; r < dim; r++) {
            for (let c = 0; c < dim; c++) {
                let v = 0;
                if (Array.isArray(M)) {
                    v = M[r]?.[c] ?? 0;
                } else if (dim === 2 && typeof M === 'object') {
                    const keys = [['a', 'b'], ['c', 'd']];
                    v = M[keys[r][c]] ?? 0;
                }
                if (this.inputs[r]?.[c]) {
                    this.inputs[r][c].value = Number.isInteger(v) ? v : v.toFixed(2);
                }
            }
        }
        this.notifyChange();
    }

    notifyChange() {
        const M = this.getMatrix();
        let analysis = null;
        if (this.options.dim === 2) {
            analysis = eigen2x2(M);
        } else if (this.options.dim === 3) {
            const isSym = this.options.symmetric || (
                Math.abs(M[0][1] - M[1][0]) < 1e-9 &&
                Math.abs(M[0][2] - M[2][0]) < 1e-9 &&
                Math.abs(M[1][2] - M[2][1]) < 1e-9
            );
            analysis = {
                trace: trace3x3(M),
                determinant: det3x3(M),
                isSymmetric: isSym,
                ...(isSym ? diagonalizeSymmetric3x3(M) : { values: null, vectors: null })
            };
        }
        this.options.onChange(M, analysis);
    }
}

/**
 * Define o estado semântico de um campo ou controle (.is-valid, .is-invalid, .is-warning, .is-ready, .is-disabled).
 * Atualiza classes CSS, acessibilidade (aria-invalid/aria-disabled), bloqueio de inputs internos em 'disabled'
 * e mensagem de apoio (.field-hint).
 * @param {HTMLElement|string} target - Elemento ou seletor CSS do controle ou container
 * @param {'valid'|'invalid'|'warning'|'ready'|'disabled'|'neutral'|null} state - Novo estado semântico
 * @param {string} [hintText] - Texto explicativo opcional para exibir no .field-hint
 */
export function setFieldState(target, state = null, hintText = '') {
    const el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!el) return;

    const normalizedState = (!state || state === 'neutral' || state === 'normal') ? null : state;

    el.classList.remove('is-valid', 'is-invalid', 'is-warning', 'is-ready', 'is-disabled');

    if (normalizedState) {
        el.classList.add(`is-${normalizedState}`);
        if (normalizedState === 'invalid') {
            el.setAttribute('aria-invalid', 'true');
        } else {
            el.removeAttribute('aria-invalid');
        }
        if (normalizedState === 'disabled') {
            el.setAttribute('aria-disabled', 'true');
        } else {
            el.removeAttribute('aria-disabled');
        }
    } else {
        el.removeAttribute('aria-invalid');
        el.removeAttribute('aria-disabled');
    }

    const innerControls = el.matches?.('input, select, textarea, button')
        ? [el]
        : Array.from(el.querySelectorAll?.('input, select, textarea, button') || []);

    if (normalizedState === 'disabled') {
        innerControls.forEach(ctrl => {
            if (!ctrl.disabled) {
                ctrl.disabled = true;
                ctrl.dataset.disabledByFieldState = 'true';
            }
        });
    } else {
        innerControls.forEach(ctrl => {
            if (ctrl.dataset.disabledByFieldState === 'true') {
                ctrl.disabled = false;
                delete ctrl.dataset.disabledByFieldState;
            }
        });
    }

    let hintEl = el.classList?.contains('field-hint') ? el : el.querySelector?.('.field-hint');
    if (!hintEl && el.id && el.parentElement) {
        hintEl = el.parentElement.querySelector(`.field-hint[data-for="${el.id}"]`);
    }
    if (!hintEl && el.nextElementSibling?.classList?.contains('field-hint')) {
        hintEl = el.nextElementSibling;
    }
    if (hintEl) {
        hintEl.textContent = hintText || '';
        hintEl.className = 'field-hint' + (normalizedState ? ` is-${normalizedState}` : '');
    }
}

// =============================================================================
// 11. SISTEMA DE TEMAS CLARO / ESCURO & EXTRAÇÃO DE TOKENS CSS PARA CANVAS
// =============================================================================

const THEME_STORAGE_KEY = 'sim_theme';
const THEME_COLOR_DARK = '#1c1917';
const THEME_COLOR_LIGHT = '#fafaf9';

// Espelho inline de assets/icons/sun.svg e assets/icons/moon.svg para boot instantâneo sem latência de fetch.
// Manter sincronizado caso os SVGs em assets/icons/{sun,moon}.svg sejam alterados.
const THEME_ICON_SUN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-svg" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="M4.93 4.93l1.41 1.41"/><path d="M17.66 17.66l1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="M6.34 17.66l-1.41 1.41"/><path d="M19.07 4.93l-1.41 1.41"/></svg>`;
const THEME_ICON_MOON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-svg" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;

/**
 * Retorna o tema ativo ('dark' ou 'light').
 * @returns {'dark'|'light'}
 */
export function getTheme() {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/**
 * Extrai em tempo real as cores semânticas do tema ativo diretamente das variáveis CSS.
 * Projetado para alimentar gráficos 2D (RealtimePlot / MultiSeriesPlot) e canvas das simulações.
 */
export function getThemeColors() {
    const s = getComputedStyle(document.documentElement);
    const read = (prop, fallback = '') => s.getPropertyValue(prop).trim() || fallback;
    const theme = getTheme();
    const isLight = theme === 'light';

    return {
        theme,
        bgMain: read('--bg-main', isLight ? '#e7e5e4' : '#0c0a09'),
        bgSurface: read('--bg-surface', isLight ? '#fafaf9' : '#1c1917'),
        bgCard: read('--bg-card', isLight ? '#ffffff' : 'rgba(41, 37, 36, 0.65)'),
        bgCanvas: read('--bg-canvas', '#070b16'),
        accent: read('--accent-color', isLight ? '#1e1b4b' : '#818cf8'),
        accentFg: read('--accent-fg', isLight ? '#ffffff' : '#0c0a09'),
        textPrimary: read('--text-primary', isLight ? '#0f172a' : '#f8fafc'),
        textSecondary: read('--text-secondary', isLight ? '#334155' : '#94a3b8'),
        textMuted: read('--text-muted', isLight ? '#475569' : '#94a3b8'),
        border: read('--border-color', isLight ? '#64748b' : 'rgba(255, 255, 255, 0.28)'),
        plotBg: read('--plot-bg', isLight ? '#fafaf9' : 'rgba(0, 0, 0, 0.40)'),
        plotGrid: read('--plot-grid', isLight ? 'rgba(15, 23, 42, 0.11)' : 'rgba(255, 255, 255, 0.08)'),
        plotAxis: read('--plot-axis', isLight ? 'rgba(15, 23, 42, 0.30)' : 'rgba(255, 255, 255, 0.22)'),
        plotText: read('--plot-text', isLight ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.65)'),
        plotCrosshair: read('--plot-crosshair', isLight ? 'rgba(30, 27, 75, 0.50)' : 'rgba(255, 255, 255, 0.45)'),
        plotTooltipBg: read('--plot-tooltip-bg', isLight ? 'rgba(255, 255, 255, 0.98)' : 'rgba(28, 25, 23, 0.94)'),
        plotTooltipBorder: read('--plot-tooltip-border', isLight ? '#64748b' : 'rgba(255, 255, 255, 0.28)'),
        plotTooltipText: read('--plot-tooltip-text', isLight ? '#0f172a' : '#f8fafc'),
        canvasGrid: read('--canvas-grid', isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.08)'),
        canvasText: read('--canvas-text', isLight ? '#0f172a' : '#f8fafc'),
        cyan: read('--color-cyan', isLight ? '#0369a1' : '#38bdf8'),
        emerald: read('--color-emerald', isLight ? '#15803d' : '#22c55e'),
        purple: read('--color-purple', isLight ? '#7e22ce' : '#a855f7'),
        rose: read('--color-rose', isLight ? '#e11d48' : '#fb7185'),
        pink: read('--color-pink', isLight ? '#db2777' : '#f472b6'),
        orange: read('--color-orange', isLight ? '#c2410c' : '#fb923c')
    };
}

function syncThemeToggleButton(btn, theme) {
    if (!btn) return;
    const isLight = theme === 'light';
    const nextLabel = isLight ? 'Alternar para modo escuro' : 'Alternar para modo claro';
    btn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
    btn.setAttribute('title', nextLabel);
    btn.setAttribute('aria-label', nextLabel);

    const existingIcon = btn.querySelector('.icon-svg');
    const wrapper = document.createElement('span');
    wrapper.innerHTML = isLight ? THEME_ICON_MOON : THEME_ICON_SUN;
    const nextSvg = wrapper.firstElementChild;
    if (existingIcon && nextSvg) {
        existingIcon.replaceWith(nextSvg);
    } else if (nextSvg && !existingIcon) {
        btn.prepend(nextSvg);
    }
}

/**
 * Define e persiste o tema ('dark' ou 'light'), atualizando DOM, meta theme-color e disparando 'themechange'.
 * @param {'dark'|'light'} theme
 * @param {{ persist?: boolean }} [options]
 */
export function setTheme(theme, options = {}) {
    const normalized = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = normalized;

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
        metaTheme.setAttribute('content', normalized === 'light' ? THEME_COLOR_LIGHT : THEME_COLOR_DARK);
    }

    if (options.persist !== false) {
        try {
            localStorage.setItem(THEME_STORAGE_KEY, normalized);
        } catch {
            // Ignora indisponibilidade de storage (ex: contexto restrito)
        }
    }

    document.querySelectorAll('#btn-theme-toggle, [data-theme-toggle]').forEach(btn => {
        syncThemeToggleButton(btn, normalized);
    });

    const viewerOverlay = document.getElementById('sim-plot-viewer-modal');
    if (_activeViewerPlot && viewerOverlay && !viewerOverlay.classList.contains('hidden')) {
        renderPlotViewerCanvas(_activeViewerPlot);
    }

    window.dispatchEvent(new CustomEvent('themechange', {
        detail: { theme: normalized, colors: getThemeColors() }
    }));

    return normalized;
}

/**
 * Alterna entre tema escuro e tema claro.
 */
export function toggleTheme() {
    return setTheme(getTheme() === 'light' ? 'dark' : 'light');
}

/**
 * Inscreve um callback para mudanças de tema. Retorna função para cancelar a inscrição.
 * @param {(detail: { theme: 'dark'|'light', colors: ReturnType<typeof getThemeColors> }) => void} callback
 */
export function onThemeChange(callback) {
    if (typeof callback !== 'function') return () => {};
    const handler = (e) => callback(e.detail || { theme: getTheme(), colors: getThemeColors() });
    window.addEventListener('themechange', handler);
    return () => window.removeEventListener('themechange', handler);
}

let _themeStorageListenerAttached = false;

/**
 * Inicializa o botão de alternância de tema no cabeçalho da simulação (idempotente).
 * @param {string|HTMLElement} [target='#btn-theme-toggle']
 */
export function initThemeToggle(target = '#btn-theme-toggle') {
    const btn = typeof target === 'string' ? document.querySelector(target) : target;
    const current = getTheme();

    if (btn && btn.dataset.themeBound !== 'true') {
        btn.dataset.themeBound = 'true';
        btn.addEventListener('click', () => toggleTheme());
    }
    if (btn) {
        syncThemeToggleButton(btn, current);
    }

    if (!_themeStorageListenerAttached) {
        _themeStorageListenerAttached = true;
        window.addEventListener('storage', (e) => {
            if (e.key === THEME_STORAGE_KEY) {
                setTheme(e.newValue === 'light' ? 'light' : 'dark', { persist: false });
            }
        });
    }

    return { getTheme, setTheme, toggleTheme, getThemeColors, onThemeChange };
}

// Auto-inicialização segura para todas as simulações que importam sim-ui.js
if (typeof document !== 'undefined') {
    const autoBindTheme = () => initThemeToggle('#btn-theme-toggle');
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', autoBindTheme, { once: true });
    } else {
        autoBindTheme();
    }
}



