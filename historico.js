// Histórico das lives para o dashboard de desempenho (uma entrada por transmissão no ar).
const fs = require('fs');
module.exports = function criarHistorico({ arquivo, yt }) {
  let h = []; try { h = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch {}
  const salvar = () => { fs.writeFileSync(arquivo + '.tmp', JSON.stringify(h)); fs.renameSync(arquivo + '.tmp', arquivo); };
  let atual = null;
  const nova = (ag, inicio) => ({ id: ag.id + '-' + inicio, ag: ag.id, titulo: ag.titulo, visibilidade: ag.visibilidade || 'public', inicio, fim: null, visto: Date.now(),
    quedas: 0, pico: 0, soma: 0, leituras: 0, curtidas: 0, vistas: {}, inscritos: 0, membros: 0, superchats: 0, valores: {} });
  function abrir(ag, inicio) {
    atual = h.find(x => x.ag === ag.id && x.inicio === inicio);
    if (!atual) { atual = nova(ag, inicio); h.push(atual); h = h.slice(-1000); }
    atual.fim = null; salvar();
  }
  function fechar() { if (!atual) return; atual.fim = Date.now(); atual = null; salvar(); setTimeout(reler, 10 * 60e3); }
  // servidor que caiu e não voltou a tempo: a live terminou no último minuto em que foi vista
  function fecharOrfas() { h.forEach(x => { if (x !== atual && !x.fim) x.fim = x.visto; }); salvar(); }
  function audiencia(ytId, r) {
    if (!atual) return;
    atual.visto = Date.now();
    if (r) {
      if (r.assistindo !== null) { atual.pico = Math.max(atual.pico, r.assistindo); atual.soma += r.assistindo; atual.leituras++; }
      if (r.curtidas !== null) atual.curtidas = r.curtidas;
      atual.vistas[ytId] = r.visualizacoes || 0;
    }
    salvar();
  }
  const queda = () => { if (atual) { atual.quedas++; salvar(); } };
  function contar(tipo, n, valor, moeda) {
    if (!atual) return;
    atual[{ inscrito: 'inscritos', membro: 'membros', superchat: 'superchats' }[tipo]] += n;
    if (valor) atual.valores[moeda || 'BRL'] = (atual.valores[moeda || 'BRL'] || 0) + valor;
    salvar();
  }
  // as visualizações continuam subindo depois da live: relê as dos últimos 30 dias (1 unidade a cada 50 vídeos)
  async function reler() {
    if (!yt.conectado()) return;
    const recentes = h.filter(x => x !== atual && x.fim > Date.now() - 30 * 86400e3), ids = [...new Set(recentes.flatMap(x => Object.keys(x.vistas)))];
    try {
      for (let i = 0; i < ids.length; i += 50) {
        const r = await yt.estatisticas(ids.slice(i, i + 50));
        recentes.forEach(x => Object.keys(x.vistas).forEach(id => { if (r[id] !== undefined) x.vistas[id] = Math.max(x.vistas[id], r[id]); }));
      }
      if (ids.length) salvar();
    } catch (e) { console.log('Desempenho: ' + e.message); }
  }
  setInterval(reler, 3600e3); setTimeout(reler, 30e3);
  const listar = () => h.map(({ soma, leituras, vistas, ...x }) => ({ ...x, fim: x.fim || Date.now(), noAr: !x.fim, media: leituras ? Math.round(soma / leituras) : 0, visualizacoes: Object.values(vistas).reduce((a, b) => a + b, 0) }));
  return { abrir, fechar, fecharOrfas, audiencia, queda, contar, listar };
};
