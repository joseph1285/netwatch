FROM node:22-alpine

RUN apk add --no-cache iputils-ping ca-certificates tzdata

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev=false

COPY . .
RUN npm run build

EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000

CMD ["node", "server.ts"]
