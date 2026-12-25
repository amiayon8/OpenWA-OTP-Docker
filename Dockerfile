
FROM node:22-bookworm-slim

WORKDIR /app

RUN corepack enable

COPY package.json pnpm-lock.yaml ./

# Explicitly allow required dependency build scripts
RUN pnpm config set dangerouslyAllowAllBuilds false

RUN pnpm approve-builds --global || true

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["pnpm", "start"]
