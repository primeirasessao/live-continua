const { spawn, execSync } = require('child_process'); const fs = require('fs');
execSync('ffmpeg -v error -y -f lavfi -i testsrc=s=1280x720:r=30 -f lavfi -i sine -t 4 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac /tmp/v.mp4');
fs.writeFileSync('/tmp/l.ffconcat', "ffconcat version 1.0\nfile '/tmp/v.mp4'\n");
const base = ['-hide_banner','-loglevel','info','-nostats'];
const conc = ['-re','-stream_loop','-1','-f','concat','-safe','0','-i','/tmp/l.ffconcat'];
const raw = (...x) => ['-f','rawvideo','-pix_fmt','rgba',...x,'-i','pipe:3'];
const out = ['-t','6','-f','null','-'];
const roda = (nome, args, pipe) => new Promise(r => { const p = spawn('ffmpeg', args, { stdio: ['pipe','pipe','pipe',...(pipe?['pipe']:[])] }); let e=''; p.stderr.on('data',d=>e+=d);
  if (pipe) { const b = Buffer.alloc(620*168*4); const s=p.stdio[3]; let v=true; s.on('error',()=>v=false); s.on('close',()=>v=false); (function f(){ if(v) s.write(b,x=>{ if(!x) setImmediate(f); }); })(); }
  const t=setTimeout(()=>p.kill('SIGKILL'),20000); p.on('close',c=>{ clearTimeout(t); console.log(`=== ${nome}: codigo ${c}\n${c?e.split('\n').slice(-14).join('\n'):''}`); r(); }); });
(async()=>{
  await roda('so concat', [...base,...conc,...out]);
  await roda('concat sem stream_loop', [...base,'-re','-f','concat','-safe','0','-i','/tmp/l.ffconcat',...out]);
  await roda('pipe atual', [...base,'-thread_queue_size','8',...raw('-s','620x168','-r','15'),...out], 1);
  await roda('pipe sem queue', [...base,...raw('-s','620x168','-r','15'),...out], 1);
  await roda('pipe framerate/video_size', [...base,...raw('-video_size','620x168','-framerate','15'),...out], 1);
  await roda('pipe fd:', [...base,'-f','rawvideo','-pix_fmt','rgba','-video_size','620x168','-framerate','15','-fd','3','-i','fd:',...out], 1);
  const g='[0:v]scale=1280:720,fps=30[v0];[v0][1:v]overlay=19:22:eof_action=pass[v3]';
  await roda('completo', [...base,'-progress','pipe:1',...conc,'-thread_queue_size','8',...raw('-video_size','620x168','-framerate','15'),'-filter_complex',g,'-map','[v3]','-map','0:a','-c:v','libx264','-preset','veryfast','-c:a','aac',...out], 1);
})();
