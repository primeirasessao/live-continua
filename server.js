// Live Contínua — Liturgia da Palavra
// Envia os vídeos da playlist em loop para o YouTube Live via ffmpeg.
const express = require('express');
const multer = require('multer');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8080;
const PASS = process.env.PANEL_PASSWORD || '';
const USER = process.env.PANEL_USER || 'admin';
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const FONT = process.env.FONT_FILE || '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf';

const DIR = {
  originais: path.join(DATA, 'originais'),
  prontos: path.join(DATA, 'prontos'),
  assets: path.join(DATA, 'assets'),
  miniaturas: path.join(DATA, 'miniaturas'),
};
Object.values(DIR).forEach(d => fs.mkdirSync(d, { recursive: true }));

const F = {
  config: path.join(DATA, 'config.json'),
  biblioteca: path.join(DATA, 'biblioteca.json'),
  sessao: path.join(DATA, 'sessao.json'),
  lista: path.join(DATA, 'playlist.ffconcat'),
  letreiro: path.join(DIR.assets, 'letreiro.txt'),
  logo: path.join(DIR.assets, 'logo.png'),
  teste: path.join(DATA, 'teste_saida.flv'),
  agenda: path.join(DATA, 'agenda.json'),
};

// ---------- persistência ----------
const ler = (f, padrao) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return padrao; } };
const gravar = (f, obj) => { fs.writeFileSync(f + '.tmp', JSON.stringify(obj, null, 2)); fs.renameSync(f + '.tmp', f); };

const PADRAO = {
  rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
  streamKey: '',
  playlist: [],          // ids em ordem
  horas: 0,              // 0 = sem parar
  qualidade: '1440p',    // 720p | 1080p | 1440p (2K)
  modo: 'completo',      // completo (logo + letreiro) | economico (sem reprocessar)
  embaralhar: false,
  vinheta: '',           // id de um vídeo da biblioteca tocado entre os demais
  letreiro: '',
  usarLogo: true,
  alertas: { inscrito: true, membro: true, superchat: true, mensagem: true, marco: true, curtida: true, posicao: 'topo' }, // cartões sobre o vídeo
  modoTeste: false,      // grava em arquivo em vez de enviar ao YouTube
};
let config = { ...PADRAO, ...ler(F.config, {}) };
config.alertas = { ...PADRAO.alertas, ...config.alertas };
if (!config.passouPara2k) { config.qualidade = '1440p'; config.passouPara2k = true; gravar(F.config, config); } // uma vez só: depois vale a escolha do painel
const TELAS = { '720p': [1280, 720], '1080p': [1920, 1080], '1440p': [2560, 1440] };
let biblioteca = ler(F.biblioteca, []);
const salvarConfig = () => gravar(F.config, config);
const salvarBiblioteca = () => gravar(F.biblioteca, biblioteca);
let agenda = ler(F.agenda, []);   // [{ id, titulo, inicio, fim, videos: [ids dos vídeos enviados para ela] }]
// Não existe biblioteca: cada vídeo pertence a uma live programada (v.dono = id do agendamento) ou é a vinheta (v.dono = 'vinheta').
// Quando a live termina, os vídeos dela são apagados do servidor.
const salvarAgenda = () => gravar(F.agenda, agenda);
fs.writeFileSync(F.letreiro, config.letreiro || ' ');

// ---------- utilidades ----------
function ffprobe(arquivo) {
  return new Promise(res => {
    execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type',
      '-of', 'json', arquivo], (err, out) => {
      if (err) return res(null);
      try {
        const j = JSON.parse(out);
        res({
          duracao: parseFloat(j.format.duration) || 0,
          temAudio: (j.streams || []).some(s => s.codec_type === 'audio'),
          temVideo: (j.streams || []).some(s => s.codec_type === 'video'),
        });
      } catch { res(null); }
    });
  });
}

// ---------- preparação (padroniza todos os vídeos em 30 qps H.264/AAC, já no tamanho em que vão ao ar) ----------
let preparo = null; // processo da preparação: roda com prioridade mínima e para se a live precisar do processador
// o mesmo arquivo serve às duas lives sem ocupar espaço de novo; cada uma apaga só o seu
function copiarPronto(de, para) {
  const a = path.join(DIR.prontos, de.id + '.mp4'), b = path.join(DIR.prontos, para.id + '.mp4');
  fs.rmSync(b, { force: true }); try { fs.linkSync(a, b); } catch { fs.copyFileSync(a, b); }
  para.duracao = de.duracao; para.status = 'pronto'; delete para.copiaDe; delete para.erro;
}
const fila = [];
let processando = false;
async function processarFila() {
  if (processando) return;
  processando = true;
  while (fila.length) {
    const proximo = fila.shift();
    const item = biblioteca.find(v => v.id === proximo);
    if (!item || item.status === 'pronto') continue;
    if (item.copiaDe) { // cópia de outra live: aproveita o mesmo arquivo já preparado
      const de = biblioteca.find(v => v.id === item.copiaDe);
      if (de && de.status === 'pronto') copiarPronto(de, item); else { item.status = 'erro'; item.erro = 'O vídeo original não ficou pronto'; }
      salvarBiblioteca(); continue;
    }
    item.status = 'preparando'; salvarBiblioteca();
    const origem = path.join(DIR.originais, item.original);
    const destino = path.join(DIR.prontos, item.id + '.mp4');
    const info = await ffprobe(origem);
    if (!info || !info.temVideo) { item.status = 'erro'; item.erro = 'Arquivo sem vídeo ou inválido'; salvarBiblioteca(); continue; }
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', origem];
    if (!info.temAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
    const [PW, PH] = TELAS[config.qualidade] || TELAS['720p'];
    args.push(
      '-map', '0:v:0', '-map', info.temAudio ? '0:a:0' : '1:a:0',
      '-vf', `scale=${PW}:${PH}:force_original_aspect_ratio=decrease,pad=${PW}:${PH}:(ow-iw)/2:(oh-ih)/2:black,fps=30,format=yuv420p,setsar=1`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-profile:v', 'high', ...(PH > 1080 ? ['-tune', 'fastdecode'] : []), // abre mais leve durante a live
      '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
      '-shortest', '-movflags', '+faststart', destino);
    const ok = await new Promise(r => {
      const p = preparo = spawn('nice', ['-n', '19', 'ffmpeg', ...args]);
      let err = '';
      p.stderr.on('data', d => { err = (err + d).slice(-2000); });
      p.on('close', c => { preparo = null; if (c !== 0) item.erro = err.trim().split('\n').pop(); r(c === 0); });
    });
    if (ok) {
      const pronto = await ffprobe(destino);
      item.duracao = pronto ? pronto.duracao : info.duracao;
      item.status = 'pronto'; delete item.erro;
      fs.rmSync(origem, { force: true });
    } else item.status = 'erro';
    salvarBiblioteca();
  }
  processando = false;
}
// retoma o que ficou pela metade
biblioteca.filter(v => v.status !== 'pronto' && v.status !== 'erro').forEach(v => fila.push(v.id));
processarFila();

// ---------- transmissão ----------
const live = {
  proc: null, ativa: false, parando: false,
  inicio: null, fim: null, reinicios: 0,
  segundos: 0, segmentos: [], log: [],
  agendamento: null, ids: null, destino: null, falhas: 0, semAlertas: false, sinalEm: 0,
};
const inicioServidor = Date.now();
let aoRegistrar = null;
const registrar = msg => {
  const linha = new Date().toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' }) + ' — ' + msg;
  live.log.push(linha); if (live.log.length > 200) live.log.shift();
  console.log(linha);
  if (aoRegistrar) aoRegistrar(msg);
};
const yt = require('./youtube')({ arquivo: path.join(DATA, 'youtube.json'), registrar });
const historico = require('./historico')({ arquivo: path.join(DATA, 'historico.json'), yt });
aoRegistrar = historico.linha;
const cartoes = require('./cartoes');
const alertas = require('./alertas')({
  arquivo: path.join(DATA, 'alertas.json'), yt, live, config: () => config, registrar, contar: historico.contar, evento: historico.evento,
  mostrar: a => { if (live.comAlertas && cartoes.mostrar(a)) historico.enviada(); }, // no modo Econômico só conta e lista, sem desenhar
  transmissaoAtual: () => (live.ativa && live.proc && yt.conectado() && !config.modoTeste
    ? (agenda.find(a => a.id === live.agendamento) || {}).ytId : null),
});

historico.semear(alertas.ultimos());
// troca a transmissão por outra igual, com a camada de tela inteira; leva um instante e não conta como queda
const relancar = () => new Promise(ok => {
  if (!live.proc) return ok();
  live.trocando = true; live.proc.once('close', () => setImmediate(ok)); live.proc.kill('SIGINT');
});
const marcos = require('./marcos')({
  dir: path.join(DATA, 'marcos'), arquivo: path.join(DATA, 'marcos.json'), yt, live, config: () => config, registrar, evento: historico.evento, enviada: historico.enviada, avisar: alertas.avisar, cartoes, relancar,
  transmissaoAtual: () => (live.ativa && live.proc && yt.conectado() && !config.modoTeste ? (agenda.find(a => a.id === live.agendamento) || {}).ytId : null),
  videoDeFundo: () => { const v = biblioteca.find(x => x.status === 'pronto' && x.duracao > 40); return v ? path.join(DIR.prontos, v.id + '.mp4') : null; },
});

// audiência da live no ar, lida uma vez por minuto
let audiencia = null; // { ytId, assistindo, pico, curtidas, visualizacoes, em }
setInterval(async () => {
  if (!live.ativa || !live.agendamento || !yt.conectado() || config.modoTeste) return;
  const ytId = (agenda.find(a => a.id === live.agendamento) || {}).ytId;
  if (!ytId) return;
  if (!audiencia || audiencia.ytId !== ytId) audiencia = { ytId, pico: 0, em: 0 };
  if (Date.now() - audiencia.em < 60e3) return;
  audiencia.em = Date.now();
  try {
    const r = await yt.audiencia(ytId);
    historico.audiencia(ytId, r); if (r) alertas.curtidas(ytId, r.curtidas);
    if (r && audiencia.ytId === ytId) Object.assign(audiencia, r, { pico: Math.max(audiencia.pico, r.assistindo || 0) });
  } catch (e) { console.log('Audiência: ' + e.message); }
}, 5000);

function montarLista(lista) {
  let ids = (lista || []).filter(id => biblioteca.some(v => v.id === id && v.status === 'pronto'));
  if (config.embaralhar) ids = ids.map(v => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(v => v[1]);
  const vinheta = biblioteca.find(v => v.id === config.vinheta && v.status === 'pronto');
  const ordem = [];
  ids.forEach(id => { ordem.push(id); if (vinheta && id !== vinheta.id) ordem.push(vinheta.id); });
  if (!ordem.length) return null;
  let t = 0;
  live.segmentos = ordem.map(id => {
    const v = biblioteca.find(x => x.id === id);
    const s = { nome: v.nome, inicio: t, duracao: v.duracao }; t += v.duracao; return s;
  });
  const txt = 'ffconcat version 1.0\n' + ordem.map(id => `file '${path.join(DIR.prontos, id + '.mp4')}'`).join('\n') + '\n';
  fs.writeFileSync(F.lista, txt);
  return ordem.length;
}

// 2K usa um ajuste mais leve e compensa com mais dados (15 Mbps, o recomendado pelo YouTube)
const NIVEIS = [
  { W: 2560, H: 1440, kbps: 15000, preset: 'ultrafast' },
  { W: 1920, H: 1080, kbps: 9000, preset: 'ultrafast' },
  { W: 1280, H: 720, kbps: 4000, preset: 'veryfast' },
];
let teto = { H: 1440, ate: 0 }; // se o servidor não acompanhar, a qualidade desce e fica assim por 12 h
function nivelDaLive() {
  let H = (TELAS[config.qualidade] || TELAS['720p'])[1];
  if (config.modo !== 'economico' && cartoes.disponivel && !live.semAlertas) live.festa = live.festa || marcos.perto();
  if (live.festa) H = Math.min(H, 1080); // a comemoração ocupa a tela inteira e pesa mais
  if (Date.now() < teto.ate) H = Math.min(H, teto.H);
  return NIVEIS.find(n => n.H <= H) || NIVEIS[2];
}

function argumentosFfmpeg(segundosRestantes) {
  const a = ['-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1',
    '-re', '-stream_loop', '-1', '-f', 'concat', '-safe', '0', '-i', F.lista];
  const destino = config.modoTeste ? F.teste : (live.destino || `${config.rtmpUrl.replace(/\/+$/, '')}/${config.streamKey}`);
  live.comAlertas = config.modo !== 'economico' && cartoes.disponivel && !live.semAlertas;
  if (config.modo === 'economico') {
    a.push('-map', '0:v', '-map', '0:a', '-c', 'copy');
  } else {
    const { W, H, kbps, preset } = nivelDaLive();
    live.altura = H;
    const temLogo = config.usarLogo && fs.existsSync(F.logo);
    if (temLogo) a.push('-i', F.logo);
    let caixa = null;
    if (live.comAlertas) {
      caixa = live.festa ? cartoes.ajustarCheia(H, config.alertas.posicao === 'base') : cartoes.ajustar(H);
      a.push('-f', 'rawvideo', '-pix_fmt', live.festa ? 'yuva420p' : 'rgba', '-s', `${caixa.w}x${caixa.h}`, '-r', live.festa ? '30' : String(cartoes.FPS), '-i', 'pipe:3');
    }
    const fs_ = Math.round(H * 0.045);
    let g = `[0:v]scale=${W}:${H},fps=30[v0]`;
    let ult = 'v0';
    if (temLogo) {
      g += `;[1:v]scale=-1:${Math.round(H * 0.11)},format=rgba,colorchannelmixer=aa=0.9[lg];[${ult}][lg]overlay=W-w-${Math.round(W * 0.025)}:${Math.round(H * 0.04)}[v1]`;
      ult = 'v1';
    }
    if ((config.letreiro || '').trim()) {
      g += `;[${ult}]drawtext=fontfile=${FONT}:textfile=${F.letreiro}:reload=1:fontsize=${fs_}:fontcolor=white` +
        `:box=1:boxcolor=black@0.55:boxborderw=${Math.round(fs_ * 0.45)}` +
        `:x=w-mod(t*${Math.round(W / 12)}\\,w+tw):y=h-th-${Math.round(H * 0.06)}[v2]`;
      ult = 'v2';
    }
    if (caixa) { // cartões de alerta por cima de tudo; se o pipe fechar, o vídeo continua
      const y = config.alertas.posicao === 'base' ? H - caixa.h - Math.round(H * 0.15) : Math.round(H * 0.03);
      g += `;[${ult}][${temLogo ? 2 : 1}:v]overlay=${live.festa ? '0:0:format=yuv420' : `${Math.round(W * 0.015)}:${y}`}:eof_action=pass[v3]`;
      ult = 'v3';
    }
    a.push('-filter_complex', g, '-map', `[${ult}]`, '-map', '0:a',
      '-c:v', 'libx264', '-preset', preset, ...(H > 1080 ? [] : ['-tune', 'zerolatency']), '-pix_fmt', 'yuv420p',
      '-b:v', kbps + 'k', '-maxrate', kbps + 'k', '-bufsize', kbps * 2 + 'k',
      '-g', '60', '-keyint_min', '60', '-sc_threshold', '0',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2');
  }
  if (segundosRestantes) a.push('-t', String(Math.max(1, Math.round(segundosRestantes))));
  a.push('-f', 'flv');
  if (config.modoTeste) a.push('-y');
  a.push(destino);
  return a;
}

function lancar() {
  const restante = live.fim ? (live.fim - Date.now()) / 1000 : 0;
  if (live.fim && restante <= 1) return encerrar('Tempo programado concluído');
  const args = argumentosFfmpeg(restante);
  const p = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe', ...(live.comAlertas ? ['pipe'] : [])] });
  if (live.comAlertas) cartoes.alimentar(p.stdio[3]);
  live.proc = p;
  live.base = live.segundos;
  let buf = '', erro = '';
  p.stdout.on('data', d => {
    buf += d;
    const m = buf.match(/out_time_us=(\d+)/g);
    if (m) { const antes = live.segundos; setImmediate(() => { if (live.segundos > antes) live.sinalEm = Date.now(); }); }
    if (m) live.segundos = live.base + parseInt(m[m.length - 1].split('=')[1], 10) / 1e6;
    buf = buf.slice(-500);
  });
  p.stderr.on('data', d => { erro = (erro + d).slice(-1500); });
  p.on('close', code => {
    live.proc = null; if (!config.modoTeste) ultimoEnvio = Date.now();
    if (live.parando) return;
    if (live.trocando) {
      const pausa = live.pausa || 0; live.trocando = false; live.pausa = 0;
      if (live.ativa) return pausa ? setTimeout(() => { if (live.ativa && !live.proc) lancar(); }, pausa) : lancar();
    }
    if (live.fim && Date.now() >= live.fim - 2000) return encerrar('Tempo programado concluído');
    live.reinicios++; historico.queda();
    // envio que nem começou: conta a falha e, se insistir, tenta sem os cartões de alerta
    live.falhas = live.segundos - live.base < 2 ? live.falhas + 1 : 0;
    if (live.falhas >= 2 && live.comAlertas && !/output file/i.test(erro)) { // falha de rede não é culpa dos alertas
      live.semAlertas = true; registrar('O envio falhou com os alertas ligados — seguindo a live sem eles'); }
    registrar(`Envio caiu (código ${code}). ${erro.trim().split('\n').pop() || ''} Reconectando em 5 s…`);
    setTimeout(() => { if (live.ativa && !live.parando) lancar(); }, 5000);
  });
}

// vigia o ritmo da live: se ela andar mais devagar que o relógio, a preparação de vídeos espera
let ritmo = null, parado = false, lentoAvisado = 0, janela = { p: null, l: [] };
setInterval(() => {
  const soltar = () => { if (parado) { parado = false; if (preparo) preparo.kill('SIGCONT'); } };
  if (!live.ativa || !live.proc) { ritmo = null; return soltar(); }
  const a = { t: Date.now(), s: live.segundos, p: live.proc };
  if (!ritmo || ritmo.p !== a.p) { ritmo = { ...a, bom: 0 }; return; }
  const v = (a.s - ritmo.s) / ((a.t - ritmo.t) / 1000), bom = v >= .985 ? ritmo.bom + 1 : 0;
  live.velocidade = v; ritmo = { ...a, bom };
  // média do último minuto: uma oscilação de segundos não conta
  if (janela.p !== a.p) janela = { p: a.p, l: [] };
  janela.l.push(a); if (janela.l.length > 7) janela.l.shift();
  const de = janela.l[0], minuto = janela.l.length === 7 ? (a.s - de.s) / ((a.t - de.t) / 1000) : 1;
  if (v < .96 && preparo && !parado) { parado = true; preparo.kill('SIGSTOP'); janela.l = [a]; registrar('A live ficou lenta: a preparação de vídeos vai esperar'); }
  else if (parado && bom >= 6) soltar();
  if (minuto < .97) {
    const abaixo = config.modo === 'economico' ? null : NIVEIS.find(n => n.H < (live.altura || 720));
    if (abaixo) {
      teto = { H: abaixo.H, ate: Date.now() + 12 * 3600e3 };
      registrar(`O servidor não acompanhou a live em ${live.altura}p (${Math.round(minuto * 100)}% da velocidade): baixando para ${abaixo.H}p`);
      relancar();
    } else if (Date.now() - lentoAvisado > 30 * 60e3) { lentoAvisado = Date.now(); registrar(`O servidor não está acompanhando a live (${Math.round(minuto * 100)}% da velocidade): o vídeo pode engasgar`); }
  }
}, 10e3).unref();

function iniciar(ag, destino) {
  if (live.ativa) return { erro: 'A transmissão já está no ar.' };
  if (!ag) return { erro: 'Programe a live em Programação › Agendar, escolhendo os vídeos dela.' };
  if (!config.modoTeste && !destino && !config.streamKey) return { erro: 'Informe a chave de transmissão do YouTube.' };
  const ids = ag.videos || [];
  const n = montarLista(ids);
  if (!n) return { erro: `“${ag.titulo}”: nenhum vídeo pronto para tocar (envie os vídeos ou aguarde a preparação).` };
  Object.assign(live, {
    ativa: true, parando: false, inicio: Date.now(),
    fim: ag ? ag.fim : (config.horas > 0 ? Date.now() + config.horas * 3600e3 : null),
    reinicios: 0, segundos: 0, falhas: 0, semAlertas: false, festa: false, trocando: false, agendamento: ag ? ag.id : null, ids, destino: destino || null,
  });
  gravar(F.sessao, { ativa: true, inicio: live.inicio, fim: live.fim, agendamento: live.agendamento, ids, destino: live.destino });
  if (!config.modoTeste) historico.abrir(ag, live.inicio);
  registrar(`Transmissão iniciada${config.modoTeste ? ' (MODO TESTE)' : ''}${ag ? ` pela agenda: “${ag.titulo}”` : ''} — ${n} itens, ` +
    (live.fim ? `até ${quando(live.fim)}` : 'sem horário para terminar'));
  lancar();
  return { ok: true };
}
// o YouTube só dá início a uma live nova depois de ficar uns 2 minutos sem receber vídeo na mesma chave
const PAUSA_CHAVE = Number(process.env.PAUSA_CHAVE_MS || 150e3);
let ultimoEnvio = 0;
const ESPERA_ENTRADA = Number(process.env.ESPERA_ENTRADA_MS || 45e3);
const quando = ms => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza', dateStyle: 'short', timeStyle: 'short' });

function encerrar(motivo) {
  live.parando = true;
  live.ativa = false;
  cartoes.esvaziar(); historico.fechar();
  const ag = agenda.find(a => a.id === live.agendamento);
  if (ag && ag.ytId && !config.modoTeste) { const id = ag.ytId; setTimeout(() => yt.concluir(id), 8000); }
  live.agendamento = null; live.ids = null; live.destino = null;
  if (live.proc) live.proc.kill('SIGINT');
  gravar(F.sessao, { ativa: false });
  registrar('Transmissão encerrada — ' + motivo);
  setTimeout(limparVideos, 15000);
  return { ok: true };
}

// se o servidor reiniciar no meio de uma live, ela volta sozinha
const sessao = ler(F.sessao, {});
if (sessao.ativa && (!sessao.fim || sessao.fim > Date.now())) {
  setTimeout(() => {
    if (!live.ativa && montarLista(sessao.ids)) {
      Object.assign(live, { ativa: true, parando: false, inicio: sessao.inicio, fim: sessao.fim, reinicios: 0, segundos: 0,
        agendamento: sessao.agendamento || null, ids: sessao.ids || null, destino: sessao.destino || null });
      registrar('Servidor reiniciado — retomando a transmissão');
      const ag = agenda.find(a => a.id === live.agendamento);
      if (ag && !config.modoTeste) historico.abrir(ag, live.inicio);
      lancar();
    }
  }, 3000);
}

setTimeout(historico.fecharOrfas, 15000);

// ---------- agenda: liga e desliga sozinha ----------
const agendaAtual = (t = Date.now()) => agenda.find(a => a.inicio <= t && t < a.fim);
let ultimoErroAgenda = '';
function conferirAgenda() {
  const ag = agendaAtual();
  // a live da agenda foi apagada ou mudou de fim
  if (live.ativa && live.agendamento) {
    const minha = agenda.find(a => a.id === live.agendamento);
    if (!minha) return encerrar('agendamento removido');
    if (minha.fim !== live.fim) { live.fim = minha.fim; gravar(F.sessao, { ...ler(F.sessao, {}), fim: live.fim }); if (live.proc) live.proc.kill('SIGINT'); }
    if (Date.now() >= minha.fim) return encerrar('fim do horário programado');
  }
  if (!ag || live.agendamento === ag.id || ag.pulada) return; // parada na mão: não religa
  // chegou a hora de uma live programada: ela tem prioridade sobre a manual
  if (live.ativa) { encerrar(`dando lugar à live programada “${ag.titulo}”`); return setTimeout(conferirAgenda, 4000); }
  if (iniciando) return;
  // só entra no ar com todos os vídeos desta live prontos: a lista é montada uma vez, quando ela começa
  const dela = biblioteca.filter(v => (ag.videos || []).includes(v.id));
  const faltam = dela.filter(v => v.status !== 'pronto' && v.status !== 'erro').length;
  if (faltam || !dela.some(v => v.status === 'pronto')) {
    const aviso = faltam ? `aguardando a preparação dos vídeos de “${ag.titulo}”` : `“${ag.titulo}” está no horário, mas não tem vídeo pronto`;
    if (aviso !== ultimoErroAgenda) registrar('Agenda: ' + aviso);
    ultimoErroAgenda = aviso; return;
  }
  iniciando = true;
  iniciarAgendada(ag).finally(() => { iniciando = false; });
}
let iniciando = false;
async function iniciarAgendada(ag) {
  let destino = null;
  if (yt.conectado() && !config.modoTeste) {
    try {
      if (ag.ytId) {
        const st = await yt.situacao(ag.ytId);
        if (['complete', 'revoked', 'apagada'].includes(st)) ag.ytId = null;
      }
      if (!ag.ytId) { await sincronizarYouTube(ag); }
      if (!ag.ytId) throw new Error(ag.ytErro || 'não consegui criar a transmissão');
      const s = await yt.vincular(ag.ytId);
      // lives coladas: se o vídeo novo chega antes de o YouTube largar o anterior, a live nova fica em “aguardando”
      const falta = ultimoEnvio + PAUSA_CHAVE - Date.now();
      if (falta > 0) { registrar(`Esperando ${Math.ceil(falta / 1000)} s para o YouTube fechar a live anterior`); await new Promise(r => setTimeout(r, falta)); }
      for (let i = 0; i < 12 && await yt.chaveOcupada().catch(() => false); i++) await new Promise(r => setTimeout(r, 10e3));
      destino = `${s.url.replace(/\/+$/, '')}/${s.chave}`;
    } catch (e) {
      registrar(`YouTube: ${e.message}` + (config.streamKey ? ' — usando a chave de transmissão padrão' : ''));
      if (!config.streamKey) { ultimoErroAgenda = e.message; return; }
    }
  }
  if (live.ativa || agendaAtual() !== ag) return;
  const r = iniciar(ag, destino);
  if (r.erro && r.erro !== ultimoErroAgenda) registrar('Agenda: não consegui iniciar — ' + r.erro);
  ultimoErroAgenda = r.erro || '';
}

// cria/atualiza no YouTube a transmissão de um agendamento (título, descrição, visibilidade, miniatura)
async function sincronizarYouTube(ag) {
  if (!yt.conectado() || ag.fim <= Date.now()) return;
  try {
    if (ag.ytId) { if (!(await yt.atualizarTransmissao(ag))) ag.ytId = null; }
    if (!ag.ytId) { ag.ytId = await yt.criarTransmissao(ag); ag.miniaturaEnviada = false; registrar(`YouTube: transmissão criada para “${ag.titulo}”`); }
    delete ag.ytErro;
    if (ag.temMiniatura && !ag.miniaturaEnviada) {
      try { await yt.enviarMiniatura(ag.ytId, path.join(DIR.miniaturas, ag.id + '.jpg')); ag.miniaturaEnviada = true; }
      catch (e) { ag.ytErro = 'miniatura: ' + e.message; registrar(`YouTube: miniatura de “${ag.titulo}” não foi aceita — ${e.message}`); }
    }
  } catch (e) {
    ag.ytErro = e.message; registrar(`YouTube: “${ag.titulo}” — ${e.message}`);
  }
  salvarAgenda();
}
const sincronizarTodos = async () => { for (const a of agenda.filter(x => x.fim > Date.now() && (!x.ytId || x.ytErro))) await sincronizarYouTube(a); };
setInterval(sincronizarTodos, 10 * 60e3);

// se o YouTube encerrar a transmissão no meio do horário (queda longa), abre outra e continua
setInterval(async () => {
  if (!live.ativa || !live.agendamento || !yt.conectado() || config.modoTeste) return;
  const ag = agenda.find(a => a.id === live.agendamento);
  if (!ag || !ag.ytId || ag.fim - Date.now() < 120e3) return;
  try {
    const st = await yt.situacao(ag.ytId);
    if (['complete', 'revoked', 'apagada'].includes(st)) {
      registrar(`YouTube encerrou a transmissão de “${ag.titulo}” antes da hora — abrindo outra`);
      ag.ytId = null; await sincronizarYouTube(ag);
      if (ag.ytId) await yt.vincular(ag.ytId);
    }
  } catch (e) { /* tenta de novo no próximo minuto */ }
}, 60e3);
// o vídeo sai daqui, mas o início automático do YouTube às vezes não dispara (lives coladas, mesma chave):
// confere até ver a transmissão no ar e, se ela ficar em “aguardando”, coloca no ar por conta própria
const entrada = { ytId: null, ok: false, tentativas: 0, recusas: 0, proxima: 0, trocas: {} };
let conferindoEntrada = false;
setInterval(async () => {
  if (conferindoEntrada || !live.ativa || !live.proc || !live.agendamento || !yt.conectado() || config.modoTeste) return;
  const ag = agenda.find(a => a.id === live.agendamento);
  if (!ag || !ag.ytId) return;
  if (entrada.ytId !== ag.ytId) Object.assign(entrada, { ytId: ag.ytId, ok: false, tentativas: 0, recusas: 0, proxima: Date.now() + ESPERA_ENTRADA });
  if (entrada.ok || Date.now() < entrada.proxima || Date.now() - live.sinalEm > 15e3) return;
  conferindoEntrada = true;
  const ytId = ag.ytId;
  try {
    const st = await yt.situacao(ytId);
    if (st === 'live') {
      entrada.ok = true;
      if (entrada.tentativas) registrar(`YouTube: “${ag.titulo}” está no ar`);
    } else if (['created', 'ready', 'testing'].includes(st)) {
      entrada.tentativas++;
      // cada tentativa gasta cota: depois de 10 minutos, só a cada 15
      entrada.proxima = Date.now() + (entrada.tentativas < 10 ? 60e3 : 15 * 60e3);
      if (entrada.tentativas === 1) registrar(`YouTube não começou “${ag.titulo}” sozinho — colocando no ar pelo app`);
      if (st === 'created') await yt.vincular(ytId);
      try { await yt.porNoAr(ytId); }
      catch (e) {
        // transmissão travada no YouTube (“Invalid transition”): troca por uma nova, com o mesmo título e capa
        if (e.motivo === 'invalidTransition' && ++entrada.recusas >= 2 && (entrada.trocas[ag.id] || 0) < 2) { await trocarTransmissao(ag, ytId); return; }
        throw e;
      }
      entrada.proxima = Date.now() + 15e3;
    } else entrada.proxima = Date.now() + 15e3; // liveStarting: já está entrando
  } catch (e) {
    entrada.proxima = Math.max(entrada.proxima, Date.now() + 30e3);
    if (entrada.tentativas === 1 || entrada.tentativas === 10) registrar(`YouTube: ainda não consegui pôr “${ag.titulo}” no ar — ${e.message}`);
  }
  finally { conferindoEntrada = false; }
}, 5000);
async function trocarTransmissao(ag, velha) {
  entrada.trocas[ag.id] = (entrada.trocas[ag.id] || 0) + 1;
  registrar(`YouTube travou a transmissão de “${ag.titulo}” — abrindo outra no lugar dela`);
  ag.ytId = null; await sincronizarYouTube(ag);
  if (!ag.ytId) { ag.ytId = velha; salvarAgenda(); throw new Error(ag.ytErro || 'não consegui abrir outra transmissão'); }
  await yt.vincular(ag.ytId);
  if (live.proc && live.agendamento === ag.id) { live.pausa = PAUSA_CHAVE; await relancar(); } // o início automático precisa ver o vídeo chegar de novo
  await yt.apagarTransmissao(velha).catch(() => {}); // nunca foi ao ar
}
setInterval(conferirAgenda, 5000);
setTimeout(conferirAgenda, 5000);

function validarAgendamento(b, ignorar) {
  const inicio = Number(b.inicio), fim = Number(b.fim);
  if (!inicio || !fim) return { erro: 'Informe data e hora de início e de fim.' };
  if (fim <= inicio) return { erro: 'O fim precisa ser depois do início.' };
  if (fim <= Date.now()) return { erro: 'Esse horário já passou.' };
  if (fim - inicio > 7 * 24 * 3600e3) return { erro: 'Cada live programada pode durar no máximo 7 dias.' };
  const choque = agenda.find(a => a.id !== ignorar && a.inicio < fim && inicio < a.fim);
  if (choque) return { erro: `Bate com “${choque.titulo}” (${quando(choque.inicio)} – ${quando(choque.fim)}).` };
  const videos = Array.isArray(b.videos) ? b.videos.filter(id => biblioteca.some(v => v.id === id && (!ignorar || v.dono === ignorar))) : [];
  const titulo = String(b.titulo || '').trim().slice(0, 100) || 'Live programada';
  const descricao = String(b.descricao || '').slice(0, 5000);
  const visibilidade = ['public', 'unlisted', 'private'].includes(b.visibilidade) ? b.visibilidade : 'public';
  if (/[<>]/.test(titulo)) return { erro: 'O YouTube não aceita os caracteres < e > no título.' };
  return { inicio, fim, videos, titulo, descricao, visibilidade };
}

function tocandoAgora() {
  if (!live.ativa || !live.segmentos.length) return null;
  const total = live.segmentos.reduce((s, x) => s + x.duracao, 0);
  const t = total ? live.segundos % total : 0;
  const s = live.segmentos.find(x => t >= x.inicio && t < x.inicio + x.duracao) || live.segmentos[0];
  return { nome: s.nome, faltam: Math.max(0, s.inicio + s.duracao - t), volta: total ? Math.floor(live.segundos / total) + 1 : 1 };
}

// ---------- servidor web ----------
const app = express();
// páginas públicas exigidas pelo Google (página inicial e política de privacidade)
app.get(['/sobre', '/privacidade'], (req, res) => res.sendFile(path.join(__dirname, 'publico', req.path.slice(1) + '.html')));
app.use((req, res, next) => {
  if (!PASS) return next();
  const [u, p] = Buffer.from((req.headers.authorization || '').split(' ')[1] || '', 'base64').toString().split(':');
  const igual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  if (u && p && igual(u, USER) && igual(p, PASS)) return next();
  res.set('WWW-Authenticate', 'Basic realm="Live Continua"').status(401).send('Acesso restrito');
});
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const configPublica = () => {
  const { streamKey, ...resto } = config;
  return { ...resto, chaveDefinida: !!streamKey, chaveFinal: streamKey ? streamKey.slice(-4) : '', temLogo: fs.existsSync(F.logo) };
};

// ---------- espaço do servidor ----------
let espaco = null, espacoEm = 0;
function medirEspaco() {
  if (espaco && Date.now() - espacoEm < 20e3) return espaco;
  espacoEm = Date.now();
  try {
    const d = fs.statfsSync(DATA), total = d.blocks * d.bsize, livre = d.bavail * d.bsize, usado = (d.blocks - d.bfree) * d.bsize;
    let videos = 0;
    for (const p of [DIR.originais, DIR.prontos]) for (const f of fs.readdirSync(p)) { try { videos += fs.statSync(path.join(p, f)).size; } catch { /* apagado agora mesmo */ } }
    const segundos = biblioteca.filter(v => v.status === 'pronto').reduce((s, v) => s + (v.duracao || 0), 0);
    espaco = { total, usado, livre, videos, pct: usado / (usado + livre) * 100, horasLivres: segundos && videos ? livre / (videos / segundos) / 3600 : null };
  } catch { espaco = null; }
  return espaco;
}

app.get('/api/estado', (req, res) => res.json({
  espaco: medirEspaco(),
  config: configPublica(),
  biblioteca,
  live: {
    ativa: live.ativa, inicio: live.inicio, fim: live.fim, reinicios: live.reinicios,
    noAr: live.inicio && live.ativa ? (Date.now() - live.inicio) / 1000 : 0,
    velocidade: live.velocidade || null, altura: live.proc && config.modo !== 'economico' ? live.altura : null, agora: tocandoAgora(), log: live.log.slice(-40), enviando: !!live.proc, semSinal: live.ativa && Date.now() - Math.max(live.inicio, live.sinalEm, inicioServidor) > 15e3,
    agendamento: live.agendamento,
  },
  agenda: [...agenda].sort((a, b) => a.inicio - b.inicio),
  youtube: yt.publico(),
  audiencia: live.ativa && audiencia && audiencia.ytId === (agenda.find(a => a.id === live.agendamento) || {}).ytId ? audiencia : null,
  alertas: { disponivel: cartoes.disponivel, noVideo: !!(live.ativa && live.proc && live.comAlertas), ultimos: alertas.ultimos(), checagem: alertas.checagem(), curtida: alertas.ultimaCurtida() },
  marcos: marcos.estado(), gravacoes: historico.gravacoes(),
  servidorAgora: Date.now(),
}));

let verificandoEm = 0;
app.post('/api/alertas/verificar-inscritos', async (req, res) => {
  if (!yt.publico().conectado) return res.status(400).json({ erro: 'Conecte o canal em Configurações › YouTube.' });
  if (Date.now() - verificandoEm < 5000) return res.status(429).json({ erro: 'Aguarde alguns segundos para verificar de novo.' });
  verificandoEm = Date.now();
  try { await alertas.verificar(); res.json({ ok: true, checagem: alertas.checagem() }); }
  catch (e) { res.status(502).json({ erro: 'O YouTube não respondeu: ' + e.message }); }
});
app.get('/api/lives/:ag/detalhes', (req, res) => {
  const x = historico.detalhes(req.params.ag);
  x ? res.json(x) : res.status(404).json({ erro: 'Não há registro desta live: ela não chegou a entrar no ar.' });
});
const numeroMarco = v => (/^[1-9]\d{0,3}000$/.test(String(v)) ? Number(v) : null);
app.get('/api/marcos/previa', async (req, res) => {
  const n = numeroMarco(req.query.n || marcos.proximo() || 2000); if (!n) return res.status(400).json({ erro: 'Número inválido' });
  try { res.sendFile(await marcos.previa(n)); } catch (e) { res.status(500).json({ erro: 'Não consegui montar a prévia: ' + e.message }); }
});
app.post('/api/marcos/testar', async (req, res) => {
  if (!(live.ativa && live.proc && live.comAlertas)) return res.status(400).json({ erro: 'O teste precisa de uma live no ar no modo Completo.' });
  const ag = agenda.find(a => a.id === live.agendamento) || {};
  if (!config.modoTeste && ag.visibilidade !== 'private') return res.status(400).json({ erro: 'Só dá para testar em live privada: o público veria a comemoração. Use “Ver prévia”.' });
  marcos.tocar(numeroMarco(req.body && req.body.n) || marcos.proximo() || 2000).catch(e => registrar('Comemoração: ' + e.message));
  res.json({ ok: true });
});
app.get('/api/desempenho', (req, res) => res.json(historico.listar()));

app.post('/api/config', (req, res) => {
  const b = req.body || {};
  for (const k of ['rtmpUrl', 'qualidade', 'modo', 'vinheta', 'letreiro']) if (typeof b[k] === 'string') config[k] = b[k].trim();
  for (const k of ['embaralhar', 'usarLogo', 'modoTeste']) if (typeof b[k] === 'boolean') config[k] = b[k];
  if (b.alertas && typeof b.alertas === 'object') {
    for (const k of ['inscrito', 'membro', 'superchat', 'mensagem', 'marco', 'curtida']) if (typeof b.alertas[k] === 'boolean') config.alertas[k] = b.alertas[k];
    if (['topo', 'base'].includes(b.alertas.posicao)) config.alertas.posicao = b.alertas.posicao;
  }
  if (b.horas !== undefined) config.horas = Math.max(0, Number(b.horas) || 0);
  if (Array.isArray(b.playlist)) config.playlist = b.playlist.filter(id => biblioteca.some(v => v.id === id));
  if (typeof b.streamKey === 'string' && b.streamKey.trim()) config.streamKey = b.streamKey.trim();
  if (b.apagarChave === true) config.streamKey = '';
  if (!TELAS[config.qualidade]) config.qualidade = '720p';
  teto.ate = 0;
  if (!['completo', 'economico'].includes(config.modo)) config.modo = 'completo';
  salvarConfig();
  fs.writeFileSync(F.letreiro, config.letreiro || ' '); // o letreiro muda no ar, sem reiniciar
  res.json({ ok: true, config: configPublica(), aviso: live.ativa ? 'Playlist, qualidade e logo valem a partir da próxima vez que iniciar. O letreiro já mudou no ar.' : '' });
});

const upload = multer({
  storage: multer.diskStorage({
    destination: DIR.originais,
    filename: (req, f, cb) => cb(null, crypto.randomUUID() + path.extname(f.originalname || '').toLowerCase()),
  }),
  limits: { fileSize: 8 * 1024 ** 3 },
});
// envia vídeos para uma live programada (?dono=<id do agendamento>) ou a vinheta (?dono=vinheta)
app.post('/api/videos', upload.array('videos', 50), (req, res) => {
  const dono = String(req.query.dono || '');
  const ag = agenda.find(a => a.id === dono);
  const descartar = () => (req.files || []).forEach(f => fs.rmSync(f.path, { force: true }));
  if (dono !== 'vinheta' && !ag) { descartar(); return res.status(400).json({ erro: 'Escolha para qual live programada são os vídeos.' }); }
  if (ag && ag.fim <= Date.now()) { descartar(); return res.status(400).json({ erro: 'Essa live já terminou.' }); }
  for (const f of req.files || []) {
    const nome = Buffer.from(f.originalname, 'latin1').toString('utf8').replace(/\.[^.]+$/, '');
    const id = path.parse(f.filename).name;
    biblioteca.push({ id, nome, original: f.filename, status: 'na fila', duracao: 0, enviadoEm: Date.now(), dono });
    if (ag) ag.videos.push(id);
    else { const antiga = config.vinheta; config.vinheta = id; if (antiga) apagarVideo(antiga); }
    fila.push(id);
  }
  salvarBiblioteca(); salvarConfig(); salvarAgenda(); processarFila();
  res.json({ ok: true, item: ag || null });
});
function apagarVideo(id) {
  if (live.ativa && (live.ids || []).includes(id)) return false; // está tocando agora
  const v = biblioteca.find(x => x.id === id);
  biblioteca = biblioteca.filter(x => x.id !== id);
  const herdeira = v && v.original && v.status !== 'pronto' && biblioteca.find(x => x.copiaDe === id);
  if (herdeira) { // uma cópia ainda espera este vídeo: ela fica com o original
    herdeira.original = v.original; delete herdeira.copiaDe; biblioteca.forEach(x => { if (x.copiaDe === id) x.copiaDe = herdeira.id; });
    if (!fila.includes(herdeira.id)) fila.push(herdeira.id); v.original = null;
  }
  fs.rmSync(path.join(DIR.prontos, id + '.mp4'), { force: true });
  if (v && v.original) fs.rmSync(path.join(DIR.originais, v.original), { force: true });
  agenda.forEach(a => { a.videos = (a.videos || []).filter(x => x !== id); });
  if (config.vinheta === id) config.vinheta = '';
  return true;
}
// apaga os vídeos de lives que já terminaram ou foram removidas
function limparVideos() {
  const agora = Date.now();
  // versões antigas tinham biblioteca: dá dono a quem já estava numa live, o resto sai
  for (const v of biblioteca) if (!v.dono) {
    const ag = agenda.find(a => (a.videos || []).includes(v.id));
    v.dono = ag ? ag.id : (config.vinheta === v.id ? 'vinheta' : '-');
  }
  const apagar = biblioteca.filter(v => {
    if (v.dono === 'vinheta') return config.vinheta !== v.id;
    const ag = agenda.find(a => a.id === v.dono);
    return !ag || (ag.fim <= agora && live.agendamento !== ag.id);
  });
  let n = 0;
  for (const v of apagar) if (apagarVideo(v.id)) n++;
  if (n) { registrar(`${n} vídeo(s) de lives encerradas apagado(s) do servidor`); salvarBiblioteca(); salvarAgenda(); salvarConfig(); }
}
setInterval(limparVideos, 60e3);
setTimeout(limparVideos, 8000);
app.patch('/api/videos/:id', (req, res) => {
  const v = biblioteca.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ erro: 'Vídeo não encontrado' });
  if (typeof req.body.nome === 'string' && req.body.nome.trim()) v.nome = req.body.nome.trim().slice(0, 120);
  salvarBiblioteca(); res.json({ ok: true });
});
app.delete('/api/videos/:id', (req, res) => {
  const v = biblioteca.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ erro: 'Vídeo não encontrado' });
  if (!apagarVideo(v.id)) return res.status(400).json({ erro: 'Esse vídeo está tocando agora. Encerre a live antes de tirá-lo.' });
  salvarBiblioteca(); salvarConfig(); salvarAgenda(); res.json({ ok: true });
});

const uploadLogo = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 ** 2 } });
app.post('/api/logo', uploadLogo.single('logo'), (req, res) => {
  if (!req.file) return res.status(400).json({ erro: 'Envie uma imagem' });
  const tmp = F.logo + '.up';
  fs.writeFileSync(tmp, req.file.buffer);
  execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-frames:v', '1', F.logo], err => {
    fs.rmSync(tmp, { force: true });
    if (err) return res.status(400).json({ erro: 'Imagem inválida' });
    res.json({ ok: true });
  });
});
app.get('/api/logo', (req, res) => fs.existsSync(F.logo) ? res.sendFile(F.logo) : res.status(404).end());
app.delete('/api/logo', (req, res) => { fs.rmSync(F.logo, { force: true }); res.json({ ok: true }); });

app.post('/api/agenda', async (req, res) => {
  const v = validarAgendamento(req.body || {});
  if (v.erro) return res.status(400).json(v);
  const item = { id: crypto.randomUUID(), ...v, criadoEm: Date.now() };
  agenda.push(item); salvarAgenda();
  registrar(`Agendada: “${item.titulo}” de ${quando(item.inicio)} até ${quando(item.fim)}`);
  await sincronizarYouTube(item);
  setTimeout(conferirAgenda, 500);
  res.json({ ok: true, item });
});
app.put('/api/agenda/:id', async (req, res) => {
  const item = agenda.find(a => a.id === req.params.id);
  if (!item) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  const v = validarAgendamento({ ...item, ...req.body }, item.id);
  if (v.erro) return res.status(400).json(v);
  Object.assign(item, v); delete item.pulada; salvarAgenda();
  registrar(`Agenda alterada: “${item.titulo}” de ${quando(item.inicio)} até ${quando(item.fim)}`);
  await sincronizarYouTube(item);
  setTimeout(conferirAgenda, 500);
  res.json({ ok: true, item });
});
// duplica uma live: mesmo título, descrição, capa, visibilidade e vídeos, em outro horário
app.post('/api/agenda/:id/duplicar', async (req, res) => {
  const de = agenda.find(a => a.id === req.params.id), b = req.body || {};
  if (!de) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  const videos = de.videos.map(id => biblioteca.find(v => v.id === id)).filter(v => v && v.status !== 'erro');
  if (!videos.length) return res.status(400).json({ erro: 'Os vídeos desta live já foram apagados. Programe uma nova e envie o vídeo.' });
  const v = validarAgendamento({ ...de, inicio: b.inicio, fim: b.fim, videos: [] });
  if (v.erro) return res.status(400).json(v);
  const item = { id: crypto.randomUUID(), ...v, criadoEm: Date.now() };
  for (const o of videos) {
    const n = { id: crypto.randomUUID(), nome: o.nome, status: 'na fila', duracao: 0, enviadoEm: Date.now(), dono: item.id, copiaDe: o.id };
    if (o.status === 'pronto') copiarPronto(o, n); else fila.push(n.id);
    biblioteca.push(n); item.videos.push(n.id);
  }
  const capa = path.join(DIR.miniaturas, de.id + '.jpg');
  if (de.temMiniatura && fs.existsSync(capa)) { fs.copyFileSync(capa, path.join(DIR.miniaturas, item.id + '.jpg')); item.temMiniatura = true; item.miniaturaEnviada = false; item.miniaturaVersao = Date.now(); }
  agenda.push(item); salvarBiblioteca(); salvarAgenda(); processarFila();
  registrar(`Duplicada: “${item.titulo}” de ${quando(item.inicio)} até ${quando(item.fim)}`);
  await sincronizarYouTube(item);
  setTimeout(conferirAgenda, 500);
  res.json({ ok: true, item });
});
// antecipa uma live programada: começa agora (o fim pode mudar junto)
app.post('/api/agenda/:id/agora', async (req, res) => {
  const item = agenda.find(a => a.id === req.params.id);
  if (!item) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  if (live.ativa) return res.status(400).json({ erro: live.agendamento === item.id ? 'Esta live já está no ar.' : 'Já tem uma live no ar. Encerre-a primeiro.' });
  if (iniciando) return res.status(400).json({ erro: 'Uma live está entrando no ar neste momento. Aguarde.' });
  const dela = biblioteca.filter(v => item.videos.includes(v.id));
  if (dela.some(v => v.status !== 'pronto' && v.status !== 'erro')) return res.status(400).json({ erro: 'Os vídeos ainda estão sendo preparados. Tente de novo em instantes.' });
  if (!dela.some(v => v.status === 'pronto')) return res.status(400).json({ erro: 'Esta live não tem vídeo pronto. Edite e envie o vídeo.' });
  // uma live que você encerrou antes da hora não segura mais o horário dela
  const agora = Date.now(), paradas = agenda.filter(a => a !== item && a.pulada && a.inicio < agora && a.fim > agora).map(a => [a, a.fim]);
  paradas.forEach(([a]) => { a.fim = agora; });
  const v = validarAgendamento({ ...item, inicio: agora, fim: Number((req.body || {}).fim) || item.fim }, item.id);
  if (v.erro) { paradas.forEach(([a, fim]) => { a.fim = fim; }); return res.status(400).json(v); }
  Object.assign(item, v); delete item.pulada; agenda.sort((a, b) => a.inicio - b.inicio); salvarAgenda();
  registrar(`Entrando no ar agora, antes do horário: “${item.titulo}”, até ${quando(item.fim)}`);
  await sincronizarYouTube(item);
  conferirAgenda();
  res.json({ ok: true, item });
});
app.delete('/api/agenda/:id', (req, res) => {
  const item = agenda.find(a => a.id === req.params.id);
  if (!item) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  agenda = agenda.filter(a => a.id !== item.id); salvarAgenda();
  fs.rmSync(path.join(DIR.miniaturas, item.id + '.jpg'), { force: true });
  registrar(`Agendamento removido: “${item.titulo}”`);
  setTimeout(limparVideos, 3000);
  // a do YouTube some junto se ainda não aconteceu (se estiver no ar, é encerrada)
  if (item.ytId && yt.conectado() && item.fim > Date.now()) {
    (live.agendamento === item.id ? yt.concluir(item.ytId) : yt.apagarTransmissao(item.ytId)).catch(e => registrar('YouTube: ' + e.message));
  }
  setTimeout(conferirAgenda, 500);
  res.json({ ok: true });
});
// miniatura de um agendamento: convertida para JPG 1280x720 (o YouTube aceita até 2 MB)
const uploadImg = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 ** 2 } });
app.post('/api/agenda/:id/miniatura', uploadImg.single('miniatura'), async (req, res) => {
  const item = agenda.find(a => a.id === req.params.id);
  if (!item) return res.status(404).json({ erro: 'Agendamento não encontrado' });
  if (!req.file) return res.status(400).json({ erro: 'Envie uma imagem' });
  const tmp = path.join(DIR.miniaturas, item.id + '.up');
  const destino = path.join(DIR.miniaturas, item.id + '.jpg');
  fs.writeFileSync(tmp, req.file.buffer);
  const converter = q => new Promise(r => execFile('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-frames:v', '1',
    '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black', '-q:v', String(q), destino], e => r(!e)));
  let ok = await converter(2);
  if (ok && fs.statSync(destino).size > 1.9 * 1024 ** 2) ok = await converter(6);
  fs.rmSync(tmp, { force: true });
  if (!ok) return res.status(400).json({ erro: 'Imagem inválida' });
  item.temMiniatura = true; item.miniaturaEnviada = false; item.miniaturaVersao = Date.now(); salvarAgenda();
  await sincronizarYouTube(item);
  res.json({ ok: true, item });
});
app.get('/api/agenda/:id/miniatura', (req, res) => {
  const f = path.join(DIR.miniaturas, req.params.id.replace(/[^\w-]/g, '') + '.jpg');
  fs.existsSync(f) ? res.sendFile(f) : res.status(404).end();
});

// ---------- alertas: prévia e teste ----------
const EXEMPLOS = {
  curtida: { tipo: 'curtida', quantos: 1, detalhe: '128 pessoas já curtiram' },
  inscrito: { tipo: 'inscrito', nome: 'Maria Aparecida', detalhe: 'Que alegria ter você aqui!' },
  membro: { tipo: 'membro', nome: 'João Batista', detalhe: 'Nível Apóstolo' },
  superchat: { tipo: 'superchat', nome: 'Ana Clara', valor: 'R$ 20,00', mensagem: 'Que Deus abençoe este canal! Rezem pela minha família 🙏', detalhe: 'Deus abençoe sua generosidade!' },
};
app.get('/api/alertas/previa/:tipo', async (req, res) => {
  const a = EXEMPLOS[req.params.tipo];
  if (!a || !cartoes.disponivel) return res.status(404).end();
  try { res.type('png').set('Cache-Control', 'no-store').send(await cartoes.previa({ ...a, mensagem: config.alertas.mensagem ? a.mensagem : undefined })); }
  catch (e) { res.status(500).json({ erro: e.message }); }
});
app.post('/api/alertas/teste/:tipo', (req, res) => {
  const a = EXEMPLOS[req.params.tipo];
  if (!a) return res.status(404).json({ erro: 'Tipo desconhecido' });
  if (!(live.ativa && live.proc && live.comAlertas)) return res.status(400).json({ erro: 'O teste precisa de uma live no ar no modo Completo.' });
  cartoes.mostrar({ ...a, rotulo: 'TESTE', mensagem: config.alertas.mensagem ? a.mensagem : undefined });
  res.json({ ok: true });
});

// ---------- conexão com o YouTube ----------
const retornoOAuth = req => `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers.host}/oauth/retorno`;
app.get('/api/youtube', (req, res) => res.json({ ...yt.publico(), retorno: retornoOAuth(req) }));
app.post('/api/youtube/credenciais', (req, res) => {
  const { clientId, clientSecret } = req.body || {};
  if (clientId && !/\.apps\.googleusercontent\.com$/.test(clientId.trim())) return res.status(400).json({ erro: 'O ID do cliente termina em .apps.googleusercontent.com' });
  yt.definirCredenciais(clientId, clientSecret);
  res.json({ ok: true, ...yt.publico() });
});
app.get('/oauth/conectar', (req, res) => {
  if (!yt.publico().credenciais) return res.redirect('/?yt=' + encodeURIComponent('Cole o ID e a chave secreta do cliente primeiro'));
  res.redirect(yt.urlAutorizacao(retornoOAuth(req)));
});
app.get('/oauth/retorno', async (req, res) => {
  try {
    if (req.query.error) throw new Error(req.query.error === 'access_denied' ? 'autorização cancelada' : req.query.error);
    const canal = await yt.concluirAutorizacao(req.query.code, req.query.state, retornoOAuth(req));
    sincronizarTodos();
    res.redirect('/?yt=' + encodeURIComponent('Conectado ao canal ' + canal.titulo));
  } catch (e) { res.redirect('/?yt=' + encodeURIComponent('Não conectou: ' + e.message)); }
});
app.post('/api/youtube/desconectar', (req, res) => { yt.desconectar(); res.json({ ok: true }); });

// agendamentos que já terminaram saem da lista depois de 7 dias
setInterval(() => {
  const antes = agenda.length;
  const velhas = agenda.filter(a => a.fim <= Date.now() - 7 * 24 * 3600e3);
  velhas.forEach(a => fs.rmSync(path.join(DIR.miniaturas, a.id + '.jpg'), { force: true }));
  agenda = agenda.filter(a => !velhas.includes(a));
  if (agenda.length !== antes) salvarAgenda();
}, 3600e3);

app.post('/api/iniciar', (req, res) => res.status(400).json({ erro: 'Use “Ao vivo agora” e escolha os vídeos.' }));
app.post('/api/parar', (req, res) => {
  if (!live.ativa) return res.json({ ok: true });
  const ag = agenda.find(a => a.id === live.agendamento);
  if (ag) { ag.pulada = true; salvarAgenda(); }
  res.json(encerrar('parada pelo painel'));
});

app.listen(PORT, () => {
  console.log(`Painel da Live Contínua em http://localhost:${PORT}`);
  if (!PASS) console.log('ATENÇÃO: PANEL_PASSWORD não definido — painel sem senha.');
});

process.on('SIGTERM', () => { if (live.proc) live.proc.kill('SIGINT'); process.exit(0); });
