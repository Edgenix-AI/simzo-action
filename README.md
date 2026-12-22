# Simzo phone test

Runs your app on a cloud phone for every pull request, then comments with the result, a replay and a video.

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
      - run: ./gradlew assembleDebug
      - uses: Edgenix-AI/simzo-action@v1
        with:
          api-key: ${{ secrets.SIMZO_API_KEY }}
          app: app/build/outputs/apk/debug/app-debug.apk
```

This installs the app, opens it and takes a picture. The job fails if the app cannot be installed or opened.

## Write a test

Add `simzo/steps.json` and set `steps: simzo/steps.json`. The app is already open when the steps start.

```json
[
  { "type": "tap", "selector": { "text": "Sign in" } },
  { "type": "type", "text": "demo@example.com" },
  { "type": "wait_for", "selector": { "text": "Welcome" } },
  { "type": "screenshot" }
]
```

Already have a Maestro flow? Set `flow: .maestro/login.yaml` instead.

## Inputs

| Input | Default | |
|---|---|---|
| `api-key` | required | Simzo API key |
| `app` | required | Path to an `.apk` or `.apks`, or an `https://` link to one |
| `steps` | | Path to a steps file |
| `flow` | | Path to a Maestro flow |
| `device` | a phone that is free | Device id, for example `pixel_7_api36` |
| `record` | `true` | Attach a video |
| `comment` | `true` | Comment on the pull request |
| `name` | repo and commit | Name of the run |
| `project` | your personal project | Simzo project id |
| `timeout-minutes` | `20` | Longest wait for the test |

Outputs: `status`, `session-id`, `test-run-id`, `replay-url`, `video-url`, `comment-url`.

## Good to know

- When all your phones are in use, the job waits up to 20 minutes for a free one.
- If the job is cancelled, the phone stops too.
- Pull requests from forks get no secrets, so the test cannot run there.
- Use test accounts and test data. The app and its video are stored in your Simzo project.
