/**
 * Lets the form shown inside the website wear the website's look. The practice portal owns the styles; this only
 * hands it the current colours, text size and fonts. The form is served from this same origin.
 */
const COLOURS = ['page', 'surface', 'ink', 'muted', 'line', 'edge', 'tint', 'fill', 'fill-edge', 'on-fill', 'brand']

export function dress(frame: HTMLIFrameElement | null | undefined) {
  const doc = frame?.contentDocument
  if (!doc?.head) return
  const site = getComputedStyle(document.documentElement)
  const root = doc.documentElement.style
  for (const name of COLOURS) root.setProperty(`--u-${name}`, site.getPropertyValue(`--color-${name}`).trim())
  root.setProperty('--u-text', getComputedStyle(document.body).fontSize)
  root.setProperty('--u-font', getComputedStyle(document.body).fontFamily)
  root.colorScheme = site.colorScheme
  if (doc.getElementById('urimai-fonts')) return
  // The website's bundled fonts, so Tamil and English read the same inside the form.
  const style = doc.createElement('style')
  style.id = 'urimai-fonts'
  style.textContent = [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .filter((rule) => rule.cssText.startsWith('@font-face'))
    .map((rule) => rule.cssText)
    .join('\n')
  doc.head.appendChild(style)
}
