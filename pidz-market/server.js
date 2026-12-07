// Pidz Market — server jual beli akun Mobile Legends & Free Fire
// Butuh Node.js 22.5+ (memakai node:sqlite bawaan). Satu-satunya paket luar: nodemailer (kirim OTP via Gmail).
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

/* ---------------- konfigurasi (.env) ---------------- */
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
loadEnv(path.join(__dirname, '.env'));
const CFG = {
  port: +process.env.PORT || 3000,
  siteName: process.env.SITE_NAME || 'Pidz Market',
  siteUrl: (process.env.SITE_URL || '').replace(/\/$/, ''),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  gmailUser: process.env.GMAIL_USER || '',
  gmailPass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, ''),
  onlyGmail: /^(1|true|ya|yes)$/i.test(process.env.ONLY_GMAIL || 'true'),
  dbPath: process.env.DB_PATH || path.join(__dirname, 'data', 'pidz.db'),
  uploadDir: process.env.UPLOAD_DIR || path.join(__dirname, 'data', 'uploads'),
  cookieSecure: /^(1|true)$/i.test(process.env.COOKIE_SECURE || ''),
};
if (!CFG.adminPassword || CFG.adminPassword.length < 8) {
  console.error('ADMIN_PASSWORD di .env belum diisi (minimal 8 karakter). Server berhenti.');
  process.exit(1);
}
fs.mkdirSync(path.dirname(CFG.dbPath), { recursive: true });
fs.mkdirSync(CFG.uploadDir, { recursive: true });

/* ---------------- database ---------------- */
const db = new DatabaseSync(CFG.dbPath);
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS sellers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, wa TEXT NOT NULL, city TEXT NOT NULL DEFAULT '',
  pass TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS otps (
  email TEXT NOT NULL, purpose TEXT NOT NULL, code TEXT NOT NULL, expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL, PRIMARY KEY (email, purpose)
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, kind TEXT NOT NULL, seller_id INTEGER, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_id INTEGER NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
  game TEXT NOT NULL CHECK (game IN ('ML','FF')),
  title TEXT NOT NULL, price INTEGER NOT NULL, rank TEXT NOT NULL DEFAULT '', level INTEGER,
  heroes INTEGER, skins INTEGER, login TEXT NOT NULL DEFAULT '', descr TEXT NOT NULL DEFAULT '',
  images TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'aktif',
  wa_clicks INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status, game, created);
`);
const q = (sql) => db.prepare(sql);

/* ---------------- util ---------------- */
const now = () => Date.now();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function hashPass(p) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(p, salt, 64).toString('hex');
}
function checkPass(p, stored) {
  const [salt, h] = String(stored).split(':');
  if (!salt || !h) return false;
  const a = crypto.scryptSync(p, salt, 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function safeEq(a, b) {
  const x = Buffer.from(sha(String(a))), y = Buffer.from(sha(String(b)));
  return crypto.timingSafeEqual(x, y);
}
const normWa = (w) => String(w || '').replace(/\D/g, '').replace(/^0/, '62').replace(/^8/, '628');
const normEmail = (e) => String(e || '').trim().toLowerCase();
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const int = (v, min, max) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null; };

class HttpErr extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (msg) => { throw new HttpErr(400, msg); };

/* rate limit sederhana di memori */
const buckets = new Map();
function limit(key, max, windowMs) {
  const t = now(); const b = buckets.get(key) || [];
  const fresh = b.filter((x) => t - x < windowMs);
  if (fresh.length >= max) throw new HttpErr(429, 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.');
  fresh.push(t); buckets.set(key, fresh);
}
setInterval(() => {
  const t = now();
  for (const [k, v] of buckets) if (!v.some((x) => t - x < 3600e3)) buckets.delete(k);
  q('DELETE FROM sessions WHERE expires < ?').run(t);
  q('DELETE FROM otps WHERE expires < ?').run(t - 3600e3);
}, 600e3).unref();

/* ---------------- email OTP (Gmail SMTP) ---------------- */
let mailer = null;
if (CFG.gmailUser && CFG.gmailPass) {
  try {
    mailer = require('nodemailer').createTransport({ service: 'gmail', auth: { user: CFG.gmailUser, pass: CFG.gmailPass } });
  } catch (e) { console.warn('Paket nodemailer belum terpasang. Jalankan: npm install'); }
}
if (!mailer) console.warn('[MODE UJI] Gmail belum diatur: kode OTP hanya ditampilkan di log server, tidak dikirim ke email.');

async function sendOtp(email, purpose) {
  const row = q('SELECT sent FROM otps WHERE email=? AND purpose=?').get(email, purpose);
  if (row && now() - row.sent < 60e3) throw new HttpErr(429, 'Tunggu 1 menit sebelum minta kode baru.');
  limit('otp:' + email, 5, 3600e3);
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  q(`INSERT INTO otps (email,purpose,code,expires,attempts,sent) VALUES (?,?,?,?,0,?)
     ON CONFLICT(email,purpose) DO UPDATE SET code=excluded.code, expires=excluded.expires, attempts=0, sent=excluded.sent`)
    .run(email, purpose, sha(email + ':' + code), now() + 10 * 60e3, now());
  const what = purpose === 'reset' ? 'mengatur ulang password' : 'verifikasi akun penjual';
  if (!mailer) { console.log(`[OTP] ${email} (${purpose}): ${code}`); return; }
  await mailer.sendMail({
    from: `"${CFG.siteName}" <${CFG.gmailUser}>`, to: email,
    subject: `${code} adalah kode ${CFG.siteName} kamu`,
    text: `Kode untuk ${what} di ${CFG.siteName}: ${code}\n\nBerlaku 10 menit. Jangan berikan kode ini ke siapa pun, termasuk admin.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;border:1px solid #e6e6e3;border-radius:14px">
      <h2 style="margin:0 0 8px">${CFG.siteName}</h2><p>Kode untuk ${what}:</p>
      <p style="font-size:32px;font-weight:800;letter-spacing:8px;margin:12px 0;color:#2554e8">${code}</p>
      <p style="color:#71717a;font-size:14px">Berlaku 10 menit. Jangan berikan kode ini ke siapa pun, termasuk admin.</p></div>`,
  });
}
function useOtp(email, purpose, code) {
  const row = q('SELECT * FROM otps WHERE email=? AND purpose=?').get(email, purpose);
  if (!row || row.expires < now()) bad('Kode sudah kedaluwarsa. Minta kode baru.');
  if (row.attempts >= 5) bad('Terlalu banyak salah. Minta kode baru.');
  if (!safeEq(row.code, sha(email + ':' + String(code).trim()))) {
    q('UPDATE otps SET attempts=attempts+1 WHERE email=? AND purpose=?').run(email, purpose);
    bad('Kode OTP salah.');
  }
  q('DELETE FROM otps WHERE email=? AND purpose=?').run(email, purpose);
}

/* ---------------- sesi ---------------- */
function parseCookies(req) {
  const out = {};
  for (const p of (req.headers.cookie || '').split(';')) {
    const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}
function isHttps(req) { return CFG.cookieSecure || req.headers['x-forwarded-proto'] === 'https'; }
function setCookie(res, req, name, val, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(val)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (isHttps(req)) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...[].concat(prev), parts.join('; ')]);
}
function newSession(res, req, kind, sellerId) {
  const token = crypto.randomBytes(32).toString('hex');
  const days = kind === 'admin' ? 1 : 30;
  q('INSERT INTO sessions (token,kind,seller_id,expires) VALUES (?,?,?,?)').run(sha(token), kind, sellerId ?? null, now() + days * 864e5);
  setCookie(res, req, kind === 'admin' ? 'pidz_a' : 'pidz_s', token, days * 86400);
}
function getSession(req, kind) {
  const tok = parseCookies(req)[kind === 'admin' ? 'pidz_a' : 'pidz_s'];
  if (!tok) return null;
  const s = q('SELECT * FROM sessions WHERE token=? AND kind=? AND expires>?').get(sha(tok), kind, now());
  return s || null;
}
function endSession(req, res, kind) {
  const name = kind === 'admin' ? 'pidz_a' : 'pidz_s';
  const tok = parseCookies(req)[name];
  if (tok) q('DELETE FROM sessions WHERE token=?').run(sha(tok));
  setCookie(res, req, name, '', 0);
}
function needSeller(req) {
  const s = getSession(req, 'seller'); if (!s) throw new HttpErr(401, 'Silakan masuk dulu.');
  const me = q('SELECT * FROM sellers WHERE id=?').get(s.seller_id);
  if (!me) throw new HttpErr(401, 'Silakan masuk dulu.');
  if (me.banned) throw new HttpErr(403, 'Akun penjual kamu diblokir admin.');
  return me;
}
function needAdmin(req) { if (!getSession(req, 'admin')) throw new HttpErr(401, 'Sesi admin habis. Masuk lagi.'); }

/* ---------------- gambar (screenshot akun) ---------------- */
const IMG_TYPES = { jpg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47], webp: [0x52, 0x49, 0x46, 0x46] };
function saveImage(dataUrl) {
  const m = String(dataUrl).match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) bad('Format gambar harus JPG, PNG, atau WEBP.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 1.5 * 1024 * 1024) bad('Ukuran gambar maksimal 1,5 MB.');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  if (!IMG_TYPES[ext].every((b, i) => buf[i] === b)) bad('File gambar tidak valid.');
  const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(CFG.uploadDir, name), buf);
  return name;
}
function removeImages(list) {
  for (const n of list) if (/^[a-f0-9]{24}\.(jpg|png|webp)$/.test(n)) fs.rm(path.join(CFG.uploadDir, n), () => {});
}

/* ---------------- data akun yang dijual ---------------- */
const RANKS = {
  ML: ['Warrior', 'Elite', 'Master', 'Grandmaster', 'Epic', 'Legend', 'Mythic', 'Mythical Honor', 'Mythical Glory', 'Mythical Immortal'],
  FF: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Heroic', 'Master', 'Grandmaster'],
};
const LOGINS = { ML: ['Moonton', 'Google Play', 'Facebook', 'VK', 'TikTok', 'Apple'], FF: ['Facebook', 'Google', 'VK', 'X (Twitter)', 'Apple', 'Huawei'] };
function cleanListing(b) {
  const game = b.game === 'FF' ? 'FF' : b.game === 'ML' ? 'ML' : bad('Pilih game: ML atau FF.');
  const title = str(b.title, 80); if (title.length < 5) bad('Judul minimal 5 karakter.');
  const price = int(b.price, 0, 1e9); if (!price || price < 1000) bad('Harga minimal Rp1.000.');
  const rank = RANKS[game].includes(b.rank) ? b.rank : '';
  const login = LOGINS[game].includes(b.login) ? b.login : '';
  return {
    game, title, price, rank, login,
    level: b.level === '' || b.level == null ? null : int(b.level, 0, 999),
    heroes: game === 'ML' && b.heroes !== '' && b.heroes != null ? int(b.heroes, 0, 999) : null,
    skins: b.skins === '' || b.skins == null ? null : int(b.skins, 0, 9999),
    descr: str(b.descr, 1500),
  };
}
function publicListing(r, withWa) {
  const out = {
    id: r.id, game: r.game, title: r.title, price: r.price, rank: r.rank, level: r.level, heroes: r.heroes,
    skins: r.skins, login: r.login, descr: r.descr, images: JSON.parse(r.images || '[]').map((n) => '/uploads/' + n),
    status: r.status, created: r.created, seller: { id: r.seller_id, name: r.seller_name, city: r.seller_city, since: r.seller_created },
  };
  if (withWa) out.seller.wa = normWa(r.seller_wa);
  return out;
}
const LISTING_SELECT = `SELECT l.*, s.name seller_name, s.city seller_city, s.wa seller_wa, s.created seller_created, s.banned seller_banned
  FROM listings l JOIN sellers s ON s.id=l.seller_id`;

/* ---------------- routing API ---------------- */
const routes = [];
const on = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

// publik
on('GET', '/api/config', () => ({ siteName: CFG.siteName, ranks: RANKS, logins: LOGINS, onlyGmail: CFG.onlyGmail }));
on('GET', '/api/listings', (req, { url }) => {
  const game = url.searchParams.get('game'); const term = str(url.searchParams.get('q'), 60).toLowerCase();
  const sort = { low: 'l.price ASC', high: 'l.price DESC' }[url.searchParams.get('sort')] || 'l.created DESC';
  const args = []; let where = "l.status='aktif' AND s.banned=0 AND s.verified=1";
  if (game === 'ML' || game === 'FF') { where += ' AND l.game=?'; args.push(game); }
  if (term) { where += " AND (lower(l.title) LIKE ? ESCAPE '\\' OR lower(l.rank) LIKE ? ESCAPE '\\' OR lower(s.name) LIKE ? ESCAPE '\\')"; const t = '%' + term.replace(/[\\%_]/g, '\\$&') + '%'; args.push(t, t, t); }
  return { items: q(`${LISTING_SELECT} WHERE ${where} ORDER BY ${sort} LIMIT 200`).all(...args).map((r) => publicListing(r, false)) };
});
on('GET', '/api/listings/:id', (req, { p }) => {
  const r = q(`${LISTING_SELECT} WHERE l.id=?`).get(int(p.id, 0, 1e12));
  if (!r || r.seller_banned || r.status === 'disembunyikan') throw new HttpErr(404, 'Akun ini tidak ditemukan atau sudah dihapus.');
  return publicListing(r, r.status === 'aktif');
});
on('POST', '/api/listings/:id/wa', (req, { p, ip }) => {
  limit('wa:' + ip + ':' + p.id, 3, 3600e3);
  q("UPDATE listings SET wa_clicks=wa_clicks+1 WHERE id=? AND status='aktif'").run(int(p.id, 0, 1e12));
  return { ok: true };
});

// penjual: daftar, OTP, masuk
on('POST', '/api/auth/register', async (req, { body, ip }) => {
  limit('reg:' + ip, 10, 3600e3);
  const email = normEmail(body.email), name = str(body.name, 40), city = str(body.city, 30), wa = normWa(body.wa);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad('Email tidak valid.');
  if (CFG.onlyGmail && !/@gmail\.com$/.test(email)) bad('Gunakan alamat Gmail (@gmail.com).');
  if (name.length < 3) bad('Nama toko minimal 3 karakter.');
  if (!/^62\d{8,13}$/.test(wa)) bad('Nomor WhatsApp tidak valid. Contoh: 081234567890.');
  if (String(body.password || '').length < 8) bad('Password minimal 8 karakter.');
  const ex = q('SELECT * FROM sellers WHERE email=?').get(email);
  if (ex && ex.verified) bad('Email ini sudah terdaftar. Silakan masuk.');
  if (ex) q('UPDATE sellers SET name=?, city=?, wa=?, pass=? WHERE id=?').run(name, city, wa, hashPass(body.password), ex.id);
  else q('INSERT INTO sellers (name,email,wa,city,pass,created) VALUES (?,?,?,?,?,?)').run(name, email, wa, city, hashPass(body.password), now());
  await sendOtp(email, 'verify');
  return { ok: true, email };
});
on('POST', '/api/auth/resend', async (req, { body }) => {
  const email = normEmail(body.email); const purpose = body.purpose === 'reset' ? 'reset' : 'verify';
  const s = q('SELECT * FROM sellers WHERE email=?').get(email);
  if (s && (purpose === 'reset' ? s.verified : !s.verified)) await sendOtp(email, purpose);
  return { ok: true };
});
on('POST', '/api/auth/verify', (req, { body, res, ip }) => {
  limit('verify:' + ip, 20, 3600e3);
  const email = normEmail(body.email);
  const s = q('SELECT * FROM sellers WHERE email=?').get(email);
  if (!s) bad('Email belum terdaftar.');
  useOtp(email, 'verify', body.code);
  q('UPDATE sellers SET verified=1 WHERE id=?').run(s.id);
  newSession(res, req, 'seller', s.id);
  return { ok: true };
});
on('POST', '/api/auth/login', async (req, { body, res, ip }) => {
  limit('login:' + ip, 15, 15 * 60e3);
  const email = normEmail(body.email);
  const s = q('SELECT * FROM sellers WHERE email=?').get(email);
  if (!s || !checkPass(String(body.password || ''), s.pass)) bad('Email atau password salah.');
  if (s.banned) throw new HttpErr(403, 'Akun penjual ini diblokir admin.');
  if (!s.verified) { try { await sendOtp(email, 'verify'); } catch (e) { if (e.code !== 429) throw e; } return { needVerify: true, email }; }
  newSession(res, req, 'seller', s.id);
  return { ok: true };
});
on('POST', '/api/auth/forgot', async (req, { body, ip }) => {
  limit('forgot:' + ip, 10, 3600e3);
  const email = normEmail(body.email);
  const s = q('SELECT * FROM sellers WHERE email=? AND verified=1').get(email);
  if (s) await sendOtp(email, 'reset');
  return { ok: true }; // jawaban sama walau email tidak ada
});
on('POST', '/api/auth/reset', (req, { body, res, ip }) => {
  limit('reset:' + ip, 20, 3600e3);
  const email = normEmail(body.email);
  const s = q('SELECT * FROM sellers WHERE email=? AND verified=1').get(email);
  if (!s) bad('Kode OTP salah.');
  if (String(body.password || '').length < 8) bad('Password minimal 8 karakter.');
  useOtp(email, 'reset', body.code);
  q('UPDATE sellers SET pass=? WHERE id=?').run(hashPass(body.password), s.id);
  q("DELETE FROM sessions WHERE kind='seller' AND seller_id=?").run(s.id);
  newSession(res, req, 'seller', s.id);
  return { ok: true };
});
on('POST', '/api/auth/logout', (req, { res }) => { endSession(req, res, 'seller'); return { ok: true }; });
on('GET', '/api/me', (req) => {
  const s = getSession(req, 'seller'); if (!s) return { seller: null };
  const me = q('SELECT id,name,email,wa,city,banned,created FROM sellers WHERE id=?').get(s.seller_id);
  return { seller: me || null };
});
on('PUT', '/api/me', (req, { body }) => {
  const me = needSeller(req);
  const name = str(body.name, 40), city = str(body.city, 30), wa = normWa(body.wa);
  if (name.length < 3) bad('Nama toko minimal 3 karakter.');
  if (!/^62\d{8,13}$/.test(wa)) bad('Nomor WhatsApp tidak valid.');
  q('UPDATE sellers SET name=?, city=?, wa=? WHERE id=?').run(name, city, wa, me.id);
  return { ok: true };
});

// penjual: kelola akun yang dijual
on('GET', '/api/my/listings', (req) => {
  const me = needSeller(req);
  return { items: q(`${LISTING_SELECT} WHERE l.seller_id=? ORDER BY l.created DESC`).all(me.id).map((r) => ({ ...publicListing(r, false), waClicks: r.wa_clicks })) };
});
function handleImages(body, oldList) {
  const keep = (Array.isArray(body.keepImages) ? body.keepImages : []).map((u) => String(u).replace('/uploads/', '')).filter((n) => oldList.includes(n));
  const fresh = Array.isArray(body.newImages) ? body.newImages : [];
  if (keep.length + fresh.length > 5) bad('Maksimal 5 gambar.');
  const saved = fresh.map(saveImage);
  removeImages(oldList.filter((n) => !keep.includes(n)));
  return [...keep, ...saved];
}
on('POST', '/api/my/listings', (req, { body }) => {
  const me = needSeller(req); limit('post:' + me.id, 30, 3600e3);
  const v = cleanListing(body); const imgs = handleImages(body, []);
  const r = q(`INSERT INTO listings (seller_id,game,title,price,rank,level,heroes,skins,login,descr,images,created,updated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(me.id, v.game, v.title, v.price, v.rank, v.level, v.heroes, v.skins, v.login, v.descr, JSON.stringify(imgs), now(), now());
  return { ok: true, id: Number(r.lastInsertRowid) };
});
function ownListing(me, id) {
  const r = q('SELECT * FROM listings WHERE id=? AND seller_id=?').get(int(id, 0, 1e12), me.id);
  if (!r) throw new HttpErr(404, 'Akun tidak ditemukan.');
  return r;
}
on('PUT', '/api/my/listings/:id', (req, { body, p }) => {
  const me = needSeller(req); const r = ownListing(me, p.id);
  if (r.status === 'disembunyikan') throw new HttpErr(403, 'Akun ini disembunyikan admin dan tidak bisa diubah.');
  const v = cleanListing(body); const imgs = handleImages(body, JSON.parse(r.images));
  q('UPDATE listings SET game=?,title=?,price=?,rank=?,level=?,heroes=?,skins=?,login=?,descr=?,images=?,updated=? WHERE id=?')
    .run(v.game, v.title, v.price, v.rank, v.level, v.heroes, v.skins, v.login, v.descr, JSON.stringify(imgs), now(), r.id);
  return { ok: true };
});
on('POST', '/api/my/listings/:id/status', (req, { body, p }) => {
  const me = needSeller(req); const r = ownListing(me, p.id);
  if (r.status === 'disembunyikan') throw new HttpErr(403, 'Akun ini disembunyikan admin.');
  const st = body.status === 'terjual' ? 'terjual' : 'aktif';
  q('UPDATE listings SET status=?, updated=? WHERE id=?').run(st, now(), r.id);
  return { ok: true };
});
on('DELETE', '/api/my/listings/:id', (req, { p }) => {
  const me = needSeller(req); const r = ownListing(me, p.id);
  removeImages(JSON.parse(r.images)); q('DELETE FROM listings WHERE id=?').run(r.id);
  return { ok: true };
});

// admin
on('POST', '/api/admin/login', (req, { body, res, ip }) => {
  limit('admin:' + ip, 5, 15 * 60e3);
  if (!safeEq(String(body.password || ''), CFG.adminPassword)) bad('Password admin salah.');
  newSession(res, req, 'admin');
  return { ok: true };
});
on('POST', '/api/admin/logout', (req, { res }) => { endSession(req, res, 'admin'); return { ok: true }; });
on('GET', '/api/admin/me', (req) => ({ admin: !!getSession(req, 'admin') }));
on('GET', '/api/admin/overview', (req) => {
  needAdmin(req);
  const one = (sql) => Object.values(q(sql).get())[0];
  return {
    stats: {
      sellers: one('SELECT count(*) FROM sellers WHERE verified=1'),
      pending: one('SELECT count(*) FROM sellers WHERE verified=0'),
      banned: one('SELECT count(*) FROM sellers WHERE banned=1'),
      active: one("SELECT count(*) FROM listings WHERE status='aktif'"),
      sold: one("SELECT count(*) FROM listings WHERE status='terjual'"),
      clicks: one('SELECT coalesce(sum(wa_clicks),0) FROM listings'),
    },
    sellers: q(`SELECT s.id,s.name,s.email,s.wa,s.city,s.verified,s.banned,s.created,
      (SELECT count(*) FROM listings l WHERE l.seller_id=s.id) listings FROM sellers s ORDER BY s.created DESC LIMIT 1000`).all(),
    listings: q(`${LISTING_SELECT} ORDER BY l.created DESC LIMIT 1000`).all().map((r) => ({ ...publicListing(r, true), waClicks: r.wa_clicks, sellerEmail: undefined })),
  };
});
on('POST', '/api/admin/sellers/:id/ban', (req, { body, p }) => {
  needAdmin(req); const id = int(p.id, 0, 1e12);
  q('UPDATE sellers SET banned=? WHERE id=?').run(body.banned ? 1 : 0, id);
  if (body.banned) q("DELETE FROM sessions WHERE kind='seller' AND seller_id=?").run(id);
  return { ok: true };
});
on('DELETE', '/api/admin/sellers/:id', (req, { p }) => {
  needAdmin(req); const id = int(p.id, 0, 1e12);
  for (const r of q('SELECT images FROM listings WHERE seller_id=?').all(id)) removeImages(JSON.parse(r.images));
  q("DELETE FROM sessions WHERE kind='seller' AND seller_id=?").run(id);
  q('DELETE FROM listings WHERE seller_id=?').run(id);
  q('DELETE FROM sellers WHERE id=?').run(id);
  return { ok: true };
});
on('POST', '/api/admin/listings/:id/status', (req, { body, p }) => {
  needAdmin(req);
  const st = ['aktif', 'terjual', 'disembunyikan'].includes(body.status) ? body.status : bad('Status tidak dikenal.');
  q('UPDATE listings SET status=?, updated=? WHERE id=?').run(st, now(), int(p.id, 0, 1e12));
  return { ok: true };
});
on('DELETE', '/api/admin/listings/:id', (req, { p }) => {
  needAdmin(req); const r = q('SELECT * FROM listings WHERE id=?').get(int(p.id, 0, 1e12));
  if (r) { removeImages(JSON.parse(r.images)); q('DELETE FROM listings WHERE id=?').run(r.id); }
  return { ok: true };
});

/* ---------------- file statis ---------------- */
const PUB = path.join(__dirname, 'public');
const PAGES = { '/': 'index.html', '/jual': 'jual.html', '/admin': 'admin.html' };
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };
function sendFile(res, file, cache) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Halaman tidak ditemukan'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': cache || 'no-cache' });
    res.end(data);
  });
}

/* ---------------- server ---------------- */
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 10 * 1024 * 1024) { reject(new HttpErr(413, 'Data terlalu besar.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SEC_HEADERS)) res.setHeader(k, v);
  const url = new URL(req.url, 'http://x');
  const pathname = decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
  try {
    if (pathname.startsWith('/api/')) {
      const route = routes.find((r) => r.method === req.method && r.re.test(pathname));
      if (!route) throw new HttpErr(404, 'Tidak ditemukan.');
      let body = {};
      if (req.method !== 'GET') {
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpErr(415, 'Gunakan JSON.');
        const raw = await readBody(req);
        try { body = raw ? JSON.parse(raw) : {}; } catch { bad('Data tidak valid.'); }
        if (typeof body !== 'object' || body === null) bad('Data tidak valid.');
      }
      const out = await route.fn(req, { body, res, url, ip, p: pathname.match(route.re).groups || {} });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(out));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (PAGES[pathname]) return sendFile(res, path.join(PUB, PAGES[pathname]));
    if (/^\/akun\/\d+$/.test(pathname)) return sendFile(res, path.join(PUB, 'akun.html'));
    if (/^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp)$/.test(pathname)) return sendFile(res, path.join(CFG.uploadDir, path.basename(pathname)), 'public, max-age=31536000, immutable');
    if (/^\/assets\/[\w.-]+$/.test(pathname)) return sendFile(res, path.join(PUB, 'assets', path.basename(pathname)));
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Halaman tidak ditemukan');
  } catch (e) {
    const code = e instanceof HttpErr ? e.code : 500;
    if (code === 500) console.error(e);
    if (!res.headersSent) res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: code === 500 ? (e.responseCode ? 'Gagal mengirim email OTP. Cek pengaturan Gmail.' : 'Terjadi kesalahan di server.') : e.message }));
  }
});
server.listen(CFG.port, () => console.log(`${CFG.siteName} jalan di http://localhost:${CFG.port}  (admin: /admin)`));
