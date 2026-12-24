#!/bin/bash
# Live Continua - instalacao automatica na Oracle Cloud (Ubuntu, ARM)
# Cole este script inteiro em: Criar instancia -> Opcoes avancadas -> Gerenciamento -> Script de inicializacao
#
# ===== UNICA LINHA PARA EDITAR: a senha do painel =====
SENHA_PAINEL="troque-esta-senha"
# ======================================================

exec > /var/log/live-continua-instalacao.log 2>&1
set -x

# 0. Espera a internet (ate ~30 min) antes de instalar
for i in $(seq 1 180); do curl -fsS -m 5 https://get.docker.com >/dev/null && break; sleep 10; done

# 1. Docker
apt-get update -y
apt-get install -y ca-certificates curl cron
curl -fsSL https://get.docker.com | sh

# 2. Firewall interno do Ubuntu da Oracle: libera 80 e 443 antes da regra que bloqueia o resto
for PORTA in 443 80; do
  POS=$(iptables -L INPUT --line-numbers | awk '/REJECT/ {print $1; exit}')
  if [ -n "$POS" ]; then
    iptables -I INPUT "$POS" -m state --state NEW -p tcp --dport "$PORTA" -j ACCEPT
  else
    iptables -A INPUT -m state --state NEW -p tcp --dport "$PORTA" -j ACCEPT
  fi
done
netfilter-persistent save || iptables-save > /etc/iptables/rules.v4 || true

# 3. Enderecos com HTTPS automatico: o subdominio proprio e, de reserva, IP-com-tracos.sslip.io
DOMINIO="live.taberion.com.br"
IP=$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)
DOMINIO_IP="$(echo "$IP" | tr . -).sslip.io"

mkdir -p /opt/live-continua && cd /opt/live-continua
cat > .env <<EOF
DOMINIO=$DOMINIO
DOMINIO_IP=$DOMINIO_IP
PANEL_PASSWORD=$SENHA_PAINEL
EOF
chmod 600 .env

cat > Caddyfile <<'EOF'
{$DOMINIO}, {$DOMINIO_IP} {
	request_body {
		max_size 8GB
	}
	reverse_proxy live:8080
}
EOF

cat > docker-compose.yml <<'EOF'
services:
  live:
    image: ghcr.io/primeirasessao/live-continua:latest
    restart: unless-stopped
    environment:
      PANEL_USER: admin
      PANEL_PASSWORD: ${PANEL_PASSWORD}
    volumes:
      - dados:/data
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    environment:
      DOMINIO: ${DOMINIO}
      DOMINIO_IP: ${DOMINIO_IP}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_dados:/data
volumes:
  dados:
  caddy_dados:
EOF

docker compose pull
docker compose up -d

# 4. Atualizacao automatica: a cada 5 min busca a versao nova no GitHub
#    (so reinicia o app quando existe versao nova; a live volta sozinha)
cat > /etc/cron.d/live-continua <<'EOF'
*/5 * * * * root cd /opt/live-continua && docker compose pull -q live && docker compose up -d live >> /var/log/live-continua-atualizacao.log 2>&1
EOF
chmod 644 /etc/cron.d/live-continua

echo "Painel: https://$DOMINIO  (reserva: https://$DOMINIO_IP)  usuario admin" | tee /opt/live-continua/ENDERECO.txt
