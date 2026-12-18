FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS node-base
FROM node-base AS tooling
WORKDIR /app
RUN corepack enable
COPY package.json ./

FROM tooling AS api-build
COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml server/
RUN pnpm --dir server install --frozen-lockfile
COPY server/tsconfig*.json server/
COPY server/src server/src
RUN pnpm --dir server build

FROM tooling AS api-deps
COPY server/package.json server/pnpm-lock.yaml server/pnpm-workspace.yaml server/
RUN pnpm --dir server install --prod --frozen-lockfile

FROM tooling AS web-build
COPY client/package.json client/pnpm-lock.yaml client/
RUN pnpm --dir client install --frozen-lockfile
COPY client/index.html client/vite.config.js client/tsconfig*.json client/
COPY client/src client/src
COPY client/public client/public
COPY deploy/azure/build-headers.mjs deploy/azure/
RUN pnpm --dir client build && node deploy/azure/build-headers.mjs

FROM node-base AS runtime
WORKDIR /app/server
ENV NODE_ENV=production PORT=8080
COPY --from=api-deps /app/server/node_modules node_modules
COPY --from=api-build /app/server/dist dist
COPY server/package.json ./
USER node
EXPOSE 8080
CMD ["node", "dist/server.js"]

FROM nginxinc/nginx-unprivileged:stable-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS web
COPY --from=web-build /app/client/dist /usr/share/nginx/html
COPY --from=web-build /app/deploy/azure/headers.conf /etc/nginx/devmind-headers.conf
COPY deploy/azure/nginx.conf /etc/nginx/nginx.conf
COPY deploy/azure/proxy.conf /etc/nginx/devmind-proxy.conf
USER 101:101
RUN nginx -t
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
