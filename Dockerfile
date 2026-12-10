FROM node:24-slim

WORKDIR /app

COPY package.json ./
COPY server/package*.json ./server/
COPY client/package*.json ./client/

RUN npm --prefix server install --omit=dev && npm --prefix client install

COPY server ./server
COPY client ./client

RUN npm --prefix client run build && rm -rf client/node_modules

ENV NODE_ENV=production
EXPOSE 3001

CMD ["node", "server/src/index.js"]
