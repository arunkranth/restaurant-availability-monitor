FROM node:20-alpine AS build

RUN apk add --no-cache openssl libc6-compat
ENV PRISMA_CLI_QUERY_ENGINE_TYPE_BINARY=libssl3

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --production=false

COPY . .

RUN npx prisma generate
RUN npm run build

FROM node:20-alpine AS runtime

RUN apk add --no-cache openssl libc6-compat
ENV PRISMA_CLIENT_ENGINE_TYPE=libssl3

WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/package.json ./package.json

ENV NODE_ENV=production

EXPOSE 4000

CMD ["npm", "start"]
