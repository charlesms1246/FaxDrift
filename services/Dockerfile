# Build from the repository root: docker build -f services/Dockerfile .
FROM node:22-slim
RUN corepack enable
WORKDIR /app
COPY shared/package.json shared/pnpm-lock.yaml shared/
COPY services/package.json services/pnpm-lock.yaml services/
RUN cd shared && pnpm install --frozen-lockfile --prod && cd ../services && pnpm install --frozen-lockfile --prod
COPY shared/src shared/src
COPY services/src services/src
ENV NODE_ENV=production DATA_DIR=/data PORT=8787
RUN mkdir /data && chown node:node /data
USER node
WORKDIR /app/services
EXPOSE 8787
CMD ["node", "--experimental-strip-types", "src/main.ts"]
