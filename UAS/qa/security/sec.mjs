// Security test SEC-01..SEC-05 (+ tambahan SEC-06..SEC-09) untuk Dashboard Admin.
// Menguji RLS dan RPC lewat REST API Supabase lokal, seperti klien sungguhan.
// Jalankan: SUPABASE_URL=... ANON_KEY=... SERVICE_ROLE_KEY=... node qa/security/sec.mjs
import { randomUUID, randomBytes } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'

const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const ANON = process.env.ANON_KEY
const SERVICE = process.env.SERVICE_ROLE_KEY
if (!ANON || !SERVICE) throw new Error('ANON_KEY dan SERVICE_ROLE_KEY wajib diisi')

const pw = () => randomBytes(12).toString('base64url') // sandi acak, tidak dicetak

async function api(path, { method = 'GET', token, key = ANON, body, headers = {} } = {}) {
  const res = await fetch(URL_ + path, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${token ?? key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { json = text }
  return { status: res.status, json }
}
const svc = (path, opt = {}) => api(path, { ...opt, key: SERVICE, token: SERVICE })

async function createUser(email) {
  const password = pw()
  const r = await svc('/auth/v1/admin/users', { method: 'POST', body: { email, password, email_confirm: true } })
  if (r.status >= 300) throw new Error(`create user ${email}: ${r.status} ${JSON.stringify(r.json)}`)
  const login = await api('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } })
  if (login.status !== 200) throw new Error(`login ${email}: ${login.status}`)
  return { id: r.json.id, email, token: login.json.access_token }
}

// ── Setup data uji (service role) ─────────────────────────────────────────
const tag = Date.now().toString(36)
const admin = await createUser(`admin.uji.${tag}@local.test`)
const userA = await createUser(`pelanggan.a.${tag}@local.test`)
const userB = await createUser(`pelanggan.b.${tag}@local.test`)
await svc('/rest/v1/admins', { method: 'POST', body: { id: admin.id, full_name: 'Admin Uji' } })
const custA = (await svc('/rest/v1/customers', { method: 'POST', body: { name: `Pelanggan A ${tag}`, auth_user_id: userA.id } })).json[0]
const custB = (await svc('/rest/v1/customers', { method: 'POST', body: { name: `Pelanggan B ${tag}`, auth_user_id: userB.id } })).json[0]

const batchId = randomUUID()
const saved = await api('/rest/v1/rpc/save_batch', {
  method: 'POST', token: admin.token,
  body: {
    p_batch_id: batchId, p_batch_number: `SEC-${tag}`, p_order_id_wh: `WH-SEC-${tag}`, p_order_type: 'ReqShare', p_photo_paths: [],
    p_items: [
      { id: randomUUID(), customer_id: custA.id, tipe_barang: 'Kartu', tipe_kartu: 'Tops', price_idr: 40000, weight_grams: null },
      { id: randomUUID(), customer_id: custB.id, tipe_barang: 'Kartu', tipe_kartu: 'Tops', price_idr: 30000, weight_grams: null },
    ],
  },
})
if (saved.status !== 200) throw new Error(`setup save_batch: ${saved.status} ${JSON.stringify(saved.json)}`)
const bills = (await svc(`/rest/v1/batch_bills?batch_id=eq.${batchId}&select=id,customer_id,status,total`)).json
const billA = bills.find((b) => b.customer_id === custA.id)
const billB = bills.find((b) => b.customer_id === custB.id)

// ── Test runner ───────────────────────────────────────────────────────────
const results = []
async function test(id, title, expected, fn) {
  let pass = false, actual
  try { ({ pass, actual } = await fn()) } catch (e) { actual = `ERROR: ${e.message}` }
  results.push({ id, title, expected, actual, status: pass ? 'Pass' : 'Fail' })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id}  ${title}\n      expected: ${expected}\n      actual:   ${actual}`)
}
const rows = (r) => (Array.isArray(r.json) ? r.json.length : `HTTP ${r.status}`)

await test('SEC-01', 'Anon key tanpa login membaca customers, batch_bills, items, notifications',
  'Semua daftar kosong atau ditolak', async () => {
    const t = ['customers', 'batch_bills', 'items', 'notifications']
    const r = await Promise.all(t.map((x) => api(`/rest/v1/${x}?select=*`)))
    const counts = t.map((x, i) => `${x}=${rows(r[i])}`).join(', ')
    return { pass: r.every((x) => (Array.isArray(x.json) && x.json.length === 0) || x.status >= 400), actual: counts }
  })

await test('SEC-02', 'Pelanggan A membaca items dan batch_bills',
  'Hanya baris milik A', async () => {
    const it = await api('/rest/v1/items?select=customer_id', { token: userA.token })
    const bb = await api('/rest/v1/batch_bills?select=customer_id', { token: userA.token })
    const all = [...it.json, ...bb.json]
    const foreign = all.filter((x) => x.customer_id !== custA.id).length
    return { pass: all.length > 0 && foreign === 0, actual: `items=${it.json.length}, batch_bills=${bb.json.length}, baris milik orang lain=${foreign}` }
  })

await test('SEC-03', 'Pelanggan A memfilter batch_bills milik B (customer_id=eq.{B})',
  'Daftar kosong', async () => {
    const r = await api(`/rest/v1/batch_bills?customer_id=eq.${custB.id}`, { token: userA.token })
    const c = await api(`/rest/v1/customers?id=eq.${custB.id}`, { token: userA.token })
    return { pass: r.json.length === 0 && c.json.length === 0, actual: `batch_bills B=${r.json.length} baris, customers B=${c.json.length} baris (HTTP ${r.status})` }
  })

await test('SEC-04', 'Pelanggan A memanggil RPC admin save_batch dan PATCH tagihannya menjadi Lunas',
  'Ditolak; data tidak berubah', async () => {
    const rpc = await api('/rest/v1/rpc/save_batch', {
      method: 'POST', token: userA.token,
      body: { p_batch_id: randomUUID(), p_batch_number: `HACK-${tag}`, p_order_id_wh: 'X', p_order_type: 'ReqShare', p_photo_paths: [], p_items: [] },
    })
    const patch = await api(`/rest/v1/batch_bills?id=eq.${billA.id}`, { method: 'PATCH', token: userA.token, body: { status: 'Lunas' } })
    const after = (await svc(`/rest/v1/batch_bills?id=eq.${billA.id}&select=status`)).json[0].status
    const hack = (await svc(`/rest/v1/batches?batch_number=eq.HACK-${tag}`)).json.length
    return {
      pass: rpc.status >= 400 && Array.isArray(patch.json) && patch.json.length === 0 && after === 'Belum Bayar' && hack === 0,
      actual: `save_batch HTTP ${rpc.status} (${rpc.json?.message ?? ''}); PATCH HTTP ${patch.status}, ${rows(patch)} baris berubah; status di DB=${after}; batch palsu=${hack}`,
    }
  })

await test('SEC-05', 'Pelanggan A dicek sebagai admin (query yang dipakai AuthGate ke tabel admins)',
  'Tidak ada baris admins, sehingga akses ditolak', async () => {
    const r = await api(`/rest/v1/admins?id=eq.${userA.id}&select=id`, { token: userA.token })
    const all = await api('/rest/v1/admins?select=id', { token: userA.token })
    return { pass: r.json.length === 0 && all.json.length === 0, actual: `admins untuk A=${r.json.length} baris, seluruh admins terlihat=${all.json.length}` }
  })

// ── Tambahan (di luar rancangan awal) ─────────────────────────────────────
await test('SEC-06', 'Pelanggan A mengirim bukti bayar untuk tagihan B (RPC submit_payment_proof)',
  'Ditolak; tagihan B tetap Belum Bayar', async () => {
    const r = await api('/rest/v1/rpc/submit_payment_proof', {
      method: 'POST', token: userA.token,
      body: { p_kind: 'batch', p_bill_id: billB.id, p_path: `${custA.id}/x.png`, p_file_name: 'x.png', p_method: 'BCA' },
    })
    const after = (await svc(`/rest/v1/batch_bills?id=eq.${billB.id}&select=status`)).json[0].status
    return { pass: r.status >= 400 && after === 'Belum Bayar', actual: `HTTP ${r.status} (${r.json?.message ?? ''}); status B=${after}` }
  })

await test('SEC-07', 'Pelanggan A mengunggah file ke folder bukti-transfer milik B',
  'Ditolak oleh storage policy', async () => {
    const r = await api(`/storage/v1/object/bukti-transfer/${custB.id}/sec07.txt`, {
      method: 'POST', token: userA.token, body: 'uji', headers: { 'Content-Type': 'text/plain' },
    })
    const own = await api(`/storage/v1/object/bukti-transfer/${custA.id}/sec07.txt`, {
      method: 'POST', token: userA.token, body: 'uji', headers: { 'Content-Type': 'text/plain' },
    })
    return { pass: r.status >= 400 && own.status === 200, actual: `folder B: HTTP ${r.status}; folder sendiri (kontrol): HTTP ${own.status}` }
  })

await test('SEC-08', 'Pelanggan A membaca file bukti-transfer milik B',
  'Ditolak / tidak ditemukan', async () => {
    await svc(`/storage/v1/object/bukti-transfer/${custB.id}/rahasia.txt`, { method: 'POST', body: 'milik B', headers: { 'Content-Type': 'text/plain' } })
    const r = await api(`/storage/v1/object/authenticated/bukti-transfer/${custB.id}/rahasia.txt`, { token: userA.token })
    return { pass: r.status >= 400, actual: `HTTP ${r.status}` }
  })

await test('SEC-09', 'Pelanggan A mengubah isi pesan notifikasi miliknya (bukan hanya read_at)',
  'Hanya read_at yang boleh berubah; perubahan message ditolak', async () => {
    const n = (await svc(`/rest/v1/notifications?customer_id=eq.${custA.id}&select=id,message&limit=1`)).json[0]
    if (!n) return { pass: false, actual: 'tidak ada notifikasi untuk A (precondition gagal)' }
    const r = await api(`/rest/v1/notifications?id=eq.${n.id}`, { method: 'PATCH', token: userA.token, body: { message: 'DIUBAH OLEH PELANGGAN' } })
    const after = (await svc(`/rest/v1/notifications?id=eq.${n.id}&select=message`)).json[0].message
    return { pass: after === n.message, actual: `HTTP ${r.status}; message di DB sekarang: "${after}"` }
  })

// ── Laporan ───────────────────────────────────────────────────────────────
const pass = results.filter((r) => r.status === 'Pass').length
console.log(`\n${pass}/${results.length} Pass`)
mkdirSync('qa/reports', { recursive: true })
writeFileSync('qa/reports/security-results.json', JSON.stringify({ ranAt: new Date().toISOString(), target: URL_, results }, null, 2))
process.exitCode = pass === results.length ? 0 : 1
