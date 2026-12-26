# as dependências são baixadas no processador de quem monta (rápido), já na versão do processador de destino
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
ARG TARGETARCH
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --os=linux --libc=musl --cpu=$([ "$TARGETARCH" = amd64 ] && echo x64 || echo $TARGETARCH) \
 && ls -d node_modules/@napi-rs/canvas-linux-$([ "$TARGETARCH" = amd64 ] && echo x64 || echo $TARGETARCH)-musl

FROM node:22-alpine
RUN apk add --no-cache ffmpeg font-dejavu font-noto-emoji tzdata
ENV TZ=America/Fortaleza NODE_ENV=production DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server.js youtube.js alertas.js cartoes.js historico.js marcos.js marco.js ./
COPY fontes ./fontes
COPY public ./public
COPY publico ./publico
EXPOSE 8080
CMD ["node", "server.js"]
