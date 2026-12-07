// Fungsi bersama untuk semua halaman Pidz Market
window.P = (() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rp = (n) => 'Rp' + Math.round(n || 0).toLocaleString('id-ID');
  const GAME = { ML: 'Mobile Legends', FF: 'Free Fire' };
  async function api(method, url, body) {
    const opt = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    let res;
    try { res = await fetch(url, opt); } catch { throw new Error('Tidak bisa terhubung ke server. Cek koneksi internet.'); }
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error(data.error || 'Terjadi kesalahan.'); e.status = res.status; throw e; }
    return data;
  }
  function cover(l) {
    const img = l.images && l.images[0];
    return `<div class="cover ${l.game === 'FF' ? 'FF' : 'ML'}">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : esc(l.game)}<span class="badge">${esc(GAME[l.game])}</span></div>`;
  }
  let tt;
  function toast(msg) {
    let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
    t.textContent = msg; t.classList.remove('hide'); clearTimeout(tt); tt = setTimeout(() => t.classList.add('hide'), 2600);
  }
  const date = (t) => new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  // tombol konfirmasi dua kali klik (tanpa confirm() bawaan)
  function sure(btn, label = 'Yakin?') {
    if (btn.dataset.sure) return true;
    btn.dataset.sure = '1'; const old = btn.textContent; btn.textContent = label;
    setTimeout(() => { delete btn.dataset.sure; btn.textContent = old; }, 3000);
    return false;
  }
  return { $, esc, rp, api, cover, toast, date, sure, GAME };
})();
