# Live Contínua — Liturgia da Palavra

Transmite os vídeos do canal para o YouTube Live, em sequência e em loop, pelo tempo que você escolher (1 h até 7 dias, ou sem parar).

## Publicação automática (igual ao site do Braza)
Cada **push no branch `main`** dispara o GitHub Actions (`.github/workflows/publicar.yml`), que:
1. monta a imagem Docker do app e guarda no GitHub (`ghcr.io/primeirasessao/live-continua`);
2. manda o VPS da Hostinger atualizar o projeto `live-continua` pelo Docker Manager.

Os vídeos, a playlist, a logo e a chave ficam num volume do servidor (`dados`). Uma atualização nunca apaga esses dados.
Se a live estiver no ar durante uma atualização, ela cai por uns 30 segundos e **volta sozinha**.

### Oracle Cloud gratuita (o servidor em uso)
A pasta `oracle/` tem o `cloud-init.sh`. Ele é colado na criação da máquina e instala sozinho o Docker, o painel com HTTPS (`https://IP-com-tracos.sslip.io`) e uma checagem que roda a cada 5 minutos. Quando há versão nova no GitHub, o servidor baixa e reinicia o app. Os vídeos e as configurações continuam guardados.
- Máquina: Ubuntu, VM.Standard.A1.Flex (ARM), 2 OCPUs, 12 GB.
- Na rede da instância (Security List), libere a entrada TCP nas portas **80** e **443**.
- O pacote `live-continua` em GitHub → Packages está **Public** (necessário para a Oracle baixar).
- Endereço: **https://live.taberion.com.br** (DNS na Cloudflare, registro A "somente DNS", cinza). Reserva: `https://IP-com-tracos.sslip.io`.
- Registro da instalação no servidor: `/var/log/live-continua-instalacao.log`.

### Ligar num VPS da Hostinger (alternativa)
1. Contrate o VPS (KVM 2 recomendado) com o template **Ubuntu + Docker**, que já vem com o Docker Manager.
2. No GitHub, abra o repositório → **Settings → Secrets and variables → Actions**:
   - **Secret** `HOSTINGER_API_KEY`: a chave de API da Hostinger (hPanel → Perfil → API).
   - **Secret** `PANEL_PASSWORD`: a senha do painel da live.
   - **Variable** `HOSTINGER_VM_ID`: o número do VPS.
3. Depois da primeira montagem, abra o pacote em **github.com/primeirasessao → Packages → live-continua → Package settings** e mude para **Public**, para o VPS conseguir baixar a imagem. O pacote só contém o código do app, sem senha nem chave.
4. Em **Actions**, rode "Publicar na Hostinger" manualmente uma vez.

Enquanto a variável `HOSTINGER_VM_ID` não existir, o push só monta a imagem e não tenta atualizar o VPS.

## O que o app faz
- **Painel web com senha**: você envia os MP4, monta a ordem da playlist e clica em "Entrar ao vivo".
- **Padroniza cada vídeo** (1080p, 30 fps, áudio AAC) assim que você envia. Os Reels verticais ficam centralizados, e vídeos sem áudio ganham uma faixa de silêncio.
- **Modo completo**: logo no canto e letreiro passando embaixo. O letreiro pode ser trocado com a live no ar.
- **Modo econômico**: envia sem reprocessar e quase não usa CPU, mas fica sem logo e sem letreiro.
- **Vinheta** opcional entre um vídeo e outro, e opção de embaralhar a ordem.
- **Reconexão automática** em 5 segundos se o envio cair. Se o servidor reiniciar, a live é retomada sozinha.
- **Modo teste**: grava em arquivo em vez de enviar ao YouTube. Use por poucos minutos.
- **Agenda de lives**: programe quantas quiser, cada uma com data e hora de início e de fim, usando a playlist ou vídeos escolhidos. O servidor liga e desliga sozinho (horário de Fortaleza/Brasília). Horários que se sobrepõem são recusados. Uma live programada tem prioridade sobre a manual, e uma live programada que você encerra pelo botão não religa.

## Integração com o YouTube (opcional, recomendada)
Com o canal conectado, cada live da agenda é criada no YouTube com **título, descrição, visibilidade (pública, não listada ou privada) e miniatura**, já aparece no canal como "programada" e entra no ar sozinha. O app cria a própria chave de transmissão; não é preciso colar chave para as lives da agenda.

1. Em console.cloud.google.com, crie um projeto e ative a **YouTube Data API v3**.
2. Configure a **tela de consentimento** (Externo) e **publique o app** (em modo de teste o acesso expira em 7 dias).
3. Crie um **ID do cliente OAuth** do tipo *Aplicativo da Web* com o URI de redirecionamento `https://live.taberion.com.br/oauth/retorno`.
4. No painel, quadro **YouTube**: cole o ID e a chave secreta, salve e clique em **Conectar ao YouTube**.

Miniatura personalizada exige o canal verificado por telefone (youtube.com/verify).

## Alertas na live
Cartões animados sobre o vídeo quando alguém se inscreve, vira membro ou envia Super Chat (tela **Alertas** do painel). Precisam do canal conectado e do modo **Completo**. O YouTube só informa inscritos com inscrições públicas. O ritmo das consultas se ajusta à duração da live para caber na cota diária da API (10.000 unidades).

## No YouTube
1. YouTube Studio → **Criar → Transmitir ao vivo → Streaming** (na primeira vez, a liberação pode levar até 24 h).
2. Copie a **chave de transmissão** e cole no painel. Ela fica só no servidor.
3. Nas configurações da transmissão, ative **Iniciar automaticamente** e **Encerrar automaticamente**.
4. No painel, clique em **Entrar ao vivo**.

## Recursos recomendados
| Modo | VPS sugerido |
|---|---|
| Econômico | KVM 1 (1 vCPU) |
| Completo 720p | KVM 2 (2 vCPU) |
| Completo 1080p | KVM 4 (4 vCPU) |

## Rodar sem o GitHub
```bash
cp .env.example .env    # troque a senha
docker compose -f docker-compose.local.yml up -d --build
```
O painel abre em `http://IP-DO-SERVIDOR:8080`.
