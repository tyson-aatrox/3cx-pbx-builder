FROM node:20-alpine
WORKDIR /app
COPY public/ public/
COPY live-server.js ./
ENV PORT=4291
EXPOSE 4291
CMD ["node","live-server.js"]
