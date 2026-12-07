FROM node:20-alpine

RUN apk add --no-cache python3

WORKDIR /app

COPY . .

ENV PORT=4187
ENV APP_VERSION=0.28.10

EXPOSE 4187

CMD ["node", "server.js"]
