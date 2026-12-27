# Deploying TwizRuns for 10 Simultaneous Phones

Your **TwizRuns** server bundle runs the entire game **and** a fast WebSocket relay from one public HTTPS domain—no PeerJS limits, no copy-pasting invite codes, and smooth 10-player racing on mobile 4G/5G/Wi-Fi.

## Option A — Easiest Free Public Link (Render.com, ~5 min)
1. Unzip `twizruns-server.zip` and upload its contents (`server.js`, `package.json`, `public/index.html`) to a new GitHub repo.
2. On [render.com](https://render.com), click **New → Web Service**, select that repo.
3. Settings:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
4. Click **Deploy**. Render gives you a free HTTPS link like `https://twizruns-xxxx.onrender.com` (you can also attach your own custom domain under **Settings → Custom Domains**).

## Option B — Railway / Fly.io / Your Own VPS
```bash
npm install
PORT=3000 npm start
```
Put it behind HTTPS (Caddy, Nginx + Certbot, or Cloudflare Tunnel) so mobile phones get `wss://` automatically.

## How All 10 Friends Join
1. Open your public link (e.g., `https://twizruns.yourdomain.com`) on Phone 1.
2. Pick a character, upload a selfie, and go to **Multi-Phone & Party → Host 10-Player Room**.
3. Tap **Copy Invite Link** and drop that single link into your WhatsApp group.
4. All 9 friends tap the link—they automatically land in your room with their selfie head synced.
5. Host taps **Start Race** to launch all 10 phones simultaneously with a live leaderboard!

## Tips
- Optional environment variables: `PORT` (default `3000`), `MAX_PLAYERS` (default `12`).
- Health check endpoint: `/healthz`.
