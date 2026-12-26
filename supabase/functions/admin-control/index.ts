import { createClient } from 'npm:@supabase/supabase-js@^2'
import { corsHeaders } from 'npm:@supabase/supabase-js@^2/cors'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const BAN_FOREVER = '876000h'
const UNBAN_DURATION = 'none'

function formatSbError(err: unknown): string {
  if (!err) return 'Unknown database error'
  if (typeof err === 'string') return err || 'Unknown error'
  if (typeof err === 'object') {
    const e = err as Record<string, unknown>
    return (
      String(e.message || e.details || e.hint || e.code || '').trim() ||
      JSON.stringify(e)
    )
  }
  return String(err)
}

function getServiceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (legacy) {
    return legacy
  }
  const rawKeys = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (rawKeys) {
    try {
      const parsed = JSON.parse(rawKeys)
      if (parsed && typeof parsed.default === 'string' && parsed.default) {
        return parsed.default
      }
    } catch {
      // Ignore parse error
    }
  }
  throw new Error('Server secret key is not configured')
}

function json(payload: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  })
}

function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
}

function normalizeName(value: unknown): string {
  return String(value ?? '').trim()
}

function normalizeStatus(value: unknown): 'active' | 'disabled' {
  return value === 'disabled' ? 'disabled' : 'active'
}

function isPgUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === '23505')
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    if (!supabaseUrl) {
      return json({ ok: false, error: 'Missing SUPABASE_URL' }, 500)
    }

    const supabaseAdmin = createClient(supabaseUrl, getServiceKey(), {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    let body: Record<string, unknown> = {}
    if (req.method === 'GET') {
      const url = new URL(req.url)
      body = { action: url.searchParams.get('action') || 'bootstrap-status' }
    } else if (req.method === 'POST') {
      body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    } else {
      return json({ ok: false, error: 'Method not allowed' }, 405)
    }

    const action = String(body.action || '').trim()

    // ------------------------------------------------------------------
    // PUBLIC PRE-LOGIN ACTIONS (no session JWT yet)
    // ------------------------------------------------------------------
    if (action === 'bootstrap-status') {
      const { count, error } = await supabaseAdmin
        .from('profiles')
        .select('id', { count: 'exact' })
        .eq('role', 'superadmin')
        .limit(1)

      if (error) {
        return json({ ok: false, error: formatSbError(error) }, 500)
      }
      return json({ ok: true, hasSuperAdmin: (count ?? 0) > 0 })
    }

    if (action === 'bootstrap-superadmin') {
      const name = normalizeName(body.name)
      const email = normalizeEmail(body.email)
      const password = String(body.password ?? '')

      if (!name || name.length > 120) {
        return json({ ok: false, error: 'Please enter a valid Super Admin name (1-120 chars).' }, 400)
      }
      if (!EMAIL_REGEX.test(email)) {
        return json({ ok: false, error: 'Please enter a valid email address.' }, 400)
      }
      if (password.length < 6) {
        return json({ ok: false, error: 'Password must be at least 6 characters.' }, 400)
      }

      const { count, error: countErr } = await supabaseAdmin
        .from('profiles')
        .select('id', { count: 'exact' })
        .eq('role', 'superadmin')
        .limit(1)

      if (countErr) {
        return json({ ok: false, error: formatSbError(countErr) }, 500)
      }
      if ((count ?? 0) > 0) {
        return json({ ok: false, error: 'Super Admin account already exists. Please sign in.' }, 403)
      }

      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { name },
        app_metadata: { role: 'superadmin' },
      })

      if (createErr || !created?.user) {
        return json(
          { ok: false, error: createErr?.message || 'Could not create Super Admin auth user.' },
          400,
        )
      }

      const userId = created.user.id
      const { data: profile, error: insertErr } = await supabaseAdmin
        .from('profiles')
        .insert({
          id: userId,
          name,
          email,
          role: 'superadmin',
          status: 'active',
        })
        .select('id, name, email, role, status, created_at, updated_at, last_login_at')
        .single()

      if (insertErr) {
        await supabaseAdmin.auth.admin.deleteUser(userId)
        if (isPgUniqueViolation(insertErr)) {
          return json({ ok: false, error: 'Super Admin account already exists. Please sign in.' }, 403)
        }
        return json({ ok: false, error: insertErr.message }, 500)
      }

      await supabaseAdmin
        .from('app_settings')
        .upsert({ id: 1, site_lock_for_admins: false }, { onConflict: 'id', ignoreDuplicates: true })

      return json({ ok: true, user: profile })
    }

    // ------------------------------------------------------------------
    // AUTHENTICATED ACTIONS: Verify JWT + read trusted DB profile
    // ------------------------------------------------------------------
    const authHeader = req.headers.get('Authorization') || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!token) {
      return json({ ok: false, error: 'Authentication required.' }, 401)
    }

    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token)
    if (authErr || !authData?.user) {
      return json({ ok: false, error: 'Invalid or expired session.' }, 401)
    }

    const { data: callerProfile, error: profileErr } = await supabaseAdmin
      .from('profiles')
      .select('id, name, email, role, status, created_at, updated_at, last_login_at')
      .eq('id', authData.user.id)
      .maybeSingle()

    if (profileErr) {
      return json({ ok: false, error: profileErr.message }, 500)
    }

    if (!callerProfile) {
      return json(
        {
          ok: false,
          allowed: false,
          code: 'NO_PROFILE',
          error: 'No admin profile found for this account. Contact Super Admin.',
        },
        403,
      )
    }

    const { data: settingsRow } = await supabaseAdmin
      .from('app_settings')
      .select('site_lock_for_admins')
      .eq('id', 1)
      .maybeSingle()

    const siteLockForAdmins = Boolean(settingsRow?.site_lock_for_admins)

    if (callerProfile.status !== 'active') {
      return json(
        {
          ok: false,
          allowed: false,
          code: 'ACCOUNT_DISABLED',
          error: 'Your admin account has been disabled by Super Admin.',
        },
        403,
      )
    }

    if (callerProfile.role !== 'superadmin' && siteLockForAdmins) {
      return json(
        {
          ok: false,
          allowed: false,
          code: 'SITE_LOCKED',
          error: 'Website is temporarily locked by Super Admin for maintenance.',
        },
        403,
      )
    }

    if (action === 'session-status') {
      let profileOut = callerProfile
      if (body.recordLogin === true) {
        const nowIso = new Date().toISOString()
        const { data: updated } = await supabaseAdmin
          .from('profiles')
          .update({ last_login_at: nowIso })
          .eq('id', callerProfile.id)
          .select('id, name, email, role, status, created_at, updated_at, last_login_at')
          .single()
        if (updated) profileOut = updated
      }
      return json({
        ok: true,
        allowed: true,
        profile: profileOut,
        siteLockForAdmins,
      })
    }

    // ------------------------------------------------------------------
    // SUPER ADMIN ONLY ACTIONS
    // ------------------------------------------------------------------
    if (callerProfile.role !== 'superadmin') {
      return json({ ok: false, error: 'Super Admin access required.' }, 403)
    }

    if (action === 'list-admins') {
      const { data: rows, error: listErr } = await supabaseAdmin
        .from('profiles')
        .select('id, name, email, role, status, created_at, updated_at, last_login_at')
        .order('created_at', { ascending: false })

      if (listErr) {
        return json({ ok: false, error: listErr.message }, 500)
      }

      const admins = (rows || []).filter((r) => r.role === 'admin')
      const superAdmin = (rows || []).find((r) => r.role === 'superadmin') || callerProfile
      return json({ ok: true, admins, superAdmin, siteLockForAdmins })
    }

    if (action === 'add-admin') {
      const name = normalizeName(body.name)
      const email = normalizeEmail(body.email)
      const password = String(body.password ?? '')
      const status = normalizeStatus(body.status)

      if (!name || name.length > 120) {
        return json({ ok: false, error: 'Please enter a valid Admin name.' }, 400)
      }
      if (!EMAIL_REGEX.test(email)) {
        return json({ ok: false, error: 'Please enter a valid Admin email.' }, 400)
      }
      if (password.length < 6) {
        return json({ ok: false, error: 'Password must be at least 6 characters.' }, 400)
      }

      const { data: existing } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('email', email)
        .maybeSingle()

      if (existing) {
        return json({ ok: false, error: `An account with ${email} already exists.` }, 409)
      }

      const createPayload: Record<string, unknown> = {
        email,
        password,
        email_confirm: true,
        user_metadata: { name },
        app_metadata: { role: 'admin' },
      }
      if (status === 'disabled') {
        createPayload.ban_duration = BAN_FOREVER
      }

      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser(
        createPayload as Parameters<typeof supabaseAdmin.auth.admin.createUser>[0],
      )

      if (createErr || !created?.user) {
        return json({ ok: false, error: createErr?.message || 'Failed to create Admin user.' }, 400)
      }

      const { data: profile, error: insertErr } = await supabaseAdmin
        .from('profiles')
        .insert({
          id: created.user.id,
          name,
          email,
          role: 'admin',
          status,
        })
        .select('id, name, email, role, status, created_at, updated_at, last_login_at')
        .single()

      if (insertErr) {
        await supabaseAdmin.auth.admin.deleteUser(created.user.id)
        return json({ ok: false, error: insertErr.message }, 500)
      }

      return json({ ok: true, admin: profile })
    }

    if (action === 'toggle-status') {
      const targetId = String(body.id || '').trim()
      const nextStatus = normalizeStatus(body.status)
      if (!targetId) {
        return json({ ok: false, error: 'Missing admin ID.' }, 400)
      }

      const { data: target } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('id', targetId)
        .maybeSingle()

      if (!target) {
        return json({ ok: false, error: 'Admin account not found.' }, 404)
      }
      if (target.role !== 'admin') {
        return json({ ok: false, error: 'Cannot change status of Super Admin account.' }, 400)
      }

      const { error: banErr } = await supabaseAdmin.auth.admin.updateUserById(targetId, {
        ban_duration: nextStatus === 'disabled' ? BAN_FOREVER : UNBAN_DURATION,
      })

      if (banErr) {
        return json({ ok: false, error: banErr.message }, 400)
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('profiles')
        .update({ status: nextStatus })
        .eq('id', targetId)
        .select('id, name, email, role, status, created_at, updated_at, last_login_at')
        .single()

      if (updErr) {
        return json({ ok: false, error: updErr.message }, 500)
      }

      return json({ ok: true, admin: updated })
    }

    if (action === 'update-admin') {
      const targetId = String(body.id || '').trim()
      const name = normalizeName(body.name)
      const email = normalizeEmail(body.email)
      const password = body.password !== undefined ? String(body.password) : ''
      const nextStatus = body.status !== undefined ? normalizeStatus(body.status) : undefined

      if (!targetId) {
        return json({ ok: false, error: 'Missing admin ID.' }, 400)
      }
      if (!name || name.length > 120) {
        return json({ ok: false, error: 'Please enter a valid Admin name.' }, 400)
      }
      if (!EMAIL_REGEX.test(email)) {
        return json({ ok: false, error: 'Please enter a valid Admin email.' }, 400)
      }
      if (password && password.length < 6) {
        return json({ ok: false, error: 'New password must be at least 6 characters.' }, 400)
      }

      const { data: target } = await supabaseAdmin
        .from('profiles')
        .select('id, role, email, status')
        .eq('id', targetId)
        .maybeSingle()

      if (!target) {
        return json({ ok: false, error: 'Admin account not found.' }, 404)
      }
      if (target.role !== 'admin') {
        return json({ ok: false, error: 'Use Super Admin self-update for Super Admin account.' }, 400)
      }

      const { data: dup } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('email', email)
        .neq('id', targetId)
        .maybeSingle()

      if (dup) {
        return json({ ok: false, error: 'Another account already uses this email.' }, 409)
      }

      const authUpdates: Record<string, unknown> = {
        user_metadata: { name },
      }
      if (email !== target.email) {
        authUpdates.email = email
        authUpdates.email_confirm = true
      }
      if (password) {
        authUpdates.password = password
      }
      if (nextStatus !== undefined) {
        authUpdates.ban_duration = nextStatus === 'disabled' ? BAN_FOREVER : UNBAN_DURATION
      }

      const { error: authUpdErr } = await supabaseAdmin.auth.admin.updateUserById(
        targetId,
        authUpdates as Parameters<typeof supabaseAdmin.auth.admin.updateUserById>[1],
      )
      if (authUpdErr) {
        return json({ ok: false, error: authUpdErr.message }, 400)
      }

      const profilePatch: Record<string, unknown> = { name, email }
      if (nextStatus !== undefined) {
        profilePatch.status = nextStatus
      }

      const { data: updated, error: dbErr } = await supabaseAdmin
        .from('profiles')
        .update(profilePatch)
        .eq('id', targetId)
        .select('id, name, email, role, status, created_at, updated_at, last_login_at')
        .single()

      if (dbErr) {
        return json({ ok: false, error: dbErr.message }, 500)
      }

      return json({ ok: true, admin: updated })
    }

    if (action === 'delete-admin') {
      const targetId = String(body.id || '').trim()
      if (!targetId) {
        return json({ ok: false, error: 'Missing admin ID.' }, 400)
      }

      const { data: target } = await supabaseAdmin
        .from('profiles')
        .select('id, role')
        .eq('id', targetId)
        .maybeSingle()

      if (!target) {
        return json({ ok: false, error: 'Admin account not found.' }, 404)
      }
      if (target.role !== 'admin') {
        return json({ ok: false, error: 'Cannot delete the Super Admin account.' }, 400)
      }

      const { error: delAuthErr } = await supabaseAdmin.auth.admin.deleteUser(targetId)
      if (delAuthErr) {
        return json({ ok: false, error: delAuthErr.message }, 400)
      }

      await supabaseAdmin.from('profiles').delete().eq('id', targetId)
      return json({ ok: true })
    }

    if (action === 'set-site-lock') {
      const locked = Boolean(body.locked)
      const { error: lockErr } = await supabaseAdmin
        .from('app_settings')
        .upsert({ id: 1, site_lock_for_admins: locked }, { onConflict: 'id' })

      if (lockErr) {
        return json({ ok: false, error: lockErr.message }, 500)
      }

      return json({ ok: true, siteLockForAdmins: locked })
    }

    if (action === 'update-self') {
      const name = normalizeName(body.name)
      const email = normalizeEmail(body.email)
      const password = body.password !== undefined ? String(body.password) : ''

      if (!name || name.length > 120) {
        return json({ ok: false, error: 'Please enter a valid Super Admin name.' }, 400)
      }
      if (!EMAIL_REGEX.test(email)) {
        return json({ ok: false, error: 'Please enter a valid Super Admin email.' }, 400)
      }
      if (password && password.length < 6) {
        return json({ ok: false, error: 'New password must be at least 6 characters.' }, 400)
      }

      const { data: dup } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('email', email)
        .neq('id', callerProfile.id)
        .maybeSingle()

      if (dup) {
        return json({ ok: false, error: 'Another account already uses this email.' }, 409)
      }

      const authUpdates: Record<string, unknown> = {
        user_metadata: { name },
      }
      if (email !== callerProfile.email) {
        authUpdates.email = email
        authUpdates.email_confirm = true
      }
      if (password) {
        authUpdates.password = password
      }

      const { error: authUpdErr } = await supabaseAdmin.auth.admin.updateUserById(
        callerProfile.id,
        authUpdates as Parameters<typeof supabaseAdmin.auth.admin.updateUserById>[1],
      )
      if (authUpdErr) {
        return json({ ok: false, error: authUpdErr.message }, 400)
      }

      const { data: updated, error: dbErr } = await supabaseAdmin
        .from('profiles')
        .update({ name, email })
        .eq('id', callerProfile.id)
        .select('id, name, email, role, status, created_at, updated_at, last_login_at')
        .single()

      if (dbErr) {
        return json({ ok: false, error: dbErr.message }, 500)
      }

      return json({ ok: true, superAdmin: updated })
    }

    return json({ ok: false, error: `Unknown action: ${action}` }, 400)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error'
    return json({ ok: false, error: message }, 500)
  }
})
