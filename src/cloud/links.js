/* Links that carry a secret: a shared quote and an invitation.
   The secret goes after the '#': the browser never sends that part to a
   server, so it doesn't end up in GitHub's or Cloudflare's logs. */
const home = lang => `${window.location.origin}/${lang === 'en' || !lang ? '' : `${lang}/`}`
export const quoteUrl = (token, lang) => `${home(lang)}#quote=${token}`
export const inviteUrl = (token, lang) => `${home(lang)}#invite=${token}`

/* The token of a shared quote in the address, or null. */
export const sharedToken = (hash = window.location.hash) => /^#quote=([\w-]{4,80})$/.exec(hash)?.[1] ?? null
