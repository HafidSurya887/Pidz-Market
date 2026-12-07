{
  const { $, esc, rp, api, cover } = P;
  const f = { game: new URLSearchParams(location.search).get('game') || '', q: '', sort: 'new' };
  let timer, seq = 0;
  async function load() {
    const my = ++seq;
    const qs = new URLSearchParams({ game: f.game, q: f.q, sort: f.sort });
    try {
      const { items } = await api('GET', '/api/listings?' + qs);
      if (my !== seq) return;
      $('#grid').innerHTML = items.length ? items.map((l) => `<a class="card" href="/akun/${l.id}">${cover(l)}
        <div class="info"><span class="t">${esc(l.title)}</span>
        <span class="mut small">${[l.rank, l.game === 'ML' && l.heroes != null ? l.heroes + ' hero' : '', l.skins != null ? l.skins + ' skin' : ''].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</span>
        <div class="row"><span class="price">${rp(l.price)}</span><span class="mut small">${esc(l.seller.name)}</span></div></div></a>`).join('')
        : `<div class="empty"><h3>Belum ada akun yang cocok</h3><p class="mut">Coba kata kunci lain, atau lihat semua game.</p></div>`;
    } catch (e) {
      $('#grid').innerHTML = `<div class="empty"><h3>Gagal memuat</h3><p class="mut">${esc(e.message)}</p><button class="btn" id="retry" type="button">Coba lagi</button></div>`;
      $('#retry').onclick = load;
    }
  }
  function syncChips() { document.querySelectorAll('[data-g]').forEach((b) => b.classList.toggle('on', b.dataset.g === f.game)); }
  $('#chips').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (!b) return; f.game = b.dataset.g; syncChips(); load(); });
  $('#q').addEventListener('input', (e) => { f.q = e.target.value; clearTimeout(timer); timer = setTimeout(load, 250); });
  $('#sort').addEventListener('change', (e) => { f.sort = e.target.value; load(); });
  syncChips(); load();
}
