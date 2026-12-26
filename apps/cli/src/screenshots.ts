import { readdir, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { PUT_ATTEMPTS, apiErrorOf, backoff, type Client } from './client.ts'
import { md5Of, streamOf } from './file.ts'
import { EXIT, exitOf, type ExitCode } from './output.ts'
import type { ApiError, Platform, ScreenshotSet } from './v1.ts'

/**
 * `appmuster upload <folder> --app <bundle id>`: the screenshots Maestro or fastlane wrote into a folder, to the
 * brand's Prepare for review › Images or a live app's store listing. Every PNG and JPEG in it is declared by its path;
 * App Muster answers which ones it takes (the store page's languages, phone and tablet sizes, a framed copy instead of
 * its capture), the CLI PUTs those, then completes. The same token and presigned PUTs as builds.
 */

/** What one folder came to: its set, or what refused it. */
export interface FolderResult {
  file: string
  exitCode: ExitCode
  screenshots?: ScreenshotSet
  error?: ApiError
}

/** An image by its name; the rest of a folder (fastlane's screenshots.html, .DS_Store) isn't declared. */
const IMAGE = /\.(png|jpe?g)$/i

/** One image in the folder: its path inside it with / between folders, where it is on disk, and its size. */
export interface FolderImage {
  path: string
  file: string
  size: number
}

/** Every image in `folder` and the folders in it, in code-point order of their paths (the order screenshots take). */
export async function imagesIn(folder: string): Promise<FolderImage[]> {
  const found: FolderImage[] = []
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name)
      if (entry.isDirectory()) await walk(file)
      else if (entry.isFile() && IMAGE.test(entry.name)) found.push({ path: relative(folder, file).split(sep).join('/'), file, size: (await stat(file)).size })
    }
  }
  await walk(folder)
  return found.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/**
 * One folder: its images' sizes and MD5s, the declare, a PUT for each image App Muster takes (each tried
 * `PUT_ATTEMPTS` times on its URL; 412 means an earlier try landed), then complete, whose answer is the verdict.
 */
export async function uploadFolder(client: Client, folder: string, app: { bundleId: string; platform?: Platform }, options: { sleep: (ms: number) => Promise<void>; stderr: (text: string) => void }): Promise<FolderResult> {
  const refused = (error: ApiError, exitCode: ExitCode = EXIT.refused): FolderResult => ({ file: folder, exitCode, error })
  const images = await imagesIn(folder)
  if (!images.length) return refused({ code: 'no-screenshots', message: `There are no PNG or JPEG files in ${folder}.` })
  const files = []
  for (const image of images) files.push({ path: image.path, size: image.size, md5: await md5Of(image.file) })
  const declared = await client.declareScreenshots({ ...(app.platform ? { platform: app.platform } : {}), bundleId: app.bundleId, files })
  if (declared.error) return refused(apiErrorOf(declared.error), exitOf(declared.error.status))
  const byPath = new Map(images.map((image) => [image.path, image]))
  for (const entry of declared.data.files) {
    const image = byPath.get(entry.path)
    if (!entry.upload || !image) continue
    for (let attempt = 1; ; attempt++) {
      const put = await client.put(entry.upload, () => streamOf(image.file), image.size)
      if (put.ok) break
      if (attempt >= PUT_ATTEMPTS) return refused(apiErrorOf(put.error), EXIT.unreachable)
      const wait = backoff(attempt)
      options.stderr(`  upload ${entry.path}: ${put.error.code} (${put.error.status || 'no answer'}), trying again in ${Math.ceil(wait / 1000)} s\n`)
      await options.sleep(wait)
    }
  }
  const completed = await client.completeScreenshots(declared.data.id)
  if (completed.error) return refused(apiErrorOf(completed.error), exitOf(completed.error.status))
  return { file: folder, exitCode: EXIT.accepted, screenshots: completed.data }
}
