FROM node:20-bullseye-slim

WORKDIR /app

# Instalar dependencias del sistema mínimas
RUN apt-get update && apt-get install -y --no-install-recommends \
    sqlite3 \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

# Directorio persistente para la base de datos y uploads
RUN mkdir -p data public/uploads/recipes

EXPOSE 6547

ENV NODE_ENV=production
ENV PORT=6547

CMD ["node", "server/index.js"]
