# Optional email relay

This Worker sends invitations and password resets. Choose a Worker name in `wrangler.jsonc` and replace `FROM_ADDRESS` in `src/index.ts` with a sender on a domain you control. The relay fixes the sender rather than trusting a request to choose one.

Set the Worker secret `RELAY_SECRET` and the app's `EMAIL_RELAY_SECRET` to the same random value. Set `EMAIL_RELAY_URL` to the Worker URL. Keep both secrets out of Git.

The app posts JSON to `/` with a bearer token. It sends `template` (`invite` or `reset`), `to`, `url` and, for invitations, `expiresInHours`.
