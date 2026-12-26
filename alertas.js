// Vigia o chat e os inscritos durante a live e transforma novidades em alertas.
// A cota da API é de 10.000 unidades/dia (zera à meia-noite do Pacífico) e cada leitura do chat custa 5,
// então o intervalo se ajusta à duração que falta: lives curtas ficam rápidas, 24 h ficam mais espaçadas.
const fs = require('fs');
const COTA_CHAT = 4600, CUSTO_CHAT = 5;

module.exports = function criarAlertas({ arquivo, yt, live, config, transmissaoAtual, mostrar, registrar, contar, evento }) {
  let d = {}; try { d = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch {}
  d = { dia: '', gasto: 0, live: '', chat: {}, inscritos: [], ultimos: [], ...d };
  const salvar = () => { fs.writeFileSync(arquivo + '.tmp', JSON.stringify(d)); fs.renameSync(arquivo + '.tmp', arquivo); };
  const pacifico = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const ateZerar = () => { const p = pacifico(); return 86400 - (p.getHours() * 3600 + p.getMinutes() * 60 + p.getSeconds()); };
  const virarDia = () => { const h = pacifico().toDateString(); if (d.dia !== h) { d.dia = h; d.gasto = 0; } };
  const quer = t => (config().alertas || {})[t] !== false;

  function avisar(a) {
    if (!quer(a.tipo)) return;
    if (!quer('mensagem')) delete a.mensagem;
    mostrar(a);
    d.ultimos = [{ tipo: a.tipo, nome: a.nome, valor: a.valor || '', em: Date.now() }, ...d.ultimos].slice(0, 20);
    registrar(`Alerta: ${{ inscrito: 'novo inscrito', membro: 'membro', superchat: 'Super Chat' }[a.tipo]} — ${a.nome}${a.valor ? ' · ' + a.valor : ''}`);
  }

  function doChat(m) {
    const s = m.snippet || {}, p = m.authorDetails || {}, base = { nome: p.displayName, foto: p.profileImageUrl };
    const nivel = n => (n ? `Nível ${n}` : 'Obrigado pelo apoio ao canal!');
    switch (s.type) {
      case 'superChatEvent': { const x = s.superChatDetails || {}; return { ...base, tipo: 'superchat', valor: x.amountDisplayString, quantia: x.amountMicros / 1e6, moeda: x.currency, mensagem: x.userComment, detalhe: 'Deus abençoe sua generosidade!' }; }
      case 'superStickerEvent': { const x = s.superStickerDetails || {}; return { ...base, tipo: 'superchat', rotulo: 'SUPER STICKER', valor: x.amountDisplayString, quantia: x.amountMicros / 1e6, moeda: x.currency, detalhe: 'Deus abençoe sua generosidade!' }; }
      case 'newSponsorEvent': { const x = s.newSponsorDetails || {}; return { ...base, tipo: 'membro', rotulo: x.isUpgrade ? 'SUBIU DE NÍVEL' : undefined, detalhe: nivel(x.memberLevelName) }; }
      case 'memberMilestoneChatEvent': { const x = s.memberMilestoneChatDetails || {}; return { ...base, tipo: 'membro', rotulo: `MEMBRO HÁ ${x.memberMonth} ${x.memberMonth === 1 ? 'MÊS' : 'MESES'}`, mensagem: x.userComment, detalhe: nivel(x.memberLevelName) }; }
      case 'membershipGiftingEvent': { const n = (s.membershipGiftingDetails || {}).giftMembershipsCount || 1; return { ...base, tipo: 'membro', rotulo: 'PRESENTEOU O CANAL', detalhe: n === 1 ? 'Deu 1 assinatura de membro' : `Deu ${n} assinaturas de membro` }; }
    }
    return null;
  }

  // cada live começa com a memória do chat zerada; se o servidor reiniciar no meio, continua de onde parou
  function prepararLive(ytId) {
    if (d.live === ytId) return;
    d.live = ytId; d.chat = { id: '', pagina: '', vistos: [], desde: live.inicio }; d.base = false; salvar();
  }

  async function lerChat(ytId) {
    if (!quer('membro') && !quer('superchat')) return 30;
    virarDia();
    if (COTA_CHAT - d.gasto < CUSTO_CHAT) return Math.min(600, ateZerar());
    if (!d.chat.id) { d.chat.id = await yt.chatDaLive(ytId); if (!d.chat.id) return 120; }
    let r;
    d.gasto += CUSTO_CHAT;
    try { r = await yt.mensagens(d.chat.id, d.chat.pagina); }
    catch (e) { if (d.chat.pagina && e.status === 400) { d.chat.pagina = ''; return 10; } throw e; }
    if (d.live !== ytId) return 1;
    for (const m of r.items || []) {
      if (d.chat.vistos.includes(m.id) || Date.parse(m.snippet.publishedAt) < d.chat.desde) continue;
      const a = doChat(m); if (!a) continue;
      d.chat.vistos.push(m.id); contar(a.tipo, 1, a.quantia, a.moeda); evento(a); avisar(a);
    }
    d.chat.vistos = d.chat.vistos.slice(-500); d.chat.pagina = r.nextPageToken || ''; salvar();
    const falta = Math.min(ateZerar(), live.fim ? (live.fim - Date.now()) / 1000 : Infinity);
    const leituras = Math.max(1, Math.floor((COTA_CHAT - d.gasto) / CUSTO_CHAT));
    return Math.max(8, (r.pollingIntervalMillis || 0) / 1000, falta / leituras);
  }

  // consulta os inscritos e guarda o resultado da conferência, para aparecer no painel
  async function consultarInscritos() {
    try {
      const r = await yt.inscritos();
      d.checagem = { em: Date.now(), ok: true, publicos: (r.pageInfo || {}).totalResults ?? null,
        recentes: (r.items || []).filter(i => i.subscriberSnippet).slice(0, 5).map(i => ({ nome: i.subscriberSnippet.title, em: Date.parse((i.snippet || {}).publishedAt) || 0 })) };
      return r;
    } catch (e) { d.checagem = { ...(d.checagem || {}), em: Date.now(), ok: false, erro: e.message }; throw e; }
    finally { salvar(); }
  }

  async function lerInscritos(ytId) {
    if (!quer('inscrito')) return 60;
    const r = await consultarInscritos();
    if (d.live !== ytId) return 1;
    const novos = [];
    for (const it of r.items || []) {
      const s = it.subscriberSnippet || {}; if (!s.channelId || d.inscritos.includes(s.channelId)) continue;
      d.inscritos.push(s.channelId);
      if (d.base && Date.parse(it.snippet.publishedAt) >= d.chat.desde - 300e3) novos.push({ tipo: 'inscrito', nome: s.title, foto: ((s.thumbnails || {}).medium || (s.thumbnails || {}).default || {}).url, detalhe: 'Que alegria ter você aqui!' });
    }
    if (novos.length) contar('inscrito', novos.length);
    d.base = true; d.inscritos = d.inscritos.slice(-5000); salvar();
    novos.reverse().forEach(evento);
    novos.slice(0, 5).forEach(avisar);
    if (novos.length > 5) avisar({ tipo: 'inscrito', rotulo: 'NOVOS INSCRITOS', nome: `+${novos.length - 5} pessoas`, detalhe: 'Que alegria ter vocês aqui!' });
    return 60;
  }

  // o YouTube informa só o total de curtidas, uma vez por minuto; comemora quando ele passa do maior já visto
  function curtidas(ytId, total) {
    if (total === null || total === undefined) return;
    if (!d.curtidas || d.curtidas.id !== ytId) { d.curtidas = { id: ytId, max: total }; return salvar(); }
    const n = total - d.curtidas.max; if (n <= 0) return;
    d.curtidas.max = total; d.curtidas.em = Date.now(); salvar();
    const t = total.toLocaleString('pt-BR');
    evento({ tipo: 'curtida', nome: n === 1 ? '+1 curtida' : `+${n} curtidas`, rotulo: `total: ${t}` });
    if (quer('curtida')) mostrar({ tipo: 'curtida', quantos: n, detalhe: total === 1 ? 'A primeira desta live!' : `${t} pessoas já curtiram` });
  }

  function repetir(nome, tarefa) {
    let ultimoErro = '';
    const rodar = async () => {
      let espera = 5;
      try {
        const ytId = transmissaoAtual();
        if (ytId) { prepararLive(ytId); espera = await tarefa(ytId); ultimoErro = ''; }
      } catch (e) {
        espera = e.motivo === 'quotaExceeded' ? Math.min(1800, ateZerar()) : 120;
        if (e.message !== ultimoErro) registrar(`Alertas (${nome}): ${e.message}`);
        ultimoErro = e.message;
      }
      setTimeout(rodar, espera * 1000);
    };
    setTimeout(rodar, 5000);
  }
  repetir('chat', lerChat);
  repetir('inscritos', lerInscritos);
  return { ultimos: () => d.ultimos, checagem: () => d.checagem || null, verificar: consultarInscritos, curtidas, avisar, ultimaCurtida: () => (d.curtidas && d.curtidas.em ? { em: d.curtidas.em, total: d.curtidas.max } : null) };
};
