// server.js — Signage Pro 60×107
require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const cors = require('cors');
const session = require('express-session');
const bcrypt = require('bcrypt');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const winston = require('winston');
const child_process = require('child_process');

// ---- ENV ----
const PORT = Number(process.env.PORT || 3000);
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '';
const SESSION_SECRET = process.env.SESSION_SECRET || 'change-me';
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '*')
  .split(',')
  .map(s => s.trim());
const MAX_FILE_MB = Number(process.env.MAX_FILE_MB || 500);

// ---- PATHS ----
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONTENT_DIR = path.join(PUBLIC_DIR, 'content');
const THUMBS_DIR = path.join(PUBLIC_DIR, 'thumbs');
const DATA_DIR = path.join(ROOT, 'data');
const PLAYLIST_FILE = path.join(DATA_DIR, 'playlist.json');
const LOGS_DIR = path.join(ROOT, 'logs');

// ---- LOGGING ----
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [
    new winston.transports.File({ filename: path.join(LOGS_DIR, 'error.log'), level: 'error' }),
    new winston.transports.File({ filename: path.join(LOGS_DIR, 'combined.log') }),
  ],
});
if (process.env.NODE_ENV !== 'production') {
  logger.add(new winston.transports.Console({ format: winston.format.simple() }));
}

const app = express();
const server = http.createServer(app);
const io = socketIo(server, { cors: { origin: CORS_ORIGINS, methods: ['GET','POST','DELETE'] } });

// ---- SECURITY ----
app.use(helmet({
  contentSecurityPolicy: false
}));
app.disable('x-powered-by');
app.use(morgan('tiny'));
app.use(cors({ origin: (origin, cb)=> cb(null, true), credentials: true }));
app.use(express.json({ limit: '2mb' }));

// ---- SESSIONS ----
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax' }
}));

// ---- RATE LIMIT ----
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
});
app.use('/api/', limiter);

// ---- FS INIT ----
for (const p of [CONTENT_DIR, THUMBS_DIR, DATA_DIR]) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
if (!fs.existsSync(PLAYLIST_FILE)) {
  fs.writeFileSync(PLAYLIST_FILE, JSON.stringify({
    items: [],
    settings: { transition: 'fade', duration: 10, layout: 'contain', strictAspect: true, bg: '#000000' }
  }, null, 2));
}

// ---- STATIC ----
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));

// ---- AUTH ----
function isAuthenticated(req,res,next){
  if (req.session && req.session.isAdmin) return next();
  return res.status(401).json({ error: 'Unauthorized' });
}
app.post('/api/admin/login', async (req,res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Missing credentials' });
  if (username !== ADMIN_USERNAME) return res.status(401).json({ error: 'Invalid credentials' });
  try {
    const ok = await bcrypt.compare(password, ADMIN_PASSWORD_HASH);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });
    req.session.isAdmin = true;
    res.json({ success: true });
  } catch (e) {
    logger.error('Login error', { error: String(e) });
    res.status(500).json({ error: 'Login failed' });
  }
});
app.post('/api/admin/logout', (req,res) => { req.session.destroy(()=> res.json({ success: true })); });
app.get('/api/admin/status', (req,res) => res.json({ isAdmin: !!(req.session && req.session.isAdmin) }));

// ---- UPLOADS ----
const allowedExt = ['.jpg','.jpeg','.png','.gif','.mp4','.webm'];
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, CONTENT_DIR),
  filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname).toLowerCase())
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowedExt.includes(ext)) return cb(new Error('Unsupported file type'));
    cb(null, true);
  }
});

// ---- API: playlist & content ----
app.get('/api/playlist', (req,res)=> {
  try {
    const pl = JSON.parse(fs.readFileSync(PLAYLIST_FILE,'utf8'));
    res.json(pl);
  } catch (e) {
    logger.error('Read playlist failed', { error: String(e) });
    res.status(500).json({ error: 'Read failed' });
  }
});
app.post('/api/playlist', isAuthenticated, (req,res)=> {
  try {
    const pl = req.body;
    fs.writeFileSync(PLAYLIST_FILE, JSON.stringify(pl,null,2));
    io.emit('playlist_update', pl);
    res.json({ success: true });
  } catch (e) {
    logger.error('Write playlist failed', { error: String(e) });
    res.status(500).json({ error: 'Write failed' });
  }
});

app.get('/api/content', (req,res)=> {
  fs.readdir(CONTENT_DIR, (err, files)=>{
    if (err) return res.status(500).json({ error: 'Scan failed' });
    const list = files.map(name => {
      const ext = path.extname(name).slice(1).toLowerCase();
      const url = `/content/${name}`;
      const thumb = fs.existsSync(path.join(THUMBS_DIR, name + '.jpg')) ? `/thumbs/${name}.jpg` : null;
      return { name, url, type: ext, thumb };
    });
    res.json(list);
  });
});

app.post('/api/upload', isAuthenticated, upload.single('media'), (req,res)=> {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  const file = req.file.filename;
  const url = `/content/${file}`;
  const type = path.extname(file).slice(1).toLowerCase();

  // Update playlist (avoid duplicates)
  const pl = JSON.parse(fs.readFileSync(PLAYLIST_FILE,'utf8'));
  if (!pl.items.some(i => i.url === url)) {
    pl.items.push({ url, type, duration: pl.settings?.duration || 10, active: true });
    fs.writeFileSync(PLAYLIST_FILE, JSON.stringify(pl,null,2));
    io.emit('playlist_update', pl);
  }

  // Spawn thumbnail generation (best-effort)
  try {
    const srcPath = path.join(CONTENT_DIR, file);
    const dstPath = path.join(THUMBS_DIR, file + '.jpg');
    if (/(jpg|jpeg|png|gif)$/i.test(type)) {
      // Use ffmpeg for unify (works for images too) if available; else skip
      child_process.exec(`ffmpeg -y -i "${srcPath}" -vf "scale=320:-1:flags=lanczos" -frames:v 1 "${dstPath}"`, ()=>{});
    } else if (/(mp4|webm)$/i.test(type)) {
      child_process.exec(`ffmpeg -y -ss 00:00:01 -i "${srcPath}" -vf "scale=320:-1:flags=lanczos" -frames:v 1 "${dstPath}"`, ()=>{});
    }
  } catch {}

  res.json({ url, type });
});

app.delete('/api/content/:name', isAuthenticated, (req,res)=> {
  const name = req.params.name;
  const filePath = path.join(CONTENT_DIR, name);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Not found' });
  try {
    fs.unlinkSync(filePath);
    const thumb = path.join(THUMBS_DIR, name + '.jpg');
    if (fs.existsSync(thumb)) fs.unlinkSync(thumb);
    const pl = JSON.parse(fs.readFileSync(PLAYLIST_FILE,'utf8'));
    pl.items = pl.items.filter(i => i.url !== `/content/${name}`);
    fs.writeFileSync(PLAYLIST_FILE, JSON.stringify(pl,null,2));
    io.emit('playlist_update', pl);
    res.json({ success: true });
  } catch (e) {
    logger.error('Delete failed', { error: String(e) });
    res.status(500).json({ error: 'Delete failed' });
  }
});

// ---- SOCKET.IO ----
io.on('connection', (socket)=>{
  logger.info('Socket connected', { id: socket.id });
  socket.on('register_display', (displayId='default') => {
    socket.join(String(displayId));
    logger.info('Display registered', { displayId });
  });
  socket.on('disconnect', ()=> logger.info('Socket disconnected', { id: socket.id }));
});

// ---- START ----
server.listen(PORT, ()=> {
  logger.info(`Signage server running`, { url: `http://localhost:${PORT}` });
  console.log(`Admin: http://localhost:${PORT}/admin/index.html`);
  console.log(`Player: http://localhost:${PORT}/index.html`);
});
