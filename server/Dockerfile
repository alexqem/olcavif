FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY index.js ./
ENV PORT=8807
EXPOSE 8807
CMD ["node", "index.js"]
