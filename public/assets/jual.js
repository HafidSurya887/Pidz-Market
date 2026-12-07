{
  const { $, esc, rp, api, cover, toast, sure, GAME } = P;
  const root = $('#root'), dlg = $('#dlg');
  let CFG = null, me = null, items = [];
  const form = (el) => Object.fromEntries(new FormData(el));
  async function busy(btn, fn) {
    btn.disabled = true;
    try { await fn(); } finally { btn.disabled = false; }
  }

  /* ---------- masuk / daftar / lupa password ---------- */
  function authView(tab = 'masuk', msg = '') {
    root.innerHTML = `<div class="auth">
      <h1 style="text-align:center">${tab === 'daftar' ? 'Daftar penjual' : tab === 'lupa' ? 'Lupa password' : 'Masuk penjual'}</h1>
      <p class="mut" style="text-align:center;margin:-6px 0 20px">Hanya penjual yang perlu akun. Pembeli cukup chat lewat WhatsApp.</p>
      ${tab !== 'lupa' ? `<div class="tabs" style="justify-content:center"><button class="chip ${tab === 'masuk' ? 'on' : ''}" data-tab="masuk" type="button">Masuk</button><button class="chip ${tab === 'daftar' ? 'on' : ''}" data-tab="daftar" type="button">Daftar</button></div>` : ''}
      ${msg ? `<p class="small" style="text-align:center;font-weight:600">${esc(msg)}</p>` : ''}
      ${tab === 'masuk' ? `<form class="box" id="f">
          <label>Email<input name="email" type="email" required autocomplete="email" placeholder="nama@gmail.com"></label>
          <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
          <p class="err" id="err"></p><button class="btn pri" style="width:100%" type="submit">Masuk</button>
          <p class="small" style="text-align:center;margin:14px 0 0"><a href="#" data-tab="lupa">Lupa password?</a></p></form>`
      : tab === 'daftar' ? `<form class="box" id="f">
          <label>Nama toko<input name="name" required maxlength="40" placeholder="contoh: Pidz Store"></label>
          <div class="grid2"><label>Nomor WhatsApp<input name="wa" required inputmode="tel" placeholder="08xxxxxxxxxx"></label><label>Kota<input name="city" maxlength="30" placeholder="opsional"></label></div>
          <label>${CFG.onlyGmail ? 'Gmail' : 'Email'}<input name="email" type="email" required autocomplete="email" placeholder="nama@gmail.com"></label>
          <label>Password (min. 8 karakter)<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
          <p class="mut small" style="margin-top:-4px">Kode OTP 6 angka akan dikirim ke email kamu.</p>
          <p class="err" id="err"></p><button class="btn pri" style="width:100%" type="submit">Kirim kode OTP</button></form>`
      : `<form class="box" id="f">
          <label>Email akun penjual<input name="email" type="email" required autocomplete="email"></label>
          <p class="err" id="err"></p><button class="btn pri" style="width:100%" type="submit">Kirim kode reset</button>
          <p class="small" style="text-align:center;margin:14px 0 0"><a href="#" data-tab="masuk">← Kembali ke masuk</a></p></form>`}
    </div>`;
    root.querySelectorAll('[data-tab]').forEach((b) => b.onclick = (e) => { e.preventDefault(); authView(b.dataset.tab); });
    const f = $('#f');
    f.onsubmit = (e) => {
      e.preventDefault(); const d = form(f); $('#err').textContent = '';
      busy(f.querySelector('[type=submit]'), async () => {
        try {
          if (tab === 'masuk') {
            const r = await api('POST', '/api/auth/login', d);
            if (r.needVerify) otpView(r.email, 'verify', 'Akun belum diverifikasi. Kode OTP sudah dikirim ke email kamu.');
            else start();
          } else if (tab === 'daftar') {
            const r = await api('POST', '/api/auth/register', d);
            otpView(r.email, 'verify');
          } else {
            await api('POST', '/api/auth/forgot', d);
            otpView(d.email.trim().toLowerCase(), 'reset');
          }
        } catch (err) { $('#err').textContent = err.message; }
      });
    };
  }

  function otpView(email, purpose, note) {
    root.innerHTML = `<div class="auth"><h1 style="text-align:center">Cek email kamu</h1>
      <p class="mut" style="text-align:center;margin:-6px 0 20px">${esc(note || 'Kami mengirim kode 6 angka ke')} <b>${esc(email)}</b>. Kalau tidak ada, cek folder Spam.</p>
      <form class="box" id="f">
        <label>Kode OTP<input class="otp" name="code" required inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="••••••"></label>
        ${purpose === 'reset' ? '<label>Password baru (min. 8 karakter)<input name="password" type="password" required minlength="8" autocomplete="new-password"></label>' : ''}
        <p class="err" id="err"></p><button class="btn pri" style="width:100%" type="submit">${purpose === 'reset' ? 'Simpan password baru' : 'Verifikasi'}</button>
        <p class="small" style="text-align:center;margin:14px 0 0"><button class="btn ghost sm" id="resend" type="button" disabled>Kirim ulang (60)</button></p>
        <p class="small" style="text-align:center;margin:4px 0 0"><a href="#" id="back">← Ganti email</a></p>
      </form></div>`;
    const f = $('#f'), rs = $('#resend');
    let left = 60; const tick = setInterval(() => { left--; rs.textContent = left > 0 ? `Kirim ulang (${left})` : 'Kirim ulang kode'; rs.disabled = left > 0; if (left <= 0) clearInterval(tick); }, 1000);
    rs.onclick = () => busy(rs, async () => {
      try { await api('POST', '/api/auth/resend', { email, purpose }); toast('Kode baru sudah dikirim'); left = 60; rs.disabled = true; const t2 = setInterval(() => { left--; rs.textContent = left > 0 ? `Kirim ulang (${left})` : 'Kirim ulang kode'; rs.disabled = left > 0; if (left <= 0) clearInterval(t2); }, 1000); }
      catch (e) { $('#err').textContent = e.message; }
    });
    $('#back').onclick = (e) => { e.preventDefault(); clearInterval(tick); authView(purpose === 'reset' ? 'lupa' : 'daftar'); };
    f.querySelector('.otp').focus();
    f.onsubmit = (e) => {
      e.preventDefault(); const d = form(f); $('#err').textContent = '';
      busy(f.querySelector('[type=submit]'), async () => {
        try {
          await api('POST', purpose === 'reset' ? '/api/auth/reset' : '/api/auth/verify', { email, ...d });
          clearInterval(tick); toast(purpose === 'reset' ? 'Password berhasil diganti' : 'Akun penjual aktif!'); start();
        } catch (err) { $('#err').textContent = err.message; }
      });
    };
  }

  /* ---------- dashboard ---------- */
  async function dash() {
    try { items = (await api('GET', '/api/my/listings')).items; }
    catch (e) { if (e.status === 401 || e.status === 403) { me = null; return authView('masuk', e.status === 403 ? e.message : ''); } throw e; }
    const aktif = items.filter((l) => l.status === 'aktif').length, terjual = items.filter((l) => l.status === 'terjual').length;
    const clicks = items.reduce((t, l) => t + l.waClicks, 0);
    root.innerHTML = `<div class="dash-head"><div><span class="mut">Toko saya</span><h1 style="margin:4px 0 0">${esc(me.name)}</h1><span class="mut small">${esc(me.email)} · WA ${esc(me.wa)}</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" id="add" type="button">+ Pasang akun</button><button class="btn" id="prof" type="button">Profil</button><button class="btn" id="out" type="button">Keluar</button></div></div>
      <div class="stats"><div class="stat"><span class="mut small">Akun aktif</span><b>${aktif}</b></div><div class="stat"><span class="mut small">Terjual</span><b>${terjual}</b></div><div class="stat"><span class="mut small">Klik tombol WA</span><b>${clicks}</b></div></div>
      <div class="list">${items.length ? items.map((l) => `<div class="li">${cover(l)}
        <div><b>${esc(l.title)}</b> <span class="st ${esc(l.status)}">${esc(l.status)}</span>
          <div class="mut small">${esc(GAME[l.game])}${l.rank ? ' · ' + esc(l.rank) : ''} · <span class="price">${rp(l.price)}</span> · ${l.waClicks} klik WA</div></div>
        <div class="acts">${l.status === 'disembunyikan' ? '<span class="mut small">Disembunyikan admin</span>' : `
          <a class="btn sm" href="/akun/${l.id}" target="_blank" rel="noopener">Lihat</a>
          <button class="btn sm" data-ed="${l.id}" type="button">Ubah</button>
          <button class="btn sm" data-st="${l.id}" data-v="${l.status === 'aktif' ? 'terjual' : 'aktif'}" type="button">${l.status === 'aktif' ? 'Tandai terjual' : 'Aktifkan lagi'}</button>`}
          <button class="btn sm dan" data-del="${l.id}" type="button">Hapus</button></div></div>`).join('')
        : '<div class="empty"><h3>Belum ada akun dijual</h3><p class="mut">Klik “Pasang akun” untuk mulai jualan.</p></div>'}</div>`;
    $('#add').onclick = () => openForm();
    $('#prof').onclick = openProfile;
    $('#out').onclick = async () => { await api('POST', '/api/auth/logout', {}).catch(() => {}); me = null; authView('masuk'); };
    root.querySelector('.list').onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return;
      try {
        if (b.dataset.ed) openForm(items.find((l) => l.id === +b.dataset.ed));
        else if (b.dataset.st) { await api('POST', `/api/my/listings/${b.dataset.st}/status`, { status: b.dataset.v }); dash(); }
        else if (b.dataset.del && sure(b, 'Yakin hapus?')) { await api('DELETE', '/api/my/listings/' + b.dataset.del); toast('Akun dihapus'); dash(); }
      } catch (err) { toast(err.message); }
    };
  }

  function openDlg(title, html) {
    $('#dlgBody').innerHTML = `<div class="dlg-h"><h2>${esc(title)}</h2><button class="x" data-close type="button" aria-label="Tutup">×</button></div>${html}`;
    if (!dlg.open) dlg.showModal();
  }
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });

  function openProfile() {
    openDlg('Profil toko', `<form id="pf"><label>Nama toko<input name="name" required maxlength="40" value="${esc(me.name)}"></label>
      <div class="grid2"><label>Nomor WhatsApp<input name="wa" required inputmode="tel" value="${esc(me.wa.replace(/^62/, '0'))}"></label><label>Kota<input name="city" maxlength="30" value="${esc(me.city)}"></label></div>
      <p class="err" id="perr"></p><button class="btn pri" type="submit">Simpan</button></form>`);
    $('#pf').onsubmit = (e) => { e.preventDefault(); busy(e.submitter || $('#pf [type=submit]'), async () => {
      try { await api('PUT', '/api/me', form($('#pf'))); me = (await api('GET', '/api/me')).seller; dlg.close(); toast('Profil disimpan'); dash(); }
      catch (err) { $('#perr').textContent = err.message; }
    }); };
  }

  /* gambar: kecilkan di browser sebelum diunggah */
  function shrink(file) {
    return new Promise((resolve, reject) => {
      if (!/^image\//.test(file.type)) return reject(new Error('File harus gambar.'));
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const s = Math.min(1, 1080 / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Gambar tidak bisa dibaca.')); };
      img.src = url;
    });
  }

  function openForm(l) {
    const v = l || { game: 'ML', title: '', price: '', rank: '', level: '', heroes: '', skins: '', login: '', descr: '', images: [] };
    let keep = [...v.images], fresh = [];
    const opts = (arr, cur) => '<option value="">— pilih —</option>' + arr.map((x) => `<option${x === cur ? ' selected' : ''}>${esc(x)}</option>`).join('');
    openDlg(l ? 'Ubah akun' : 'Pasang akun', `<form id="lf">
      <label>Game<select name="game" id="game"><option value="ML"${v.game === 'ML' ? ' selected' : ''}>Mobile Legends (ML)</option><option value="FF"${v.game === 'FF' ? ' selected' : ''}>Free Fire (FF)</option></select></label>
      <label>Judul<input name="title" required minlength="5" maxlength="80" value="${esc(v.title)}" placeholder="contoh: Akun Mythic 120 skin, banyak collector"></label>
      <div class="grid2">
        <label>Harga (Rp)<input name="price" type="number" required min="1000" step="500" inputmode="numeric" value="${esc(v.price)}"></label>
        <label>Rank<select name="rank" id="rank">${opts(CFG.ranks[v.game], v.rank)}</select></label>
        <label>Level akun<input name="level" type="number" min="0" max="999" inputmode="numeric" value="${esc(v.level ?? '')}" placeholder="opsional"></label>
        <label id="heroWrap">Jumlah hero<input name="heroes" type="number" min="0" max="999" inputmode="numeric" value="${esc(v.heroes ?? '')}" placeholder="opsional"></label>
        <label>Jumlah skin<input name="skins" type="number" min="0" max="9999" inputmode="numeric" value="${esc(v.skins ?? '')}" placeholder="opsional"></label>
        <label>Login via<select name="login" id="login">${opts(CFG.logins[v.game], v.login)}</select></label>
      </div>
      <label>Deskripsi<textarea name="descr" rows="4" maxlength="1500" placeholder="Skin langka, emblem, bind akun, alasan jual, dll.">${esc(v.descr)}</textarea></label>
      <span class="small" style="font-weight:500">Screenshot akun (maks. 5)</span>
      <div class="pics" id="pics"></div>
      <p class="err" id="lerr"></p><button class="btn pri" type="submit">${l ? 'Simpan perubahan' : 'Pasang sekarang'}</button></form>`);
    const g = $('#game');
    const syncGame = () => { $('#rank').innerHTML = opts(CFG.ranks[g.value], v.rank); $('#login').innerHTML = opts(CFG.logins[g.value], v.login); $('#heroWrap').classList.toggle('hide', g.value !== 'ML'); };
    g.onchange = syncGame; $('#heroWrap').classList.toggle('hide', v.game !== 'ML');
    function drawPics() {
      const all = [...keep.map((u) => ({ u, k: 1 })), ...fresh.map((u) => ({ u, k: 0 }))];
      $('#pics').innerHTML = all.map((p, i) => `<div class="pic"><img src="${esc(p.u)}" alt=""><button type="button" data-rm="${i}" aria-label="Hapus gambar">×</button></div>`).join('')
        + (all.length < 5 ? '<label class="addpic">+ Tambah<input type="file" accept="image/*" multiple hidden id="file"></label>' : '');
      const fi = $('#file');
      if (fi) fi.onchange = async () => {
        for (const file of [...fi.files].slice(0, 5 - keep.length - fresh.length)) {
          try { fresh.push(await shrink(file)); } catch (e) { $('#lerr').textContent = e.message; }
        }
        drawPics();
      };
      $('#pics').querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => { const i = +b.dataset.rm; if (i < keep.length) keep.splice(i, 1); else fresh.splice(i - keep.length, 1); drawPics(); });
    }
    drawPics();
    $('#lf').onsubmit = (e) => {
      e.preventDefault(); $('#lerr').textContent = '';
      const btn = $('#lf [type=submit]');
      busy(btn, async () => {
        btn.textContent = 'Menyimpan…';
        try {
          const body = { ...form($('#lf')), keepImages: keep, newImages: fresh };
          if (JSON.stringify(body).length > 4e6) throw new Error('Total gambar terlalu besar. Kurangi jumlah gambar.');
          await api(l ? 'PUT' : 'POST', l ? '/api/my/listings/' + l.id : '/api/my/listings', body);
          dlg.close(); toast(l ? 'Perubahan disimpan' : 'Akun berhasil dipasang'); dash();
        } catch (err) { $('#lerr').textContent = err.message; btn.textContent = l ? 'Simpan perubahan' : 'Pasang sekarang'; }
      });
    };
  }

  async function start() {
    try {
      CFG = CFG || await api('GET', '/api/config');
      me = (await api('GET', '/api/me')).seller;
      if (!me) return authView(location.hash === '#daftar' ? 'daftar' : 'masuk');
      if (me.banned) return authView('masuk', 'Akun penjual kamu diblokir admin.');
      dash();
    } catch (e) {
      root.innerHTML = `<div class="empty"><h3>Gagal memuat</h3><p class="mut">${esc(e.message)}</p><button class="btn" type="button" id="retry">Coba lagi</button></div>`;
      $('#retry').onclick = () => location.reload();
    }
  }
  start();
}
