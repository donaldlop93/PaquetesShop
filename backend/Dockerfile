FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json

RUN npm ci --workspace backend --include=dev

COPY backend/tsconfig.json backend/tsconfig.json
COPY backend/src backend/src

RUN npm --workspace backend run build

FROM node:22-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json

RUN npm ci --omit=dev --workspace backend \
    && npm cache clean --force \
    && addgroup -S app \
    && adduser -S app -G app \
    && mkdir -p /app/uploads \
    && chown -R app:app /app

COPY --from=build /app/backend/dist /app/backend/dist

USER app

WORKDIR /app/backend

EXPOSE 3000

CMD ["node", "dist/server.js"]
