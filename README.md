# CCTV Baby Monitor

A self-hosted baby monitor that streams camera and microphone from one browser to another with WebRTC, WebSocket signaling, and password-protected broadcaster access.

## Features

- Real-time video and audio streaming
- Browser-based broadcaster and viewer pages
- Session authentication for the broadcaster
- Multiple viewer support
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

5. Start the server:

   ```bash
   npm start
   ```

6. Open `http://localhost:3000`.

## Usage

- Log in from the broadcaster device and open the broadcast page.
- Open the dashboard page from the monitor device.
- Use HTTPS in production so browser camera and microphone permissions work reliably.

## Security Notes

- The app intentionally does not ship with a default password.
- Keep `.env` out of source control.
- Use a long random `SESSION_SECRET`.
- Use a strong broadcaster password and store only its bcrypt hash.
- Rotate any TURN or tunnel credentials if you expose them during deployment.

## Tech Stack

- Node.js
- Express
- express-session
- WebSocket (`ws`)
- WebRTC in the browser
- Vanilla HTML, CSS, and JavaScript

## License

MIT
