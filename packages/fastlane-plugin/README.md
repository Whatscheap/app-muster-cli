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
    app_muster_upload(screenshots: 'fastlane/screenshots') # into the brand's Prepare for review › Images, or a live app's store listing
  end
end
```

`app_muster_icons` puts the icons made in App Muster into the app's project before the build: see [Icons](#icons).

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
| `screenshots` | A folder of screenshots (`APP_MUSTER_SCREENSHOTS`) to upload instead of builds: its PNG and JPEG files, by their paths in it. One whose name ends in `_framed`, as `frame_screenshots` writes them, is finished and used as it is; App Muster makes new store screenshots of the others |
| `app_identifier` | Read from the file. Given, App Muster refuses a file that says otherwise (one file only). With `screenshots`, the app they are for, else the Appfile's |
| `version`, `build_number` | Read from each file. Given, every file must have them |
| `api_token` | `APP_MUSTER_UPLOAD_TOKEN`, else the CI's OpenID Connect token |
| `api_url` | `APP_MUSTER_API_URL`, else `https://app.appmuster.com` |
| `wait` | `true`: App Muster checks each file before the lane goes on |
| `timeout` | `120` seconds a call may go without progress |

Each file's bundle ID, version and build number are read on the CI machine and declared with it. A build over 64 MiB goes in parts of 32 MiB through App Muster, up to 16 GiB. A part that fails is sent again; a lane run again sends only the parts App Muster doesn't have yet.

The lane fails when App Muster refuses a build or a screenshot folder, or takes none of its screenshots, naming the code and the fix, and before any call when the folder isn't there or has no PNG or JPEG files. `lane_context[SharedValues::APP_MUSTER_BUILD_IDS]` and `APP_MUSTER_BUILD_URLS` hold the builds it took, `APP_MUSTER_SCREENSHOTS_URL` where the screenshots are.

A build of another version than the app's release waits for is taken all the same: the lane prints `Release 3.5.1 needs a 3.5.1 build.` and goes on, and the build's hash in what the action returns has `waitingRelease`.

## Icons

`app_muster_icons` writes a brand's icons into its Xcode or Android project. Run it before the build:

```ruby
platform :ios do
  lane :beta do
    app_muster_icons(project_path: 'Runner/Assets.xcassets') # the app is the Appfile's
    gym
    app_muster_upload
  end
end

platform :android do
  lane :harbor do
    app_muster_icons(app_identifier: 'com.example.harbor', res_path: 'app/src/harbor/res') # a flavour's own
    gradle(task: 'bundleHarborRelease')
    app_muster_upload
  end
end
```

| Option | Default |
|---|---|
| `app_identifier` | The Appfile's `app_identifier`, or its `package_name` on Android |
| `platform` | The `platform` block's. Needed only when an iOS and an Android app have the same ID |
| `project_path` | `APP_MUSTER_PROJECT_PATH`, else `.`: the project's folder, or for iOS the asset catalog (`Assets.xcassets`) or the icon set itself (`AppIcon-Harbor.appiconset`) |
| `res_path` | `APP_MUSTER_RES_PATH`, else the project's `app/src/main/res`. For a flavour, its own: `app/src/harbor/res` |
| `badge` | `APP_MUSTER_ICON_BADGE`, else none. A text of up to 12 characters drawn on the icons of a test build, such as `Beta` or a version |
| `api_token`, `api_url`, `timeout` | As for `app_muster_upload`, a job without a token too |

What it writes:

- **iOS**: `AppIcon.appiconset` with the single-size icon, and its dark and tinted looks when they were made. Entries for a Mac or a watch stay, and so does the rest of the asset catalog. Pictures of the old icon go.
- **Android**: the adaptive icon (with its themed one), and the pictures phones before Android 8 show, in the largest density: Android scales it down. The names are the manifest's `android:icon` and `android:roundIcon`. The same icon in other densities goes, or older phones would show it. In a flavour's folder, it covers each density the main icon has.

A file that is the same already isn't touched, so the lane can run every time. The action returns the paths it wrote or removed, also in `lane_context[SharedValues::APP_MUSTER_ICON_FILES]`. When an image can't be downloaded, nothing is written.

A badge is for test builds only: it goes into the build as part of the icon. Run the action without `badge` before a store build, and the plain icons are back.

## Install

Not on RubyGems yet. Until then, take it from its repository in `fastlane/Pluginfile`:

```ruby
gem 'fastlane-plugin-app_muster', git: 'https://github.com/Whatscheap/app-muster-cli', glob: 'packages/fastlane-plugin/*.gemspec'
```

## License

MIT.
