# fastlane-plugin-app_muster

`app_muster_upload` hands the builds a lane made to App Muster, into each app's pool, where a release takes them to the stores: the IPA, the AAB, or every AAB flavour one Gradle call built, in one step.

```ruby
platform :android do
  lane :fleet do
    gradle(task: 'bundle', build_type: 'Release') # every flavour
    app_muster_upload                             # all of them, one after another
  end
end

platform :ios do
  lane :beta do
    gym
    app_muster_upload
  end

  lane :screenshots do
    capture_screenshots                                  # fastlane snapshot, or Maestro into the same folder
    app_muster_upload(screenshots: 'fastlane/screenshots') # into the brand's Prepare for review › Images
  end
end
```

Put the upload token (Integrations › Upload tokens) in a CI secret named `APP_MUSTER_UPLOAD_TOKEN`.

Or upload without a token: on a repository connected to App Muster with uploads without a token on, the job's OpenID Connect token is exchanged for a credential for that repository's apps, valid for an hour and exchanged again if it runs out mid-upload.

| CI | What the job needs |
|---|---|
| GitHub Actions | `permissions: id-token: write` |
| GitLab CI | `id_tokens: APP_MUSTER_ID_TOKEN: aud: app-muster` |
| Bitbucket Pipelines | `oidc: { audiences: [app-muster] }` on the step (the workspace-wide audience is refused) |

A token given always goes first: `api_token`, then `APP_MUSTER_UPLOAD_TOKEN`, then the CI's.

| Option | Default |
|---|---|
| `file`, `files` | What the lane built: the IPA in `platform :ios`, every AAB of the last gradle call in `platform :android`; outside a platform block the AABs, else the IPA |
| `screenshots` | A folder of screenshots (`APP_MUSTER_SCREENSHOTS`) to upload instead of builds: its PNG and JPEG files, by their paths in it |
| `app_identifier` | Read from the file. Given, App Muster refuses a file that says otherwise (one file only). With `screenshots`, the app they are for, else the Appfile's |
| `version`, `build_number` | Read from each file. Given, every file must have them |
| `api_token` | `APP_MUSTER_UPLOAD_TOKEN`, else the CI's OpenID Connect token |
| `api_url` | `APP_MUSTER_API_URL`, else `https://app.appmuster.com` |
| `wait` | `true`: App Muster checks each file before the lane goes on |
| `timeout` | `120` seconds a call may go without progress |

Each file's bundle ID, version and build number are read on the CI machine and declared with it. A build over 64 MiB goes in parts of 32 MiB through App Muster, up to 16 GiB. A part that fails is sent again; a lane run again sends only the parts App Muster doesn't have yet.

The lane fails when App Muster refuses a build or a screenshot folder, naming the code and the fix. `lane_context[SharedValues::APP_MUSTER_BUILD_IDS]` and `APP_MUSTER_BUILD_URLS` hold the builds it took, `APP_MUSTER_SCREENSHOTS_URL` where the screenshots are.

A build of another version than the app's release waits for is taken all the same: the lane prints `Release 3.5.1 needs a 3.5.1 build.` and goes on, and the build's hash in what the action returns has `waitingRelease`.

## Install

Not on RubyGems yet. Until then, take it from its repository in `fastlane/Pluginfile`:

```ruby
gem 'fastlane-plugin-app_muster', git: 'https://github.com/Whatscheap/app-muster-cli', glob: 'packages/fastlane-plugin/*.gemspec'
```

## License

MIT.
