# Simzo phone test

Runs every test in your repo on a cloud phone for each pull request, then comments with the results, a replay and a video.

[Website](https://simzo.dev) · [Docs](https://simzo.dev/docs) · [Setup guide](https://simzo.dev/blog/mobile-tests-on-every-pull-request) · [Which test tool to use](https://simzo.dev/blog/maestro-vs-appium-vs-espresso-vs-xcuitest)

## Setup

1. Create an API key at [simzo.dev](https://simzo.dev/settings/api-keys). Save it in your repo as an Actions secret named `SIMZO_API_KEY`.
2. Add `.github/workflows/simzo.yml`:

```yaml
name: phone test
on: pull_request
permissions:
  contents: read
  pull-requests: write # for the comment
jobs:
  android:
    runs-on: ubuntu-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: 17 }
      - run: ./gradlew assembleDebug assembleAndroidTest
      - uses: Edgenix-AI/simzo-action@v1
        with:
          api-key: ${{ secrets.SIMZO_API_KEY }}
```

That is all. The action takes the app you just built, finds the tests in your repo, runs every one on a phone, and lists them in one comment.

## Tests it finds

| Tests | Where |
|---|---|
| Maestro | A `.maestro` or `maestro` folder. Your `config.yaml` decides which flows run |
| Espresso | The test APK from `./gradlew assembleAndroidTest` |
| XCUITest | `Build/Products` from `xcodebuild build-for-testing -sdk iphonesimulator`, on a macOS runner |
| Appium | Your own command: `appium: npm run e2e` |
| Simzo steps | `simzo/*.json` |

No tests yet? The app is installed, opened and pictured.

A test that cannot run is listed as `not run`, with the reason. Maestro flows with JavaScript are the usual case.

**Maestro variables.** Pass them like `maestro test -e`:

```yaml
          flow-env: |
            USERNAME=demo
            PASSWORD=${{ secrets.DEMO_PASSWORD }}
```

**Appium.** Leave your tests as they are. The phone answers at `http://127.0.0.1:4723` while your command runs.

## Write a test

Add `simzo/steps.json`. The app is already open when the steps start.

```json
[
  { "type": "tap", "selector": { "text": "Sign in" } },
  { "type": "type", "text": "demo@example.com" },
  { "type": "wait_for", "selector": { "text": "Welcome" } },
  { "type": "screenshot" }
]
```

## Inputs

| Input | Default | |
|---|---|---|
| `api-key` | required | Simzo API key |
| `app` | the app you built | Path to an `.apk`, `.apks` or `.ipa`, or an `https://` link to one |
| `steps` | | Run only this steps file |
| `flow` | | Run only this Maestro flow, or folder of flows |
| `flow-env` | | Variables for the flows, one `NAME=value` per line |
| `appium` | | The command that starts your Appium tests |
| `device` | a phone that is free | Device id, for example `pixel_7_api36` |
| `record` | `true` | Attach a video |
| `comment` | `true` | Comment on the pull request |
| `name` | repo and commit | Name of the run |
| `project` | your personal project | Simzo project id |
| `timeout-minutes` | `20` | Longest time for each test |

Outputs: `status`, `session-id`, `test-run-id`, `replay-url`, `video-url`, `comment-url`.

## Good to know

- When all your phones are in use, the job waits up to 20 minutes for a free one.
- If the job is cancelled, the phone stops too.
- Pull requests from forks get no secrets, so the test cannot run there.
- Use test accounts and test data. The app, its video and the values in your flows are stored in your Simzo project.
