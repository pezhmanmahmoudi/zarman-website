import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { SIGNUP_COOKIE, cleanLabel, isFreshSignup } from '@/lib/analytics/attribution'

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const locale = request.nextUrl.pathname.startsWith('/en') ? 'en' : 'fa'

  const code = searchParams.get('code')
  const token_hash = searchParams.get('token_hash')
  const type = searchParams.get('type') as 'signup' | 'recovery' | 'email' | null
  // Only allow relative paths to prevent open redirect attacks
  const rawNext = searchParams.get('next') ?? `/${locale}`
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') && !/[\\\u0000-\u0020]/.test(rawNext) ? rawNext : `/${locale}`

  // Build the redirect response first so we can attach session cookies to it
  const redirectResponse = NextResponse.redirect(new URL(next, origin))
  const errorResponse = NextResponse.redirect(new URL(`/${locale}/login?error=auth_callback_failed`, origin))

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        // Write session cookies directly onto the redirect response
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            redirectResponse.cookies.set(name, value, options)
          })
        },
      },
    }
  )

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      // A brand-new Google account: leave a one-time marker so the next page can count
      // the sign-up in Web Analytics (components/analytics/SiteEvents.tsx).
      const user = data?.user
      if (user && isFreshSignup(user.created_at, Date.now())) {
        const method = cleanLabel(String(user.app_metadata?.provider ?? 'email')) ?? 'email'
        redirectResponse.cookies.set(SIGNUP_COOKIE, method, { path: '/', maxAge: 600, sameSite: 'lax', secure: origin.startsWith('https:') })
      }
      return redirectResponse
    }
    return errorResponse
  }

  if (token_hash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash, type })
    if (!error) {
      if (type === 'signup') {
        redirectResponse.cookies.set(SIGNUP_COOKIE, 'email', { path: '/', maxAge: 600, sameSite: 'lax', secure: origin.startsWith('https:') })
      }
      return redirectResponse
    }
    return errorResponse
  }

  return errorResponse
}
