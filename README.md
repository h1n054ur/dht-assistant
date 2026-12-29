# DHT Atlas

DHT Atlas is a work in progress for Digital History Tasmania. It maps historical records. You can upload CSV files, follow a person's journey and filter events by place and year.

All example records are invented. The map uses real Tasmanian towns and coordinates. The examples are for testing, not historical research.

See [third-party notices](THIRD_PARTY_NOTICES.md) for map sources, icon credits and their licences.

Most map layers come from the LIST, Tasmania's government map service. The notices list 13 of them for non-commercial use only. To run the app commercially, remove those layers or get permission from the LIST.

## Start locally

Use Bun 1.3, Bash and Docker with Compose. Start with an empty local database. From the project root, run:

```sh
cp .env.example .env
bun install --frozen-lockfile
```

In `.env`, set `POSTGRES_PASSWORD`, `APP_RUNTIME_PASSWORD` and `BETTER_AUTH_SECRET` to three different random values. Use 32 random bytes in hex for each. Replace the password markers in `MIGRATE_DATABASE_URL` and `DATABASE_URL` with the owner and runtime passwords respectively. Leave the optional services blank.

Start the database and Redis, then create the tables, views and first workspace:

```sh
docker compose up -d --wait postgres redis
bun run db:migrate
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U atlas_owner -d dht < pipeline/project.sql
docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U atlas_owner -d dht <<'SQL'
INSERT INTO organization (id, name, slug) VALUES (gen_random_uuid()::text, 'Example', 'example');
SQL
```

Create the first administrator once. Choose a password of at least eight characters.

```bash
read -rs -p 'Local administrator password: ' password
printf '%s' "$password" | bun run scripts/create-admin.ts 'Example Admin' admin@example.org example
unset password
docker compose up -d --build app
```

Open http://localhost:3000 and sign in as `admin@example.org`. Map layers can request terrain and imagery from external providers. Run `docker compose down` to stop the app and its services.

## Try the examples

In the workspace data panel, upload the six files in `fixtures/dummy` one at a time. Keep the suggested file types. Check the columns before each import. For people, officials, offences and trials, use the suggested columns.

For `voyages.csv`, set Person id to `voyage_id`, Person name to `ship_name`, Date to `departure_date`, Place to `arrival_port` and Description to `route`. For `journeys.csv`, set Description to `voyage_id` and Date to `arrival_date`. The file type menu currently displays Events for both of these types.

To recreate all six files from the same seed, run `python3 scripts/make-dummy-data.py`.

## Run the checks

Use a disposable local database with the setup above. The tests write to PostgreSQL. Run these commands from the project root:

```sh
bun run typecheck
bun run test
bun run build
```
