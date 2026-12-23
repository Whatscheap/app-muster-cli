import { spawn } from 'node:child_process'

/**
 * Opening the sign-in page in the default browser: only a page of the API's own origin, https (plain
 * http only for a local API), with no character a shell or a launcher would read as more than a URL and no control
 * character, opened as parsed, and never through a shell: `open` on macOS, `xdg-open` on Linux,
 * `rundll32 url.dll,FileProtocolHandler` on Windows (as `cmd /c start` would read `&` and `^`). False when there is
 * nothing to open it with: the CLI prints the address instead.
 */

/** Characters a URL from App Muster never has and a shell or launcher would act on. */
const UNSAFE = /[\s"'`$&|;<>^%!(){}\\]/
/** C0 control characters and DEL, which a URL parser drops or reads as the end of the URL. */
const control = (text: string) => [...text].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)
const plain = (text: string) => !text.startsWith('-') && !UNSAFE.test(text) && !control(text)

/** The page to open and show, as parsed (`href`), when `url` is a page of `apiUrl` the CLI may open; else why not. */
export function loginPage(url: string, apiUrl: string): { href: string } | { problem: string } {
  let page: URL
  let api: URL
  try {
    page = new URL(url)
    api = new URL(apiUrl)
  } catch {
    return { problem: `${JSON.stringify(url)} isn't a URL.` }
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname)
  if (!plain(url) || !plain(page.href)) return { problem: `${JSON.stringify(url)} isn't a plain URL.` }
  if (page.protocol !== 'https:' && !(local && page.protocol === 'http:')) return { problem: `${url} isn't https.` }
  if (page.origin !== api.origin) return { problem: `${url} isn't on ${api.origin}.` }
  return { href: page.href }
}

export function openUrl(url: string): Promise<boolean> {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]]
  return new Promise((done) => {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true, shell: false })
      child.once('error', () => done(false))
      child.once('spawn', () => {
        child.unref()
        done(true)
      })
    } catch {
      done(false)
    }
  })
}
