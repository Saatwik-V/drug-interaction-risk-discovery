# Convenience wrapper around the npm scripts. `make help` lists the targets.
.PHONY: help install env db seed check verify build

help:
	@echo "make install  - npm ci"
	@echo "make env      - create .env.local with random secrets (never overwrites)"
	@echo "make db       - create tables, roles and demo data in PostgreSQL"
	@echo "make seed     - create the demo users and load the Neo4j demo graph"
	@echo "make check    - every check that needs no database (secrets, lint, types, unit, python)"
	@echo "make verify   - check + build + integration, auth, hardening and browser tests (stack must be running)"

install:
	npm ci

env:
	npm run setup:env

db:
	npm run db:setup

seed:
	npm run db:seed-users
	npm run db:seed-neo4j

check:
	bash scripts/verify.sh

verify:
	bash scripts/verify.sh --full

build:
	npm run build
