FROM node:24-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@12.21.0 --activate
WORKDIR /app

FROM build AS api-build
COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY server/ ./
RUN pnpm build && test -f dist/server.js

FROM build AS prod-deps
COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile

FROM node:24-bookworm-slim AS api
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=api-build /app/package.json ./
COPY --from=api-build /app/dist ./dist
USER node
CMD ["node", "dist/server.js"]

FROM build AS web-build
COPY client/package.json client/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY client/ ./
RUN pnpm build

FROM nginxinc/nginx-unprivileged:stable-alpine AS web
COPY deploy/azure/nginx.conf /etc/nginx/nginx.conf
COPY --from=web-build /app/dist/ /srv/devmind/
ENTRYPOINT ["nginx", "-g", "daemon off;"]
