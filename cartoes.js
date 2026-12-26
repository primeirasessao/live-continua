// Desenha os cartões de alerta e os entrega ao ffmpeg como quadros RGBA por um pipe.
// Se a biblioteca de desenho não carregar, `disponivel` fica false e a live segue sem alertas.
const fs = require('fs');
const path = require('path');
let C = null;
try {
  C = require('@napi-rs/canvas');
  for (const f of ['SemiBold', 'ExtraBold']) C.GlobalFonts.registerFromPath(path.join(__dirname, 'fontes', `Inter-${f}.otf`), 'Taberion' + f);
  if (fs.existsSync('/usr/share/fonts/noto')) C.GlobalFonts.loadFontsFromDir('/usr/share/fonts/noto');
} catch (e) { console.log('Alertas: desenho indisponível — ' + e.message); C = null; }

const FPS = 15, LARG = 620, ALT = 168; // medidas para 720p
const fonte = (peso, px) => `${px}px Taberion${peso}, "Noto Color Emoji", "DejaVu Sans"`;
const TIPOS = {
  inscrito: { cor: '#D9483B', rotulo: 'NOVO INSCRITO', segundos: 7 },
  membro: { cor: '#2F8A5A', rotulo: 'NOVO MEMBRO', segundos: 9 },
  superchat: { cor: '#B8862E', rotulo: 'SUPER CHAT', segundos: 12 },
  curtida: { cor: '#E2382C', rotulo: 'CURTIDA', segundos: 9, anima: true },
};
const limpo = t => String(t || '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();

function cortar(x, texto, max) {
  if (x.measureText(texto).width <= max) return texto;
  let l = [...texto]; while (l.length && x.measureText(l.join('') + '…').width > max) l.pop();
  return l.join('').trimEnd() + '…';
}
function linhas(x, texto, max, n) {
  const out = []; let atual = '';
  const palavras = texto.split(' ');
  for (let i = 0; i < palavras.length; i++) {
    const t = atual ? atual + ' ' + palavras[i] : palavras[i];
    if (x.measureText(t).width <= max || !atual) { atual = t; continue; }
    if (out.length === n - 1) { atual = [atual, ...palavras.slice(i)].join(' '); break; }
    out.push(atual); atual = palavras[i];
  }
  out.push(atual); return out.map(l => cortar(x, l, max));
}

async function foto(url) {
  if (!url || !/^https:\/\/([\w-]+\.)*(ggpht\.com|googleusercontent\.com|ytimg\.com)\//.test(url)) return null;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    return b.length < 2e6 ? await C.loadImage(b) : null;
  } catch { return null; }
}

// a = { tipo, rotulo?, nome, detalhe?, valor?, mensagem?, foto? }
async function desenhar(a, k = 1) {
  const T = TIPOS[a.tipo], c = C.createCanvas(Math.round(LARG * k), Math.round(ALT * k)), x = c.getContext('2d');
  x.scale(k, k);
  const nome = limpo(a.nome) || 'Alguém', msg = limpo(a.mensagem), det = limpo(a.detalhe), img = await foto(a.foto);
  const X = 14, Y = 12, W = LARG - 34, H = ALT - 34, tx = X + 128;
  x.save(); x.shadowColor = 'rgba(20,14,8,.45)'; x.shadowBlur = 16 * k; x.shadowOffsetY = 5 * k;
  x.fillStyle = '#F3F0EB'; x.beginPath(); x.roundRect(X, Y, W, H, 30); x.fill(); x.restore();
  x.save(); x.beginPath(); x.roundRect(X, Y, W, H, 30); x.clip(); x.fillStyle = T.cor; x.fillRect(X, Y, 9, H); x.restore();
  // foto (ou inicial) em círculo
  const cx = X + 70, cy = Y + H / 2, r = 43;
  x.fillStyle = T.cor; x.beginPath(); x.arc(cx, cy, r + 4, 0, 7); x.fill();
  x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.clip();
  if (img) x.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else { x.fillStyle = '#ECE9E4'; x.fillRect(cx - r, cy - r, r * 2, r * 2); x.fillStyle = T.cor; x.font = fonte('ExtraBold', 42); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(a.inicial || [...nome][0].toUpperCase(), cx, cy + 2); }
  x.restore();
  x.textAlign = 'left'; x.textBaseline = 'alphabetic';
  let dir = X + W - 24;
  if (a.valor) { // valor do Super Chat em pílula
    x.font = fonte('ExtraBold', 22); const v = limpo(a.valor), lw = x.measureText(v).width + 28;
    x.fillStyle = T.cor; x.beginPath(); x.roundRect(dir - lw, Y + 18, lw, 38, 19); x.fill();
    x.fillStyle = '#fff'; x.fillText(v, dir - lw + 14, Y + 45); dir -= lw + 14;
  }
  const nl = msg ? 2 : 1, y0 = msg ? Y + 33 : Y + 47;
  x.font = fonte('ExtraBold', 15); x.letterSpacing = '1.6px'; x.fillStyle = T.cor; x.fillText(cortar(x, a.rotulo || T.rotulo, dir - tx), tx, y0); x.letterSpacing = '0px';
  x.font = fonte('ExtraBold', 28); x.fillStyle = '#23201C'; x.fillText(cortar(x, nome, (msg ? dir : X + W - 24) - tx), tx, y0 + 33);
  const larg = X + W - 24 - tx;
  if (msg) { x.font = fonte('SemiBold', 18); x.fillStyle = '#4E4943'; linhas(x, msg, larg, nl).forEach((l, i) => x.fillText(l, tx, y0 + 61 + i * 24)); }
  else if (det) { x.font = fonte('SemiBold', 18); x.fillStyle = '#6B655D'; x.fillText(cortar(x, det, larg), tx, y0 + 62); }
  return c;
}

// curtida: animada quadro a quadro. O YouTube só informa o total, então não há nome de quem curtiu
const elast = t => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(2, -8 * t) * Math.cos(t * 10));
function coracao(x, r, claro) { // coração de papel dobrado, em facetas
  const f = (pts, cor) => { x.fillStyle = cor; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a * r, b * r) : x.moveTo(a * r, b * r))); x.closePath(); x.fill(); x.strokeStyle = cor; x.lineWidth = .8; x.stroke(); };
  const c = claro ? ['#FF8A7D', '#FF6F61', '#F25546', '#FFA69B'] : ['#F4584A', '#E2382C', '#B92419', '#FF7F71'];
  f([[0, -.42], [-.3, -.82], [-.72, -.86], [-.5, -.3]], c[3]); f([[-.72, -.86], [-1, -.48], [-.96, -.08], [-.5, -.3]], c[0]);
  f([[0, -.42], [-.5, -.3], [0, .95]], c[0]); f([[-.5, -.3], [-.96, -.08], [0, .95]], c[1]);
  f([[0, -.42], [.3, -.82], [.72, -.86], [.5, -.3]], c[0]); f([[.72, -.86], [1, -.48], [.96, -.08], [.5, -.3]], c[1]);
  f([[0, -.42], [.5, -.3], [0, .95]], c[1]); f([[.5, -.3], [.96, -.08], [0, .95]], c[2]);
}
function desenharCurtida(x, a, t, k) {
  const T = TIPOS.curtida.segundos, abre = elast(t / .9), some = Math.min(1, Math.max(0, (T - t) / .5));
  const n = Math.max(1, a.quantos || 1), tit = n === 1 ? '+1 curtida' : `+${n} curtidas`, sub = limpo(a.detalhe);
  x.save(); x.scale(k, k); x.globalAlpha = some;
  const cx = 66, cy = 108;
  x.font = fonte('ExtraBold', 27); let w = x.measureText(tit).width; x.font = fonte('SemiBold', 17); w = Math.max(w, x.measureText(sub).width);
  const larg = (92 + w + 30) * Math.max(0, Math.min(1, (t - .25) * 3.2)); // a etiqueta se desenrola a partir do coração
  if (larg > 40) {
    x.save(); x.shadowColor = 'rgba(20,14,8,.45)'; x.shadowBlur = 14 * k; x.shadowOffsetY = 4 * k; x.fillStyle = '#F3F0EB'; x.beginPath(); x.roundRect(cx - 38, cy - 36, larg, 72, 36); x.fill(); x.restore();
    x.save(); x.beginPath(); x.roundRect(cx - 38, cy - 36, larg, 72, 36); x.clip(); x.textBaseline = 'alphabetic';
    x.font = fonte('ExtraBold', 27); x.fillStyle = '#23201C'; x.fillText(tit, cx + 54, cy + (sub ? -1 : 9));
    if (sub) { x.font = fonte('SemiBold', 17); x.fillStyle = '#6B655D'; x.fillText(sub, cx + 54, cy + 23); } x.restore();
  }
  for (let i = 0; i < 24; i++) { // coraçõezinhos subindo
    const u = (t - .3 - i * .24) / 1.7; if (u <= 0 || u >= 1) continue;
    x.save(); x.globalAlpha = some * Math.min(1, (1 - u) * 2.2) * Math.min(1, u * 8);
    x.translate(cx + ((i * 53) % 70 - 30) * u + Math.sin(u * 7 + i) * 7, cy - 18 - u * 82); x.rotate(Math.sin(u * 6 + i * 2) * .35); coracao(x, 8 + (i * 5) % 7, i % 2); x.restore();
  }
  const bate = t > .9 ? 1 + .09 * Math.pow(Math.max(0, Math.sin((t - .9) * 7.5)), 4) : 1;
  x.translate(cx, cy); x.scale(abre * bate, abre * bate); x.rotate((1 - abre) * -.6); x.shadowColor = 'rgba(20,14,8,.4)'; x.shadowBlur = 10 * k; x.shadowOffsetY = 3 * k; coracao(x, 41, false); x.restore();
}

async function previa(a) {
  if (a.tipo !== 'curtida') return (await desenhar(a, 2)).encode('png');
  const c = C.createCanvas(LARG * 2, ALT * 2); desenharCurtida(c.getContext('2d'), a, 1.7, 2); return c.encode('png');
}

// ---------- fila e envio dos quadros ----------
const fila = [];
let atual = null; // { cartao, quadros, i, parado }
let k = 1, vazio = null, tela = null, preparando = false;

// Com um marco de inscritos por perto, a camada cobre a tela inteira (yuva420p, 30 qps); senão é só a caixinha dos cartões.
let cheia = null; // { w, h, x, y, vazio, ultimo, par }
let festa = null; // { fd, buf }
const filaFesta = [];
const comemorar = arquivo => { filaFesta.push(arquivo); };
function ajustarCheia(alturaVideo, base) {
  ajustar(alturaVideo);
  const h = alturaVideo, w = Math.round(h * 16 / 9 / 2) * 2, n = w * h;
  const v = Buffer.alloc(n * 5 / 2, 0); v.fill(16, 0, n); v.fill(128, n, n * 3 / 2);
  cheia = { w, h, x: Math.round(w * 0.015 / 2) * 2, y: Math.round((base ? h - tela.height - h * 0.15 : h * 0.03) / 2) * 2, vazio: v, ultimo: v, par: false };
  return { w, h };
}
function naTelaCheia(rgba) { // encaixa a caixinha do cartão na camada inteira
  const { w, h, x: X, y: Y } = cheia, out = Buffer.from(cheia.vazio), n = w * h, L = tela.width, lw = L & ~1, lh = tela.height & ~1;
  for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
    const p = (y * L + x) * 4, a = rgba[p + 3]; if (!a) continue;
    const q = (Y + y) * w + X + x; out[q] = 16.5 + .1826 * rgba[p] + .6142 * rgba[p + 1] + .062 * rgba[p + 2]; out[n * 3 / 2 + q] = a;
    if (!(y & 1) && !(x & 1)) { const c = ((Y + y) >> 1) * (w >> 1) + ((X + x) >> 1);
      out[n + c] = 128.5 - .1006 * rgba[p] - .3386 * rgba[p + 1] + .4392 * rgba[p + 2]; out[n * 5 / 4 + c] = 128.5 + .4392 * rgba[p] - .3989 * rgba[p + 1] - .0403 * rgba[p + 2]; }
  }
  return out;
}
let ultimoRgba = null, ultimoCheio = null;
function quadroCheio() {
  if (!festa && !atual && filaFesta.length) { const f = filaFesta.shift(); try { festa = { fd: fs.openSync(f, 'r'), buf: Buffer.alloc(cheia.vazio.length) }; } catch (e) { console.log('Comemoração: ' + e.message); } }
  if (festa) {
    if (fs.readSync(festa.fd, festa.buf, 0, festa.buf.length, null) === festa.buf.length) return festa.buf;
    fs.closeSync(festa.fd); festa = null; return cheia.vazio;
  }
  cheia.par = !cheia.par; if (!cheia.par) return cheia.ultimo; // cartões a 15 qps: cada quadro vale por dois
  const q = quadro();
  if (q === vazio) cheia.ultimo = cheia.vazio;
  else { if (q !== ultimoRgba) { ultimoRgba = q; ultimoCheio = naTelaCheia(q); } cheia.ultimo = ultimoCheio; }
  return cheia.ultimo;
}

function ajustar(alturaVideo) {
  cheia = null; if (festa) { fs.closeSync(festa.fd); festa = null; }
  k = alturaVideo / 720;
  tela = C.createCanvas(Math.round(LARG * k), Math.round(ALT * k));
  vazio = Buffer.alloc(tela.width * tela.height * 4);
  if (atual) atual.parado = null;
  return { w: tela.width, h: tela.height };
}
function quadro() {
  if (!atual) {
    if (fila.length && !preparando) {
      const a = fila.shift();
      if (TIPOS[a.tipo].anima) { atual = { anima: a, quadros: TIPOS[a.tipo].segundos * FPS, i: 0 }; return quadro(); }
      preparando = true;
      desenhar(a, k).then(c => { atual = { cartao: c, quadros: TIPOS[a.tipo].segundos * FPS, i: 0, parado: null }; })
        .catch(e => console.log('Alertas: ' + e.message)).finally(() => { preparando = false; });
    }
    return vazio;
  }
  if (atual.anima) {
    const x = tela.getContext('2d'); x.clearRect(0, 0, tela.width, tela.height); desenharCurtida(x, atual.anima, atual.i / FPS, k);
    if (++atual.i >= atual.quadros) { atual = null; return vazio; }
    return Buffer.from(x.getImageData(0, 0, tela.width, tela.height).data);
  }
  const { quadros, i } = atual, E = 9; // quadros de entrada e de saída
  const p = i < E ? i / E : i >= quadros - E ? (quadros - 1 - i) / E : 1;
  if (++atual.i >= quadros) { atual = null; return vazio; }
  if (p === 1 && atual.parado) return atual.parado;
  const s = 1 - Math.pow(1 - Math.max(0, p), 3), x = tela.getContext('2d');
  x.clearRect(0, 0, tela.width, tela.height); x.globalAlpha = s;
  x.drawImage(atual.cartao, -(1 - s) * tela.width * 0.35, 0, tela.width, tela.height); x.globalAlpha = 1;
  const b = Buffer.from(x.getImageData(0, 0, tela.width, tela.height).data);
  if (p === 1) atual.parado = b;
  return b;
}
// o ffmpeg puxa os quadros no ritmo dele: cada escrita espera a anterior escoar
function alimentar(pipe) {
  let vivo = true;
  const fim = () => { vivo = false; };
  pipe.on('error', fim); pipe.on('close', fim);
  const passo = () => { if (!vivo) return; let q; try { q = cheia ? quadroCheio() : quadro(); } catch (e) { console.log('Alertas: ' + e.message); atual = null; q = cheia ? cheia.vazio : vazio; } pipe.write(q, e => { if (!e) setImmediate(passo); }); };
  passo();
}
function mostrar(a) { if (!C || !TIPOS[a.tipo] || (a.tipo === 'curtida' && fila.length > 3)) return false; if (a.tipo === 'inscrito' && fila.length > 12) return false; fila.push(a); return true; }
const esvaziar = () => { fila.length = 0; filaFesta.length = 0; atual = null; };

module.exports = { get disponivel() { return !!C; }, FPS, ajustar, ajustarCheia, comemorar, alimentar, mostrar, esvaziar, previa, naFila: () => fila.length + (atual ? 1 : 0) };
