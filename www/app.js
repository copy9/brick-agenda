'use strict';
// Brick Agenda: app local (Windows via Electron, Android via Capacitor). Dados ficam no próprio aparelho (IndexedDB).
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = n => (n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = s => { s = String(s || '').replace(/[^\d,.-]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const v = parseFloat(s); return isFinite(v) ? Math.max(0, v) : 0; };
const fmtIn = v => v ? String(v).replace('.', ',') : '';
const STL = { mira: 'Na mira', comprado: 'Comprado', vendido: 'Vendido' };
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let items = [], filt = 'todos', editId = null, img = null, undo = null;
const vis = () => items.filter(i => !i.apagado);

function toast(t, u) { $('msgT').textContent = t; undo = u || null; $('msgB').hidden = !u; $('msg').classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => $('msg').classList.remove('on'), u ? 6000 : 3000); }
$('msgB').onclick = () => { if (undo) { undo(); undo = null; $('msg').classList.remove('on'); } };

/* ---------- banco no aparelho (IndexedDB) ---------- */
const dbP = new Promise((ok, no) => {
  const r = indexedDB.open('brick-agenda', 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('produtos', { keyPath: 'id' }); d.createObjectStore('imagens'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function tx(store, mode, fn) {
  const d = await dbP;
  return new Promise((ok, no) => { const t = d.transaction(store, mode), s = t.objectStore(store); const req = fn(s); t.oncomplete = () => ok(req?.result); t.onerror = () => no(t.error); });
}
const db = {
  list: () => tx('produtos', 'readonly', s => s.getAll()),
  put: p => tx('produtos', 'readwrite', s => s.put(p)),
  del: id => tx('produtos', 'readwrite', s => s.delete(id)),
  putImg: (id, blob) => tx('imagens', 'readwrite', s => s.put(blob, id)),
  getImg: id => tx('imagens', 'readonly', s => s.get(id)),
  delImg: id => tx('imagens', 'readwrite', s => s.delete(id)),
  imgKeys: () => tx('imagens', 'readonly', s => s.getAllKeys())
};
navigator.storage?.persist?.().catch(() => {});

// URLs das fotos (blob:) criadas sob demanda
const urlCache = new Map();
async function imgUrl(id) {
  if (!id) return '';
  if (urlCache.has(id)) return urlCache.get(id);
  const b = await db.getImg(id); if (!b) return '';
  const u = URL.createObjectURL(b); urlCache.set(id, u); return u;
}
async function cleanImages() { // apaga fotos que nenhum produto usa
  const used = new Set(vis().map(i => i.imgId).filter(Boolean)); if (img?.id) used.add(img.id);
  for (const k of await db.imgKeys()) if (!used.has(k)) { await db.delImg(k); urlCache.delete(k); }
}

/* ---------- acesso à internet sem bloqueio de CORS ---------- */
const UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';
const b64ToBlob = (b64, type) => { const bin = atob(b64), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type }); };
const capHttp = () => window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.CapacitorHttp;
async function getText(url) {
  if (window.brick?.getText) return window.brick.getText(url, UA);                  // Windows (Electron)
  const h = capHttp();
  if (h) { const r = await h.get({ url, headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' }, responseType: 'text' }); return { status: r.status, text: String(r.data || ''), url: r.url || url }; }
  const r = await fetch(url); return { status: r.status, text: await r.text(), url: r.url }; // navegador comum (costuma bloquear)
}
async function getImage(url) {
  if (window.brick?.getImage) { const r = await window.brick.getImage(url, UA); return r ? b64ToBlob(r.b64, r.type) : null; }
  const h = capHttp();
  if (h) { const r = await h.get({ url, headers: { 'User-Agent': UA }, responseType: 'blob' }); const type = (r.headers?.['Content-Type'] || r.headers?.['content-type'] || 'image/jpeg').split(';')[0]; return r.status < 300 && r.data ? b64ToBlob(r.data, type) : null; }
  const r = await fetch(url); return r.ok ? r.blob() : null;
}
function parseAd(html, base) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const m = (...names) => { for (const n of names) { const e = doc.querySelector(`meta[property="${n}"],meta[name="${n}"]`); if (e?.content) return e.content.trim(); } return ''; };
  let titulo = (m('og:title', 'twitter:title') || doc.title || '').replace(/\s*[|–-]\s*(OLX|Facebook|Marketplace).*$/i, '').trim();
  const desc = m('og:description', 'description');
  let preco = num(m('product:price:amount', 'og:price:amount'));
  if (!preco) { const x = (titulo + ' ' + desc).match(/R\$\s?([\d.]+(?:,\d{2})?)/); if (x) preco = num(x[1]); }
  if (!preco) { // OLX guarda dados em JSON dentro da página
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) { try { const j = JSON.parse(s.textContent); const o = [].concat(j).find(x => x?.offers); if (o) { preco = num(String(o.offers.price ?? o.offers[0]?.price ?? '')); break; } } catch (e) {} }
  }
  let foto = m('og:image', 'og:image:url', 'twitter:image');
  try { if (foto) foto = new URL(foto, base).href; } catch (e) { foto = ''; }
  if (/^(log ?in|entrar|facebook)$/i.test(titulo)) titulo = '';
  titulo = titulo.replace(/^Marketplace\s*[-–]\s*/i, '');
  return { titulo, preco, foto };
}

/* ---------- foto ---------- */
function shrink(blob, max = 1000, q = .8) { return new Promise((ok, no) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(b => b ? ok(b) : no(), 'image/jpeg', q); }; im.onerror = () => { URL.revokeObjectURL(u); no(); }; im.src = u; }); }
async function takeImage(file) {
  if (!file || !/^image\//.test(file.type)) { toast('Isso não parece uma imagem'); return; }
  try { const b = await shrink(file); img = { blob: b, src: URL.createObjectURL(b) }; showDrop(); } catch (e) { toast('Não consegui ler essa imagem'); }
}
function showDrop() {
  const d = $('drop'); d.querySelectorAll('img,.x').forEach(n => n.remove());
  $('dropTxt').hidden = !!img;
  if (img) {
    const i = document.createElement('img'); i.src = img.src; i.alt = 'Foto do produto'; d.appendChild(i);
    const x = document.createElement('button'); x.type = 'button'; x.className = 'sm x'; x.textContent = 'Trocar foto'; x.onclick = e => { e.stopPropagation(); img = null; showDrop(); }; d.appendChild(x);
  }
}
async function storeImage() {
  if (!img) return null;
  if (!img.blob) return img.id || null;
  const id = newId('i'); await db.putImg(id, img.blob); return id;
}
$('drop').onclick = () => $('iFile').click();
$('drop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('iFile').click(); } };
$('iFile').onchange = e => { takeImage(e.target.files[0]); e.target.value = ''; };
$('drop').ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); takeImage(e.dataTransfer.files[0]); };
document.addEventListener('paste', e => {
  const f = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (f) { e.preventDefault(); takeImage(f.getAsFile()); }
});

/* ---------- buscar pelo link ---------- */
function guessName(u) {
  try { const url = new URL(u.trim()); if (/olx\./.test(url.hostname)) { const seg = url.pathname.split('/').filter(Boolean).pop() || ''; const t = seg.replace(/-?\d{6,}$/, '').replace(/-/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : ''; } } catch (e) {}
  return '';
}
const cleanLink = u => { const m = u.match(/https?:\/\/\S+/i); return m ? m[0] : u; }; // o "compartilhar" do celular manda texto + link
let lastFetched = '';
async function buscar() {
  const u = cleanLink($('iLink').value.trim()); $('iLink').value = u;
  if (!/^https?:\/\//i.test(u)) { $('buscaMsg').textContent = 'Cole um link que comece com https://'; return; }
  lastFetched = u;
  $('buscaMsg').innerHTML = '<span class="spin"></span> Buscando foto e dados do anúncio…'; $('bBuscar').disabled = true;
  const got = [];
  try {
    const r = await getText(u);
    const ad = parseAd(r.text, r.url || u);
    if (ad.titulo && !$('iNome').value) { $('iNome').value = ad.titulo; got.push('nome'); }
    if (ad.preco && !$('iCompra').value) { $('iCompra').value = fmtIn(ad.preco); got.push('preço'); live(); }
    if (ad.foto && !img?.blob) {
      try { const b = await getImage(ad.foto); if (b && /^image\//.test(b.type)) { const s = await shrink(b); img = { blob: s, src: URL.createObjectURL(s) }; showDrop(); got.push('foto'); } } catch (e) {}
    }
  } catch (e) {}
  if (!$('iNome').value) { const g = guessName(u); if (g) { $('iNome').value = g; got.push('nome'); } }
  $('buscaMsg').textContent = got.length ? 'Preenchido pelo anúncio: ' + got.join(', ') + '.' :
    'O site não liberou os dados desse anúncio. Cole a foto (ou um print) e preencha à mão.';
  $('bBuscar').disabled = false;
}
$('bBuscar').onclick = buscar;
$('iLink').addEventListener('paste', () => setTimeout(() => { if ($('iLink').value.trim() !== lastFetched) buscar(); }, 50));
$('iLink').addEventListener('change', () => { const v = $('iLink').value.trim(); if (v && v !== lastFetched) buscar(); });

/* ---------- formulário ---------- */
function live() {
  const c = num($('iCompra').value), v = num($('iVenda').value), p = num($('iProp').value), l = v - c;
  $('lLucro').textContent = brl(l); $('lLucro').className = 'big ' + (l > 0 ? 'pos' : l < 0 ? 'neg' : '');
  $('lMarg').textContent = c > 0 && v ? `(${Math.round(l / c * 100)}% sobre a compra)` : '';
  $('lProp').textContent = p > 0 ? `Se aceitarem a proposta de ${brl(p)}: lucro de ${brl(v - p)}${c > p ? ` (desconto de ${brl(c - p)})` : ''}` : '';
}
['iCompra', 'iVenda', 'iProp'].forEach(i => $(i).addEventListener('input', live));
function resetForm() { $('f').reset(); editId = null; img = null; lastFetched = ''; $('buscaMsg').textContent = ''; showDrop(); live(); $('fTitle').textContent = 'Adicionar produto'; $('bSave').textContent = 'Salvar na agenda'; $('bCancel').hidden = true; }
$('bCancel').onclick = resetForm;
$('f').addEventListener('submit', async e => {
  e.preventDefault();
  $('bSave').disabled = true;
  const wasEdit = !!editId;
  try {
    const old = items.find(x => x.id === editId);
    const imgId = await storeImage(), now = Date.now();
    const it = { id: editId || newId('p'), link: $('iLink').value.trim(), nome: $('iNome').value.trim(), compra: num($('iCompra').value), proposta: num($('iProp').value), venda: num($('iVenda').value), status: $('iStatus').value, data: $('iData').value, nota: $('iNota').value.trim(), imgId, criado: old?.criado || now, atualizado: now, dirty: 1 };
    await db.put(it);
    const i = items.findIndex(x => x.id === it.id); i < 0 ? items.unshift(it) : items[i] = it;
    resetForm(); render(); cleanImages(); syncSoon(); toast(wasEdit ? 'Produto atualizado' : 'Produto salvo na agenda');
  } catch (err) { toast('Não consegui salvar. Tente de novo.'); }
  $('bSave').disabled = false;
});
async function edit(id) {
  const it = items.find(x => x.id === id); if (!it) return; editId = id;
  $('iLink').value = it.link || ''; lastFetched = it.link || ''; $('iNome').value = it.nome || '';
  $('iCompra').value = fmtIn(it.compra); $('iProp').value = fmtIn(it.proposta); $('iVenda').value = fmtIn(it.venda);
  $('iStatus').value = it.status || 'mira'; $('iData').value = it.data || ''; $('iNota').value = it.nota || '';
  img = it.imgId ? { id: it.imgId, src: await imgUrl(it.imgId) } : null; showDrop(); live();
  $('fTitle').textContent = 'Editar produto'; $('bSave').textContent = 'Salvar alterações'; $('bCancel').hidden = false;
  $('f').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
}

/* ---------- lista ---------- */
const fmtData = d => { if (!d) return ''; const [, m, dd] = d.split('-'); return `${dd}/${m}`; };
async function render() {
  const q = $('q').value.toLowerCase().trim();
  const all = vis();
  const list = all.filter(i => (filt === 'todos' || i.status === filt) && (!q || ((i.nome || '') + ' ' + (i.nota || '')).toLowerCase().includes(q))).sort((a, b) => (b.criado || 0) - (a.criado || 0));
  const ab = all.filter(i => i.status !== 'vendido'), cp = all.filter(i => i.status === 'comprado'), vd = all.filter(i => i.status === 'vendido');
  $('sLucro').textContent = brl(ab.reduce((s, i) => s + (i.venda - i.compra), 0));
  $('sInv').textContent = brl(cp.reduce((s, i) => s + i.compra, 0));
  $('sReal').textContent = brl(vd.reduce((s, i) => s + (i.venda - i.compra), 0));
  $('sQtd').textContent = all.length;
  if (!list.length) { $('grid').innerHTML = `<div class="empty" style="grid-column:1/-1">${all.length ? 'Nenhum produto neste filtro.' : 'Sua agenda está vazia. Cole o link do primeiro achado lá em cima.'}</div>`; return; }
  const urls = await Promise.all(list.map(i => imgUrl(i.imgId).catch(() => '')));
  $('grid').innerHTML = list.map((i, n) => {
    const l = i.venda - i.compra, st = STL[i.status] ? i.status : 'mira', lk = /^https?:\/\//i.test(i.link || '') ? i.link : '';
    const site = lk ? (/olx\./i.test(lk) ? 'OLX' : /facebook|fb\./i.test(lk) ? 'Marketplace' : 'anúncio') : '';
    return `<article class="tag">
      <div class="ph">${urls[n] ? `<img src="${esc(urls[n])}" alt="${esc(i.nome)}" loading="lazy">` : 'sem foto'}</div>
      <div class="bd">
        <span class="st ${st}">${STL[st]}${i.data ? ' · ' + esc(fmtData(i.data)) : ''}</span>
        <h3>${esc(i.nome) || 'Sem nome'}</h3>
        <div class="prices"><s>${brl(i.compra)}</s><b>${brl(i.venda)}</b></div>
        <div class="profit ${l > 0 ? 'pos' : l < 0 ? 'neg' : ''}">${l >= 0 ? '+' : ''}${brl(l)} ${i.compra > 0 ? `(${Math.round(l / i.compra * 100)}%)` : ''}</div>
        ${i.proposta > 0 && st === 'mira' ? `<div class="offer">Proposta <b>${brl(i.proposta)}</b> · lucro <b class="${i.venda - i.proposta >= 0 ? 'pos' : 'neg'}">${brl(i.venda - i.proposta)}</b></div>` : ''}
        ${i.nota ? `<p class="note">${esc(i.nota)}</p>` : ''}
        <div class="acts">${lk ? `<a href="${esc(lk)}" target="_blank" rel="noopener noreferrer">Abrir no ${site} ↗</a>` : ''}
          <button type="button" class="ghost sm" data-a="st" data-id="${esc(i.id)}">${st === 'mira' ? 'Comprei' : st === 'comprado' ? 'Vendi' : 'Reabrir'}</button>
          <button type="button" class="ghost sm" data-a="ed" data-id="${esc(i.id)}">Editar</button>
          <button type="button" class="ghost sm" data-a="rm" data-id="${esc(i.id)}" aria-label="Excluir ${esc(i.nome)}">Excluir</button></div>
      </div></article>`;
  }).join('');
}
$('grid').addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b) return; const it = items.find(x => x.id === b.dataset.id); if (!it) return;
  try {
    if (b.dataset.a === 'ed') edit(it.id);
    else if (b.dataset.a === 'st') {
      const nx = { mira: 'comprado', comprado: 'vendido', vendido: 'mira' }[it.status] || 'comprado';
      Object.assign(it, { status: nx, atualizado: Date.now(), dirty: 1 }); await db.put(it); render(); syncSoon(); toast('Marcado como ' + STL[nx].toLowerCase());
    } else if (b.dataset.a === 'rm') {
      Object.assign(it, { apagado: true, atualizado: Date.now(), dirty: 1 }); await db.put(it); render(); syncSoon();
      toast('Produto excluído', async () => { Object.assign(it, { apagado: false, atualizado: Date.now(), dirty: 1 }); await db.put(it); render(); syncSoon(); });
      setTimeout(() => { if (it.apagado) cleanImages(); }, 7000);
    }
  } catch (err) { toast('Não deu certo. Tente de novo.'); }
});
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filt = b.dataset.f; $('tabs').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); render(); });
$('q').addEventListener('input', render);

/* ---------- backup: levar a agenda de um aparelho para o outro ---------- */
const blobToB64 = b => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(b); });
$('bExport').onclick = async () => {
  try {
    const imagens = {};
    for (const i of vis()) if (i.imgId) { const b = await db.getImg(i.imgId); if (b) imagens[i.imgId] = { type: b.type, b64: await blobToB64(b) }; }
    const json = JSON.stringify({ app: 'brick-agenda', versao: 1, exportado: Date.now(), produtos: vis().map(({ dirty, ...x }) => x), imagens });
    const d = new Date(), nome = `brick-agenda-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    if (window.brick?.saveFile) { const ok = await window.brick.saveFile(nome, json); if (ok) toast('Backup salvo'); return; }
    const P = window.Capacitor?.Plugins;
    if (P?.Filesystem && P?.Share) { // Android: salva e abre o menu Compartilhar (WhatsApp, Drive, e-mail…)
      const w = await P.Filesystem.writeFile({ path: nome, data: json, directory: 'CACHE', encoding: 'utf8' });
      await P.Share.share({ title: 'Backup Brick Agenda', files: [w.uri] }); return;
    }
    const file = new File([json], nome, { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Backup salvo');
  } catch (e) { if (!/cancel|abort/i.test(String(e?.message || e?.name || ''))) toast('Não consegui exportar'); }
};
$('bImport').onclick = () => $('iImport').click();
$('iImport').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    if (j.app !== 'brick-agenda' || !Array.isArray(j.produtos)) throw 0;
    let novos = 0, atual = 0;
    for (const p of j.produtos) {
      if (!p || typeof p.id !== 'string') continue;
      const cur = items.find(x => x.id === p.id);
      if (cur && (cur.atualizado || 0) >= (p.atualizado || 0)) continue; // mantém a versão mais nova
      if (p.imgId && j.imagens?.[p.imgId]) { const im = j.imagens[p.imgId]; if (/^image\//.test(im.type)) await db.putImg(p.imgId, b64ToBlob(im.b64, im.type)); }
      const clean = { id: p.id, link: String(p.link || ''), nome: String(p.nome || ''), compra: num(p.compra), proposta: num(p.proposta), venda: num(p.venda), status: STL[p.status] ? p.status : 'mira', data: /^\d{4}-\d{2}-\d{2}$/.test(p.data || '') ? p.data : '', nota: String(p.nota || ''), imgId: p.imgId || null, criado: +p.criado || Date.now(), atualizado: +p.atualizado || Date.now(), dirty: 1 };
      await db.put(clean); cur ? (Object.assign(cur, clean), atual++) : (items.push(clean), novos++);
    }
    render(); syncSoon(); toast(`Importado: ${novos} novos, ${atual} atualizados`);
  } catch (err) { toast('Esse arquivo não é um backup da Brick Agenda'); }
};

/* ---------- abrir links do anúncio fora do app ---------- */
document.addEventListener('click', e => {
  const a = e.target.closest('a[target=_blank]'); if (!a) return;
  if (window.brick?.openExternal) { e.preventDefault(); window.brick.openExternal(a.href); }
  else if (window.Capacitor?.Plugins?.Browser) { e.preventDefault(); window.Capacitor.Plugins.Browser.open({ url: a.href }); }
});

/* ---------- sincronização entre aparelhos (Supabase) ---------- */
const CFG = window.BRICK_CONFIG || {};
let sb = null, user = null, syncing = false, again = false, syncT = null;
const LS = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
const uploaded = new Set(JSON.parse(LS.get('brick-up') || '[]'));
const saveUploaded = () => LS.set('brick-up', JSON.stringify([...uploaded]));
const hhmm = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function syncStatus(t, bad) { $('syncTxt').textContent = t; $('syncTxt').classList.toggle('bad', !!bad); }
function syncSoon() { if (!user) return; clearTimeout(syncT); syncT = setTimeout(sync, 800); }
async function sync() {
  if (!sb || !user) return;
  if (syncing) { again = true; return; }
  if (!navigator.onLine) { syncStatus('Sem internet: sincroniza quando voltar', true); return; }
  syncing = true; syncStatus('Sincronizando…');
  try {
    // 1. baixa o que está na nuvem e fica com a versão mais nova de cada produto
    const { data: rows, error } = await sb.from('produtos').select('id,dados,atualizado,apagado');
    if (error) throw error;
    let changed = false;
    for (const r of rows || []) {
      const cur = items.find(x => x.id === r.id);
      if (cur && (cur.atualizado || 0) >= r.atualizado) { if (cur.atualizado === r.atualizado && cur.dirty) { cur.dirty = 0; await db.put(cur); } continue; }
      const d = r.dados || {};
      const it = { id: r.id, link: String(d.link || ''), nome: String(d.nome || ''), compra: num(d.compra), proposta: num(d.proposta), venda: num(d.venda), status: STL[d.status] ? d.status : 'mira', data: /^\d{4}-\d{2}-\d{2}$/.test(d.data || '') ? d.data : '', nota: String(d.nota || ''), imgId: /^[\w-]{4,40}$/.test(d.imgId || '') ? d.imgId : null, criado: +d.criado || r.atualizado, atualizado: r.atualizado, apagado: !!r.apagado, dirty: 0 };
      if (it.imgId && !it.apagado && !(await db.getImg(it.imgId))) {
        const { data: blob } = await sb.storage.from('fotos').download(`${user.id}/${it.imgId}.jpg`);
        if (blob) { await db.putImg(it.imgId, blob.type ? blob : new Blob([blob], { type: 'image/jpeg' })); uploaded.add(it.imgId); }
      }
      await db.put(it); cur ? Object.assign(cur, it) : items.push(it); changed = true;
    }
    // 2. envia fotos e produtos alterados neste aparelho
    const dirty = items.filter(i => i.dirty); let fotoErr = '';
    for (const i of dirty) if (i.imgId && !i.apagado && !uploaded.has(i.imgId)) {
      const b = await db.getImg(i.imgId);
      // foto com problema não pode travar o envio dos produtos
      if (b) { const { error: e } = await sb.storage.from('fotos').upload(`${user.id}/${i.imgId}.jpg`, b, { contentType: b.type || 'image/jpeg', upsert: true }); if (e) { console.warn('foto', e); fotoErr = e.message || String(e); continue; } }
      uploaded.add(i.imgId); saveUploaded();
    }
    if (dirty.length) {
      const up = dirty.map(({ dirty: _, apagado, ...d }) => ({ id: d.id, dados: d, atualizado: d.atualizado, apagado: !!apagado }));
      const { error: e } = await sb.from('produtos').upsert(up, { onConflict: 'user_id,id' }); if (e) throw e;
      for (const i of dirty) { i.dirty = 0; await db.put(i); }
    }
    saveUploaded();
    if (changed) { render(); cleanImages(); }
    syncStatus('Sincronizado às ' + hhmm() + (fotoErr ? ' (fotos não enviadas: ' + fotoErr + ')' : ''), !!fotoErr);
  } catch (e) {
    console.warn('sync', e);
    syncStatus(navigator.onLine ? 'Erro ao sincronizar: ' + String(e?.message || e).slice(0, 140) : 'Sem internet: sincroniza quando voltar', true);
  }
  syncing = false;
  if (again) { again = false; syncSoon(); }
}
async function onUser(u) {
  user = u || null;
  $('bConta').textContent = user ? 'Conta' : 'Entrar e sincronizar';
  if (!user) { syncStatus('Só neste aparelho. Entre para sincronizar com os outros.'); return; }
  if (LS.get('brick-uid') !== user.id) { // primeira vez nesta conta: manda tudo o que já existe aqui
    for (const i of items) { i.dirty = 1; await db.put(i); }
    uploaded.clear(); saveUploaded(); LS.set('brick-uid', user.id);
  }
  sync();
}
function initSync() {
  if (!CFG.supabaseUrl || !CFG.supabaseKey || !window.supabase) { $('syncBox').hidden = true; $('bConta').hidden = true; return; }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  sb.auth.getSession().then(({ data }) => onUser(data.session?.user));
  sb.auth.onAuthStateChange((ev, ses) => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') { if ((ses?.user?.id || null) !== (user?.id || null)) onUser(ses?.user); } });
  setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 60000);
  window.addEventListener('online', sync);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
}
// janela de login
function openConta() {
  $('dlg').hidden = false; $('dlgErr').textContent = '';
  $('dlgIn').hidden = !!user; $('dlgOut').hidden = !user;
  if (user) $('dlgEmail').textContent = user.email || ''; else $('lEmail').focus();
}
$('bConta').onclick = openConta;
$('dlgClose').onclick = () => { $('dlg').hidden = true; };
$('dlg').addEventListener('click', e => { if (e.target === $('dlg')) $('dlg').hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('dlg').hidden = true; });
async function auth(criar) {
  const email = $('lEmail').value.trim(), password = $('lSenha').value;
  if (!email || password.length < 6) { $('dlgErr').textContent = 'Digite o e-mail e uma senha com pelo menos 6 caracteres.'; return; }
  $('dlgErr').textContent = 'Aguarde…';
  try {
    const r = criar ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
    if (r.error) throw r.error;
    if (criar && !r.data.session) { $('dlgErr').textContent = 'Conta criada. Abra o e-mail de confirmação que chegou, clique no link e depois volte aqui e toque em Entrar.'; return; }
    $('lSenha').value = ''; $('dlg').hidden = true; toast('Conectado. Sincronizando…');
  } catch (e) {
    const m = String(e.message || '');
    $('dlgErr').textContent = /invalid login/i.test(m) ? 'E-mail ou senha incorretos.' : /not confirmed/i.test(m) ? 'Confirme o e-mail primeiro (veja sua caixa de entrada).' : /already registered/i.test(m) ? 'Esse e-mail já tem conta. Toque em Entrar.' : (!navigator.onLine || /fetch|network/i.test(m)) ? 'Sem conexão com o servidor. Confira a internet.' : 'Não deu certo: ' + m;
  }
}
$('fConta').addEventListener('submit', e => { e.preventDefault(); auth(false); });
$('bCriar').onclick = () => auth(true);
$('bLogout').onclick = async () => { await sb.auth.signOut().catch(() => {}); $('dlg').hidden = true; toast('Você saiu. A agenda continua salva neste aparelho.'); };
$('bSyncNow').onclick = () => { $('dlg').hidden = true; sync(); };

/* ---------- link vindo do botão Compartilhar do Android ---------- */
let lastShared = '';
window.brickReceiveShare = text => {
  text = cleanLink(String(text || '')); if (!text || text === lastShared) return; lastShared = text;
  resetForm(); $('iLink').value = text; buscar(); $('f').scrollIntoView();
};

(async () => { try { items = await db.list(); } catch (e) { toast('Não consegui abrir os dados do aparelho'); } live(); render(); initSync(); if (window.__brickShared) window.brickReceiveShare(window.__brickShared); })();
}
