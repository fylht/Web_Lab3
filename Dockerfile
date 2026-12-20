FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server ./server
COPY public ./public
COPY sql ./sql
USER node
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "server/index.js"]
