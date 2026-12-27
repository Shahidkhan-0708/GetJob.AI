# syntax=docker/dockerfile:1
# Multi-stage build: compile the f/ frontend, then run the Express backend
# with production dependencies only, as the non-root `node` user.

FROM node:24-alpine AS frontend
WORKDIR /app/f
COPY f/package.json f/package-lock.json ./
RUN npm ci
COPY f/ ./
RUN npm run build

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    PORT=5000
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
COPY --from=frontend --chown=node:node /app/f/dist ./f/dist
COPY --chown=node:node f/public ./f/public
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
