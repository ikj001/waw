# Signage Pro — 60×107 Portrait

Professional digital signage server with a fullscreen player and a modern admin panel.

## Highlights
- Node/Express + Socket.IO
- Secure auth (bcrypt + sessions), Helmet, rate limiting
- Upload images/videos with validation & size limits
- Drag-and-drop playlist, per-item duration, active toggle
- PWA Player with offline cache and strict **60×107** portrait frame
- Optional ffmpeg thumbnails (images & videos)
- Logging with Winston + access logs

## Quick Start
```bash
npm install
node server.js
```

- Admin: `http://localhost:3000/admin/`
- Player: `http://localhost:3000/index.html` (click ⤢ for fullscreen)

### Login
Configured in `.env`:
- `ADMIN_USERNAME`
- `ADMIN_PASSWORD_HASH` (bcrypt for your chosen password)
Generate a new hash:
```bash
node -e "console.log(require('bcrypt').hashSync('admin@123',10))"
```

## Environment
See `.env` (port, session secret, CORS, file size limit).

## Thumbnails
If `ffmpeg` is available in PATH, thumbnail images are generated into `public/thumbs/` automatically.

## Aspect Ratio
Enable **Strict 60×107** in Admin to lock the player frame to that ratio; otherwise the player fills the screen and fits content using `contain` or `cover`.

## Deploy
- For LAN: run `node server.js` and open `http://<server-ip>:3000/index.html` on displays.
- Use kiosk mode browsers on displays for best results.
