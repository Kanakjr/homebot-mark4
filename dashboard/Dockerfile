FROM node:20-alpine AS base

WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Dependencies only
FROM base AS deps
# The Alpine mirror is occasionally flaky; retry instead of failing the whole build on one bad fetch.
RUN for i in 1 2 3 4 5; do apk add --no-cache libc6-compat && break || { echo "apk add failed (attempt $i), retrying"; sleep 5; }; done; apk info -e libc6-compat
COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps 2>/dev/null || npm install --legacy-peer-deps

# Development target (hot reload)
FROM base AS dev
# The Alpine mirror is occasionally flaky; retry instead of failing the whole build on one bad fetch.
RUN for i in 1 2 3 4 5; do apk add --no-cache libc6-compat && break || { echo "apk add failed (attempt $i), retrying"; sleep 5; }; done; apk info -e libc6-compat
COPY package.json package-lock.json* ./
RUN npm ci --legacy-peer-deps 2>/dev/null || npm install --legacy-peer-deps
ENV WATCHPACK_POLLING=true
EXPOSE 3000
CMD ["npm", "run", "dev"]

# Production build. No secrets are baked into the image or the client bundle:
# HOMEBOT_API_KEY is a RUNTIME env var read only by the Next.js server.
FROM base AS builder
# Backend address for the WebSocket rewrite in next.config.ts (resolved at build time).
ARG INTERNAL_BACKEND_URL=http://host.docker.internal:8321
ENV INTERNAL_BACKEND_URL=$INTERNAL_BACKEND_URL
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# Production image
FROM base AS runner

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup -S nodejs && adduser -S nextjs -G nodejs

WORKDIR /app

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

CMD ["node", "server.js"]
