# Contributing

Thanks for helping improve CCTV Baby Monitor.

## Local Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create `.env` from `.env.example` and set `SESSION_SECRET`, `ADMIN_USERNAME`, and `ADMIN_PASSWORD_HASH`.

3. Start the app:

   ```bash
   npm start
   ```

4. Open `http://localhost:3000`.

## Development Guidelines

- Keep privacy-first behavior as the default.
- Do not add cloud AI, telemetry, uploads, or recording without an explicit opt-in setting.
- Keep browser media analysis local unless a feature clearly documents otherwise.
- Avoid default credentials and committed secrets.
- Prefer small, focused pull requests with clear manual test notes.

## Useful Manual Checks

- Login works with configured credentials.
- Dashboard loads when no stream is active.
- Broadcast page can start a stream over HTTPS or localhost.
- Viewer receives video and audio.
- Local Safety Events panel updates without network calls to AI services.
- `npm audit --omit=dev` reports no vulnerabilities.
