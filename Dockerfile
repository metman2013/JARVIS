FROM node:22-alpine

LABEL org.opencontainers.image.title="JARVIS Dashboard" \
      org.opencontainers.image.description="Multi-user home dashboard with widgets, folders, themes and Docker integration" \
      org.opencontainers.image.source="https://github.com/metman2013/jarvis"

WORKDIR /app
ARG GIT_SHA=dev
ARG BUILD_NUMBER=dev
ENV NODE_ENV=production \
    PORT=80 \
    DATA_DIR=/data \
    BUILD_SHA=$GIT_SHA \
    BUILD_NUMBER=$BUILD_NUMBER

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY public ./public

VOLUME /data
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1

# Runs as root so it can bind port 80 and read the (read-only) Docker socket.
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
