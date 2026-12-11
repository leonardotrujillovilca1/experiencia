FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx vite build
ENV NODE_ENV=production
ENV PORT=7860
EXPOSE 7860
RUN chown -R node:node /app
USER node
CMD ["node", "server.ts"]
