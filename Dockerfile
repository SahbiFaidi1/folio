# Folio server. Build: docker build -t folio .   (the deploy/ folder runs it with HTTPS and backups)
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server ./server
COPY web ./web
COPY sample-seed ./sample-seed
COPY scripts/backup.mjs scripts/restore.mjs scripts/vault.mjs ./scripts/
# Runs as an ordinary user; the workspace lives in /data, which must be a volume.
RUN mkdir -p /data /backups && chown -R node:node /data /backups
USER node
ENV HOST=0.0.0.0 PORT=4010 FOLIO_DATA=/data FOLIO_BACKUPS=/backups
VOLUME ["/data"]
EXPOSE 4010
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:4010/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "server/cli.js"]
