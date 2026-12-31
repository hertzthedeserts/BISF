FROM node:20-alpine AS base
# Prisma's query engine needs OpenSSL, which Alpine doesn't ship by default.
RUN apk add --no-cache openssl
WORKDIR /app
COPY apps/api/package.json ./package.json
# Dev dependencies are needed to build (Nest CLI, TypeScript); pruned afterwards.
RUN npm install
COPY apps/api .
RUN npx prisma generate
RUN npm run build && npm prune --omit=dev
EXPOSE 4000
# Migrations are applied separately (`pnpm migrate:deploy`, see README),
# never by the app container on start.
CMD ["node", "dist/src/main"]
