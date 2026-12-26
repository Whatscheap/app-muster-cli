/**
 * The upload API's shapes, hand-written from apps/api/src/v1/app-muster-v1.json (test/client.test.ts keeps them in
 * step). The fastlane plugin has its own client in Ruby.
 */

export type Platform = 'ios' | 'android'

export const BUILD_STATES = ['awaiting-upload', 'rejected', 'held', 'claimed', 'sending', 'in-store', 'failed', 'expired'] as const
export type BuildState = (typeof BUILD_STATES)[number]

/** States that mean App Muster took the build: in an app's pool, or a release has it. */
export const ACCEPTED: readonly BuildState[] = ['held', 'claimed', 'sending', 'in-store']

export interface Identity {
  platform: Platform
  bundleId: string
  version: string
  build: string
}

export interface ApiError {
  code: string
  message: string
  field?: 'platform' | 'bundleId' | 'version' | 'build'
  declared?: string
  found?: string
}

export interface Build {
  id: string
  state: BuildState
  platform: Platform
  size: number
  identity?: Identity
  reason?: ApiError
  releaseId?: string
  /** The release the build's app waits in, when it is of another version than the build. */
  waitingRelease?: { version: string }
  sameAs?: string
  createdAt: string
  completedAt?: string
  expiresAt?: string
  url?: string
}

export interface Upload {
  method: 'PUT'
  url: string
  headers: Record<string, string>
  expiresAt: string
}

/** A build sent in parts: the part size, how many, and which App Muster has. */
export interface Parts {
  size: number
  count: number
  done: number[]
}

export interface Declared extends Build {
  upload?: Upload
  parts?: Parts
}

export interface PartSent extends Parts {
  part: number
  sha256: string
}

export interface DeclareRequest {
  platform: Platform
  size: number
  md5?: string
  bundleId?: string
  version?: string
  build?: string
  parts?: { size: number; sha256: string[] }
}

/** `appmuster login` (RFC 8628 §3.2). */
export interface DeviceAuthorization {
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete: string
  expires_in: number
  interval: number
}

/** The token a login's approval gives (RFC 8628 §3.5), or its error. */
export interface DeviceToken {
  access_token: string
  token_type: 'Bearer'
  workspace: { id: string; name: string }
  token: { id: string; name: string }
}

export interface OAuthError {
  error: string
  error_description: string
}

export interface WhoAmI {
  workspace: { id: string; name: string }
  token: { id: string; name: string; kind: 'workspace' | 'cli' | 'ci'; owner?: { email: string; name: string }; expiresAt?: string }
  ci?: { provider: 'github' | 'gitlab' | 'bitbucket'; repository: string; runId: string; ref: string }
  apps?: Array<{ id: string; name: string; platform: Platform; bundleId: string }>
}

/** Whether an app can be released, and the version and build number to give its next build. */
export interface Preflight {
  app: { id: string; name: string; platform: Platform; bundleId: string }
  ready: boolean
  version: string
  build?: string
  problems: Array<{ code: string; message: string }>
  warnings: Array<{ code: string; message: string }>
  release?: { id: string; version: string; waitsForBuild: boolean }
  checkedAt?: string
  url?: string
}

export interface PreflightQuery {
  bundleId: string
  platform?: Platform
  version?: string
}

/** What a build is and what it holds, by name: never the file, nor what a name is given. */
export interface CompareRequest extends Identity {
  contents: {
    parts: Partial<Record<'permissions' | 'usage' | 'entitlements' | 'background' | 'features' | 'abis' | 'extensions' | 'url-schemes' | 'libraries', string[]>>
    minOs?: string
    firebase?: { appId: string; bundleId?: string }
  }
}

/** One thing that isn't as in the app's live build. */
export interface ComparisonChange {
  part: keyof CompareRequest['contents']['parts'] | 'min-os' | 'firebase'
  change: 'added' | 'removed' | 'changed'
  name?: string
  from?: string
  to?: string
  look?: 'other-app' | 'declare'
  of?: string
  help?: string
}

/** A build against its app's live one; without `since` there was none to compare with. */
export interface Comparison {
  app: { id: string; name: string; platform: Platform; bundleId: string }
  version: string
  build: string
  since?: { version: string; build: string }
  changes: ComparisonChange[]
  url?: string
}

/** A CI run's credential, for its OpenID Connect token. */
export interface OidcCredential {
  token: string
  expiresAt: string
  workspace: { id: string; name: string }
  repository: string
  apps: string[]
}

/** A screenshot folder as declared: each image's path inside it (with / between folders), size and MD5. */
export interface ScreenshotsRequest {
  platform?: Platform
  bundleId: string
  files: Array<{ path: string; size: number; md5?: string }>
}

/** What a screenshot is for: Google Play's tablets are 7-inch and 10-inch, iPhone Duo has two displays. */
export type ScreenshotSize = 'iphone' | 'ipad' | 'android' | 'android-7' | 'android-10' | 'duo-outer' | 'duo-inner'

/** One declared file: where to PUT it, the size it went to and the other language it is in, or why it was left out. */
export interface ScreenshotSetFile {
  path: string
  upload?: Upload
  size?: ScreenshotSize
  locale?: string
  skipped?: string
}

/** A screenshot folder's set: waiting for its files, or done with how many screenshots each size took in the store page's own language. */
export interface ScreenshotSet {
  id: string
  state: 'awaiting-upload' | 'done' | 'refused'
  platform: Platform
  bundleId: string
  brand: string
  locale: string
  files: ScreenshotSetFile[]
  counts?: Partial<Record<ScreenshotSize, number>>
  /** Done: how many files were taken as captures, for App Muster to make screenshots of, and how many as finished pictures. */
  captures?: number
  finished?: number
  url?: string
  createdAt: string
  completedAt?: string
  expiresAt: string
}

export const DEFAULT_API_URL = 'https://app.appmuster.com'
export const TOKEN_ENV = 'APP_MUSTER_UPLOAD_TOKEN'
export const API_URL_ENV = 'APP_MUSTER_API_URL'
