# ─────────────────────────────────────────────────────────────
# Stage 1: Install dependencies
# ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci


# ─────────────────────────────────────────────────────────────
# Stage 2: Build Next.js
# ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

RUN npm run build


# ─────────────────────────────────────────────────────────────
# Stage 3: Production runner
# ─────────────────────────────────────────────────────────────
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# DigitalOcean / Docker runtime
ENV PORT=3000
ENV HOSTNAME=0.0.0.0


# ─────────────────────────────────────────────────────────────
# Create non-root user
# ─────────────────────────────────────────────────────────────
RUN addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs


# ─────────────────────────────────────────────────────────────
# Copy Next.js production files
# ─────────────────────────────────────────────────────────────
COPY --from=builder /app/public ./public

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./

COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static


# ─────────────────────────────────────────────────────────────
# Writable data directory
# ─────────────────────────────────────────────────────────────
RUN mkdir -p /app/data \
    && chown -R nextjs:nodejs /app/data


# Run as non-root
USER nextjs


EXPOSE 3000


CMD ["node", "server.js"]
