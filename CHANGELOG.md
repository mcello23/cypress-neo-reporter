# Changelog

## Unreleased

## 2.2.0

### Features

- Failed and flaky tests show the page at failure: its URL and title, a check of the failing `cy.get` or `cy.contains` against the page with the closest names it does have, the last 60 Cypress commands and the visible UI. The AI prompts include it. `failureContext: { dom: true }` adds the page's DOM with a copy button, and `failureContext: false` turns all of it off.
- The run log lists the flaky tests of the run, with their spec and number of attempts.
- The `FailureContext` type is exported.

### Fixes

- A JWT that the 500-character cut of a console error leaves without its signature is masked too.
- Per-test clips are cut again with Cypress 16.4 and later, which ship ffmpeg without ffprobe. Without ffprobe the video length is read from ffmpeg, so Cypress below 15.16 gets clips too, and the "ffprobe not found" warning is gone.
- The HTML report declares an empty icon, so browsers no longer request `/favicon.ico` from the server that hosts the report and log a 404 for it.

## 2.1.1

### Docs

- Added an interactive walkthrough GIF and dark-mode screenshots to `README.md` covering the overview, failure evidence & AI triage, owners/regressions/tags, gallery, and CI/Slack/gate outputs.
- Switched README media embeds to absolute `raw.githubusercontent.com` URLs so all screenshots and the walkthrough GIF render on npmjs.com as well as GitHub.

## 2.1.0

### Features

- A `summary` output, off by default, writes `<name>.<id>.summary.json`: the JSON without screenshots, videos, or steps and code of passed tests. `neo-reporter merge` reads it, and skips it when the full JSON sits next to it.
- Merging reports with more than one report name adds a Lanes table to the Markdown summary and the copied run summary, and `lanes` to the JSON, with each lane's HTML file name in `file`. The header lists the target of every lane. When the merge loads no history itself and every lane has history of the same family, the merged report uses it.
- Screenshots that an `after:screenshot` handler renamed to the test title alone, such as `pays by card.png`, are attached to that test when no other test that ran in the spec has that title, or when it is the only failed or flaky one with that title. A hook name, `(failed)`, `(attempt N)` and `(N)` after the title are understood, and a name that still says `(failed)` only goes to a failed or flaky test. Screenshots with a custom name stay unattached.
- `flakyWarnings: true` logs a warning for each flaky test on Azure Pipelines and GitHub Actions, linked to its spec file. The plugin then registers `after:spec` there even with video off.
- `redact: { keepQuery: true }` keeps the query string and fragment of failed-request URLs and the target URL. The values of parameters whose name ends like a secret, such as `refresh_token`, `api_key`, `client_secret` or `X-Amz-Signature`, stay masked. `neo-reporter merge --keep-query` does the same for a merge.
- A `css` option adds your own styles after the built-in ones. It is kept in the JSON, so merged reports keep it.
- `neo-reporter owners` writes `spec-owners.json` from the git history, for CI checkouts without it. A compiled `.js` spec takes the owner of its TypeScript source in that file, and its flaky-test warning links the source.
- `summaryDir` writes the `summary` output to its own folder.
- `remoteLanes` builds a lanes report at the end of each lane from the other lanes' summaries in an Azure Blob Storage folder: `All-lanes.html` and `All-lanes.summary.md` by default, an optional JUnit file with one passed test that carries the summary and attaches the HTML, and an optional link to the Tests tab of a classic release stage. The lane's Markdown summary ends with the lanes summary, from the first lane on, so the pipeline shows one summary. `remoteLanes.projectName` and `remoteLanes.fileName` give the lanes report the same title and file name whichever lane writes it. Attachment markers in test titles and errors are broken up, so the JUnit file attaches only the lanes report. A missing or expired SAS, a failed listing or a broken lane summary only warns.
- A `{file}` in `reportUrl` is replaced by the report's HTML file name and links each Lanes table row to that lane's report.
- `neo-reporter merge --azure-blob <url> --run <name>` and `mergeReports({ remoteLanes })` rebuild the lanes report from the folder, with the SAS from `NEO_BLOB_SAS`.
- `fileName` sets the base of the file names apart from `reportName`, which stays the label. `neo-reporter merge --file-name` does the same for a merge.
- `failedRequestStatuses` records more status codes as failed requests, such as `[401, 429]`, on top of 500 and up.
- The `RemoteLanesOptions` and `LaneSummary` types are exported.

### Fixes

- A hook screenshot whose default name leaves out inner `describe` titles, such as one from a hook outside every `describe`, goes to one test only: the only test that ran with that title, else the only failed or flaky one. It no longer goes to every test with that title, passing ones included.

## 2.0.0

### Breaking changes

- `setupNodeEvents` must return the config, and `neoReporter` now returns it: `return neoReporter(on, config, options)`. Without the returned config the support file records nothing and logs "Steps are not recorded". The run log also warns at the start of the run when the config was not returned.
- The package root exports only `neoReporter`, `createNeoReporter`, `mergeReports`, `generateReports`, `generateHtmlReport`, `generateMarkdownSummary`, `generateJUnitXml` and the types `ReportSummary`, `SpecData`, `TestData`, `NeoReporterOptions`, `MergeOptions`, `HistoryOptions`, `ReportOutput`, `ReportTheme`, `ReportFiles`, `MergeResult`, `RunHistory`, `HistoryRun`, `CiInfo`, `TestStep`, `TestAttempt`, `EmbeddedFile`, `NetworkFailure` and `RecordedTestPayload`. Removed: `STEPS_FILE_NAME`, `SPEC_OWNERS_FILE_NAME`, `DEFAULT_REPORTS_DIR`, `REPORT_OUTPUTS`, `MERGE_OUTPUTS`, `ReporterOptions`, `HistoryLoader`, `machineTimeZone`, `assertTimeZone`, `readSpecOwners`, `createHistoryLoader`, `attachRunHistory`, `buildReportSummary` and `reportFileBase`.
- `generateReports` takes `NeoReporterOptions`. `stepsFilePath` and `historyLoader` are gone.
- The `cypress` peer range is `^15.0.0 || ^16.0.0` instead of `>=15`.
- A run's JSON is named `<name>.<id>.json` instead of `<name>.json`. A merged JSON keeps `<name>.json`.
- `history.tests` and `history.durations` in the JSON are keyed by `<specFile> › <full title>` instead of the full title.
- The support file no longer writes `neo-reporter-steps.json`. Recorded steps stay in the memory of the plugin's process, so `generateReports` called from another process has no steps.
- Invalid options stop the run with an error: `outputs`, `theme`, `assets`, `history.provider`, `maxEmbedMb`, `history.runs`, `history.maxWeeks`, `timeZone` and `redact`. Unknown option names print a warning. `generateReports` checks its options too. `reportRoot`, `summaryFiles` and `baseline` are merge-only and print the unknown-option warning in the plugin and `generateReports`.
- CLI: the command must come first, extra arguments are rejected, and usage errors go to stderr with exit code 2 instead of 1.
- Screenshots are attached to a test only when their file name is the name Cypress gives that test by default: its full title, or a hook's name for it, cleaned up and cut the way Cypress does. A failure screenshot only goes to a failed or flaky test.
- Screenshots of passing tests are no longer embedded. `maxEmbedMb` (150 by default) caps screenshots and clips together and replaces the fixed 150 MB video cap.
- Redaction is on by default. Secrets are masked, and failed-request URLs and the target URL lose their query string and fragment. `redact: false` turns it off.

### Fixes

- Steps, errors, test code, timings and screenshots no longer attach to the wrong test when titles repeat across specs or one title starts with another.
- Azure DevOps history matches runs published from this reporter's own JUnit file, and runs with more than 1000 results are read in full.
- JUnit XML no longer contains characters that XML 1.0 forbids, such as ANSI escapes and NUL. ANSI codes are stripped from errors, steps and console errors.
- A reporter error logs a warning instead of failing the Cypress run, and each output file is written on its own, so one failure does not lose the others. A run that writes no file says so.
- The support file without the plugin no longer fails tests or skips the rest of the suite.
- The support file no longer injects a style, a data attribute or an <kbd>Alt</kbd>+<kbd>S</kbd> handler into the app under test.
- Without ffprobe (Cypress below 15.16) the failing spec's full video is kept instead of mistimed clips. One failed clip no longer discards the others, long titles, including emoji and other multi-byte characters, get short clip names, and ffmpeg calls time out after 5 minutes.
- Failure screenshots are attached for titles ending in a dot or space and for long titles that Cypress cuts short.
- Report buttons work for spec and owner names with apostrophes.
- The published type declarations compile with `skipLibCheck: false` without adding `cypress` to `tsconfig.json` types.

### Features

- `createNeoReporter(config, options)` returns the plugin's handlers to call from your own events, and the run warns when another plugin replaced its `before:run` handler.
- `keepVideos` leaves Cypress's videos in place.
- File history: `history: { provider: 'file', path }`, `neo-reporter merge --history-file` and `--baseline <report.json>`.
- A Slower than usual panel from history durations. Most unstable ranks tests by pass/fail flips, and the history panel names its source.
- GitHub Actions: branch, pull request head commit, run number and links in the header, the Markdown summary in the job summary, and `reportUrl` defaults to the run page. Slack and Teams messages link the run page when no `--report-url` is given.
- GitLab CI: branch, commit, pipeline and links in the header.
- `neo-reporter gate` with `--fail-on new|failed`, `--min-pass-rate` and a `quarantine.json` list. `merge` takes the same flags.
- `neo-reporter notify` posts to Slack or Microsoft Teams, with `--slack`, `--teams`, `NEO_SLACK_WEBHOOK` and `NEO_TEAMS_WEBHOOK`. `merge` takes the same flags.
- `@tags` in titles: a Tags panel, a `tag:` search and JUnit properties.
- `maxEmbedMb` and `assets: 'folder'` to control the report size.
- Browser and testing type per spec. Merged reports list every browser and mark specs and failure groups when they differ. Merge warns when the same spec, browser and testing type appear twice, and its output no longer depends on file order.
- The JSON report carries `schemaVersion` (1) and `reporterVersion`, and merge warns about files with another schema version.
- CLI: `--version` and a top-level `--help`.
- Each written file is logged with its size.
- Guides for [GitHub Actions](docs/github-actions.md) and [GitLab CI](docs/gitlab-ci.md).

### Security

- Spec and owner names no longer go into inline JavaScript, which closes script injection through git author names. Embedded media and history codes are escaped.
- The report carries a Content-Security-Policy that blocks network requests.
- The Markdown summary escapes test titles and errors.
- AI prompts fence the captured run data and tell the assistant to treat it as data.
- `redact` and `includeTestCode` options. Authorization and cookie headers (every Set-Cookie value), bearer tokens, JWTs, URL passwords, values of JSON keys such as `password`, `secret`, `token` and `api_key`, and the URL parameters `token`, `access_token`, `sig`, `code`, `key` and `password` are masked in every output, and merge cleans JSON written by 1.x.
- Merge skips JSON files with unexpected field values, and ignores screenshot and video paths in a JSON file that point outside that file's folder.
- Teams shows failure messages as plain text, so test output cannot add Markdown links.
- The Azure DevOps token goes only to the configured organization, with a warning when that URL is `http://`, whether it comes from `history.organization` or from the pipeline's collection URL.
- plyr 3.8.5 is vendored with its license, so the package has no runtime dependencies and the player in a report changes only with a reporter release.
- Releases are published from GitHub Actions with npm trusted publishing and provenance.

### Upgrading from 1.x

1. Use Cypress 15 or 16.
2. Return the config: `setupNodeEvents: (on, config) => neoReporter(on, config, options)`.
3. Point scripts that read a run's JSON at `<name>.<id>.json`, for example with a glob. `--baseline` takes either file. Dashboards that read `history.tests` or `history.durations` must look tests up by `<specFile> › <full title>`.
4. Replace imports of removed internals with the public API.
5. Check CI steps that call `neo-reporter`: put the command first, and expect exit code 2 for usage errors.
6. Fix any option the run now rejects.
7. If you need query strings in failed-request URLs, set `redact: false`.
8. If another plugin uses `before:run`, `after:spec` or `after:run`, call the `createNeoReporter` handlers from your own events. See [Known limitations](README.md#known-limitations).

## 1.0.0

First public release.

- One-file HTML report with failure groups, run history, steps, screenshots, video clips of failed tests, failed requests and console errors.
- AI triage prompts for the whole run and for each failed or flaky test.
- JUnit XML, JSON and Markdown summary outputs.
- Azure DevOps integration: build links, failure history from past test runs and a summary on the pipeline page.
- `teamName` and `showTeamName` options.
- `timeZone` option for every time in the report.
- Light, dark and automatic themes.
- `neo-reporter merge` command for parallel runs.
