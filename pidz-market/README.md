# Pidz Market

Web jual beli akun **Mobile Legends (ML)** dan **Free Fire (FF)**.

- **Pembeli** tidak perlu daftar. Mereka cukup pilih akun lalu klik **Beli lewat WhatsApp**, dan chat WA penjual langsung terbuka dengan pesan yang sudah terisi.
- **Penjual** daftar pakai Gmail. Kode **OTP 6 angka** dikirim ke Gmail mereka. Setelah itu penjual bisa pasang akun (dengan screenshot), ubah, tandai terjual, atau hapus. Ada juga fitur lupa password lewat OTP.
- **Admin** buka `/admin` lalu masukkan password. Di sana admin bisa melihat statistik, menyembunyikan atau menghapus akun yang dijual, serta memblokir atau menghapus penjual.

## Yang dibutuhkan

- **Node.js versi 22.5 atau lebih baru** (cek dengan `node -v`)
- Akun Gmail untuk mengirim OTP, dengan **verifikasi 2 langkah** aktif

## Cara menjalankan

```bash
npm install
cp .env.example .env      # lalu edit .env
npm start
```

Buka `http://localhost:3000`. Panel admin ada di `http://localhost:3000/admin`.

Kalau `GMAIL_USER` atau `GMAIL_APP_PASSWORD` belum diisi, server berjalan dalam **mode uji**: kode OTP hanya muncul di log terminal, tidak dikirim ke email.

## Mengisi `.env`

| Nama | Isi |
|---|---|
| `ADMIN_PASSWORD` | Password untuk masuk `/admin`. Minimal 8 karakter. |
| `GMAIL_USER` | Alamat Gmail pengirim OTP, misalnya `pidzmarket@gmail.com` |
| `GMAIL_APP_PASSWORD` | **App Password** Gmail (16 huruf), bukan password Gmail biasa |
| `ONLY_GMAIL` | `true` = penjual wajib daftar pakai alamat `@gmail.com` |
| `COOKIE_SECURE` | Isi `true` kalau situs sudah memakai https |
| `PORT` | Port server (bawaan 3000) |

### Cara membuat App Password Gmail

1. Buka https://myaccount.google.com/security dan aktifkan **Verifikasi 2 Langkah**.
2. Buka https://myaccount.google.com/apppasswords.
3. Buat app baru dengan nama bebas, misalnya "Pidz Market", lalu salin 16 huruf yang muncul ke `GMAIL_APP_PASSWORD`.

Gmail gratis bisa mengirim sekitar 500 email per hari, dan itu cukup untuk OTP.

## Supaya bisa online

Web ini butuh hosting yang bisa menjalankan Node.js dan **menyimpan file permanen** (database dan gambar ada di folder `data/`). Pilihannya:

- **VPS** (misalnya IDCloudHost, Niagahoster VPS, DigitalOcean). Jalankan dengan `pm2 start npm --name pidz -- start`, lalu pasang Nginx dan SSL gratis dari Let's Encrypt.
- **Railway** atau **Render** (paket berbayar). Wajib pasang *volume/disk* yang di-mount ke folder `data/`. Kalau tidak, data hilang setiap kali deploy.

Hosting statis seperti Vercel atau Netlify **tidak bisa** dipakai untuk web ini.

Setelah online, isi `COOKIE_SECURE=true`. Backup folder `data/` secara berkala.

## Struktur

```
server.js            server + API + database (SQLite bawaan Node)
public/index.html    katalog akun
public/akun.html     detail akun + tombol beli WhatsApp
public/jual.html     daftar/masuk penjual (OTP) + dashboard
public/admin.html    panel admin (/admin)
public/assets/       CSS & JavaScript
data/                database + gambar upload (dibuat otomatis)
```

## Keamanan

- Password penjual disimpan dalam bentuk hash (scrypt), dan OTP berlaku 10 menit dengan batas 5 kali salah.
- Login admin dibatasi 5 percobaan per 15 menit per IP.
- **Ganti `ADMIN_PASSWORD`** kalau password itu pernah dikirim lewat chat atau dilihat orang lain.
