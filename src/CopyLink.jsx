import { useState } from 'react'
import { useI18n } from './i18n/context.js'

/* A link in a read-only box with its copy button. The box stays visible
   because copying can fail (an old browser, a denied permission) and then
   the person can still select it by hand. */
export default function CopyLink({ url, label }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true) } catch { setCopied(false) }
  }
  return (
    <div className="copy-link">
      <input className="text-input" readOnly value={url} aria-label={label} onFocus={e => e.target.select()} />
      <button type="button" className="controls" onClick={copy}>{copied ? t('cloud.copied') : t('cloud.copy')}</button>
    </div>
  )
}
