# syntax=docker/dockerfile:1

# Stage 1: build the storefront (needs the development packages).
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: the running shop (production packages only, no source of the storefront).
FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5173 \
    ZENMART_PRODUCT_UPLOAD_DIR=/data/uploads/products
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY lib ./lib
COPY shared ./shared
COPY scripts ./scripts
COPY server.mjs ./
COPY --from=build /app/dist ./dist
# /data/uploads holds product images and /data/backups holds backups; both are volumes in docker-compose.yml.
RUN mkdir -p /data/uploads/products /data/backups && chown -R node:node /data
USER node
EXPOSE 5173
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5173) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.mjs"]
