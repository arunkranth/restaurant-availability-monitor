ifneq (,$(wildcard ./.env))
    include .env
    export $(shell sed 's/=.*//' .env)
endif

# Default target: start everything
up: ## Start all containers (build if needed)
	docker compose up -d --build
	@echo ""
	@echo "✅ Containers started successfully!"
	@echo "-------------------------------------"
	@echo "🌐 Frontend:            $(APP_URL):$(WEB_PORT)"
	@echo "🔧 API Health:          $(APP_URL):$(API_PORT)/health"
	@echo "🤖 Scraper Health:      $(APP_URL):$(SCRAPER_PORT)/alive"
	@echo "📬 Mailpit UI:          $(APP_URL):$(MAILPIT_UI_PORT)"
	@echo "🐘 Postgres:            Connect via GUI/CLI using your deployment host and port $(POSTGRES_PORT)"
	@echo "-------------------------------------"

up-%: ## Start a single service, e.g. make up-api or make up-web
	docker compose up -d --build $*

down: ## Stop and remove all containers
	docker compose down
	@echo "✅ Containers stopped."

restart: ## Restart all services
	docker compose down
	docker compose up -d --build
	@echo "✅ Containers restarted."

restart-%: ## Restart a single service, e.g. make restart-api
	docker compose restart $*
	@echo "✅ Service '$*' restarted."

logs: ## Follow logs for all services
	docker compose logs -f

logs-%: ## Follow logs for a single service, e.g. make logs-api
	docker compose logs -f $*

status: ## Show status of all containers
	docker compose ps

clean: ## Full cleanup: stop containers, remove volumes & unused networks
	docker compose down --volumes --remove-orphans
	docker network prune -f
	@echo "✅ Full cleanup done."

help: ## Show available commands
	@echo "Available Make commands:"
	@grep -E '^[a-zA-Z_-]+:.*?##' Makefile | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-15s %s\n", $$1, $$2}'
