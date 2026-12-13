// Menyiapkan akun uji untuk E2E: 1 admin + 1 pelanggan (bukan admin).
// Butuh: SUPABASE_URL, SERVICE_ROLE_KEY, E2E_ADMIN_PASSWORD, E2E_CUSTOMER_PASSWORD
const URL_ = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const KEY = process.env.SERVICE_ROLE_KEY
const h = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }

async function upsertUser(email, password) {
  const list = await (await fetch(`${URL_}/auth/v1/admin/users?per_page=1000`, { headers: h })).json()
  const found = list.users.find((u) => u.email === email)
  if (found) {
    await fetch(`${URL_}/auth/v1/admin/users/${found.id}`, { method: 'PUT', headers: h, body: JSON.stringify({ password }) })
    return found.id
  }
  const r = await fetch(`${URL_}/auth/v1/admin/users`, { method: 'POST', headers: h, body: JSON.stringify({ email, password, email_confirm: true }) })
  return (await r.json()).id
}

const adminId = await upsertUser('admin.uji@local.test', process.env.E2E_ADMIN_PASSWORD)
const custUserId = await upsertUser('pelanggan.uji@local.test', process.env.E2E_CUSTOMER_PASSWORD)
await fetch(`${URL_}/rest/v1/admins`, { method: 'POST', headers: { ...h, Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ id: adminId, full_name: 'Admin Uji' }) })
await fetch(`${URL_}/rest/v1/customers?on_conflict=auth_user_id`, {
  method: 'POST', headers: { ...h, Prefer: 'resolution=ignore-duplicates' },
  body: JSON.stringify({ name: 'Pelanggan Uji A', auth_user_id: custUserId }),
})
console.log('akun uji siap: admin.uji@local.test, pelanggan.uji@local.test')
