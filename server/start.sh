#!/bin/sh
set -e

echo "🔧 Initializing database schema..."

PGPASSWORD="$POSTGRES_PASSWORD" psql \
  -h postgres \
  -U "$POSTGRES_USER" \
  -d "$POSTGRES_DB" \
  -f /app/db/init.sql

echo "✅ Database ready. Starting API server..."
node dist/index.js
