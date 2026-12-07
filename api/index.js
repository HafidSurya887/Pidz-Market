// Pidz Market — API untuk Vercel (serverless).
// Database: Neon Postgres (DATABASE_URL). Gambar: Vercel Blob (BLOB_READ_WRITE_TOKEN). OTP: Gmail (nodemailer).
'use strict';
const crypto = require('node:crypto');

const CFG = {
  siteName: process.env.SITE_NAME || 'Pidz Market',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  gmailUser: process.env.GMAIL_USER || '',
  gmailPass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, ''),
  onlyGmail: /^(1|true|ya|yes)$/i.test(process.env.ONLY_GMAIL || 'true'),
};

class HttpErr extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (msg) => { throw new HttpErr(400, msg); };

/* ---------------- database (Neon) ---------------- */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS sellers (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, wa TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT '', pass TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0,
    banned INTEGER NOT NULL DEFAULT 0, created DOUBLE PRECISION NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS otps (
    email TEXT NOT NULL, purpose TEXT NOT NULL, code TEXT NOT NULL, expires DOUBLE PRECISION NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, sent DOUBLE PRECISION NOT NULL, PRIMARY KEY (email, purpose))`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, kind TEXT NOT NULL, seller_id INTEGER, expires DOUBLE PRECISION NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS listings (
    id SERIAL PRIMARY KEY, seller_id INTEGER NOT NULL REFERENCES sellers(id) ON DELETE CASCADE,
    game TEXT NOT NULL, title TEXT NOT NULL, price INTEGER NOT NULL, rank TEXT NOT NULL DEFAULT '',
    level INTEGER, heroes INTEGER, skins INTEGER, login TEXT NOT NULL DEFAULT '', descr TEXT NOT NULL DEFAULT '',
    images TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'aktif', wa_clicks INTEGER NOT NULL DEFAULT 0,
    created DOUBLE PRECISION NOT NULL, updated DOUBLE PRECISION NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_listings_status ON listings (status, game, created)`,
  `CREATE TABLE IF NOT EXISTS hits (k TEXT NOT NULL, t DOUBLE PRECISION NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_hits ON hits (k, t)`,
];
let _sql = null, _ready = null;
function sqlClient() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new HttpErr(500, 'Database belum terhubung. Di Vercel buka Storage → hubungkan Neon, lalu Redeploy.');
  if (!_sql) _sql = require('@neondatabase/serverless').neon(url);
  return _sql;
}
function ready() {
  if (!_ready) _ready = (async () => { for (const s of SCHEMA) await sqlClient().query(s); })().catch((e) => { _ready = null; throw e; });
  return _ready;
}
const all = async (text, params = []) => { await ready(); return sqlClient().query(text, params); };
const get = async (text, params) => (await all(text, params))[0];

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
const safeEq = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));
const normWa = (w) => String(w || '').replace(/\D/g, '').replace(/^0/, '62').replace(/^8/, '628');
const normEmail = (e) => String(e || '').trim().toLowerCase();
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const int = (v, min, max) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null; };
const idOf = (v) => int(v, 0, 2e9) ?? 0;

/* batas percobaan, disimpan di database supaya berlaku di semua instance */
async function limit(key, max, windowMs) {
  const t = now();
  const r = await get('SELECT count(*)::int AS n FROM hits WHERE k=$1 AND t>$2', [key, t - windowMs]);
  if (Number(r.n) >= max) throw new HttpErr(429, 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.');
  await all('INSERT INTO hits (k,t) VALUES ($1,$2)', [key, t]);
  if (Math.random() < 0.02) {
    await all('DELETE FROM hits WHERE t<$1', [t - 864e5]);
    await all('DELETE FROM sessions WHERE expires<$1', [t]);
    await all('DELETE FROM otps WHERE expires<$1', [t - 3600e3]);
  }
}

/* ---------------- OTP via Gmail ---------------- */
let _mailer = null;
function mailer() {
  if (!CFG.gmailUser || !CFG.gmailPass) throw new HttpErr(500, 'Email OTP belum diatur. Isi GMAIL_USER dan GMAIL_APP_PASSWORD di Environment Variables Vercel, lalu Redeploy.');
  if (!_mailer) _mailer = require('nodemailer').createTransport({ service: 'gmail', auth: { user: CFG.gmailUser, pass: CFG.gmailPass } });
  return _mailer;
}
async function sendOtp(email, purpose) {
  const transport = mailer();
  const row = await get('SELECT sent FROM otps WHERE email=$1 AND purpose=$2', [email, purpose]);
  if (row && now() - row.sent < 60e3) throw new HttpErr(429, 'Tunggu 1 menit sebelum minta kode baru.');
  await limit('otp:' + email, 5, 3600e3);
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  await all(`INSERT INTO otps (email,purpose,code,expires,attempts,sent) VALUES ($1,$2,$3,$4,0,$5)
    ON CONFLICT (email,purpose) DO UPDATE SET code=excluded.code, expires=excluded.expires, attempts=0, sent=excluded.sent`,
  [email, purpose, sha(email + ':' + code), now() + 10 * 60e3, now()]);
  const what = purpose === 'reset' ? 'mengatur ulang password' : 'verifikasi akun penjual';
  try {
    await transport.sendMail({
      from: `"${CFG.siteName}" <${CFG.gmailUser}>`, to: email,
      subject: `${code} adalah kode ${CFG.siteName} kamu`,
      text: `Kode untuk ${what} di ${CFG.siteName}: ${code}\n\nBerlaku 10 menit. Jangan berikan kode ini ke siapa pun, termasuk admin.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;border:1px solid #e6e6e3;border-radius:14px">
        <h2 style="margin:0 0 8px">${CFG.siteName}</h2><p>Kode untuk ${what}:</p>
        <p style="font-size:32px;font-weight:800;letter-spacing:8px;margin:12px 0;color:#2554e8">${code}</p>
        <p style="color:#71717a;font-size:14px">Berlaku 10 menit. Jangan berikan kode ini ke siapa pun, termasuk admin.</p></div>`,
    });
  } catch (e) {
    console.error('Gagal kirim email:', e.message);
    await all('DELETE FROM otps WHERE email=$1 AND purpose=$2', [email, purpose]);
    throw new HttpErr(500, 'Gagal mengirim email OTP. Cek GMAIL_USER dan GMAIL_APP_PASSWORD.');
  }
}
async function useOtp(email, purpose, code) {
  const row = await get('SELECT * FROM otps WHERE email=$1 AND purpose=$2', [email, purpose]);
  if (!row || row.expires < now()) bad('Kode sudah kedaluwarsa. Minta kode baru.');
  if (row.attempts >= 5) bad('Terlalu banyak salah. Minta kode baru.');
  if (!safeEq(row.code, sha(email + ':' + String(code).trim()))) {
    await all('UPDATE otps SET attempts=attempts+1 WHERE email=$1 AND purpose=$2', [email, purpose]);
    bad('Kode OTP salah.');
  }
  await all('DELETE FROM otps WHERE email=$1 AND purpose=$2', [email, purpose]);
}

/* ---------------- sesi ---------------- */
function parseCookies(req) {
  const out = {};
  for (const p of (req.headers.cookie || '').split(';')) {
    const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}
const cookieName = (kind) => (kind === 'admin' ? 'pidz_a' : 'pidz_s');
function setCookie(req, res, name, val, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(val)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (req.headers['x-forwarded-proto'] !== 'http') parts.push('Secure');
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...[].concat(prev), parts.join('; ')]);
}
async function newSession(req, res, kind, sellerId) {
  const token = crypto.randomBytes(32).toString('hex');
  const days = kind === 'admin' ? 1 : 30;
  await all('INSERT INTO sessions (token,kind,seller_id,expires) VALUES ($1,$2,$3,$4)', [sha(token), kind, sellerId ?? null, now() + days * 864e5]);
  setCookie(req, res, cookieName(kind), token, days * 86400);
}
async function getSession(req, kind) {
  const tok = parseCookies(req)[cookieName(kind)];
  if (!tok) return null;
  return (await get('SELECT * FROM sessions WHERE token=$1 AND kind=$2 AND expires>$3', [sha(tok), kind, now()])) || null;
}
async function endSession(req, res, kind) {
  const tok = parseCookies(req)[cookieName(kind)];
  if (tok) await all('DELETE FROM sessions WHERE token=$1', [sha(tok)]);
  setCookie(req, res, cookieName(kind), '', 0);
}
async function needSeller(req) {
  const s = await getSession(req, 'seller'); if (!s) throw new HttpErr(401, 'Silakan masuk dulu.');
  const me = await get('SELECT * FROM sellers WHERE id=$1', [s.seller_id]);
  if (!me) throw new HttpErr(401, 'Silakan masuk dulu.');
  if (me.banned) throw new HttpErr(403, 'Akun penjual kamu diblokir admin.');
  return me;
}
async function needAdmin(req) { if (!(await getSession(req, 'admin'))) throw new HttpErr(401, 'Sesi admin habis. Masuk lagi.'); }

/* ---------------- gambar (Vercel Blob) ---------------- */
const MAGIC = { jpg: [0xff, 0xd8, 0xff], png: [0x89, 0x50, 0x4e, 0x47], webp: [0x52, 0x49, 0x46, 0x46] };
function blob() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new HttpErr(500, 'Penyimpanan gambar belum terhubung. Di Vercel buka Storage → buat Blob store, lalu Redeploy.');
  return require('@vercel/blob');
}
async function saveImage(dataUrl) {
  const m = String(dataUrl).match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) bad('Format gambar harus JPG, PNG, atau WEBP.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 1.5 * 1024 * 1024) bad('Ukuran gambar maksimal 1,5 MB.');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  if (!MAGIC[ext].every((b, i) => buf[i] === b)) bad('File gambar tidak valid.');
  const r = await blob().put(`akun/${crypto.randomBytes(12).toString('hex')}.${ext}`, buf, { access: 'public', contentType: 'image/' + m[1], addRandomSuffix: false });
  return r.url;
}
const isBlobUrl = (u) => { try { return new URL(u).hostname.endsWith('.blob.vercel-storage.com'); } catch { return false; } };
async function removeImages(list) {
  const urls = list.filter(isBlobUrl);
  if (!urls.length || !process.env.BLOB_READ_WRITE_TOKEN) return;
  try { await blob().del(urls); } catch (e) { console.error('Gagal hapus gambar:', e.message); }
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
  const price = int(b.price, 0, 2e9); if (!price || price < 1000) bad('Harga minimal Rp1.000.');
  const opt = (v, max) => (v === '' || v == null ? null : int(v, 0, max));
  return {
    game, title, price,
    rank: RANKS[game].includes(b.rank) ? b.rank : '',
    login: LOGINS[game].includes(b.login) ? b.login : '',
    level: opt(b.level, 999), heroes: game === 'ML' ? opt(b.heroes, 999) : null, skins: opt(b.skins, 9999),
    descr: str(b.descr, 1500),
  };
}
const imgs = (r) => { try { return JSON.parse(r.images || '[]'); } catch { return []; } };
function publicListing(r, withWa) {
  const out = {
    id: r.id, game: r.game, title: r.title, price: r.price, rank: r.rank, level: r.level, heroes: r.heroes,
    skins: r.skins, login: r.login, descr: r.descr, images: imgs(r), status: r.status, created: r.created,
    seller: { id: r.seller_id, name: r.seller_name, city: r.seller_city, since: r.seller_created },
  };
  if (withWa) out.seller.wa = normWa(r.seller_wa);
  return out;
}
const LISTING_SELECT = `SELECT l.*, s.name AS seller_name, s.city AS seller_city, s.wa AS seller_wa, s.created AS seller_created, s.banned AS seller_banned
  FROM listings l JOIN sellers s ON s.id=l.seller_id`;

/* ---------------- rute ---------------- */
const routes = [];
const on = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

on('GET', '/api/config', async () => ({ siteName: CFG.siteName, ranks: RANKS, logins: LOGINS, onlyGmail: CFG.onlyGmail }));
on('GET', '/api/health', async () => {
  const check = { database: false, gmail: !!(CFG.gmailUser && CFG.gmailPass), blob: !!process.env.BLOB_READ_WRITE_TOKEN, adminPassword: CFG.adminPassword.length >= 8 };
  try { await get('SELECT 1 AS x'); check.database = true; } catch (e) { check.databaseError = e.message; }
  return check;
});
on('GET', '/api/listings', async (req, { url }) => {
  const game = url.searchParams.get('game'); const term = str(url.searchParams.get('q'), 60).toLowerCase();
  const sort = { low: 'l.price ASC', high: 'l.price DESC' }[url.searchParams.get('sort')] || 'l.created DESC';
  const args = []; let where = "l.status='aktif' AND s.banned=0 AND s.verified=1";
  if (game === 'ML' || game === 'FF') { args.push(game); where += ` AND l.game=$${args.length}`; }
  if (term) {
    args.push('%' + term.replace(/[\\%_]/g, '\\$&') + '%'); const n = '$' + args.length;
    where += ` AND (lower(l.title) LIKE ${n} OR lower(l.rank) LIKE ${n} OR lower(s.name) LIKE ${n})`;
  }
  return { items: (await all(`${LISTING_SELECT} WHERE ${where} ORDER BY ${sort} LIMIT 200`, args)).map((r) => publicListing(r, false)) };
});
on('GET', '/api/listings/:id', async (req, { p }) => {
  const r = await get(`${LISTING_SELECT} WHERE l.id=$1`, [idOf(p.id)]);
  if (!r || r.seller_banned || r.status === 'disembunyikan') throw new HttpErr(404, 'Akun ini tidak ditemukan atau sudah dihapus.');
  return publicListing(r, r.status === 'aktif');
});
on('POST', '/api/listings/:id/wa', async (req, { p, ip }) => {
  await limit('wa:' + ip + ':' + p.id, 3, 3600e3);
  await all("UPDATE listings SET wa_clicks=wa_clicks+1 WHERE id=$1 AND status='aktif'", [idOf(p.id)]);
  return { ok: true };
});

// penjual
on('POST', '/api/auth/register', async (req, { body, ip }) => {
  await limit('reg:' + ip, 10, 3600e3);
  const email = normEmail(body.email), name = str(body.name, 40), city = str(body.city, 30), wa = normWa(body.wa);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad('Email tidak valid.');
  if (CFG.onlyGmail && !/@gmail\.com$/.test(email)) bad('Gunakan alamat Gmail (@gmail.com).');
  if (name.length < 3) bad('Nama toko minimal 3 karakter.');
  if (!/^62\d{8,13}$/.test(wa)) bad('Nomor WhatsApp tidak valid. Contoh: 081234567890.');
  if (String(body.password || '').length < 8) bad('Password minimal 8 karakter.');
  const ex = await get('SELECT * FROM sellers WHERE email=$1', [email]);
  if (ex && ex.verified) bad('Email ini sudah terdaftar. Silakan masuk.');
  if (ex) await all('UPDATE sellers SET name=$1, city=$2, wa=$3, pass=$4 WHERE id=$5', [name, city, wa, hashPass(body.password), ex.id]);
  else await all('INSERT INTO sellers (name,email,wa,city,pass,created) VALUES ($1,$2,$3,$4,$5,$6)', [name, email, wa, city, hashPass(body.password), now()]);
  await sendOtp(email, 'verify');
  return { ok: true, email };
});
on('POST', '/api/auth/resend', async (req, { body }) => {
  const email = normEmail(body.email); const purpose = body.purpose === 'reset' ? 'reset' : 'verify';
  const s = await get('SELECT * FROM sellers WHERE email=$1', [email]);
  if (s && (purpose === 'reset' ? s.verified : !s.verified)) await sendOtp(email, purpose);
  return { ok: true };
});
on('POST', '/api/auth/verify', async (req, { body, res, ip }) => {
  await limit('verify:' + ip, 20, 3600e3);
  const email = normEmail(body.email);
  const s = await get('SELECT * FROM sellers WHERE email=$1', [email]);
  if (!s) bad('Email belum terdaftar.');
  await useOtp(email, 'verify', body.code);
  await all('UPDATE sellers SET verified=1 WHERE id=$1', [s.id]);
  await newSession(req, res, 'seller', s.id);
  return { ok: true };
});
on('POST', '/api/auth/login', async (req, { body, res, ip }) => {
  await limit('login:' + ip, 15, 15 * 60e3);
  const email = normEmail(body.email);
  const s = await get('SELECT * FROM sellers WHERE email=$1', [email]);
  if (!s || !checkPass(String(body.password || ''), s.pass)) bad('Email atau password salah.');
  if (s.banned) throw new HttpErr(403, 'Akun penjual ini diblokir admin.');
  if (!s.verified) { try { await sendOtp(email, 'verify'); } catch (e) { if (e.code !== 429) throw e; } return { needVerify: true, email }; }
  await newSession(req, res, 'seller', s.id);
  return { ok: true };
});
on('POST', '/api/auth/forgot', async (req, { body, ip }) => {
  await limit('forgot:' + ip, 10, 3600e3);
  const email = normEmail(body.email);
  const s = await get('SELECT id FROM sellers WHERE email=$1 AND verified=1', [email]);
  if (s) await sendOtp(email, 'reset');
  return { ok: true };
});
on('POST', '/api/auth/reset', async (req, { body, res, ip }) => {
  await limit('reset:' + ip, 20, 3600e3);
  const email = normEmail(body.email);
  const s = await get('SELECT * FROM sellers WHERE email=$1 AND verified=1', [email]);
  if (!s) bad('Kode OTP salah.');
  if (String(body.password || '').length < 8) bad('Password minimal 8 karakter.');
  await useOtp(email, 'reset', body.code);
  await all('UPDATE sellers SET pass=$1 WHERE id=$2', [hashPass(body.password), s.id]);
  await all("DELETE FROM sessions WHERE kind='seller' AND seller_id=$1", [s.id]);
  await newSession(req, res, 'seller', s.id);
  return { ok: true };
});
on('POST', '/api/auth/logout', async (req, { res }) => { await endSession(req, res, 'seller'); return { ok: true }; });
on('GET', '/api/me', async (req) => {
  const s = await getSession(req, 'seller'); if (!s) return { seller: null };
  return { seller: (await get('SELECT id,name,email,wa,city,banned,created FROM sellers WHERE id=$1', [s.seller_id])) || null };
});
on('PUT', '/api/me', async (req, { body }) => {
  const me = await needSeller(req);
  const name = str(body.name, 40), city = str(body.city, 30), wa = normWa(body.wa);
  if (name.length < 3) bad('Nama toko minimal 3 karakter.');
  if (!/^62\d{8,13}$/.test(wa)) bad('Nomor WhatsApp tidak valid.');
  await all('UPDATE sellers SET name=$1, city=$2, wa=$3 WHERE id=$4', [name, city, wa, me.id]);
  return { ok: true };
});

on('GET', '/api/my/listings', async (req) => {
  const me = await needSeller(req);
  return { items: (await all(`${LISTING_SELECT} WHERE l.seller_id=$1 ORDER BY l.created DESC`, [me.id])).map((r) => ({ ...publicListing(r, false), waClicks: r.wa_clicks })) };
});
async function handleImages(body, oldList) {
  const keep = (Array.isArray(body.keepImages) ? body.keepImages : []).filter((u) => oldList.includes(u));
  const fresh = Array.isArray(body.newImages) ? body.newImages : [];
  if (keep.length + fresh.length > 5) bad('Maksimal 5 gambar.');
  const saved = [];
  for (const d of fresh) saved.push(await saveImage(d));
  await removeImages(oldList.filter((u) => !keep.includes(u)));
  return [...keep, ...saved];
}
on('POST', '/api/my/listings', async (req, { body }) => {
  const me = await needSeller(req); await limit('post:' + me.id, 30, 3600e3);
  const v = cleanListing(body); const list = await handleImages(body, []);
  const r = await get(`INSERT INTO listings (seller_id,game,title,price,rank,level,heroes,skins,login,descr,images,created,updated)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
  [me.id, v.game, v.title, v.price, v.rank, v.level, v.heroes, v.skins, v.login, v.descr, JSON.stringify(list), now(), now()]);
  return { ok: true, id: r.id };
});
async function ownListing(me, id) {
  const r = await get('SELECT * FROM listings WHERE id=$1 AND seller_id=$2', [idOf(id), me.id]);
  if (!r) throw new HttpErr(404, 'Akun tidak ditemukan.');
  return r;
}
on('PUT', '/api/my/listings/:id', async (req, { body, p }) => {
  const me = await needSeller(req); const r = await ownListing(me, p.id);
  if (r.status === 'disembunyikan') throw new HttpErr(403, 'Akun ini disembunyikan admin dan tidak bisa diubah.');
  const v = cleanListing(body); const list = await handleImages(body, imgs(r));
  await all('UPDATE listings SET game=$1,title=$2,price=$3,rank=$4,level=$5,heroes=$6,skins=$7,login=$8,descr=$9,images=$10,updated=$11 WHERE id=$12',
    [v.game, v.title, v.price, v.rank, v.level, v.heroes, v.skins, v.login, v.descr, JSON.stringify(list), now(), r.id]);
  return { ok: true };
});
on('POST', '/api/my/listings/:id/status', async (req, { body, p }) => {
  const me = await needSeller(req); const r = await ownListing(me, p.id);
  if (r.status === 'disembunyikan') throw new HttpErr(403, 'Akun ini disembunyikan admin.');
  await all('UPDATE listings SET status=$1, updated=$2 WHERE id=$3', [body.status === 'terjual' ? 'terjual' : 'aktif', now(), r.id]);
  return { ok: true };
});
on('DELETE', '/api/my/listings/:id', async (req, { p }) => {
  const me = await needSeller(req); const r = await ownListing(me, p.id);
  await removeImages(imgs(r)); await all('DELETE FROM listings WHERE id=$1', [r.id]);
  return { ok: true };
});

// admin
on('POST', '/api/admin/login', async (req, { body, res, ip }) => {
  if (CFG.adminPassword.length < 8) throw new HttpErr(500, 'ADMIN_PASSWORD belum diatur (minimal 8 karakter) di Environment Variables Vercel.');
  await limit('admin:' + ip, 5, 15 * 60e3);
  if (!safeEq(String(body.password || ''), CFG.adminPassword)) bad('Password admin salah.');
  await newSession(req, res, 'admin');
  return { ok: true };
});
on('POST', '/api/admin/logout', async (req, { res }) => { await endSession(req, res, 'admin'); return { ok: true }; });
on('GET', '/api/admin/overview', async (req) => {
  await needAdmin(req);
  const n = async (sql) => Number((await get(sql)).n);
  return {
    stats: {
      sellers: await n('SELECT count(*)::int AS n FROM sellers WHERE verified=1'),
      pending: await n('SELECT count(*)::int AS n FROM sellers WHERE verified=0'),
      banned: await n('SELECT count(*)::int AS n FROM sellers WHERE banned=1'),
      active: await n("SELECT count(*)::int AS n FROM listings WHERE status='aktif'"),
      sold: await n("SELECT count(*)::int AS n FROM listings WHERE status='terjual'"),
      clicks: await n('SELECT coalesce(sum(wa_clicks),0)::int AS n FROM listings'),
    },
    sellers: (await all(`SELECT s.id,s.name,s.email,s.wa,s.city,s.verified,s.banned,s.created,
      (SELECT count(*)::int FROM listings l WHERE l.seller_id=s.id) AS listings FROM sellers s ORDER BY s.created DESC LIMIT 1000`)).map((s) => ({ ...s, listings: Number(s.listings) })),
    listings: (await all(`${LISTING_SELECT} ORDER BY l.created DESC LIMIT 1000`)).map((r) => ({ ...publicListing(r, true), waClicks: r.wa_clicks })),
  };
});
on('POST', '/api/admin/sellers/:id/ban', async (req, { body, p }) => {
  await needAdmin(req); const id = idOf(p.id);
  await all('UPDATE sellers SET banned=$1 WHERE id=$2', [body.banned ? 1 : 0, id]);
  if (body.banned) await all("DELETE FROM sessions WHERE kind='seller' AND seller_id=$1", [id]);
  return { ok: true };
});
on('DELETE', '/api/admin/sellers/:id', async (req, { p }) => {
  await needAdmin(req); const id = idOf(p.id);
  for (const r of await all('SELECT images FROM listings WHERE seller_id=$1', [id])) await removeImages(imgs(r));
  await all("DELETE FROM sessions WHERE kind='seller' AND seller_id=$1", [id]);
  await all('DELETE FROM listings WHERE seller_id=$1', [id]);
  await all('DELETE FROM sellers WHERE id=$1', [id]);
  return { ok: true };
});
on('POST', '/api/admin/listings/:id/status', async (req, { body, p }) => {
  await needAdmin(req);
  const st = ['aktif', 'terjual', 'disembunyikan'].includes(body.status) ? body.status : bad('Status tidak dikenal.');
  await all('UPDATE listings SET status=$1, updated=$2 WHERE id=$3', [st, now(), idOf(p.id)]);
  return { ok: true };
});
on('DELETE', '/api/admin/listings/:id', async (req, { p }) => {
  await needAdmin(req); const r = await get('SELECT * FROM listings WHERE id=$1', [idOf(p.id)]);
  if (r) { await removeImages(imgs(r)); await all('DELETE FROM listings WHERE id=$1', [r.id]); }
  return { ok: true };
});

/* ---------------- handler Vercel ---------------- */
async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
    const raw = String(req.body); return raw ? JSON.parse(raw) : {};
  }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 4.5 * 1024 * 1024) throw new HttpErr(413, 'Data terlalu besar.'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}
function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
module.exports = async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '?';
    const route = routes.find((r) => r.method === req.method && r.re.test(pathname));
    if (!route) throw new HttpErr(404, 'Tidak ditemukan.');
    let body = {};
    if (req.method !== 'GET') {
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpErr(415, 'Gunakan JSON.');
      try { body = await readBody(req); } catch (e) { if (e instanceof HttpErr) throw e; bad('Data tidak valid.'); }
      if (typeof body !== 'object' || body === null) bad('Data tidak valid.');
    }
    const out = await route.fn(req, { body, res, url, ip, p: pathname.match(route.re).groups || {} });
    send(res, 200, out);
  } catch (e) {
    const known = e instanceof HttpErr;
    if (!known || e.code === 500) console.error(e);
    send(res, known ? e.code : 500, { error: known ? e.message : 'Terjadi kesalahan di server.' });
  }
};
