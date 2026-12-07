# Pidz Market — versi Vercel

Web jual beli akun **Mobile Legends** dan **Free Fire**.

- **Pembeli** tanpa daftar → beli lewat chat WhatsApp penjual.
- **Penjual** daftar pakai Gmail + OTP.
- **Admin** di `/admin`, login pakai password.

Web ini butuh 3 layanan, dan semuanya gratis di paket Hobby:

| Layanan | Fungsi |
|---|---|
| **Neon Postgres** (dari Vercel Storage) | Database akun, penjual, OTP |
| **Vercel Blob** (dari Vercel Storage) | Simpan screenshot akun |
| **Gmail + App Password** | Kirim kode OTP |

## Langkah deploy

### 1. Ganti isi repo

Hapus semua file lama di repo GitHub (`server.js`, `package.json` lama, dll.), lalu upload semua isi folder ini. Hasilnya harus seperti ini:

```
api/index.js
public/...
package.json
vercel.json
```

### 2. Hubungkan database

Di Vercel buka project **pidz-market** → tab **Storage** → **Create Database** → pilih **Neon** → ikuti langkahnya → **Connect** ke project ini.

Langkah ini otomatis mengisi `DATABASE_URL`. Tabel database dibuat sendiri saat web pertama kali dibuka.

### 3. Hubungkan penyimpanan gambar

Masih di tab **Storage** → **Create** → pilih **Blob** → **Connect** ke project ini.

Langkah ini otomatis mengisi `BLOB_READ_WRITE_TOKEN`.

### 4. Isi Environment Variables

Buka **Settings → Environment Variables**, lalu tambahkan:

| Nama | Isi |
|---|---|
| `ADMIN_PASSWORD` | Password admin, minimal 8 karakter |
| `GMAIL_USER` | Gmail pengirim OTP, misalnya `pidzmarket@gmail.com` |
| `GMAIL_APP_PASSWORD` | App Password Gmail (16 huruf), **bukan** password Gmail biasa |
| `ONLY_GMAIL` | `true` (penjual wajib pakai @gmail.com) atau `false` |

**Cara membuat App Password Gmail:**

1. Aktifkan **Verifikasi 2 Langkah** di https://myaccount.google.com/security.
2. Buka https://myaccount.google.com/apppasswords.
3. Buat app baru (nama bebas) dan salin 16 huruf yang muncul.

### 5. Redeploy

Buka tab **Deployments**, klik titik tiga di deploy paling atas, lalu pilih **Redeploy**. Environment variable baru hanya terpakai setelah redeploy.

### 6. Cek

Buka `https://domain-kamu.vercel.app/api/health`. Semua isinya harus `true`:

```json
{"database":true,"gmail":true,"blob":true,"adminPassword":true}
```

Kalau ada yang `false`, ulangi langkah yang sesuai lalu Redeploy lagi.

## Halaman

- `/` — katalog akun
- `/akun/123` — detail akun + tombol **Beli lewat WhatsApp**
- `/jual` — daftar/masuk penjual + dashboard
- `/admin` — panel admin

