import { useEffect, useRef, useState } from 'react'
import './ShareButton.css'
import { ShareIcon, CheckIcon } from './icons'

/**
 * The app's own address, without whatever is on the end of it right now.
 *
 * Deliberately not `location.href`: the app keeps no state in the URL, so
 * href is only ever the app plus whatever a redirect or a pasted fragment
 * left behind. This is the link that opens the app from scratch.
 */
export function appUrl(): string {
  if (typeof window === 'undefined') return ''
  return `${window.location.origin}${import.meta.env.BASE_URL}`
}

type Outcome = 'shared' | 'copied' | 'cancelled' | 'failed'

/**
 * Hand the link over by whatever means the device has.
 *
 * A phone gets the system share sheet, which is the only route that
 * reaches Messages or WhatsApp in one tap — the whole point of the
 * button. Everywhere else the link goes to the clipboard. The legacy
 * `execCommand` path is there because the clipboard API needs a secure
 * context and a permission that an in-app browser can refuse, and a share
 * button that silently does nothing is worse than an old API.
 */
export async function shareApp(url: string, nav: Navigator = navigator): Promise<Outcome> {
  if (typeof nav.share === 'function') {
    try {
      await nav.share({ title: 'Slate', url })
      return 'shared'
    } catch (err) {
      // Dismissing the sheet is not a failure, and must not fall through
      // to the clipboard — the link would be copied behind their back.
      if ((err as Error)?.name === 'AbortError') return 'cancelled'
    }
  }
  try {
    await nav.clipboard.writeText(url)
    return 'copied'
  } catch {
    // Ignored: the last resort below is the answer to every reason this
    // can throw.
  }
  try {
    const field = document.createElement('textarea')
    field.value = url
    field.setAttribute('readonly', '')
    field.style.position = 'fixed'
    field.style.opacity = '0'
    document.body.appendChild(field)
    field.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(field)
    if (ok) return 'copied'
  } catch {
    // Ignored: nothing left to try, and the button says so.
  }
  return 'failed'
}

const FEEDBACK_MS = 2000

/**
 * Share the app, from the header of every screen.
 *
 * Says nothing after the system sheet — it has already shown itself, and
 * a second confirmation under it would be noise. A copy is invisible, so
 * that one gets a tick for a moment.
 */
export function ShareButton() {
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  const onClick = async () => {
    const result = await shareApp(appUrl())
    clearTimeout(timer.current)
    if (result === 'shared' || result === 'cancelled') return setOutcome(null)
    setOutcome(result)
    timer.current = setTimeout(() => setOutcome(null), FEEDBACK_MS)
  }

  const label = outcome === 'copied' ? 'Link copied' : outcome === 'failed' ? 'Could not copy the link' : 'Share Slate'
  return (
    <button
      type="button"
      className={`share-button${outcome ? ` share-button--${outcome}` : ''}`}
      onClick={onClick}
      aria-label={label}
      title={label}
      data-outcome={outcome ?? 'idle'}
    >
      {outcome === 'copied' ? <CheckIcon size={16} /> : <ShareIcon size={16} />}
      <span className="share-button__text">{outcome === 'copied' ? 'Copied' : outcome === 'failed' ? 'Failed' : ''}</span>
    </button>
  )
}
