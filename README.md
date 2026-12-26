# App Muster CLI and fastlane plugin

- [`apps/cli`](apps/cli): `appmuster`, which uploads iOS and Android builds and store screenshots to [App Muster](https://appmuster.com) from a Mac or any CI.
- [`packages/fastlane-plugin`](packages/fastlane-plugin): the same from a lane, as `app_muster_upload`, and a brand's icons into its project, as `app_muster_icons`.
- `packages/build-identity`: reads what an IPA or AAB says it is, without unpacking it.
- `packages/domain`: the rules the CLI shares with App Muster, generated.

## Build

```bash
npm install
npm run typecheck
npm run build      # apps/cli/dist/appmuster.js
```

## Contributing

This repository is a copy of a part of App Muster's own, and is written over with each release. Please open an issue rather than a pull request.

## License

MIT.
