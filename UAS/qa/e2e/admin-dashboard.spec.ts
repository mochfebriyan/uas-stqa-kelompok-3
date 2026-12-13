// Automated functional test Dashboard Admin (Playwright).
// Mencakup TC-01, TC-02, TC-03, TC-04, TC-06, TC-07 dari Tabel 2.4.
// Butuh: dashboard berjalan (BASE_URL) yang terhubung ke Supabase lokal,
// akun uji dari e2e/setup-users.mjs, dan env SUPABASE_URL, SERVICE_ROLE_KEY,
// E2E_ADMIN_PASSWORD, E2E_CUSTOMER_PASSWORD.
import { test, expect, type Page } from '@playwright/test'

const ADMIN = 'admin.uji@local.test'
const CUSTOMER = 'pelanggan.uji@local.test'
const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const SERVICE = process.env.SERVICE_ROLE_KEY ?? ''

// Baca data langsung dari DB (service role) untuk memeriksa hasil di basis data.
async function db(path: string) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } })
  return res.json()
}

async function login(page: Page, email: string, password: string) {
  await page.goto('/')
  await page.fill('#login-email', email)
  await page.fill('#login-password', password)
  await page.click('button[type=submit]')
}

async function openNewBatch(page: Page) {
  await page.goto('/#/orders')
  await page.getByRole('button', { name: '+ New Batch Record' }).click()
}

async function pickCustomer(page: Page, name: string) {
  await page.getByRole('button', { name: /Pilih customer/ }).click()
  await page.getByPlaceholder('Cari nama customer…').fill(name)
  await page.getByRole('button', { name, exact: true }).click()
}

// Isi item ke-i (0-based) sebagai Kartu dengan harga tertentu.
async function fillKartuItem(page: Page, i: number, price: number) {
  const form = page.locator('form')
  await form.locator('select:has(option[value="Ganci"])').nth(i).selectOption('Kartu')
  await form.locator('select:has(option[value="Skirt"])').nth(i).selectOption('Tops')
  await form.locator('input[type=number][min="0"]').nth(i).fill(String(price))
}

const uniq = () => Math.floor(Date.now() / 1000) % 1_000_000

test('TC-01 login admin dengan kredensial valid', async ({ page }) => {
  await login(page, ADMIN, process.env.E2E_ADMIN_PASSWORD!)
  await expect(page.getByText(ADMIN)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Overview' })).toBeVisible()
  await expect(page.locator('#login-email')).toHaveCount(0)
})

test('TC-02 login dengan sandi salah ditolak', async ({ page }) => {
  await login(page, ADMIN, 'salah123')
  await expect(page.getByText('Email atau password salah.')).toBeVisible()
  await expect(page.locator('#login-email')).toBeVisible()
})

test('TC-03 akun pelanggan (bukan admin) tidak bisa masuk dashboard', async ({ page }) => {
  await login(page, CUSTOMER, process.env.E2E_CUSTOMER_PASSWORD!)
  await expect(page.getByText(/bukan akun Admin GO/)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Overview' })).toHaveCount(0)
})

test('TC-04 simpan batch 1 pelanggan, 3 barang → 1 tagihan Rp150.000 + notifikasi', async ({ page }) => {
  const n = uniq()
  const orderId = `WH-TEST-${n}`
  await login(page, ADMIN, process.env.E2E_ADMIN_PASSWORD!)
  await expect(page.getByText(ADMIN)).toBeVisible()
  await openNewBatch(page)
  await page.locator('form input[type=number][min="1"]').fill(String(n))
  await page.getByPlaceholder('e.g. m12345678910').fill(orderId)
  await page.locator('form select:has(option[value="Persod"])').selectOption('Persod')
  await pickCustomer(page, 'Aiko Pratiwi')
  await page.getByRole('button', { name: '+ Add Item' }).click()
  await page.getByRole('button', { name: '+ Add Item' }).click()
  await fillKartuItem(page, 0, 50000)
  await fillKartuItem(page, 1, 75000)
  await fillKartuItem(page, 2, 25000)
  await page.getByRole('button', { name: 'Simpan Batch' }).click()
  await expect(page.getByText(/berhasil|tersimpan|disimpan/i).first()).toBeVisible()

  const [batch] = await db(`batches?order_id_wh=eq.${orderId}&select=id,order_type`)
  expect(batch.order_type).toBe('Persod')
  const bills = await db(`batch_bills?batch_id=eq.${batch.id}&select=id,status,total,customers(name)`)
  expect(bills).toHaveLength(1)
  expect(bills[0].customers.name).toBe('Aiko Pratiwi')
  expect(bills[0].status).toBe('Belum Bayar')
  expect(Number(bills[0].total)).toBe(150000)
  const notif = await db(`notifications?reference_id=eq.${bills[0].id}&select=type`)
  expect(notif.map((x: { type: string }) => x.type)).toContain('batch_bill_published')
})

test('TC-06 simpan batch tanpa Order ID WH ditolak', async ({ page }) => {
  const n = uniq() + 1
  await login(page, ADMIN, process.env.E2E_ADMIN_PASSWORD!)
  await expect(page.getByText(ADMIN)).toBeVisible()
  await openNewBatch(page)
  await page.locator('form input[type=number][min="1"]').fill(String(n))
  await pickCustomer(page, 'Bunga Lestari')
  await fillKartuItem(page, 0, 50000)
  await page.getByRole('button', { name: 'Simpan Batch' }).click()
  await expect(page.getByText('Order ID (WH) wajib diisi.')).toBeVisible()
  expect(await db(`batches?batch_number=eq.BATCH-${String(n).padStart(2, '0')}&select=id`)).toHaveLength(0)
})

test('TC-07 harga barang 0 ditolak', async ({ page }) => {
  const n = uniq() + 2
  await login(page, ADMIN, process.env.E2E_ADMIN_PASSWORD!)
  await expect(page.getByText(ADMIN)).toBeVisible()
  await openNewBatch(page)
  await page.locator('form input[type=number][min="1"]').fill(String(n))
  await page.getByPlaceholder('e.g. m12345678910').fill(`WH-ZERO-${n}`)
  await pickCustomer(page, 'Citra Wulandari')
  await fillKartuItem(page, 0, 0)
  await page.getByRole('button', { name: 'Simpan Batch' }).click()
  await expect(page.getByText('Harga item (IDR) harus lebih dari 0.')).toBeVisible()
  expect(await db(`batches?order_id_wh=eq.WH-ZERO-${n}&select=id`)).toHaveLength(0)
})
