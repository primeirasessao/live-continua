// Histórico das lives para o dashboard de desempenho (uma entrada por transmissão no ar).
const fs = require('fs');
module.exports = function criarHistorico({ arquivo, yt }) {
  let h = []; try { h = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch {}
  const salvar = () => { fs.writeFileSync(arquivo + '.tmp', JSON.stringify(h)); fs.renameSync(arquivo + '.tmp', arquivo); };
  let atual = null;
  const nova = (ag, inicio) => ({ id: ag.id + '-' + inicio, ag: ag.id, titulo: ag.titulo, visibilidade: ag.visibilidade || 'public', inicio, fim: null, visto: Date.now(),
    quedas: 0, pico: 0, soma: 0, leituras: 0, curtidas: 0, vistas: {}, inscritos: 0, membros: 0, superchats: 0, valores: {}, eventos: [], gravacao: {} });
  function abrir(ag, inicio) {
    atual = h.find(x => x.ag === ag.id && x.inicio === inicio);
    if (!atual) { atual = nova(ag, inicio); h.push(atual); h = h.slice(-1000); }
    atual.fim = null; salvar();
  }
  function fechar() { if (!atual) return; atual.fim = Date.now(); atual = null; salvar(); setTimeout(reler, 10 * 60e3); setTimeout(reler, 30 * 60e3); }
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
  // o que aconteceu na live (inscritos, membros, Super Chats, marcos, quedas), para a tela de detalhes
  function evento(e) {
    if (!atual) return;
    const { tipo, nome, valor, mensagem, rotulo } = e;
    (atual.eventos = atual.eventos || []).push({ tipo, nome, valor, mensagem, rotulo, em: Date.now() });
    if (atual.eventos.length > 1000) atual.eventos.shift(); salvar();
  }
  // lives de antes desta função: recupera o que ainda está na lista de últimos alertas
  function semear(ultimos) {
    h.forEach(x => { if (!x.eventos) x.eventos = ultimos.filter(u => u.em >= x.inicio && u.em <= (x.fim || Date.now())).reverse(); }); salvar();
  }
  const queda = () => { if (atual) { atual.quedas++; evento({ tipo: 'queda' }); } };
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
        recentes.forEach(x => Object.keys(x.vistas).forEach(id => { if (r[id] !== undefined) x.vistas[id] = Math.max(x.vistas[id], r[id].vistas); }));
        // o YouTube costuma não guardar a gravação de lives com mais de 12 horas
        recentes.forEach(x => Object.keys(x.vistas).filter(id => ids.slice(i, i + 50).includes(id)).forEach(id => {
          const g = r[id], passou = Date.now() - x.fim, longa = x.fim - x.inicio > 12 * 3600e3;
          (x.gravacao = x.gravacao || {})[id] = !g ? 'apagada' : g.processado && g.temDuracao ? 'pronta' : passou > (longa ? 20 * 60e3 : 24 * 3600e3) ? 'indisponivel' : 'processando'; }));
      }
      if (ids.length) salvar();
    } catch (e) { console.log('Desempenho: ' + e.message); }
  }
  setInterval(reler, 3600e3); setTimeout(reler, 30e3);
  const ULTIMO = o => Object.keys(o || {}).pop();
  function detalhes(ag) {
    const l = h.filter(x => x.ag === ag); if (!l.length) return null;
    const som = c => l.reduce((s, x) => s + (x[c] || 0), 0), valores = {}, leit = som('leituras'), u = l[l.length - 1], ytId = ULTIMO(u.vistas);
    l.forEach(x => Object.entries(x.valores || {}).forEach(([m, v]) => { valores[m] = (valores[m] || 0) + v; }));
    return { titulo: u.titulo, visibilidade: u.visibilidade, inicio: l[0].inicio, fim: u.fim, segundos: l.reduce((s, x) => s + ((x.fim || Date.now()) - x.inicio) / 1000, 0),
      quedas: som('quedas'), pico: Math.max(...l.map(x => x.pico)), media: leit ? Math.round(som('soma') / leit) : 0, curtidas: Math.max(...l.map(x => x.curtidas)),
      visualizacoes: Object.values(Object.assign({}, ...l.map(x => x.vistas))).reduce((a, b) => a + b, 0), inscritos: som('inscritos'), membros: som('membros'), superchats: som('superchats'), valores,
      eventos: l.flatMap(x => x.eventos || []).sort((a, b) => a.em - b.em), ytId, gravacao: (u.gravacao || {})[ytId] || (u.fim ? 'processando' : null) };
  }
  // situação da gravação no YouTube de cada live que já terminou
  const gravacoes = () => Object.fromEntries(h.filter(x => x.fim && ULTIMO(x.vistas)).map(x => [x.ag, { ytId: ULTIMO(x.vistas), estado: (x.gravacao || {})[ULTIMO(x.vistas)] || 'processando' }]));
  const listar = () => h.map(({ soma, leituras, vistas, eventos, gravacao, ...x }) => ({ ...x, fim: x.fim || Date.now(), noAr: !x.fim, media: leituras ? Math.round(soma / leituras) : 0, visualizacoes: Object.values(vistas).reduce((a, b) => a + b, 0) }));
  return { abrir, fechar, fecharOrfas, audiencia, queda, contar, evento, semear, detalhes, gravacoes, listar };
};
