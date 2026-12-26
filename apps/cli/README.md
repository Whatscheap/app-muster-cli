# @app-muster/cli

`appmuster` uploads signed `.ipa` and `.aab` files, and the store screenshots a CI took, to App Muster from a Mac or any CI runner, checks builds against the stores' published policy deadlines, and answers before a build whether an app can be released. It ships as a single bundled JavaScript file with zero runtime dependencies (Node 20.12 or later).

If your builds already go to App Store Connect or Google Play, you don't need `appmuster upload`: App Muster finds them there. It is for a CI, or a Mac, without store keys: it sends the signed build to App Muster, and a release uploads it to the store.

## Install

```bash
npm install --global @app-muster/cli
```

In CI, run it without installing: `npx --yes @app-muster/cli@1 upload build/App.ipa`.

You need an [App Muster](https://appmuster.com) workspace to upload. `appmuster check` works without one.

## Usage

```bash
# On a Mac: sign in once (approve the code in App Muster), then upload
appmuster login
appmuster check build/harbor.ipa
appmuster upload build/harbor.ipa

# In CI with an upload token
export APP_MUSTER_UPLOAD_TOKEN="amu_..."
appmuster upload app/build/outputs/bundle/*Release/*.aab

# In GitHub Actions (permissions: id-token: write), GitLab CI (id_tokens: APP_MUSTER_ID_TOKEN, aud: app-muster)
# or Bitbucket Pipelines (oidc: audiences: [app-muster]): no token in the secrets
appmuster upload build/harbor.ipa

# Before the build: can the app be released, and as which version and build number
appmuster preflight --app com.acmefit.harbor --platform ios

# After the build: what it has that the app's live build doesn't
appmuster compare build/harbor.ipa

# Screenshots Maestro or fastlane wrote, into the brand's Prepare for review › Images or a live app's store listing
appmuster upload fastlane/screenshots --app com.acmefit.harbor

appmuster status bld-01example
appmuster whoami
appmuster logout
```

Which token a command uses: `--token`, else `APP_MUSTER_UPLOAD_TOKEN`, else the CI's OpenID Connect token exchanged for an hour's credential of its repository's apps (exchanged again when it runs out mid-upload), else what `appmuster login` saved for the API URL in `~/.config/appmuster/credentials.json` (`$XDG_CONFIG_HOME` when set; the file 0600, the folder 0700). No `.env` file is read.

`appmuster upload` reads the bundle ID, version and build number from the archive before anything is sent, prints the policy deadlines the build doesn't meet, each with its day (it uploads anyway), and declares the build. Up to 64 MiB it streams one presigned `PUT` via `node:http`; above, it sends 32 MiB parts to App Muster, each with its SHA-256 declared, one after another. A rerun sends only the parts App Muster doesn't have, from any computer; this computer also keeps the part hashes in `~/.config/appmuster/uploads` until the upload completes, so it doesn't read the file again. A 3 GiB upload stays under 200 MB of memory.

A build of another version than the app's release waits for is accepted all the same: it stays in the app's pool, `  Release 3.5.1 needs a 3.5.1 build.` is printed under its line, and with `--json` the build has `waitingRelease`. `appmuster status` says it too, for as long as the release waits.

`appmuster preflight` asks App Muster what New release would say of the app: what stops it, what to know, the version of the release that waits for its build (else the next one it can take), and the next build number, read from the store. `--release 3.6.0` asks about the version you are about to build. With `--json` it is one line, `{ app, exitCode, preflight }`, so a job can read `.preflight.version` and `.preflight.build`. It changes no app, build, or release.

`appmuster compare` reads the names a build holds (permissions, usage description keys, extensions, URL schemes, native architectures, frameworks or Gradle dependencies, and its Firebase app ID) and asks App Muster what is different from the app's live build. A Firebase config of another app and a permission Google wants declared in Play Console are marked with `!`. The file isn't sent, nor what any name is set to: `--json` prints `{ file, exitCode, sent, comparison }`, and `sent` is the whole request. App Muster compares the next builds with what it kept of this one, so run it on every build you send to a store yourself; `appmuster upload` needs no `compare`. What it finds never fails the job: the exit code is 0 once the builds were compared.

A screenshot whose file name ends in `_framed` is a finished picture and is used as it is. Every other one is a capture, whatever its size: App Muster makes new store screenshots of it, for somebody to look at before they are used. `appmuster upload` prints how many it took as each, and with `--json` the set has `captures` and `finished`.

`appmuster login` is OAuth 2.0 device authorization (RFC 8628): it shows a code, opens App Muster's **Sign in to the CLI** page (`--no-browser` prints the address), and polls until an Owner or Admin approves it. The token is that person's, listed as "CLI on <computer>", and stops working when they leave the workspace.

## Options

| Flag | Environment variable | Default | Description |
|---|---|---|---|
| `--token <token>` | `APP_MUSTER_UPLOAD_TOKEN` | — | Upload token (`amu_...`). |
| `--api-url <url>` | `APP_MUSTER_API_URL` | `https://app.appmuster.com` | API base URL (`https://` required; `http://` allowed for localhost only). |
| `--app <bundle id>` | — | — | `preflight`: the app to ask about. `upload`: the app a screenshot folder is for. |
| `--platform <name>` | — | — | `ios` or `android`, when an iOS and an Android app have the same ID. `preflight` and folders. |
| `--release <version>` | — | — | `preflight`: the version you are about to build. |
| `--answer <id=value>` | — | — | `check`: answer a [review question](#review-questions) (`needs-login=yes`); repeat for more. |
| `--json` | — | `false` | One JSON line per file or folder on stdout (`check`: the report; `preflight`: the answer; `compare`: what was sent and the answer). |
| `--no-wait` | — | `false` | Builds only: exit after the `PUT` without calling `/complete`. A build in parts is completed anyway. |
| `--no-browser` | — | `false` | `login`: print the address instead of opening the browser. |
| `-h`, `--help` | — | — | Print usage help. |
| `-v`, `--version` | — | — | Print CLI version. |

## Review questions

`appmuster check` reads the build for the deadlines. What a build can't say, you answer with `--answer <id>=yes`, `no` or `not-sure`, and the check covers the review rules it decides.

| ID | Question |
|---|---|
| `needs-login` | Do people have to sign in to use the app? |
| `can-sign-up` | Can people create an account in the app? |
| `deletes-in-app` | Can they delete their account in the app? |
| `sells-digital` | Does the app sell digital goods or subscriptions? |
| `many-brands` | Do you publish the same code for more than one brand? |
| `new-personal-play` | Is the Google Play account a personal one made after November 13, 2023? |

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Accepted (`held`, `claimed`, `sending`, `in-store`), uploaded with `--no-wait`, a screenshot folder `done`; `check`: nothing fails; `preflight`: ready. Also a build of another version than the app's release waits for. |
| `1` | Usage error (unknown command/flag), or a file or folder that doesn't exist. Nothing is uploaded. |
| `2` | Refused by local archive checks or App Muster (`400`, `404`, `409`, `413`, `422`); a screenshot folder with no PNG or JPEG files in it, or of which App Muster took none; `preflight`: the app can't be released. |
| `3` | Token, sign-in or workspace authorization failure (`401`, `403`, a malformed token, a denied or expired code). Stops remaining files. |
| `4` | Network or server error after retries (5 tries on `429`/`5xx`, 3 `PUT` attempts, 60 s per call, 120 s of a silent socket). Stops remaining files. |
| `5` | `check`: a build fails a published deadline or a review rule. |
| `6` | `check`: nothing fails, but something wasn't checked (a file not read, the calendar not reached). |

## License

MIT. The source is at [github.com/Whatscheap/app-muster-cli](https://github.com/Whatscheap/app-muster-cli).
