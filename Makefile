.PHONY: install dev build typecheck test seed

install:
	npm install --no-package-lock

dev:
	npm run dev

build:
	npm run build

typecheck:
	npm run typecheck

test:
	npm test

seed:
	npm run seed
