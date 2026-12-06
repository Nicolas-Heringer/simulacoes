/**
 * target-scenes.js — Fase 2: Cenas Observáveis Procedurais (Vetor em Canvas 2D)
 *
 * Desenha alvos astronômicos (Estrela Binária, Saturno, Lua) e cotidianos
 * distantes (Pessoas a ~400 m, Animais a ~250 m) com nitidez escalável
 * para qualquer magnificação, zero dependências externas e inversão óptica real.
 */

export const TARGET_CATALOG = Object.freeze({
    binary: {
        id: 'binary',
        label: 'Estrela Binária (Par de Pontos)',
        baseFovArcsec: 60,
        refFovMultiplier: 2.8,
        skyType: 'night',
        supportsPointSep: true,
        distanceLabel: 'Estrelas distantes (∞)',
        description: 'Par estelar dourado e azul (tipo Albireo) separado por Δθ — ideal para testar resolução.'
    },
    saturn: {
        id: 'saturn',
        label: 'Saturno (Anéis & Divisão de Cassini)',
        baseFovArcsec: 120,
        refFovMultiplier: 3.0,
        skyType: 'night',
        supportsPointSep: false,
        distanceLabel: 'Sistema Solar (~1,4 bi km)',
        description: 'Planeta com anéis, Divisão de Cassini e lua Titã — mostra contraste e magnificação.'
    },
    moon: {
        id: 'moon',
        label: 'Lua (Mares & Crateras)',
        baseFovArcsec: 2600,
        refFovMultiplier: 2.2,
        skyType: 'night',
        supportsPointSep: false,
        distanceLabel: 'Órbita terrestre (384 mil km)',
        description: 'Disco lunar com mares basálticos, terminador e crateras em múltiplas escalas.'
    },
    people: {
        id: 'people',
        label: 'Cotidiano: Pessoas com Lanternas (~400 m)',
        baseFovArcsec: 1400,
        refFovMultiplier: 2.4,
        skyType: 'dusk',
        supportsPointSep: true,
        distanceLabel: 'Alvo terrestre distante (~400 m)',
        description: 'Observadores no topo de uma colina ao entardecer — evidencia inversão e desfoque.'
    },
    animals: {
        id: 'animals',
        label: 'Cotidiano: Par de Pássaros (~250 m)',
        baseFovArcsec: 320,
        refFovMultiplier: 2.5,
        skyType: 'day',
        supportsPointSep: true,
        distanceLabel: 'Alvo terrestre distante (~250 m)',
        description: 'Aves pousadas em um galho com bico e plumagem finos — somem sob baixa abertura ou blur.'
    }
});

/**
 * Campo de visão angular mostrado pelo alvo para a magnificação atual.
 */
export function getTargetFovArcsec(targetId, absMagnification) {
    const meta = TARGET_CATALOG[targetId] || TARGET_CATALOG.binary;
    return meta.baseFovArcsec * (14 / Math.max(1, absMagnification));
}

function seededRand(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

function clampChannel(v) {
    return Math.max(0, Math.min(255, Math.round(v)));
}

function drawStarfield(ctx, size, fovArcsec, brightnessGain, seed = 42) {
    const rng = seededRand(seed);
    const half = size * 0.5;
    const pxPerArcsec = size / fovArcsec;

    const bg = ctx.createRadialGradient(half, half, 4, half, half, size * 0.72);
    bg.addColorStop(0, '#070d1d');
    bg.addColorStop(1, '#02050d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    const starCount = 46;
    for (let i = 0; i < starCount; i++) {
        // Coordenadas angulares fixas no céu (±90") para girar e ampliar corretamente com o FOV
        const angX = (rng() - 0.5) * 190;
        const angY = (rng() - 0.5) * 190;
        const x = half + angX * pxPerArcsec;
        const y = half + angY * pxPerArcsec;
        if (x < -4 || x > size + 4 || y < -4 || y > size + 4) continue;

        const baseAlpha = (0.14 + rng() * 0.34) * Math.min(1.5, Math.max(0.35, Math.sqrt(brightnessGain)));
        const r = 0.65 + rng() * 0.85;
        ctx.fillStyle = `rgba(226, 232, 240, ${Math.min(0.85, baseAlpha)})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
    }
}

function drawBinaryStars(ctx, size, params, fovArcsec, brightnessGain) {
    drawStarfield(ctx, size, fovArcsec, brightnessGain, 108);
    const half = size * 0.5;
    const pxPerArcsec = size / fovArcsec;
    const halfSepPx = params.showDualPoints ? (params.angularSepArcsec * 0.5) * pxPerArcsec : 0;

    const coreR = Math.max(1.7, Math.min(4.4, 0.42 * pxPerArcsec));
    const haloR = Math.max(5.5, Math.min(18, coreR * 3.4));
    const gain = Math.min(1.35, Math.max(0.45, Math.pow(brightnessGain, 0.35)));

    const drawSingleStar = (sx, sy, coreHex, midHex, edgeRgb) => {
        const g = ctx.createRadialGradient(sx, sy, coreR * 0.2, sx, sy, haloR);
        g.addColorStop(0, `rgba(255, 255, 255, ${Math.min(1, gain)})`);
        g.addColorStop(0.28, midHex);
        g.addColorStop(0.65, `rgba(${edgeRgb}, ${0.32 * gain})`);
        g.addColorStop(1, `rgba(${edgeRgb}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = coreHex;
        ctx.beginPath();
        ctx.arc(sx, sy, coreR, 0, Math.PI * 2);
        ctx.fill();
    };

    // Estrela A (âmbar/ouro) e Estrela B (azul-celeste)
    drawSingleStar(half - halfSepPx, half, '#fef9c3', '#facc15', '250, 204, 21');
    if (params.showDualPoints) {
        drawSingleStar(half + halfSepPx, half, '#f0f9ff', '#38bdf8', '56, 189, 248');
    }
}

function drawSaturn(ctx, size, fovArcsec, brightnessGain) {
    drawStarfield(ctx, size, fovArcsec * 1.4, brightnessGain, 73);
    const half = size * 0.5;
    const pxPerArcsec = size / fovArcsec;
    const globeR = 9.0 * pxPerArcsec;
    const tilt = -0.34;

    // Lua Titã afastada
    const titanX = half + 46 * pxPerArcsec;
    const titanY = half - 18 * pxPerArcsec;
    if (titanX > -12 && titanX < size + 12 && titanY > -12 && titanY < size + 12) {
        const tR = Math.max(1.4, 1.3 * pxPerArcsec);
        const tg = ctx.createRadialGradient(titanX, titanY, 0.5, titanX, titanY, tR * 3.5);
        tg.addColorStop(0, '#fed7aa');
        tg.addColorStop(0.4, 'rgba(251, 146, 60, 0.5)');
        tg.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = tg;
        ctx.beginPath();
        ctx.arc(titanX, titanY, tR * 3.5, 0, Math.PI * 2);
        ctx.fill();
    }

    const drawRingHalf = (isFront) => {
        ctx.save();
        ctx.translate(half, half);
        ctx.rotate(tilt);
        ctx.beginPath();
        if (isFront) {
            ctx.rect(-globeR * 3.0, 0, globeR * 6.0, globeR * 1.6);
        } else {
            ctx.rect(-globeR * 3.0, -globeR * 1.6, globeR * 6.0, globeR * 1.6);
        }
        ctx.clip();

        ctx.scale(1, 0.34);

        const drawRingBand = (rOuter, rInner, fill) => {
            ctx.fillStyle = fill;
            ctx.beginPath();
            ctx.arc(0, 0, rOuter, 0, Math.PI * 2);
            ctx.arc(0, 0, rInner, 0, Math.PI * 2, true);
            ctx.fill();
        };

        // Anel A externo, Divisão de Cassini (vazio escuro), Anel B brilhante, Anel C interno
        drawRingBand(globeR * 2.32, globeR * 2.02, 'rgba(226, 206, 166, 0.84)');
        drawRingBand(globeR * 2.02, globeR * 1.92, 'rgba(7, 11, 22, 0.92)');
        drawRingBand(globeR * 1.92, globeR * 1.48, 'rgba(248, 232, 198, 0.95)');
        drawRingBand(globeR * 1.48, globeR * 1.24, 'rgba(180, 160, 130, 0.36)');
        ctx.restore();
    };

    // Metade traseira dos anéis
    drawRingHalf(false);

    // Globo de Saturno com faixas atmosféricas e sombreamento de limbo
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(tilt);
    ctx.beginPath();
    ctx.ellipse(0, 0, globeR, globeR * 0.91, 0, 0, Math.PI * 2);
    ctx.clip();

    const gGrad = ctx.createLinearGradient(0, -globeR, 0, globeR);
    gGrad.addColorStop(0, '#b9935a');
    gGrad.addColorStop(0.24, '#e7cf9d');
    gGrad.addColorStop(0.44, '#f5e4bc');
    gGrad.addColorStop(0.56, '#d9ba82');
    gGrad.addColorStop(0.76, '#ebd5a7');
    gGrad.addColorStop(1, '#9f7b48');
    ctx.fillStyle = gGrad;
    ctx.fillRect(-globeR, -globeR, globeR * 2, globeR * 2);

    // Sombra de limbo (iluminação vinda da esquerda superior)
    const limb = ctx.createRadialGradient(-globeR * 0.25, -globeR * 0.22, globeR * 0.2, 0, 0, globeR * 1.15);
    limb.addColorStop(0, 'rgba(255, 250, 235, 0.14)');
    limb.addColorStop(0.68, 'rgba(15, 23, 42, 0.06)');
    limb.addColorStop(1, 'rgba(2, 6, 23, 0.72)');
    ctx.fillStyle = limb;
    ctx.fillRect(-globeR, -globeR, globeR * 2, globeR * 2);
    ctx.restore();

    // Metade frontal dos anéis
    drawRingHalf(true);
}

function drawMoon(ctx, size, fovArcsec, brightnessGain) {
    drawStarfield(ctx, size, fovArcsec * 0.05, brightnessGain * 0.6, 17);
    const half = size * 0.5;
    const pxPerArcsec = size / fovArcsec;
    const moonR = 930 * pxPerArcsec;

    ctx.save();
    ctx.translate(half, half);

    // Brilho suave ao redor do disco lunar
    const halo = ctx.createRadialGradient(0, 0, moonR * 0.92, 0, 0, moonR * 1.16);
    halo.addColorStop(0, 'rgba(226, 232, 240, 0.18)');
    halo.addColorStop(1, 'rgba(226, 232, 240, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, moonR * 1.16, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, moonR, 0, Math.PI * 2);
    ctx.clip();

    // Superfície base (terras altas claras)
    const surfGrad = ctx.createRadialGradient(-moonR * 0.25, -moonR * 0.25, moonR * 0.1, 0, 0, moonR);
    surfGrad.addColorStop(0, '#eef2f6');
    surfGrad.addColorStop(0.7, '#cbd5e1');
    surfGrad.addColorStop(1, '#94a3b8');
    ctx.fillStyle = surfGrad;
    ctx.fillRect(-moonR, -moonR, moonR * 2, moonR * 2);

    // Mares lunares escuros (posições proporcionais ao raio lunar)
    const maria = [
        [-0.28, -0.26, 0.30, 0.24, -0.2], // Imbrium
        [0.18, -0.22, 0.20, 0.18, 0.2],  // Serenitatis
        [0.38, -0.02, 0.22, 0.18, 0.4],  // Tranquillitatis
        [0.54, 0.18, 0.14, 0.13, 0.1],   // Fecunditatis
        [0.58, -0.28, 0.10, 0.11, 0],    // Crisium
        [-0.46, 0.08, 0.24, 0.36, 0.15], // Oceanus Procellarum
        [-0.22, 0.28, 0.14, 0.12, 0]     // Nubium
    ];
    ctx.fillStyle = 'rgba(71, 85, 105, 0.48)';
    for (const [mx, my, rx, ry, rot] of maria) {
        ctx.beginPath();
        ctx.ellipse(mx * moonR, my * moonR, rx * moonR, ry * moonR, rot, 0, Math.PI * 2);
        ctx.fill();
    }

    // Raios brilhantes da cratera Tycho
    const tychoX = -0.14 * moonR;
    const tychoY = 0.56 * moonR;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.28)';
    ctx.lineWidth = Math.max(0.8, moonR * 0.014);
    for (let a = 0; a < 7; a++) {
        const ang = -2.5 + a * 0.52;
        ctx.beginPath();
        ctx.moveTo(tychoX, tychoY);
        ctx.lineTo(tychoX + Math.cos(ang) * moonR * 0.68, tychoY + Math.sin(ang) * moonR * 0.68);
        ctx.stroke();
    }

    // Crateras em múltiplas escalas (borda iluminada à esquerda, sombra interna à direita)
    const craters = [
        [-0.14, 0.56, 0.055], // Tycho
        [-0.28, 0.04, 0.062], // Copernicus
        [-0.46, -0.05, 0.036], // Kepler
        [-0.58, -0.22, 0.030], // Aristarchus
        [-0.18, -0.58, 0.058], // Plato
        [0.02, 0.14, 0.045],
        [0.14, 0.36, 0.064],
        [-0.08, 0.36, 0.038],
        [0.32, 0.44, 0.048],
        [-0.36, 0.46, 0.042],
        [0.18, -0.46, 0.032],
        [0.44, -0.40, 0.036],
        [-0.06, -0.24, 0.028],
        [-0.34, -0.42, 0.024],
        [0.08, 0.58, 0.034],
        [-0.52, 0.34, 0.028]
    ];
    for (const [cx, cy, cr] of craters) {
        const x = cx * moonR;
        const y = cy * moonR;
        const r = Math.max(1.2, cr * moonR);
        ctx.fillStyle = 'rgba(51, 65, 85, 0.42)';
        ctx.beginPath();
        ctx.arc(x + r * 0.15, y + r * 0.1, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.beginPath();
        ctx.arc(x, y, r * 0.88, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = Math.max(0.7, r * 0.16);
        ctx.beginPath();
        ctx.arc(x, y, r * 0.92, Math.PI * 0.65, Math.PI * 1.75);
        ctx.stroke();
    }

    // Terminador suave à direita
    const term = ctx.createLinearGradient(-moonR * 0.2, 0, moonR * 1.02, 0);
    term.addColorStop(0, 'rgba(2, 6, 23, 0)');
    term.addColorStop(0.68, 'rgba(2, 6, 23, 0.12)');
    term.addColorStop(0.88, 'rgba(2, 6, 23, 0.68)');
    term.addColorStop(1, 'rgba(2, 6, 23, 0.94)');
    ctx.fillStyle = term;
    ctx.fillRect(-moonR, -moonR, moonR * 2, moonR * 2);

    ctx.restore();
}

function drawPeopleScene(ctx, size, params, fovArcsec) {
    const half = size * 0.5;
    const pxPerArcsec = size / fovArcsec;

    // Céu de entardecer para destacar silhuetas e lanternas
    const sky = ctx.createLinearGradient(0, 0, 0, size);
    sky.addColorStop(0, '#0f172a');
    sky.addColorStop(0.45, '#1e3a5f');
    sky.addColorStop(0.72, '#c2410c');
    sky.addColorStop(0.84, '#f59e0b');
    sky.addColorStop(1, '#1e293b');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size, size);

    // Estrela vespertina sutil no céu alto
    ctx.fillStyle = 'rgba(254, 249, 195, 0.78)';
    ctx.beginPath();
    ctx.arc(half - 240 * pxPerArcsec, half - 360 * pxPerArcsec, Math.max(1, 3 * pxPerArcsec), 0, Math.PI * 2);
    ctx.fill();

    // Montanhas distantes e colina principal
    const ridgeY = half + 170 * pxPerArcsec;
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(0, ridgeY + 30 * pxPerArcsec);
    ctx.lineTo(half - 600 * pxPerArcsec, ridgeY - 120 * pxPerArcsec);
    ctx.lineTo(half - 220 * pxPerArcsec, ridgeY - 40 * pxPerArcsec);
    ctx.lineTo(half + 280 * pxPerArcsec, ridgeY - 140 * pxPerArcsec);
    ctx.lineTo(size, ridgeY - 20 * pxPerArcsec);
    ctx.lineTo(size, size);
    ctx.lineTo(0, size);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#090d16';
    ctx.beginPath();
    ctx.moveTo(-20, ridgeY + 35 * pxPerArcsec);
    ctx.quadraticCurveTo(half, ridgeY - 38 * pxPerArcsec, size + 20, ridgeY + 45 * pxPerArcsec);
    ctx.lineTo(size + 20, size + 20);
    ctx.lineTo(-20, size + 20);
    ctx.closePath();
    ctx.fill();

    // Pinheiros estilizados nos flancos
    const drawPine = (px, py, h) => {
        ctx.fillStyle = '#090d16';
        ctx.beginPath();
        ctx.moveTo(px, py - h);
        ctx.lineTo(px - h * 0.28, py);
        ctx.lineTo(px + h * 0.28, py);
        ctx.closePath();
        ctx.fill();
    };
    drawPine(half - 340 * pxPerArcsec, ridgeY + 8 * pxPerArcsec, 190 * pxPerArcsec);
    drawPine(half + 350 * pxPerArcsec, ridgeY + 12 * pxPerArcsec, 165 * pxPerArcsec);

    // Pessoas no topo da colina (altura ~440", separação escalada por angularSepArcsec)
    const personH = 440 * pxPerArcsec;
    const baseY = ridgeY - 8 * pxPerArcsec;
    const halfGapPx = params.showDualPoints
        ? ((68 + params.angularSepArcsec * 9.0) * 0.5) * pxPerArcsec
        : 0;

    const drawObserver = (cx, cy, lanternColor, lanternGlowRgb, hasHat) => {
        const s = personH / 100;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.fillStyle = '#070a12';
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.42)';
        ctx.lineWidth = Math.max(0.8, 1.4 * s);

        // Pernas
        ctx.beginPath();
        ctx.moveTo(-6 * s, -36 * s);
        ctx.lineTo(-10 * s, 0);
        ctx.lineTo(-3 * s, 0);
        ctx.lineTo(0, -28 * s);
        ctx.lineTo(4 * s, 0);
        ctx.lineTo(11 * s, 0);
        ctx.lineTo(6 * s, -36 * s);
        ctx.closePath();
        ctx.fill();

        // Tronco / casaco + mochila
        ctx.beginPath();
        ctx.roundRect(-11 * s, -74 * s, 21 * s, 40 * s, 6 * s);
        ctx.fill();
        ctx.stroke();

        // Cabeça (+ boné/chapéu opcional para deixar a inversão óbvia)
        ctx.beginPath();
        ctx.arc(0, -84 * s, 9.5 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (hasHat) {
            ctx.beginPath();
            ctx.roundRect(-11 * s, -93 * s, 22 * s, 4 * s, 2 * s);
            ctx.rect(-7 * s, -100 * s, 14 * s, 8 * s);
            ctx.fill();
        }

        // Braço erguendo lanterna
        ctx.strokeStyle = '#070a12';
        ctx.lineWidth = Math.max(1.5, 4.5 * s);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(8 * s, -66 * s);
        ctx.lineTo(22 * s, -72 * s);
        ctx.stroke();

        // Lanterna brilhante (ponto de referência A/B)
        const lx = 24 * s;
        const ly = -72 * s;
        const lHalo = ctx.createRadialGradient(lx, ly, s, lx, ly, 16 * s);
        lHalo.addColorStop(0, '#ffffff');
        lHalo.addColorStop(0.25, lanternColor);
        lHalo.addColorStop(0.6, `rgba(${lanternGlowRgb}, 0.35)`);
        lHalo.addColorStop(1, `rgba(${lanternGlowRgb}, 0)`);
        ctx.fillStyle = lHalo;
        ctx.beginPath();
        ctx.arc(lx, ly, 16 * s, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(lx, ly, Math.max(1.2, 3.2 * s), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    };

    drawObserver(half - halfGapPx, baseY, '#facc15', '250, 204, 21', true);
    if (params.showDualPoints) {
        drawObserver(half + halfGapPx, baseY, '#38bdf8', '56, 189, 248', false);
    }
}

function drawAnimalsScene(ctx, size, params, fovArcsec) {
    const half = size * 0.5;
    const pxPerArcsec = size / fovArcsec;

    // Céu claro diurno + folhagem suave ao fundo
    const sky = ctx.createLinearGradient(0, 0, 0, size);
    sky.addColorStop(0, '#0284c7');
    sky.addColorStop(0.55, '#7dd3fc');
    sky.addColorStop(1, '#e0f2fe');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size, size);

    // Folhagem distante suave
    ctx.fillStyle = 'rgba(21, 128, 61, 0.25)';
    ctx.beginPath();
    ctx.arc(half - 120 * pxPerArcsec, half + 115 * pxPerArcsec, 105 * pxPerArcsec, 0, Math.PI * 2);
    ctx.arc(half + 125 * pxPerArcsec, half + 125 * pxPerArcsec, 115 * pxPerArcsec, 0, Math.PI * 2);
    ctx.fill();

    // Galho horizontal atravessando a cena
    const branchY = half + 32 * pxPerArcsec;
    ctx.save();
    ctx.strokeStyle = '#451a03';
    ctx.lineWidth = Math.max(2, 12 * pxPerArcsec);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, branchY + 8 * pxPerArcsec);
    ctx.quadraticCurveTo(half, branchY - 6 * pxPerArcsec, size + 10, branchY + 4 * pxPerArcsec);
    ctx.stroke();

    // Folhas nítidas no galho
    ctx.fillStyle = '#15803d';
    const drawLeaf = (lx, ly, ang) => {
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.ellipse(10 * pxPerArcsec, 0, 11 * pxPerArcsec, 4.5 * pxPerArcsec, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    };
    drawLeaf(half - 118 * pxPerArcsec, branchY + 2 * pxPerArcsec, -0.5);
    drawLeaf(half + 104 * pxPerArcsec, branchY, 0.45);
    ctx.restore();

    const halfGapPx = params.showDualPoints
        ? ((52 + params.angularSepArcsec * 3.0) * 0.5) * pxPerArcsec
        : 0;
    const birdScale = pxPerArcsec * 0.92;

    const drawSongbird = (cx, cy, facingRight, plumageHex, chestHex) => {
        const s = birdScale;
        ctx.save();
        ctx.translate(cx, cy);
        if (!facingRight) ctx.scale(-1, 1);

        // Patas agarradas ao galho
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = Math.max(0.9, 1.8 * s);
        ctx.beginPath();
        ctx.moveTo(-4 * s, -2 * s);
        ctx.lineTo(-4 * s, 6 * s);
        ctx.moveTo(4 * s, -2 * s);
        ctx.lineTo(4 * s, 6 * s);
        ctx.stroke();

        // Cauda
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.moveTo(-18 * s, -12 * s);
        ctx.lineTo(-42 * s, -22 * s);
        ctx.lineTo(-38 * s, -12 * s);
        ctx.lineTo(-16 * s, -6 * s);
        ctx.closePath();
        ctx.fill();

        // Corpo oval
        ctx.fillStyle = plumageHex;
        ctx.beginPath();
        ctx.ellipse(0, -16 * s, 21 * s, 14 * s, -0.2, 0, Math.PI * 2);
        ctx.fill();

        // Peito colorido de alto contraste
        ctx.fillStyle = chestHex;
        ctx.beginPath();
        ctx.ellipse(6 * s, -14 * s, 13 * s, 11 * s, -0.1, -0.5, Math.PI * 0.8);
        ctx.fill();

        // Asa com listras finas (ótimas para testar resolução!)
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.ellipse(-6 * s, -16 * s, 14 * s, 7.5 * s, -0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = Math.max(0.7, 1.5 * s);
        ctx.beginPath();
        ctx.moveTo(-14 * s, -15 * s);
        ctx.lineTo(-2 * s, -18 * s);
        ctx.moveTo(-12 * s, -11 * s);
        ctx.lineTo(-1 * s, -14 * s);
        ctx.stroke();

        // Cabeça
        ctx.fillStyle = plumageHex;
        ctx.beginPath();
        ctx.arc(14 * s, -29 * s, 10.5 * s, 0, Math.PI * 2);
        ctx.fill();

        // Bico afiado
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(23 * s, -31 * s);
        ctx.lineTo(35 * s, -28 * s);
        ctx.lineTo(23 * s, -25 * s);
        ctx.closePath();
        ctx.fill();

        // Olho nítido + ponto de brilho branco
        ctx.fillStyle = '#020617';
        ctx.beginPath();
        ctx.arc(17.5 * s, -30.5 * s, Math.max(1.0, 2.8 * s), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(18.3 * s, -31.3 * s, Math.max(0.5, 1.0 * s), 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
    };

    const perchY = branchY - 5 * pxPerArcsec;
    drawSongbird(half - halfGapPx, perchY, true, '#1e3a8a', '#fb923c');
    if (params.showDualPoints) {
        drawSongbird(half + halfGapPx, perchY, false, '#0f766e', '#facc15');
    }
}

/**
 * Desenha a cena observável em um contexto Canvas 2D quadrado (size × size).
 */
export function drawTargetScene(ctx, size, targetId, params, options = {}) {
    const fovArcsec = options.fovArcsec || getTargetFovArcsec(targetId, 14);
    const invert = Boolean(options.invert);
    const brightnessGain = options.brightnessGain ?? 1.0;

    ctx.save();
    ctx.clearRect(0, 0, size, size);
    if (invert) {
        ctx.translate(size, size);
        ctx.rotate(Math.PI);
    }

    switch (targetId) {
        case 'saturn':
            drawSaturn(ctx, size, fovArcsec, brightnessGain);
            break;
        case 'moon':
            drawMoon(ctx, size, fovArcsec, brightnessGain);
            break;
        case 'people':
            drawPeopleScene(ctx, size, params, fovArcsec);
            break;
        case 'animals':
            drawAnimalsScene(ctx, size, params, fovArcsec);
            break;
        case 'binary':
        default:
            drawBinaryStars(ctx, size, params, fovArcsec, brightnessGain);
            break;
    }

    // Ajuste sutil de exposição pela coleta de luz em alvos diurnos/lunares/planetários
    if (targetId !== 'binary' && brightnessGain !== 1.0) {
        if (brightnessGain < 1.0) {
            ctx.fillStyle = `rgba(2, 6, 23, ${Math.min(0.65, (1 - brightnessGain) * 0.65)})`;
            ctx.fillRect(0, 0, size, size);
        } else if (brightnessGain > 1.25 && targetId === 'saturn') {
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.14, (brightnessGain - 1.25) * 0.04)})`;
            ctx.fillRect(0, 0, size, size);
        }
    }

    ctx.restore();
}

export function formatAngleLabel(arcsec) {
    if (arcsec >= 3600) {
        return `${(arcsec / 3600).toFixed(2)}°`;
    }
    if (arcsec >= 90) {
        return `${(arcsec / 60).toFixed(1)}'`;
    }
    return `${arcsec.toFixed(1)}"`;
}

export function clampByte(v) {
    return clampChannel(v);
}
