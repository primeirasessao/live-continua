FROM node:22-alpine
RUN apk add --no-cache ffmpeg font-dejavu font-noto-emoji tzdata
ENV TZ=America/Fortaleza NODE_ENV=production DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js youtube.js alertas.js cartoes.js historico.js ./
COPY fontes ./fontes
COPY public ./public
COPY publico ./publico
EXPOSE 8080
CMD ["node", "server.js"]
