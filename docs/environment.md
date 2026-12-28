# Environment variables

`src/env/definitions.ts` lists every application variable with its type, its rules and its description. The templates, the
typed accessors and all checks read this list.

## Add a variable

1. Define it in `src/env/definitions.ts`. Section, description and schema are enough. Set `requiredIn` or `requiredWhen` if the
   app cannot work without it.
2. Read it with `serverEnv.MY_VARIABLE` from `@/env/server`. ESLint rejects `process.env.MY_VARIABLE` in `src/`.
3. Run `npm run env:generate` and commit the templates.
4. Set the value in the environments below. Do this before you merge a required variable, or the next deployment stops at the check.

Prefer runtime variables. A `NEXT_PUBLIC_*` value is fixed in the image and needs more steps. Set `phases: ["build"]`, add it to
`src/env/client.ts`, add `ARG` and `ENV` to the `Dockerfile`, and add it to `build-args` in `deploy.yml` and `pr-docker-build.yml`.
`npm run env:check` names each missing place in the last three files. To give the browser a runtime value, read it on the server and
pass that single value as a prop, as the login page does with `TURNSTILE_SITE_KEY`.

## Where the values live

| File | Used by | Template |
| --- | --- | --- |
| `.env` | Local development and the Prisma CLI | `.env.example` |
| `.dev.env`, next to the Compose file on both servers | The dev stacks | `.docker/.dev.env.example` |
| `.prod.env`, next to the Compose file on both servers | The production stacks | `.docker/.prod.env.example` |
| `app.env` on the preview server | All PR previews | `.docker/preview/app.env.example`, written by hand |
| GitHub secrets | Build variables, and the database URL for the migrations of the Ventry stacks | [README](../README.md#docker-deployment) |

The Compose files set `APP_ENV` to `development`, `staging` (previews) or `production`. `NODE_ENV` is `production` in every container.

## Commands

| Command | What it does |
| --- | --- |
| `npm run env:generate` | Writes the three generated templates |
| `npm run env:check` | Fails if a template is stale, a build variable does not reach the image, or a stack does not load its env file. CI runs it on every PR. |
| `npm run env:check:build` | Validates the build variables of the current shell. The Docker build runs it. |
| `npm run env:check:runtime` | Validates `.env` together with the current shell |

Each check prints every missing or invalid variable with a reason and never prints a value. It exits with a nonzero code on failure.
A value of only whitespace counts as missing. Deployed environments also reject placeholders such as `changeme`.

## What a deployment checks

1. The workflow names every missing GitHub secret it needs and stops before the build.
2. The Docker build validates the build variables.
3. The server pulls the new image and runs `node env-check.mjs runtime` in a one-off container with its real env file.
4. Only then does the workflow apply the migrations and replace the app. If the check fails, the old container keeps running.

PR previews run the same check in `preview.sh`. The app validates once more at startup and exits if something is wrong.

A failed step 3 without a list of variables means that the check could not run. Compose errors can quote lines of the env file, so
the workflow hides them. Run the command on the server to see them:

```bash
docker compose -f docker-compose.dev.yml run --rm --no-deps ventry node env-check.mjs runtime   # the service is venuva-dev on the Venuva dev stack
```

The Ventry stacks migrate from the GitHub runner with `DEV_DATABASE_URL` or `MAIN_DATABASE_URL`. The check cannot see these secrets,
so change them together with `DATABASE_URL` in the server env file.
