# CCTV Baby Monitor

A self-hosted baby monitor that streams camera and microphone from one browser to another with WebRTC, WebSocket signaling, and password-protected broadcaster access.

## Features

- Real-time video and audio streaming
- Browser-based broadcaster and viewer pages
- Session authentication for the broadcaster
- Multiple viewer support
- Local motion and noise event timeline
- Mobile-friendly UI
- Optional ngrok tunnel for local testing
- Render, Railway, Fly.io, and similar Node hosting support

## Quick Start

1. Install dependencies:

   ```bash
   npm install
   ```

2. Generate a session secret:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

3. Generate a bcrypt password hash:

   ```bash
   node -e "const bcrypt=require('bcryptjs'); console.log(bcrypt.hashSync('change-this-password', 10))"
   ```

4. Create `.env` from `.env.example` and set:

   ```env
   SESSION_SECRET=replace-with-generated-secret
   ADMIN_USERNAME=admin
   ADMIN_PASSWORD_HASH=replace-with-generated-bcrypt-hash
   ```

   Optional TURN relay settings are available for mobile/cellular networks:

   ```env
   TURN_URLS=turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp
   TURN_USERNAME=your-turn-username
   TURN_CREDENTIAL=your-turn-password
   ```

5. Start the server:

   ```bash
   npm start
   ```

6. Open `http://localhost:3000`.

## Usage

- Log in from the broadcaster device and open the broadcast page.
- Open the dashboard page from the monitor device.
- Use HTTPS in production so browser camera and microphone permissions work reliably.
- Use the Local Safety Events panel on the dashboard to monitor motion/noise events in the viewer browser.
- For container deployment, see the included `Dockerfile` and `docker-compose.yml`.

## Privacy Model

- Video and audio stream directly through WebRTC.
- Motion detection uses a tiny offscreen canvas in the viewer browser.
- Noise detection uses Web Audio amplitude analysis in the viewer browser.
- The app does not upload media to an AI service or store recordings by default.
- Any future cloud AI integration should be opt-in and documented clearly.

## Security Notes

- The app intentionally does not ship with a default password.
- Keep `.env` out of source control.
- Use a long random `SESSION_SECRET`.
- Use a strong broadcaster password and store only its bcrypt hash.
- Rotate any TURN or tunnel credentials if you expose them during deployment.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, coding expectations, and issue guidance.

## Roadmap

See [ROADMAP.md](ROADMAP.md) for planned OSS-friendly improvements.

## Tech Stack

- Node.js
- Express
- express-session
- WebSocket (`ws`)
- WebRTC in the browser
- Vanilla HTML, CSS, and JavaScript

## License

MIT
