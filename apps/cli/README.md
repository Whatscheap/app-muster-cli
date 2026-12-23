# @app-muster/cli

`appmuster` uploads signed `.ipa` and `.aab` files, and the store screenshots a CI took, to App Muster from a Mac or any CI runner, and checks builds against the stores' published policy deadlines. It ships as a single bundled JavaScript file with zero runtime dependencies (Node 20.12 or later).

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

# Screenshots Maestro or fastlane wrote, into the brand's Prepare for review › Images
appmuster upload fastlane/screenshots --app com.acmefit.harbor

appmuster status bld-01example
appmuster whoami
appmuster logout
```

Which token a command uses: `--token`, else `APP_MUSTER_UPLOAD_TOKEN`, else the CI's OpenID Connect token exchanged for an hour's credential of its repository's apps (exchanged again when it runs out mid-upload), else what `appmuster login` saved for the API URL in `~/.config/appmuster/credentials.json` (`$XDG_CONFIG_HOME` when set; the file 0600, the folder 0700). No `.env` file is read.

`appmuster upload` reads the bundle ID, version and build number from the archive before anything is sent, prints the policy deadlines the build doesn't meet, each with its day (it uploads anyway), and declares the build. Up to 64 MiB it streams one presigned `PUT` via `node:http`; above, it sends 32 MiB parts to App Muster, each with its SHA-256 declared, one after another. A rerun sends only the parts App Muster doesn't have, from any computer; this computer also keeps the part hashes in `~/.config/appmuster/uploads` until the upload completes, so it doesn't read the file again. A 3 GiB upload stays under 200 MB of memory.

A build of another version than the app's release waits for is accepted all the same: it stays in the app's pool, `  Release 3.5.1 needs a 3.5.1 build.` is printed under its line, and with `--json` the build has `waitingRelease`. `appmuster status` says it too, for as long as the release waits.

`appmuster login` is OAuth 2.0 device authorization (RFC 8628): it shows a code, opens App Muster's **Sign in to the CLI** page (`--no-browser` prints the address), and polls until an Owner or Admin approves it. The token is that person's, listed as "CLI on <computer>", and stops working when they leave the workspace.

## Options

| Flag | Environment variable | Default | Description |
|---|---|---|---|
| `--token <token>` | `APP_MUSTER_UPLOAD_TOKEN` | — | Upload token (`amu_...`). |
| `--api-url <url>` | `APP_MUSTER_API_URL` | `https://app.appmuster.com` | API base URL (`https://` required; `http://` allowed for localhost only). |
| `--app <bundle id>` | — | — | The app a screenshot folder is for. Folders only. |
| `--platform <name>` | — | — | `ios` or `android`, when an iOS and an Android app have the same ID. Folders only. |
| `--answer <id=value>` | — | — | `check`: answer a [review question](#review-questions) (`needs-login=yes`); repeat for more. |
| `--json` | — | `false` | One JSON line per file or folder on stdout (`check`: the report). |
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
| `0` | Accepted (`held`, `claimed`, `sending`, `in-store`), uploaded with `--no-wait`, a screenshot folder `done`; `check`: nothing fails. Also a build of another version than the app's release waits for. |
| `1` | Usage error (unknown command/flag or missing file). |
| `2` | Refused by local archive checks or App Muster (`400`, `404`, `409`, `413`, `422`). |
| `3` | Token, sign-in or workspace authorization failure (`401`, `403`, a malformed token, a denied or expired code). Stops remaining files. |
| `4` | Network or server error after retries (5 tries on `429`/`5xx`, 3 `PUT` attempts, 60 s per call, 120 s of a silent socket). Stops remaining files. |
| `5` | `check`: a build fails a published deadline or a review rule. |
| `6` | `check`: nothing fails, but something wasn't checked (a file not read, the calendar not reached). |

## License

MIT. The source is at [github.com/Whatscheap/app-muster-cli](https://github.com/Whatscheap/app-muster-cli).
