// Desenha a comemoração de um marco de inscritos (2 mil, 3 mil…) e grava os quadros prontos (yuva420p) em arquivo.
// Roda em processo separado e com baixa prioridade: node marco.js <numero> <altura> <saida>
const path = require('path');
const fs = require('fs');
const C = require('@napi-rs/canvas');
for (const f of ['SemiBold', 'ExtraBold']) C.GlobalFonts.registerFromPath(path.join(__dirname, 'fontes', `Inter-${f}.otf`), 'Taberion' + f);

const FPS = 30, SEG = 14, QUADROS = FPS * SEG;
const [, , numArg, altArg, saida] = process.argv;
const N = Number(numArg) || 2000, H = Number(altArg) || 720, W = Math.round(H * 16 / 9 / 2) * 2, k = H / 720;
const LW = 1280, LH = 720, CX = LW / 2, CY = 300;

// sorteio com semente: a mesma comemoração sai igual sempre
let semente = N * 7919 + 13;
const rnd = () => { semente = (semente * 1664525 + 1013904223) >>> 0; return semente / 4294967296; };
const entre = (a, b) => a + rnd() * (b - a);
const lim = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const suave = t => { t = lim(t); return t * t * (3 - 2 * t); };
const sai = t => 1 - Math.pow(1 - lim(t), 3);
const mola = t => { t = lim(t); return t === 1 ? 1 : 1 - Math.pow(2, -9 * t) * Math.cos(t * 9.5); };
const mil = n => Math.round(n).toLocaleString('pt-BR');

const PAPEL = ['#F0493A', '#F6B73C', '#F3EBDD', '#2F8A5A', '#3E7CB1', '#D98A2B'];
const ESTOURO = 2.5; // segundo em que o contador chega ao número
const confetes = [];
for (let i = 0; i < 190; i++) { // dois canhões, dos cantos de baixo
  const esq = i % 2 === 0, ang = entre(0.95, 1.4), v = entre(720, 1240);
  confetes.push({ x: esq ? -10 : LW + 10, y: LH - 10, vx: Math.cos(ang) * v * (esq ? 1 : -1), vy: -Math.sin(ang) * v, t0: ESTOURO + entre(0, .35), g: entre(300, 430), ar: entre(.55, .95), w: entre(9, 19), h: entre(6, 13), giro: entre(0, 6), vg: entre(-7, 7), dobra: entre(3, 8), cor: PAPEL[Math.floor(rnd() * PAPEL.length)], tri: rnd() < .3 });
}
for (let i = 0; i < 80; i++) // chuva leve depois do estouro
  confetes.push({ x: entre(0, LW), y: -20, vx: entre(-18, 18), vy: entre(70, 120), t0: ESTOURO + entre(1.2, 8), g: 0, ar: 0, w: entre(8, 15), h: entre(5, 10), giro: entre(0, 6), vg: entre(-4, 4), dobra: entre(2, 5), cor: PAPEL[Math.floor(rnd() * PAPEL.length)], tri: rnd() < .3 });
const pombas = [0, 1, 2, 3, 4, 5].map(i => ({ t0: ESTOURO + .1 + i * .22, lado: i % 2 ? 1 : -1, y: entre(330, 470), sobe: entre(300, 460), esc: entre(.62, 1.05), fase: entre(0, 6), dur: entre(4.2, 5.4) }));

const clarear = (hex, f) => { const n = parseInt(hex.slice(1), 16), c = [n >> 16, n >> 8 & 255, n & 255].map(v => Math.round(lim(f > 0 ? v + (255 - v) * f : v * (1 + f), 0, 255))); return `rgb(${c})`; };
function poli(x, pts, cor) { x.fillStyle = cor; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill(); x.strokeStyle = cor; x.lineWidth = .7; x.stroke(); }

// pomba de papel dobrado, olhando para a direita
function pomba(x, bate) {
  const a = Math.sin(bate), asa = -70 * a - 14;
  poli(x, [[-6, 2], [-30, asa * .82], [-52, asa]].concat([[-20, 8]]), '#CFC6B6');            // asa de trás
  poli(x, [[-34, 6], [-78, -6], [-70, 10]], '#E6DECF'); poli(x, [[-34, 8], [-70, 10], [-74, 24]], '#D2C8B7'); // cauda
  poli(x, [[-38, 6], [4, -12], [34, -4]], '#FBF7EF'); poli(x, [[-38, 6], [34, -4], [4, 20]], '#E9E1D2');      // corpo
  poli(x, [[22, -6], [38, -20], [48, -10]], '#FFFDF8'); poli(x, [[22, -6], [48, -10], [34, 2]], '#EDE6D8');    // cabeça
  poli(x, [[47, -13], [58, -8], [47, -8]], '#E39A34');
  x.fillStyle = '#3A322A'; x.beginPath(); x.arc(39, -12, 2, 0, 7); x.fill();
  poli(x, [[-18, 2], [16, -2], [-8, asa * .6]], '#FFFFFF'); poli(x, [[-18, 2], [-8, asa * .6], [-34, asa]], '#EFE8DB'); // asa da frente
}

// estrela de oito pontas em papel facetado (Estrela de Belém)
function estrela(x, r) {
  for (let i = 0; i < 8; i++) {
    const L = i % 2 ? r * .55 : i === 4 ? r * 1.35 : r, a = i * Math.PI / 4 - Math.PI / 2, b = Math.PI / 8, m = r * .24;
    const p = [Math.cos(a) * L, Math.sin(a) * L];
    poli(x, [[0, 0], p, [Math.cos(a - b) * m, Math.sin(a - b) * m]], i % 2 ? '#F1A72E' : '#FFDC7A');
    poli(x, [[0, 0], p, [Math.cos(a + b) * m, Math.sin(a + b) * m]], i % 2 ? '#D9861F' : '#F4B53A');
  }
}

function texto3d(x, t, y, px, prof) {
  x.font = `${px}px TaberionExtraBold`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
  x.save(); x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 34 * k; x.shadowOffsetY = 16 * k; x.fillStyle = '#6E2A12'; x.fillText(t, 0, y + prof); x.restore();
  for (let i = prof; i > 0; i--) { x.fillStyle = clarear('#A8431B', -.35 * i / prof); x.fillText(t, 0, y + i); }
  const g = x.createLinearGradient(0, y - px * .42, 0, y + px * .42); g.addColorStop(0, '#FFF0B8'); g.addColorStop(.48, '#FFC94D'); g.addColorStop(.52, '#F7A928'); g.addColorStop(1, '#EE7F1F');
  x.fillStyle = g; x.fillText(t, 0, y);
  x.strokeStyle = 'rgba(255,248,220,.85)'; x.lineWidth = 1.6; x.strokeText(t, 0, y);
}

function fita(x, abre, t) { // faixa de papel com pontas dobradas
  if (abre <= 0) return;
  x.font = '46px TaberionExtraBold'; x.letterSpacing = '7px';
  const meia = (x.measureText(t).width / 2 + 46) * abre, h = 39;
  for (const s of [-1, 1]) {
    poli(x, [[s * (meia - 30), -h + 20], [s * (meia + 62), -h + 20], [s * (meia + 38), 20], [s * (meia + 62), h + 20], [s * (meia - 30), h + 20]], '#B02E22');
    poli(x, [[s * meia, h], [s * (meia - 30), h], [s * (meia - 30), h + 20]], '#6E1A13');
  }
  x.save(); x.shadowColor = 'rgba(0,0,0,.4)'; x.shadowBlur = 18 * k; x.shadowOffsetY = 8 * k; x.fillStyle = '#DE4335'; x.fillRect(-meia, -h, meia * 2, h * 2); x.restore();
  x.fillStyle = 'rgba(255,255,255,.10)'; x.fillRect(-meia, -h, meia * 2, h * .9);
  x.save(); x.beginPath(); x.rect(-meia, -h, meia * 2, h * 2); x.clip();
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#FFF8EA'; x.fillText(t, 3, 2); x.restore(); x.letterSpacing = '0px';
}

function quadro(x, i) {
  const t = i / FPS, vis = suave(t / .7) * suave((SEG - t) / .9);
  x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, LW, LH); x.globalAlpha = 1;
  // véu escuro: o vídeo continua aparecendo por trás
  const v = x.createRadialGradient(CX, CY, 120, CX, CY, 820); v.addColorStop(0, `rgba(38,18,8,${.52 * vis})`); v.addColorStop(1, `rgba(12,6,3,${.82 * vis})`);
  x.fillStyle = v; x.fillRect(0, 0, LW, LH);
  // raios de luz girando
  const luz = vis * (t < ESTOURO ? .35 * suave(t / 1.5) : .35 + .65 * sai((t - ESTOURO) / .5));
  x.save(); x.translate(CX, CY); x.rotate(t * .11);
  for (let r = 0; r < 18; r++) { const a = r * Math.PI / 9, b = r % 2 ? .055 : .085, L = r % 2 ? 640 : 900, g = x.createRadialGradient(0, 0, 60, 0, 0, L);
    g.addColorStop(0, `rgba(255,214,120,${.36 * luz})`); g.addColorStop(1, 'rgba(255,190,80,0)'); x.fillStyle = g;
    x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(a - b) * L, Math.sin(a - b) * L); x.lineTo(Math.cos(a + b) * L, Math.sin(a + b) * L); x.fill(); }
  x.restore();
  // onda do estouro
  const o = (t - ESTOURO) / .9;
  if (o > 0 && o < 1) { x.strokeStyle = `rgba(255,232,170,${.8 * (1 - o)})`; x.lineWidth = 26 * (1 - o); x.beginPath(); x.arc(CX, CY, 80 + 700 * sai(o), 0, 7); x.stroke(); }
  // pombas por trás do número
  for (const p of pombas) { const u = (t - p.t0) / p.dur; if (u <= 0 || u >= 1) continue;
    x.save(); x.globalAlpha = vis * suave(u / .1) * suave((1 - u) / .15);
    x.translate(CX + p.lado * (90 + u * 660), p.y - p.sobe * Math.pow(u, .8) + Math.sin(t * 2 + p.fase) * 9); x.scale(p.lado * p.esc, p.esc); x.rotate(-.24); pomba(x, t * 11 + p.fase); x.restore(); }
  // estrela
  const es = mola((t - .35) / 1.1) * (t > ESTOURO ? 1 + .22 * Math.exp(-(t - ESTOURO) * 5) : 1);
  if (t > .35) { x.save(); x.globalAlpha = vis; x.translate(CX, 118); x.scale(es, es); x.rotate(Math.sin(t * 1.1) * .05);
    x.shadowColor = `rgba(255,200,90,${.9})`; x.shadowBlur = (26 + 10 * Math.sin(t * 3)) * k; estrela(x, 58); x.restore(); }
  // número contando
  const u = lim((t - .7) / (ESTOURO - .7)), valor = N - Math.max(60, N * .06) * (1 - (1 - Math.pow(1 - u, 2.4)));
  if (t > .6) {
    const pop = t < ESTOURO ? .74 + .12 * u : .86 + .14 * mola((t - ESTOURO) / 1.1);
    x.save(); x.globalAlpha = vis * suave((t - .6) / .4); x.translate(CX, CY + 20); x.scale(pop, pop);
    const txt = mil(t < ESTOURO ? valor : N); texto3d(x, txt, 0, txt.length > 6 ? 190 : 232, 16); x.restore();
  }
  // faixa e mensagem
  x.save(); x.globalAlpha = vis; x.translate(CX, 498); fita(x, mola((t - ESTOURO - .45) / 1), 'INSCRITOS'); x.restore();
  const m = sai((t - ESTOURO - 1.4) / .8);
  if (m > 0) { // esconde a legenda do vídeo atrás da mensagem
    const b = x.createLinearGradient(0, 535, 0, 610); b.addColorStop(0, 'rgba(24,11,5,0)'); b.addColorStop(1, `rgba(24,11,5,${.93 * vis * m})`); x.fillStyle = b; x.fillRect(0, 535, LW, LH - 535); }
  if (m > 0) { x.save(); x.globalAlpha = vis * m; x.translate(CX, 606 + (1 - m) * 22); x.textAlign = 'center'; x.textBaseline = 'middle';
    x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 12 * k; x.fillStyle = '#FFF6E2'; x.font = '37px TaberionExtraBold'; x.fillText('Obrigado por caminhar com a gente!', 0, 0);
    x.fillStyle = '#FFD98A'; x.font = '25px TaberionSemiBold'; x.fillText('Deus abençoe cada um de vocês', 0, 44); x.restore(); }
  // confetes na frente
  for (const c of confetes) { const d = t - c.t0; if (d <= 0) continue;
    const f = c.ar ? (1 - Math.exp(-c.ar * d)) / c.ar : d, px = c.x + c.vx * f + Math.sin(d * 2 + c.giro) * 14, py = c.y + c.vy * f + .5 * c.g * d * d * (c.ar ? .62 : 1); if (py > LH + 30) continue;
    const q = Math.cos(d * c.dobra + c.giro); x.save(); x.globalAlpha = vis; x.translate(px, py); x.rotate(c.giro + c.vg * d * .5); x.scale(1, Math.max(.12, Math.abs(q)));
    x.fillStyle = clarear(c.cor, q > 0 ? .12 : -.22); x.beginPath();
    if (c.tri) { x.moveTo(-c.w * .6, c.h * .6); x.lineTo(c.w * .6, c.h * .6); x.lineTo(0, -c.h); } else x.rect(-c.w / 2, -c.h / 2, c.w, c.h);
    x.fill(); x.restore(); }
}

// RGBA → yuva420p (BT.709, faixa de TV); a cor é ponderada pela transparência para não escurecer as bordas
function converter(d, out) {
  const n = W * H, cu = n, cv = n + n / 4, ca = n + n / 2;
  for (let i = 0, p = 0; i < n; i++, p += 4) { out[i] = 16.5 + .1826 * d[p] + .6142 * d[p + 1] + .0620 * d[p + 2]; out[ca + i] = d[p + 3]; }
  for (let y = 0, j = 0; y < H; y += 2) for (let x = 0; x < W; x += 2, j++) {
    let r = 0, g = 0, b = 0, s = 0;
    for (const q of [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1]) { const p = q * 4, a = d[p + 3]; r += d[p] * a; g += d[p + 1] * a; b += d[p + 2] * a; s += a; }
    if (s) { r /= s; g /= s; b /= s; }
    out[cu + j] = 128.5 - .1006 * r - .3386 * g + .4392 * b; out[cv + j] = 128.5 + .4392 * r - .3989 * g - .0403 * b;
  }
}

const tela = C.createCanvas(W, H), x = tela.getContext('2d'), buf = Buffer.alloc(W * H * 5 / 2), tmp = saida + '.tmp', fd = fs.openSync(tmp, 'w');
for (let i = 0; i < QUADROS; i++) { quadro(x, i); converter(x.getImageData(0, 0, W, H).data, buf); fs.writeSync(fd, buf); }
fs.closeSync(fd); fs.renameSync(tmp, saida);
