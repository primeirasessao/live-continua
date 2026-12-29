// Integração com o YouTube (OAuth + YouTube Data API v3)
// Cria a transmissão de cada live da agenda com título, descrição, visibilidade e miniatura,
// e usa uma chave de transmissão própria do app (criada pela API, reutilizável).
const fs = require('fs');
const crypto = require('crypto');

const OAUTH = process.env.YT_OAUTH_BASE || 'https://oauth2.googleapis.com';
const AUTH = process.env.YT_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const API = process.env.YT_API_BASE || 'https://www.googleapis.com/youtube/v3';
const UPLOAD = process.env.YT_UPLOAD_BASE || 'https://www.googleapis.com/upload/youtube/v3';
const ESCOPO = 'https://www.googleapis.com/auth/youtube';

module.exports = function criarYouTube({ arquivo, registrar }) {
  const ler = () => { try { return JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch { return {}; } };
  let d = ler(); // { clientId, clientSecret, refreshToken, accessToken, expira, canal: {id,titulo}, stream: {id, url, chave} }
  const salvar = () => { fs.writeFileSync(arquivo + '.tmp', JSON.stringify(d, null, 2), { mode: 0o600 }); fs.renameSync(arquivo + '.tmp', arquivo); };
  let estadoOAuth = null;

  const conectado = () => !!(d.refreshToken && d.clientId && d.clientSecret);

  async function token() {
    if (d.accessToken && d.expira > Date.now() + 60e3) return d.accessToken;
    if (!conectado()) throw new Error('YouTube não conectado');
    const r = await fetch(OAUTH + '/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: d.clientId, client_secret: d.clientSecret, refresh_token: d.refreshToken, grant_type: 'refresh_token' }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (j.error === 'invalid_grant') { d.refreshToken = ''; d.accessToken = ''; salvar(); registrar('YouTube: a autorização foi revogada ou expirou. Conecte de novo no painel.'); }
      throw new Error('YouTube: falha ao renovar acesso (' + (j.error_description || j.error || r.status) + ')');
    }
    d.accessToken = j.access_token; d.expira = Date.now() + (j.expires_in || 3600) * 1000; salvar();
    return d.accessToken;
  }

  async function chamar(metodo, caminho, corpo, base = API, tipo) {
    const t = await token();
    const headers = { Authorization: 'Bearer ' + t };
    let body;
    if (Buffer.isBuffer(corpo)) { headers['Content-Type'] = tipo; body = corpo; }
    else if (corpo) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(corpo); }
    const r = await fetch(base + caminho, { method: metodo, headers, body });
    if (r.status === 204) return {};
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = j.error || {};
      const motivo = (e.errors && e.errors[0] && e.errors[0].reason) || '';
      const err = new Error(traduzir(motivo, e.message || 'erro ' + r.status));
      err.motivo = motivo; err.status = r.status; throw err;
    }
    return j;
  }

  function traduzir(motivo, msg) {
    const t = {
      liveStreamingNotEnabled: 'a transmissão ao vivo não está ativada neste canal (YouTube Studio → Criar → Transmitir ao vivo; a liberação pode levar até 24 h)',
      insufficientLivePermissions: 'a conta autorizada não pode fazer lives neste canal',
      forbidden: 'o YouTube recusou (verifique se o canal pode usar miniaturas personalizadas: precisa de verificação por telefone)',
      quotaExceeded: 'a cota diária da API do YouTube acabou; tente amanhã',
      invalidScheduledStartTime: 'horário de início inválido para o YouTube',
      redundantTransition: 'a transmissão já estava nesse estado',
    };
    return t[motivo] ? `${t[motivo]}` : msg;
  }

  // ---------- conexão ----------
  function urlAutorizacao(retorno) {
    estadoOAuth = crypto.randomBytes(16).toString('hex');
    return AUTH + '?' + new URLSearchParams({
      client_id: d.clientId, redirect_uri: retorno, response_type: 'code', scope: ESCOPO,
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: estadoOAuth,
    });
  }

  async function concluirAutorizacao(code, state, retorno) {
    if (!estadoOAuth || state !== estadoOAuth) throw new Error('Pedido de autorização expirado. Clique em Conectar de novo.');
    estadoOAuth = null;
    const r = await fetch(OAUTH + '/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: d.clientId, client_secret: d.clientSecret, redirect_uri: retorno, grant_type: 'authorization_code' }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.error || 'falha na autorização');
    if (!j.refresh_token) throw new Error('o Google não devolveu acesso permanente; remova o acesso do app em myaccount.google.com/permissions e conecte de novo');
    d.refreshToken = j.refresh_token; d.accessToken = j.access_token; d.expira = Date.now() + (j.expires_in || 3600) * 1000;
    d.stream = null; salvar();
    const c = await chamar('GET', '/channels?part=snippet&mine=true');
    const canal = (c.items || [])[0];
    if (!canal) { d.refreshToken = ''; salvar(); throw new Error('essa conta não tem canal do YouTube'); }
    d.canal = { id: canal.id, titulo: canal.snippet.title }; salvar();
    registrar(`YouTube conectado ao canal “${d.canal.titulo}”`);
    return d.canal;
  }

  function definirCredenciais(clientId, clientSecret) {
    if (clientId) d.clientId = clientId.trim();
    if (clientSecret) d.clientSecret = clientSecret.trim();
    salvar();
  }

  function desconectar() {
    const t = d.refreshToken;
    Object.assign(d, { refreshToken: '', accessToken: '', expira: 0, canal: null, stream: null }); salvar();
    if (t) fetch(OAUTH + '/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(() => {});
    registrar('YouTube desconectado');
  }

  // ---------- chave de transmissão do app ----------
  async function garantirStream() {
    if (d.stream && d.stream.id) {
      try {
        const r = await chamar('GET', '/liveStreams?part=id&id=' + d.stream.id);
        if ((r.items || []).length) return d.stream;
      } catch (e) { if (e.status !== 404) throw e; }
    }
    const s = await chamar('POST', '/liveStreams?part=snippet,cdn,contentDetails', {
      snippet: { title: 'Live Contínua (criada pelo app)' },
      cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable' },
      contentDetails: { isReusable: true },
    });
    const info = s.cdn.ingestionInfo;
    d.stream = { id: s.id, url: info.ingestionAddress, chave: info.streamName }; salvar();
    registrar('YouTube: chave de transmissão do app criada');
    return d.stream;
  }

  // ---------- transmissões ----------
  const corpoBroadcast = ag => ({
    snippet: {
      title: (ag.titulo || 'Live').slice(0, 100),
      description: (ag.descricao || '').slice(0, 5000),
      scheduledStartTime: new Date(Math.max(ag.inicio, Date.now() + 60e3)).toISOString(),
      scheduledEndTime: new Date(ag.fim).toISOString(),
    },
    status: { privacyStatus: ag.visibilidade || 'public', selfDeclaredMadeForKids: false },
  });

  async function criarTransmissao(ag) {
    const b = await chamar('POST', '/liveBroadcasts?part=snippet,status,contentDetails', {
      ...corpoBroadcast(ag),
      contentDetails: { enableAutoStart: true, enableAutoStop: true, enableDvr: true, latencyPreference: 'normal', monitorStream: { enableMonitorStream: false } },
    });
    return b.id;
  }

  async function atualizarTransmissao(ag) {
    const b = { id: ag.ytId, ...corpoBroadcast(ag) };
    // em andamento o YouTube não aceita mudar o horário de início
    const atual = await chamar('GET', '/liveBroadcasts?part=snippet,status&id=' + ag.ytId);
    const it = (atual.items || [])[0];
    if (!it) return false;
    if (it.status.lifeCycleStatus !== 'created' && it.status.lifeCycleStatus !== 'ready') b.snippet.scheduledStartTime = it.snippet.scheduledStartTime;
    await chamar('PUT', '/liveBroadcasts?part=snippet,status', b);
    return true;
  }

  async function apagarTransmissao(ytId) {
    try { await chamar('DELETE', '/liveBroadcasts?id=' + ytId); } catch (e) { if (e.status !== 404) throw e; }
  }

  async function enviarMiniatura(ytId, caminho) {
    await chamar('POST', '/thumbnails/set?videoId=' + ytId, fs.readFileSync(caminho), UPLOAD, 'image/jpeg');
  }

  async function situacao(ytId) {
    const r = await chamar('GET', '/liveBroadcasts?part=status&id=' + ytId);
    const it = (r.items || [])[0];
    return it ? it.status.lifeCycleStatus : 'apagada';
  }

  // ---------- alertas ----------
  async function chatDaLive(ytId) {
    const r = await chamar('GET', '/liveBroadcasts?part=snippet&id=' + ytId);
    return (((r.items || [])[0] || {}).snippet || {}).liveChatId || '';
  }
  const mensagens = (chatId, pagina) => chamar('GET', '/liveChat/messages?' + new URLSearchParams({ part: 'snippet,authorDetails', liveChatId: chatId, maxResults: '500', ...(pagina ? { pageToken: pagina } : {}) }));
  // pessoas assistindo e curtidas (1 unidade por leitura)
  async function audiencia(ytId) {
    const it = ((await chamar('GET', '/videos?part=liveStreamingDetails,statistics&id=' + ytId)).items || [])[0];
    if (!it) return null;
    const n = v => (v === undefined ? null : Number(v));
    return { assistindo: n((it.liveStreamingDetails || {}).concurrentViewers), curtidas: n((it.statistics || {}).likeCount), visualizacoes: n((it.statistics || {}).viewCount) };
  }
  async function totalInscritos() {
    const s = (((await chamar('GET', '/channels?part=statistics&mine=true')).items || [])[0] || {}).statistics || {};
    return s.hiddenSubscriberCount || s.subscriberCount === undefined ? null : Number(s.subscriberCount);
  }
  async function estatisticas(ids) {
    const r = await chamar('GET', '/videos?part=statistics,status,contentDetails&maxResults=50&id=' + ids.join(','));
    return Object.fromEntries((r.items || []).map(i => [i.id, { vistas: Number((i.statistics || {}).viewCount || 0),
      processado: (i.status || {}).uploadStatus === 'processed', temDuracao: /[1-9]/.test((i.contentDetails || {}).duration || '') }]));
  }
  const inscritos = () => chamar('GET', '/subscriptions?part=snippet,subscriberSnippet&myRecentSubscribers=true&maxResults=50');

  async function vincular(ytId) {
    const s = await garantirStream();
    await chamar('POST', `/liveBroadcasts/bind?id=${ytId}&part=id,contentDetails&streamId=${s.id}`);
    return s;
  }

  async function concluir(ytId) {
    try { await chamar('POST', `/liveBroadcasts/transition?broadcastStatus=complete&id=${ytId}&part=status`); } catch { /* o YouTube já encerra sozinho */ }
  }

  // tira do “aguardando” uma transmissão que o início automático do YouTube deixou para trás
  const porNoAr = ytId => chamar('POST', `/liveBroadcasts/transition?broadcastStatus=live&id=${ytId}&part=status`);

  // o YouTube ainda está recebendo (ou acha que está) o vídeo da live anterior nesta chave?
  async function chaveOcupada() {
    if (!d.stream || !d.stream.id) return false;
    const r = await chamar('GET', '/liveStreams?part=status&id=' + d.stream.id);
    return (((r.items || [])[0] || {}).status || {}).streamStatus === 'active';
  }

  const publico = () => ({
    credenciais: !!(d.clientId && d.clientSecret),
    clientIdFinal: d.clientId ? d.clientId.slice(0, 12) + '…' : '',
    conectado: conectado(),
    canal: d.canal || null,
  });

  return { conectado, urlAutorizacao, concluirAutorizacao, definirCredenciais, desconectar, publico,
    criarTransmissao, atualizarTransmissao, apagarTransmissao, enviarMiniatura, situacao, vincular, concluir, porNoAr, chaveOcupada, garantirStream, chatDaLive, mensagens, inscritos, totalInscritos, audiencia, estatisticas };
};
