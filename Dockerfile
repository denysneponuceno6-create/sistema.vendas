FROM node:22-alpine AS build
WORKDIR /app
# argon2 compila nativo; sem estas ferramentas o npm ci quebra no alpine.
RUN apk add --no-cache python3 make g++
COPY package*.json ./
RUN npm ci
COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache tini
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY sql ./sql
COPY package.json migrate.json ./
USER node
EXPOSE 3000
# tini como PID 1: sem ele o SIGTERM não chega ao Node e o enableShutdownHooks
# nunca roda — workers do BullMQ morrem com jobs em voo.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main"]
