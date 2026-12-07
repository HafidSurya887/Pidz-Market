{
  const { $, esc, rp, api, toast, date, sure, GAME } = P;
  const root = $('#root');
  let data = null, tab = 'akun', term = '';

  function loginView(msg = '') {
    $('#out').classList.add('hide');
    root.innerHTML = `<div class="auth" style="max-width:380px"><h1 style="text-align:center">Masuk admin</h1>
      <form class="box" id="f" style="margin-top:16px"><label>Password admin<input name="password" type="password" required autocomplete="current-password" autofocus></label>
      <p class="err" id="err">${esc(msg)}</p><button class="btn pri" style="width:100%" type="submit">Masuk</button></form></div>`;
    $('#f').onsubmit = async (e) => {
      e.preventDefault(); const b = $('#f [type=submit]'); b.disabled = true;
      try { await api('POST', '/api/admin/login', { password: $('#f input').value }); load(); }
      catch (err) { $('#err').textContent = err.message; b.disabled = false; }
    };
  }

  async function load() {
    try { data = await api('GET', '/api/admin/overview'); }
    catch (e) { return loginView(e.status === 401 ? '' : e.message); }
    $('#out').classList.remove('hide');
    render();
  }

  function render() {
    const s = data.stats, t = term.toLowerCase();
    const L = data.listings.filter((l) => !t || (l.title + ' ' + l.seller.name + ' ' + l.rank).toLowerCase().includes(t));
    const S = data.sellers.filter((x) => !t || (x.name + ' ' + x.email + ' ' + x.wa + ' ' + x.city).toLowerCase().includes(t));
    root.innerHTML = `<h1>Dashboard admin</h1>
      <div class="stats">
        <div class="stat"><span class="mut small">Penjual terverifikasi</span><b>${s.sellers}</b></div>
        <div class="stat"><span class="mut small">Belum verifikasi OTP</span><b>${s.pending}</b></div>
        <div class="stat"><span class="mut small">Akun aktif dijual</span><b>${s.active}</b></div>
        <div class="stat"><span class="mut small">Terjual</span><b>${s.sold}</b></div>
        <div class="stat"><span class="mut small">Total klik WA</span><b>${s.clicks}</b></div>
      </div>
      <div class="filters" style="padding-top:0">
        <div class="tabs" style="margin:0"><button class="chip ${tab === 'akun' ? 'on' : ''}" data-tab="akun" type="button">Akun dijual (${data.listings.length})</button><button class="chip ${tab === 'penjual' ? 'on' : ''}" data-tab="penjual" type="button">Penjual (${data.sellers.length})</button></div>
        <input id="q" type="search" placeholder="Cari…" value="${esc(term)}" aria-label="Cari">
      </div>
      ${tab === 'akun' ? `<table class="tbl"><thead><tr><th>Akun</th><th>Penjual</th><th class="r">Harga</th><th>Status</th><th class="r">Klik WA</th><th>Aksi</th></tr></thead><tbody>
        ${L.map((l) => `<tr><td><a href="/akun/${l.id}" target="_blank" rel="noopener"><b>${esc(l.title)}</b></a><div class="mut">${esc(GAME[l.game])}${l.rank ? ' · ' + esc(l.rank) : ''} · ${date(l.created)}</div></td>
          <td>${esc(l.seller.name)}<div class="mut">${esc(l.seller.wa || '')}</div></td><td class="r price">${rp(l.price)}</td>
          <td><span class="st ${esc(l.status)}">${esc(l.status)}</span></td><td class="r">${l.waClicks}</td>
          <td><div class="acts" style="justify-content:flex-start">
            ${l.status === 'disembunyikan' ? `<button class="btn sm" data-ls="${l.id}" data-v="aktif" type="button">Tampilkan</button>` : `<button class="btn sm" data-ls="${l.id}" data-v="disembunyikan" type="button">Sembunyikan</button>`}
            <button class="btn sm dan" data-ld="${l.id}" type="button">Hapus</button></div></td></tr>`).join('') || '<tr><td colspan="6" class="mut">Tidak ada data.</td></tr>'}
        </tbody></table>`
      : `<table class="tbl"><thead><tr><th>Penjual</th><th>Kontak</th><th class="r">Akun</th><th>Status</th><th>Aksi</th></tr></thead><tbody>
        ${S.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="mut">${esc(x.city || '-')} · gabung ${date(x.created)}</div></td>
          <td>${esc(x.email)}<div class="mut">WA ${esc(x.wa)}</div></td><td class="r">${x.listings}</td>
          <td>${x.banned ? '<span class="st banned">diblokir</span>' : x.verified ? '<span class="st terjual">terverifikasi</span>' : '<span class="st">belum OTP</span>'}</td>
          <td><div class="acts" style="justify-content:flex-start">
            <button class="btn sm" data-sb="${x.id}" data-v="${x.banned ? 0 : 1}" type="button">${x.banned ? 'Buka blokir' : 'Blokir'}</button>
            <button class="btn sm dan" data-sd="${x.id}" type="button">Hapus</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="mut">Tidak ada data.</td></tr>'}
        </tbody></table>`}`;
    root.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { tab = b.dataset.tab; render(); });
    const qi = $('#q'); qi.oninput = () => { term = qi.value; const pos = qi.selectionStart; render(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
  }

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b || b.dataset.tab) return;
    try {
      if (b.dataset.ls) { await api('POST', `/api/admin/listings/${b.dataset.ls}/status`, { status: b.dataset.v }); toast('Status diubah'); }
      else if (b.dataset.ld) { if (!sure(b, 'Yakin hapus?')) return; await api('DELETE', '/api/admin/listings/' + b.dataset.ld); toast('Akun dihapus'); }
      else if (b.dataset.sb) { await api('POST', `/api/admin/sellers/${b.dataset.sb}/ban`, { banned: b.dataset.v === '1' }); toast(b.dataset.v === '1' ? 'Penjual diblokir' : 'Blokir dibuka'); }
      else if (b.dataset.sd) { if (!sure(b, 'Hapus + semua akunnya?')) return; await api('DELETE', '/api/admin/sellers/' + b.dataset.sd); toast('Penjual dihapus'); }
      else return;
      load();
    } catch (err) { if (err.status === 401) loginView(err.message); else toast(err.message); }
  });
  $('#out').onclick = async () => { await api('POST', '/api/admin/logout', {}).catch(() => {}); loginView(); };
  load();
}
