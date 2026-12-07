{
  const { $, esc, rp, api, date, GAME } = P;
  const id = location.pathname.split('/').pop();
  async function load() {
    let l;
    try { l = await api('GET', '/api/listings/' + id); }
    catch (e) {
      $('#view').innerHTML = `<div class="empty" style="margin:32px 0"><h3>${e.status === 404 ? 'Akun tidak ditemukan' : 'Gagal memuat'}</h3><p class="mut">${esc(e.message)}</p><a class="btn" href="/">Lihat akun lain</a></div>`;
      return;
    }
    document.title = l.title + ' — Pidz Market';
    const specs = [
      ['Game', GAME[l.game]], ['Rank', l.rank], ['Level', l.level], l.game === 'ML' ? ['Jumlah hero', l.heroes] : null,
      ['Jumlah skin', l.skins], ['Login via', l.login],
    ].filter((s) => s && s[1] !== null && s[1] !== undefined && s[1] !== '');
    const msg = `Halo ${l.seller.name}, saya mau beli akun ${GAME[l.game]} "${l.title}" seharga ${rp(l.price)} di Pidz Market.\n${location.origin}/akun/${l.id}\nApakah masih ada?`;
    const pics = l.images.length ? l.images : null;
    $('#view').innerHTML = `<div class="detail">
      <div>
        <div class="gal-main">${pics ? `<img id="big" src="${esc(pics[0])}" alt="Screenshot akun">` : `<div class="cover ${l.game}" style="position:absolute;inset:0;margin:0;border-radius:0;font-size:64px">${esc(l.game)}</div>`}</div>
        ${pics && pics.length > 1 ? `<div class="gal-thumbs">${pics.map((p, i) => `<button type="button" data-i="${i}" class="${i ? '' : 'on'}" aria-label="Gambar ${i + 1}"><img src="${esc(p)}" alt=""></button>`).join('')}</div>` : ''}
      </div>
      <div>
        <span class="tag">${esc(GAME[l.game])}</span>
        <h1 style="font-size:clamp(24px,3.4vw,34px);margin:10px 0 6px">${esc(l.title)}</h1>
        <p class="price" style="font-size:28px;margin:0">${rp(l.price)}</p>
        <div class="specs">${specs.map(([k, v]) => `<div class="spec"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>
        ${l.descr ? `<p style="white-space:pre-wrap;margin:0 0 16px">${esc(l.descr)}</p>` : ''}
        <div class="box" style="padding:16px;margin-bottom:14px"><span class="mut small">Penjual</span><div style="font-weight:700">${esc(l.seller.name)}</div><div class="mut small">${esc(l.seller.city || 'Indonesia')} · gabung ${date(l.seller.since)}</div></div>
        ${l.status === 'aktif' && l.seller.wa
          ? `<a class="btn wa" id="waBtn" href="https://wa.me/${esc(l.seller.wa)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Beli lewat WhatsApp</a>
             <div class="note">Pembelian wajib lewat chat WhatsApp penjual. Pastikan detail akun sesuai sebelum bayar, dan gunakan rekber (rekening bersama) kalau ragu.</div>`
          : `<div class="sold">Akun ini sudah terjual</div>`}
      </div></div>`;
    document.querySelectorAll('.gal-thumbs button').forEach((b) => b.onclick = () => {
      $('#big').src = pics[+b.dataset.i];
      document.querySelectorAll('.gal-thumbs button').forEach((x) => x.classList.toggle('on', x === b));
    });
    const wa = $('#waBtn');
    if (wa) wa.addEventListener('click', () => {
      fetch('/api/listings/' + l.id + '/wa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {});
    });
  }
  load();
}
