# Deployment

This app is a standard Node.js web service. It needs HTTPS in production for reliable camera and microphone permissions.

## Required Environment Variables

- `NODE_ENV=production`
- `SESSION_SECRET`: long random string
- `ADMIN_USERNAME`: broadcaster login name, usually `admin`
- `ADMIN_PASSWORD_HASH`: bcrypt hash of the broadcaster password
- `TURN_URLS`: optional comma-separated TURN URLs for cellular/mobile networks
- `TURN_USERNAME`: optional TURN username
- `TURN_CREDENTIAL`: optional TURN credential

Generate values locally:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
node -e "const bcrypt=require('bcryptjs'); console.log(bcrypt.hashSync('change-this-password', 10))"
```

## Render

1. Create a new Web Service from this repository.
2. Render can use `render.yaml` for build/start settings.
3. Set `ADMIN_PASSWORD_HASH` in the Render environment settings.
4. Deploy and open the generated HTTPS URL.

## Railway or Fly.io

1. Create a Node.js service from this repository.
2. Set the required environment variables above.
3. Use `npm start` as the start command.
4. Deploy and open the HTTPS URL.

## Docker

1. Export the required environment variables.
2. Build and run:

   ```bash
   docker compose up --build
   ```

3. Open `http://localhost:3000`.

For production, put this behind HTTPS using a reverse proxy such as Caddy, Traefik, or Nginx.

## Security Checklist

- Do not commit `.env`.
- Do not reuse a personal password as the broadcaster password.
- Rotate tunnel or TURN credentials if they were ever committed or shared.
- Keep the broadcaster login private; viewer dashboard access is intentionally lighter weight.
