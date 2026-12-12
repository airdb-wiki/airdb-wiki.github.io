# LABEL Maintainer="dean"  Description="https://github.com/airdb"
SERVICE := https://airdb.wiki

.PHONY: all help install run dev build sync-projects sync-projects-local clean update upgrade subsite-build subsite-dev

all: help

help: ## Show help messages
	@echo "Homepage - ${SERVICE}"
	@echo
	@echo "Usage:\tmake COMMAND"
	@echo
	@echo "Commands:"
	@sed -n '/##/s/\(.*\):.*##/  \1#/p' ${MAKEFILE_LIST} | grep -v "MAKEFILE_LIST" | column -t -c 2 -s '#'

install: ## Install dependencies
	pnpm install --frozen-lockfile

run: ## Run locally
	pnpm dev

dev: ## Run locally (alias of run)
	pnpm dev

build: ## Build main website
	CHECK_LINKS=1 pnpm build

sync-projects: ## Sync project list from github.com/airdb-wiki
	node scripts/sync-org-projects.mjs

sync-projects-local: ## Refresh known public projects from sibling repositories offline
	node scripts/sync-org-projects.mjs --local

clean: ## Clean build artifacts and node_modules
	rm -rf dist/ .astro/ .subsite-build/ node_modules/

update: ## Update dependencies
	pnpm update

upgrade: ## Upgrade @astrojs/starlight to latest
	pnpm upgrade @astrojs/starlight --latest

subsite-build: ## Build a subsite (make subsite-build SOURCE=../<repo>)
	@test -n "$(SOURCE)" || { echo "Error: SOURCE is required (e.g. make subsite-build SOURCE=../<repo>)"; exit 1; }
	CHECK_LINKS=1 pnpm subsite:build -- --source "$(SOURCE)"

subsite-dev: ## Preview a subsite locally (make subsite-dev SOURCE=../<repo>)
	@test -n "$(SOURCE)" || { echo "Error: SOURCE is required (e.g. make subsite-dev SOURCE=../<repo>)"; exit 1; }
	pnpm subsite:dev -- --source "$(SOURCE)"
