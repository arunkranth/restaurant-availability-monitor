# ---------------------------------------------------------
# Build Stage — install dependencies & build
# ---------------------------------------------------------
FROM node:20-alpine AS build

WORKDIR /app

# Copy dependency manifests first (enables Docker caching)
COPY package.json package-lock.json* ./
RUN npm install --production=false

# Copy application source
COPY . .

# Build frontend
RUN npm run build


# ---------------------------------------------------------
# Runtime Stage — serve static files
# ---------------------------------------------------------
FROM nginx:stable-alpine AS runtime

WORKDIR /usr/share/nginx/html
COPY --from=build /app/dist ./

# Expose port 80 for the web UI
EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
