# RISE V2 production setup

Production is isolated from both the classic service and the V2 preview.

## Provisioned database

- Neon project: `rise_v2_production`
- Project ID: `crimson-leaf-28533403`
- Branch: `production` (`br-divine-hat-be7l7js8`)
- Database: `rise`
- Role: `rise_app`
- PostgreSQL: 18
- Region: `aws-us-east-2`
- This is a newly-created empty project; preview/classic player data is not copied.

Get its pooled connection string from Neon Console and store it as the GitHub Actions environment secret below. Do not commit it or paste it into source files.

## GitHub Environment

Create a GitHub Actions environment named `v2-production` and add these secrets:

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare token with Workers Scripts and Pages edit/deploy permissions |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| `V2_PRODUCTION_DATABASE_URL` | Pooled connection string for the Neon `rise` database, role `rise_app` |
| `RISE_MAIN_BOT_TOKEN` | Token of the existing main RISE bot (not the test bot) |
| `V2_PRODUCTION_SESSION_SECRET` | Unique random value, at least 32 characters; generate with `openssl rand -base64 48` |

Optional:
- `V2_PRODUCTION_CHAT_ARCHIVE_GROUP_ID`: Telegram group ID for the production chat archive. Leave unset to disable archive delivery.

## Telegram access and chat operations

- Production V2 checks membership in the required channel `@rise_of_clans` before creating an account or session. The main bot must be an administrator in that channel so Telegram's `getChatMember` method can verify membership.
- A player who has not joined receives a channel link and a recheck action on the loading screen.
- A first-time V2 account creation sends one best-effort notification to `OWNER_TELEGRAM_ID`. Repeat logins do not send another notification.
- If `V2_PRODUCTION_CHAT_ARCHIVE_GROUP_ID` is configured, all in-game chat messages are forwarded to that Telegram group, including clan-room messages and private direct messages. Private-message archive entries identify the sender and recipient by their in-game display names.
- Chat messages are retained for five days; expired messages and queued archive copies are pruned automatically.

## Deployment

Run the manual GitHub Actions workflow **Deploy RISE V2 Production (isolated)** only after all secrets are configured and the release branch has passed CI.

The workflow:
1. Runs typecheck and unit tests.
2. Applies only pending, checksummed migrations to the new empty production DB.
3. Deploys Worker `rise-online-api-v2-prod`.
4. Publishes Pages project `rise-v2-production-web` with the production API URL embedded.
5. Requires the Worker health endpoint to report both database connectivity and schema readiness.
6. Only after health passes, changes the main bot's menu button to the production web app.

It deliberately does not call Telegram `setWebhook` or `deleteWebhook`. The existing main-bot webhook is left untouched. The classic Worker, classic database, V2 preview Worker, V2 preview database, and test bot are not modified.
