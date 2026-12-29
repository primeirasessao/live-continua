// Imita o OAuth do Google e a YouTube Data API v3 para testar o app sem internet.
const http = require('http');
const url = require('url');
const RTMP = process.env.RTMP_FALSO || 'rtmp://falso/live2';
const chat = [], subs = [], pedidos = { chat: 0, subs: 0 };
const db = { broadcasts: {}, streams: {}, thumbs: {}, n: 0, recusarMiniatura: false };
const id = p => p + (++db.n);
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
http.createServer((req, res) => {
  const u = url.parse(req.url, true), q = u.query;
  let body = []; req.on('data', c => body.push(c)); req.on('end', () => {
    body = Buffer.concat(body);
    const j = () => { try { return JSON.parse(body); } catch { return Object.fromEntries(new URLSearchParams(body.toString())); } };
    const p = u.pathname;
    if (p === '/auth') { res.writeHead(302, { Location: `${q.redirect_uri}?code=CODIGO&state=${q.state}` }); return res.end(); }
    if (p === '/token') { const b = j(); return json(res, 200, { access_token: 'AT' + Date.now(), expires_in: 3600, ...(b.grant_type === 'authorization_code' ? { refresh_token: 'RT' } : {}) }); }
    if (p === '/revoke') return json(res, 200, {});
    if (p === '/_chat') { chat.push(j()); return json(res, 200, {}); }
    if (p === '/_sub') { subs.unshift(j()); return json(res, 200, {}); }
    if (p === '/_pedidos') return json(res, 200, pedidos);
    if (p === '/yt/liveChat/messages') { pedidos.chat++; const de = Number(q.pageToken || 0); return json(res, 200, { items: chat.slice(de), nextPageToken: String(chat.length), pollingIntervalMillis: 2000 }); }
    if (p === '/yt/videos') { pedidos.videos = (pedidos.videos || 0) + 1; return json(res, 200, { items: [{ id: q.id, liveStreamingDetails: { concurrentViewers: '37' }, statistics: { likeCount: String(db.likes || 12), viewCount: '240' }, status: { uploadStatus: 'processed' }, contentDetails: { duration: db.dur || 'PT49M50S' } }] }); }
    if (p === '/yt/subscriptions') { pedidos.subs++; return json(res, 200, { items: subs.slice(0, 50) }); }
    if (p === '/_likes') { db.likes = Number(q.n); return json(res, 200, {}); }
    if (p === '/_total') { db.total = Number(q.n); return json(res, 200, {}); }
    if (p === '/_db') return json(res, 200, db);
    if (p === '/_recusar') { db.recusarMiniatura = true; return json(res, 200, {}); }
    if (p === '/_encerrar') { db.broadcasts[q.id].status.lifeCycleStatus = 'complete'; return json(res, 200, {}); }
    if (req.headers.authorization !== undefined && !/^Bearer AT/.test(req.headers.authorization)) return json(res, 401, { error: { message: 'token' } });
    if (p === '/yt/channels') return json(res, 200, { items: [{ id: 'UC1', statistics: { subscriberCount: String(db.total || 1660) }, snippet: { title: 'Liturgia da Palavra de Deus' } }] });
    if (p === '/yt/liveStreams' && req.method === 'POST') { const s = { id: id('S'), ...j(), cdn: { ingestionInfo: { ingestionAddress: RTMP, streamName: 'chave-do-app' } } }; db.streams[s.id] = s; return json(res, 200, s); }
    if (p === '/yt/liveStreams') return json(res, 200, { items: db.streams[q.id] ? [db.streams[q.id]] : [] });
    if (p === '/yt/liveBroadcasts' && req.method === 'POST') { const b = { id: id('B'), ...j() }; b.status.lifeCycleStatus = 'created'; b.snippet.liveChatId = 'CHAT' + b.id; db.broadcasts[b.id] = b; return json(res, 200, b); }
    if (p === '/yt/liveBroadcasts' && req.method === 'PUT') { const b = j(); const v = db.broadcasts[b.id]; if (!v) return json(res, 404, { error: { message: 'nao existe' } });
      v.snippet = b.snippet; v.status = { ...v.status, ...b.status, lifeCycleStatus: v.status.lifeCycleStatus }; return json(res, 200, v); }
    if (p === '/yt/liveBroadcasts' && req.method === 'DELETE') { delete db.broadcasts[q.id]; res.writeHead(204); return res.end(); }
    if (p === '/yt/liveBroadcasts') return json(res, 200, { items: db.broadcasts[q.id] ? [db.broadcasts[q.id]] : [] });
    if (p === '/yt/liveBroadcasts/bind') { db.broadcasts[q.id].stream = q.streamId; db.broadcasts[q.id].status.lifeCycleStatus = db.semInicio ? 'ready' : 'live'; return json(res, 200, {}); }
    if (p === '/_travar') { db.travar = q.id; return json(res, 200, {}); }
    if (p === '/_seminicio') { db.semInicio = q.n !== '0'; return json(res, 200, {}); }
    if (p === '/yt/liveBroadcasts/transition' && db.travar === q.id) return json(res, 403, { error: { message: 'Invalid transition', errors: [{ reason: 'invalidTransition' }] } });
    if (p === '/yt/liveBroadcasts/transition') { db.broadcasts[q.id].status.lifeCycleStatus = q.broadcastStatus; return json(res, 200, {}); }
    if (p === '/up/thumbnails/set') { if (db.recusarMiniatura) return json(res, 403, { error: { message: 'x', errors: [{ reason: 'forbidden' }] } });
      db.thumbs[q.videoId] = body.length + ' bytes ' + req.headers['content-type']; return json(res, 200, {}); }
    json(res, 404, { error: { message: 'rota falsa inexistente ' + p } });
  });
}).listen(9555, () => console.log('google falso na 9555'));
