// Automated functional test Dashboard Admin (Playwright), lanjutan.
// Mencakup TC-05, TC-08 s.d. TC-16 dari Tabel 2.4. Test berjalan berurutan
// karena saling bergantung (batch → pembayaran → box → pajak).
// Pelanggan: A = "Pelanggan Uji A" (punya akun login), B = "Bunga Lestari",
// C = "Citra Wulandari". Langkah prasyarat yang bukan bagian dari test case
// (pelanggan mengunggah bukti bayar, batch pajak) dikerjakan lewat API.
// Butuh env yang sama dengan admin-dashboard.spec.ts, plus ANON_KEY.
import { test, expect, type Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const ADMIN = 'admin.uji@local.test'
const CUSTOMER = 'pelanggan.uji@local.test'
const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SERVICE = process.env.SERVICE_ROLE_KEY ?? ''
const ANON = process.env.ANON_KEY ?? ''
const EVIDENCE = 'reports/evidence'
const A = 'Pelanggan Uji A'
const B = 'Bunga Lestari'
const C = 'Citra Wulandari'

// 1x1 PNG sebagai bukti transfer palsu.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

type Opts = { method?: string; token?: string; body?: unknown; raw?: Buffer; type?: string }
async function api(path: string, { method = 'GET', token, body, raw, type }: Opts = {}) {
  const res = await fetch(`${URL_}${path}`, {
    method,
    headers: {
      apikey: token ? ANON : SERVICE,
      Authorization: `Bearer ${token ?? SERVICE}`,
      'Content-Type': type ?? 'application/json',
      Prefer: 'return=representation',
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  })
  const text = await res.text()
  let json: unknown = null
  try { json = text ? JSON.parse(text) : null } catch { json = text }
  return { status: res.status, json: json as any }
}
const db = async (path: string) => (await api(`/rest/v1/${path}`)).json

async function jwt(email: string, password: string) {
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  return (await r.json()).access_token as string
}

async function customerId(name: string) {
  return (await db(`customers?name=eq.${encodeURIComponent(name)}&select=id`))[0].id as string
}

// Prasyarat: unggah bukti transfer lalu panggil submit_payment_proof.
async function submitProof(kind: 'batch' | 'tax', billId: string, custId: string, token: string, tag: string) {
  const path = `${custId}/${tag}-${Date.now()}.png`
  const up = await api(`/storage/v1/object/bukti-transfer/${path}`, { method: 'POST', token, raw: PNG, type: 'image/png' })
  expect(up.status).toBe(200)
  return api('/rest/v1/rpc/submit_payment_proof', {
    method: 'POST', token,
    body: { p_kind: kind, p_bill_id: billId, p_path: path, p_file_name: `${tag}.png`, p_method: 'BCA' },
  })
}

async function login(page: Page) {
  await page.goto('/')
  await page.fill('#login-email', ADMIN)
  await page.fill('#login-password', process.env.E2E_ADMIN_PASSWORD!)
  await page.click('button[type=submit]')
  await expect(page.getByText(ADMIN)).toBeVisible()
}

async function openNewBatch(page: Page, batchNo: number, orderId: string, type: string) {
  await page.goto('/#/orders')
  await page.getByRole('button', { name: '+ New Batch Record' }).click()
  await page.locator('form input[type=number][min="1"]').fill(String(batchNo))
  await page.getByPlaceholder('e.g. m12345678910').fill(orderId)
  await page.locator('form select:has(option[value="Persod"])').selectOption(type)
}

async function pickCustomer(page: Page, _nth: number, name: string) {
  await page.getByRole('button', { name: /Pilih customer/ }).first().click() // tombol yang sudah terisi berganti nama
  await page.getByPlaceholder('Cari nama customer…').fill(name)
  await page.getByRole('button', { name, exact: true }).click()
}

// Item ke-i (0-based, urutan di seluruh form) sebagai Kartu Tops.
async function fillKartuItem(page: Page, i: number, price: number) {
  const form = page.locator('form')
  await form.locator('select:has(option[value="Ganci"])').nth(i).selectOption('Kartu')
  await form.locator('select:has(option[value="Skirt"])').nth(i).selectOption('Tops')
  await form.locator('input[type=number][min="0"]:not([placeholder="gram"])').nth(i).fill(String(price))
}

// Buka baris pelanggan di dialog detail (klik hanya jika masih tertutup, tanda ﹀).
async function expand(page: Page, name: string) {
  const row = page.getByRole('button', { name: new RegExp(`^${name}`) })
  if ((await row.innerText()).includes('﹀')) await row.click()
}

const uniq = Math.floor(Date.now() / 1000) % 100_000
const s: Record<string, any> = {}

test.beforeAll(async () => {
  s.custA = await customerId(A)
  s.custB = await customerId(B)
  s.custC = await customerId(C)
  s.adminToken = await jwt(ADMIN, process.env.E2E_ADMIN_PASSWORD!)
  s.custToken = await jwt(CUSTOMER, process.env.E2E_CUSTOMER_PASSWORD!)
})

test('TC-05 satu batch berisi barang 2 pelanggan → 2 tagihan terpisah', async ({ page }) => {
  s.orderShare = `WH-SHARE-${uniq}`
  await login(page)
  await openNewBatch(page, uniq * 10 + 5, s.orderShare, 'ReqShare')
  await pickCustomer(page, 0, A)
  await page.getByRole('button', { name: '+ Add Item' }).first().click()
  await page.getByRole('button', { name: '+ Add Customer' }).click()
  await pickCustomer(page, 1, B)
  await fillKartuItem(page, 0, 40000)
  await fillKartuItem(page, 1, 60000)
  await fillKartuItem(page, 2, 30000)
  await page.getByRole('button', { name: 'Simpan Batch' }).click()
  await expect(page.getByText(/berhasil|tersimpan|disimpan/i).first()).toBeVisible()
  await page.screenshot({ path: `${EVIDENCE}/TC-05.png` })

  const [batch] = await db(`batches?order_id_wh=eq.${s.orderShare}&select=id`)
  s.batchShare = batch.id
  const bills = await db(`batch_bills?batch_id=eq.${batch.id}&select=id,customer_id,total,upnotes_total,status`)
  expect(bills).toHaveLength(2)
  const billA = bills.find((b: any) => b.customer_id === s.custA)
  const billB = bills.find((b: any) => b.customer_id === s.custB)
  expect(Number(billA.total) - Number(billA.upnotes_total)).toBe(100000)
  expect(Number(billB.total) - Number(billB.upnotes_total)).toBe(30000)
  s.billA = billA.id
  s.billB = billB.id
  const items = await db(`items?batch_id=eq.${batch.id}&select=customer_id,price_idr`)
  expect(items.filter((i: any) => i.customer_id === s.custA).map((i: any) => Number(i.price_idr)).sort()).toEqual([40000, 60000])
  expect(items.filter((i: any) => i.customer_id === s.custB).map((i: any) => Number(i.price_idr))).toEqual([30000])
})

test('TC-08 harga barang 1 (batas bawah valid) diterima', async ({ page }) => {
  s.orderMin = `WH-MIN-${uniq}`
  await login(page)
  await openNewBatch(page, uniq * 10 + 8, s.orderMin, 'Admin')
  await pickCustomer(page, 0, C)
  await fillKartuItem(page, 0, 1)
  await page.getByRole('button', { name: 'Simpan Batch' }).click()
  await expect(page.getByText(/berhasil|tersimpan|disimpan/i).first()).toBeVisible()
  await page.screenshot({ path: `${EVIDENCE}/TC-08.png` })

  const [batch] = await db(`batches?order_id_wh=eq.${s.orderMin}&select=id`)
  s.batchMin = batch.id
  const bills = await db(`batch_bills?batch_id=eq.${batch.id}&select=total,upnotes_total`)
  expect(bills).toHaveLength(1)
  expect(Number(bills[0].total)).toBe(1 + Number(bills[0].upnotes_total))
})

test('TC-09 konfirmasi pembayaran → Lunas, paid_at terisi', async ({ page }) => {
  // Prasyarat: pelanggan A mengunggah bukti untuk tagihannya di batch TC-05.
  expect((await submitProof('batch', s.billA, s.custA, s.custToken, 'tc09')).status).toBe(204)
  await login(page)
  await page.goto(`/#/orders?batch=${s.batchShare}`)
  await expand(page, A)
  await expect(page.getByText('Menunggu konfirmasi pembayaran')).toBeVisible()
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByText('Pembayaran batch dikonfirmasi — status Lunas.')).toBeVisible()
  await page.screenshot({ path: `${EVIDENCE}/TC-09.png` })

  const [bill] = await db(`batch_bills?id=eq.${s.billA}&select=status,paid_at`)
  expect(bill.status).toBe('Lunas')
  expect(bill.paid_at).not.toBeNull()
})

test('TC-10 tolak pembayaran → kembali Belum Bayar', async ({ page }) => {
  // Prasyarat: bukti untuk tagihan B diunggah (lewat akun admin, B tidak punya akun login).
  expect((await submitProof('batch', s.billB, s.custB, s.adminToken, 'tc10')).status).toBe(204)
  await login(page)
  await page.goto(`/#/orders?batch=${s.batchShare}`)
  await expand(page, B)
  await expect(page.getByText('Menunggu konfirmasi pembayaran')).toBeVisible()
  await page.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(page.getByText('Bukti transfer ditolak — customer diminta upload ulang.')).toBeVisible()
  await page.screenshot({ path: `${EVIDENCE}/TC-10.png` })

  const [bill] = await db(`batch_bills?id=eq.${s.billB}&select=status,bukti_transfer_path,paid_at`)
  expect(bill.status).toBe('Belum Bayar')
  expect(bill.bukti_transfer_path).toBeNull()
})

test('TC-11 tagihan Lunas tidak bisa dikonfirmasi/ditolak/dibayar ulang', async ({ page }) => {
  await login(page)
  await page.goto(`/#/orders?batch=${s.batchShare}`)
  await expand(page, A)
  await expect(page.getByText('payment date').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Reject', exact: true })).toHaveCount(0)
  await page.screenshot({ path: `${EVIDENCE}/TC-11.png` })

  const again = await submitProof('batch', s.billA, s.custA, s.custToken, 'tc11')
  s.tc11 = again
  expect(again.status).toBeGreaterThanOrEqual(400)
  const [bill] = await db(`batch_bills?id=eq.${s.billA}&select=status`)
  expect(bill.status).toBe('Lunas')
})

test('TC-12 buat box dan ubah status pengiriman → status batch ikut berubah', async ({ page }) => {
  // Prasyarat: batch kedua berisi barang pajak (A 2 kartu; B 1 kartu + 1 Ganci; C 1 Ganci), via RPC admin.
  s.orderTax = `WH-TAX-${uniq}`
  s.batchTax = crypto.randomUUID()
  const it = (customer_id: string, tipe_barang: string, price: number) => ({
    id: crypto.randomUUID(), customer_id, tipe_barang, tipe_kartu: tipe_barang === 'Kartu' ? 'Tops' : null,
    description: null, price_idr: price, weight_grams: null,
  })
  const r = await api('/rest/v1/rpc/save_batch', {
    method: 'POST', token: s.adminToken,
    body: {
      p_batch_id: s.batchTax, p_batch_number: `BATCH-${uniq * 10 + 9}`, p_order_id_wh: s.orderTax,
      p_order_type: 'ReqShare', p_photo_paths: [],
      p_items: [it(s.custA, 'Kartu', 20000), it(s.custA, 'Kartu', 20000), it(s.custB, 'Kartu', 20000),
        it(s.custB, 'Ganci', 35000), it(s.custC, 'Ganci', 35000)],
    },
  })
  expect(r.status).toBe(200)

  await login(page)
  await page.goto('/#/boxes')
  await page.getByRole('button', { name: '+ New Box' }).click()
  s.boxNumber = `BOX-${String(await page.locator('form input[type=number]').inputValue()).padStart(3, '0')}`
  await page.getByRole('row', { name: new RegExp(s.orderShare) }).click()
  await page.getByRole('row', { name: new RegExp(s.orderTax) }).click()
  await page.getByRole('button', { name: 'Buat Box' }).click()
  await expect(page.getByRole('row', { name: new RegExp(s.boxNumber) })).toBeVisible()

  await page.getByRole('row', { name: new RegExp(s.boxNumber) }).click()
  await page.locator('form select').selectOption('Dikirim ke Indonesia')
  await page.getByRole('button', { name: 'Lanjutkan' }).click()
  await page.getByRole('button', { name: 'Simpan Perubahan' }).click()
  await expect(page.getByRole('row', { name: new RegExp(`${s.boxNumber}.*Dikirim ke Indonesia`) })).toBeVisible()
  await page.screenshot({ path: `${EVIDENCE}/TC-12.png` })

  const [box] = await db(`boxes?box_number=eq.${s.boxNumber}&select=id,status`)
  s.boxId = box.id
  expect(box.status).toBe('Dikirim ke Indonesia')
  const batches = await db(`batches?box_id=eq.${box.id}&select=id,order_status`)
  expect(batches.map((b: any) => b.id).sort()).toEqual([s.batchShare, s.batchTax].sort())
  expect(batches.every((b: any) => b.order_status === 'Dikirim ke Indonesia')).toBe(true)
})

test('TC-13 isi box tidak bisa diubah setelah box meninggalkan Di WH Jepang', async ({ page }) => {
  await login(page)
  await page.goto('/#/boxes')
  await page.getByRole('row', { name: new RegExp(s.boxNumber) }).click()
  await expect(page.getByText(/daftar batch di dalamnya terkunci/)).toBeVisible()
  const otherRow = page.getByRole('row', { name: new RegExp(s.orderMin) })
  await expect(otherRow.locator('input[type=checkbox]')).toBeDisabled()
  await otherRow.click()
  await expect(otherRow.locator('input[type=checkbox]')).not.toBeChecked()
  await expect(page.getByRole('row', { name: new RegExp(s.orderShare) }).locator('input[type=checkbox]')).toBeDisabled()
  await page.screenshot({ path: `${EVIDENCE}/TC-13.png` })
  await page.getByRole('button', { name: 'Simpan Perubahan' }).click()

  // Lewat API: admin mencoba menambah batch TC-08 dan mengeluarkan batch pajak.
  const r = await api('/rest/v1/rpc/save_box', {
    method: 'POST', token: s.adminToken,
    body: { p_box_id: s.boxId, p_box_number: s.boxNumber, p_batch_ids: [s.batchShare, s.batchMin], p_status: 'Dikirim ke Indonesia' },
  })
  s.tc13 = r.status
  const batches = await db(`batches?box_id=eq.${s.boxId}&select=id`)
  expect(batches.map((b: any) => b.id).sort()).toEqual([s.batchShare, s.batchTax].sort())
  const [minBatch] = await db(`batches?id=eq.${s.batchMin}&select=box_id`)
  expect(minBatch.box_id).toBeNull()
})

test('TC-14 tagihan pajak hanya bisa terbit setelah box Di Bea Cukai', async ({ page }) => {
  await login(page)
  await page.goto('/#/tax-bills')
  await page.getByRole('button', { name: '+ Calculate & Publish' }).click()
  const option = page.locator('select option', { hasText: s.boxNumber })
  await expect(option).toHaveText(`${s.boxNumber} — status masih "Dikirim ke Indonesia"`)
  await expect(option).toBeDisabled()
  await page.screenshot({ path: `${EVIDENCE}/TC-14a.png` })

  const early = await api('/rest/v1/rpc/publish_tax_bills', {
    method: 'POST', token: s.adminToken,
    body: { p_box_id: s.boxId, p_deadline: new Date().toISOString(), p_bills: [] },
  })
  s.tc14 = early
  expect(early.status).toBeGreaterThanOrEqual(400)
  expect(await db(`tax_bills?box_id=eq.${s.boxId}&select=id`)).toHaveLength(0)

  await page.goto('/#/boxes')
  await page.getByRole('row', { name: new RegExp(s.boxNumber) }).click()
  await page.locator('form select').selectOption('Di Bea Cukai')
  await page.getByRole('button', { name: 'Simpan Perubahan' }).click()
  await expect(page.getByRole('row', { name: new RegExp(`${s.boxNumber}.*Di Bea Cukai`) })).toBeVisible()

  await page.goto('/#/tax-bills')
  await page.getByRole('button', { name: '+ Calculate & Publish' }).click()
  await expect(page.locator('select option', { hasText: s.boxNumber })).toBeEnabled()
  await page.locator('select:has(option:text("Pilih box…"))').selectOption({ label: s.boxNumber })
  await page.getByPlaceholder('Dari invoice Bea Cukai').fill('70000')
  await page.getByLabel('Berat Ganci (gram)').nth(0).fill('300')
  await page.getByLabel('Berat Ganci (gram)').nth(1).fill('200')
  // Pratinjau alokasi untuk TC-15 diambil sebelum publish (publish hanya sekali per box).
  s.preview = {
    total: await page.getByText('Total box:').locator('span').innerText(),
    A: await page.locator('div.overflow-hidden', { hasText: A }).locator('p.text-rose-700').innerText(),
    B: await page.locator('div.overflow-hidden', { hasText: B }).locator('p.text-rose-700').innerText(),
    C: await page.locator('div.overflow-hidden', { hasText: C }).locator('p.text-rose-700').innerText(),
  }
  await page.screenshot({ path: `${EVIDENCE}/TC-15.png`, fullPage: true })
  await page.getByRole('button', { name: 'Publish Tax Bill' }).click()
  await expect(page.getByText(/Tagihan pajak untuk 3 customer berhasil dipublikasikan/)).toBeVisible()
  await page.screenshot({ path: `${EVIDENCE}/TC-14b.png` })
  expect(await db(`tax_bills?box_id=eq.${s.boxId}&select=id`)).toHaveLength(3)
})

test('TC-15 alokasi pajak kartu dan non-kartu', async () => {
  const norm = (t: string) => Number(t.replace(/\D/g, ''))
  expect(norm(s.preview.A)).toBe(20000)
  expect(norm(s.preview.B)).toBe(52000)
  expect(norm(s.preview.C)).toBe(28000)
  expect(norm(s.preview.total)).toBe(100000)

  const bills = await db(`tax_bills?box_id=eq.${s.boxId}&select=id,customer_id,kartu_count,kartu_tax,non_kartu_share,total`)
  const by = (id: string) => bills.find((b: any) => b.customer_id === id)
  expect([by(s.custA).kartu_count, Number(by(s.custA).kartu_tax), Number(by(s.custA).non_kartu_share), Number(by(s.custA).total)]).toEqual([4, 20000, 0, 20000])
  expect([by(s.custB).kartu_count, Number(by(s.custB).kartu_tax), Number(by(s.custB).non_kartu_share), Number(by(s.custB).total)]).toEqual([2, 10000, 42000, 52000])
  expect([by(s.custC).kartu_count, Number(by(s.custC).kartu_tax), Number(by(s.custC).non_kartu_share), Number(by(s.custC).total)]).toEqual([0, 0, 28000, 28000])
  expect(bills.reduce((t: number, b: any) => t + Number(b.total), 0)).toBe(100000)
  s.taxA = by(s.custA).id
})

test('TC-16 tagihan pajak Lunas tidak bisa dihapus', async ({ page }) => {
  // Prasyarat: pelanggan A membayar tagihan pajaknya, admin mengonfirmasi lewat UI.
  expect((await submitProof('tax', s.taxA, s.custA, s.custToken, 'tc16')).status).toBe(204)
  await login(page)
  await page.goto(`/#/tax-bills?box=${s.boxId}`)
  await expand(page, A)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByText('Pembayaran pajak dikonfirmasi — status Lunas.')).toBeVisible()
  const delBtn = page.getByRole('button', { name: 'Hapus Semua Tagihan di Box Ini' })
  await expect(delBtn).toBeDisabled()
  await page.screenshot({ path: `${EVIDENCE}/TC-16.png` })

  const del = await api(`/rest/v1/tax_bills?id=eq.${s.taxA}`, { method: 'DELETE', token: s.adminToken })
  s.tc16 = del
  expect(del.status).toBeGreaterThanOrEqual(400)
  const [bill] = await db(`tax_bills?id=eq.${s.taxA}&select=status`)
  expect(bill.status).toBe('Lunas')
})

test.afterAll(async () => {
  const fs = await import('node:fs')
  const pick = (r: any) => r && { status: r.status, message: r.json?.message ?? r.json }
  fs.writeFileSync('reports/functional-api-results.json', JSON.stringify({
    run: new Date().toISOString(),
    tc11_resubmit: pick(s.tc11), tc13_save_box_status: s.tc13, tc14_early_publish: pick(s.tc14),
    tc15_preview: s.preview, tc16_delete: pick(s.tc16),
  }, null, 2))
})
