// Marcos de inscritos: acompanha o total do canal durante a live e comemora na tela a cada mil.
// O YouTube arredonda o total para baixo (3 algarismos), então o número só vira 2.000 quando o canal chegou mesmo lá.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const PERTO = 150; // faltando isso, a live já começa com a camada de tela inteira pronta

module.exports = function criarMarcos({ dir, arquivo, yt, live, config, registrar, evento, enviada, avisar, transmissaoAtual, cartoes, relancar, videoDeFundo }) {
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.tmp')) fs.rmSync(path.join(dir, f), { force: true });
  let d = {}; try { d = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch {}
  const salvar = () => { fs.writeFileSync(arquivo + '.tmp', JSON.stringify(d)); fs.renameSync(arquivo + '.tmp', arquivo); };
  const altura = () => (live.proc && live.festa && live.altura ? live.altura : config().qualidade === '720p' ? 720 : 1080); // igual à da live no ar; em 2K a comemoração sai em 1080p
  const proximo = () => (d.n === undefined ? null : (Math.floor(Math.max(d.n, d.marco || 0) / 1000) + 1) * 1000);
  const falta = () => (d.n === undefined ? Infinity : proximo() - d.n);
  const perto = () => falta() <= PERTO;

  // processos de desenho rodam com prioridade mínima para não atrapalhar a transmissão
  const rodar = (cmd, args) => new Promise((ok, no) => {
    let erro = ''; const p = spawn('nice', ['-n', '19', cmd, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    p.stderr.on('data', b => { erro = (erro + b).slice(-400); }); p.on('error', no);
    p.on('close', c => (c ? no(new Error(erro.trim().split('\n').pop() || 'código ' + c)) : ok()));
  });
  const emCurso = new Map();
  const umaVez = (chave, f) => { if (!emCurso.has(chave)) emCurso.set(chave, f().finally(() => emCurso.delete(chave))); return emCurso.get(chave); };
  function preparar(n) {
    const saida = path.join(dir, `v2-${n}-${altura()}.yuva`);
    if (fs.existsSync(saida)) return Promise.resolve(saida);
    return umaVez(saida, async () => {
      // cada animação ocupa cerca de 1 GB: guarda só a que vai ser usada
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.yuva')) fs.rmSync(path.join(dir, f), { force: true });
      await rodar(process.execPath, [path.join(__dirname, 'marco.js'), String(n), String(altura()), saida]);
      return saida;
    });
  }
  function previa(n) {
    const saida = path.join(dir, `previa-v2-${n}.mp4`);
    if (fs.existsSync(saida)) return Promise.resolve(saida);
    return umaVez(saida, async () => {
      const bruto = await preparar(n), h = altura(), w = h * 16 / 9, fundo = videoDeFundo();
      for (const f of fs.readdirSync(dir)) if (f.startsWith('previa-')) fs.rmSync(path.join(dir, f), { force: true });
      await rodar('ffmpeg', ['-v', 'error', '-y', ...(fundo ? ['-ss', '20', '-t', '14', '-i', fundo] : ['-f', 'lavfi', '-t', '14', '-i', `color=0x8a6a4a:s=${w}x${h}:r=30`]),
        '-f', 'rawvideo', '-pix_fmt', 'yuva420p', '-s', `${w}x${h}`, '-r', '30', '-i', bruto,
        '-filter_complex', `[0:v]scale=${w}:${h},fps=30[a];[a][1:v]overlay=format=yuv420,scale=1280:720`, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-f', 'mp4', saida + '.tmp']);
      fs.renameSync(saida + '.tmp', saida);
      if (!perto()) fs.rmSync(bruto, { force: true });
      return saida;
    });
  }
  async function tocar(n) {
    const arq = await preparar(n);
    if (!live.ativa || !live.proc || !live.comAlertas) return false;
    if (!live.festa) { live.festa = true; await relancar(); await new Promise(r => setTimeout(r, 4000)); }
    if (!live.ativa || !live.comAlertas) return false;
    cartoes.comemorar(arq); enviada();
    setTimeout(() => { if (n !== proximo()) fs.rmSync(arq, { force: true }); }, 120e3).unref(); // já tocou: libera 1 GB
    return true;
  }

  async function conferir() {
    const n = await yt.totalInscritos();
    if (n === null) return 1800; // canal com o total oculto
    const chegou = Math.floor(n / 1000) * 1000;
    // a maioria das inscrições é privada e não vem com nome; quando o total sobe, avisa pelo número (o YouTube arredonda de 10 em 10)
    const subiu = d.maior !== undefined && n > d.maior; d.maior = Math.max(n, d.maior || 0);
    d.n = n; d.em = Date.now();
    if (d.marco === undefined) d.marco = chegou; // primeira leitura: não comemora o que já passou
    const novo = chegou > d.marco;
    if (novo) d.marco = chegou;
    salvar();
    if (subiu && !novo) {
      const t = `${n.toLocaleString('pt-BR')} inscritos`;
      evento({ tipo: 'inscrito', nome: `O canal chegou a ${t}` });
      avisar({ tipo: 'inscrito', rotulo: 'SOMOS MAIS', inicial: '+', nome: t, detalhe: 'Bem-vindo quem acabou de chegar!' });
    }
    if (novo) {
      registrar(`🎉 O canal chegou a ${chegou.toLocaleString('pt-BR')} inscritos!`);
      evento({ tipo: 'marco', nome: `${chegou.toLocaleString('pt-BR')} inscritos` });
      if ((config().alertas || {}).marco !== false) tocar(chegou).then(ok => { if (!ok) registrar('A comemoração não apareceu no vídeo (modo Econômico ou live encerrada)'); })
        .catch(e => registrar('Comemoração: ' + e.message));
    } else if (perto() && (config().alertas || {}).marco !== false) preparar(proximo()).catch(e => console.log('Marco: ' + e.message));
    const f = falta(); return f > 100 ? 600 : f > 20 ? 300 : 120;
  }
  (function vigiar() {
    setTimeout(async () => {
      let espera = 10;
      try { if (transmissaoAtual()) espera = await conferir(); } catch (e) { espera = 600; console.log('Total de inscritos: ' + e.message); }
      setTimeout(vigiar, Math.max(0, espera - 10) * 1000);
    }, 10e3);
  })();
  return { perto: () => perto() && (config().alertas || {}).marco !== false, proximo, previa, tocar, conferir, estado: () => ({ total: d.n ?? null, em: d.em || null, proximo: proximo() }) };
};
