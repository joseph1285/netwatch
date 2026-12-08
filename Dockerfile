FROM node:22-alpine

RUN apk add --no-cache iputils-ping ca-certificates tzdata

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev=false

COPY . .
RUN npm run build

EXPOSE 2999

ENV NODE_ENV=production
ENV PORT=2999

CMD ["npx", "tsx", "server.ts"]
