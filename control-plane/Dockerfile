# Stage 1: Build - compile TypeScript and bundle client
FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS builder

WORKDIR /build

# better-sqlite3 and bcrypt bring compiled files for linux-x64 and linux-arm64.
COPY package.json package-lock.json .npmrc ./
RUN npm ci && rm -rf /root/.npm /tmp/*

COPY . .

RUN npm run build && \
  find dist -name '*.map' -delete && \
  npm prune --omit=dev && \
  chmod -R a+rX web/views web/generated package.json LICENSE && \
  rm -rf /root/.npm /tmp/*

# Stage 2: Runtime - minimal image with only production artifacts
FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214

ENV NODE_ENV=production

WORKDIR /home/container

# Copy only what's needed at runtime (no source TS, build tools, or dev deps).
# The code stays owned by root, so the panel cannot change it.
COPY --from=builder /build/dist ./dist
COPY --from=builder /build/node_modules ./node_modules
COPY --from=builder /build/web/generated ./web/generated
COPY --from=builder /build/web/views ./web/views
COPY --from=builder /build/package.json ./
COPY --from=builder /build/LICENSE ./LICENSE

RUN mkdir data && chown node:node data

EXPOSE 3000

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3000)+'/api/health').then(r=>{process.exit(r.ok?0:1)}).catch(()=>process.exit(1))"

CMD ["node", "dist/src/main.js"]
