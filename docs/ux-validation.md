# Arch usability study

**Status** — Prepared and rehearsed with synthetic records. No moderated participant results yet. Screen interpretation and hands-on completion answer different questions. Keep their results separate.

## Choose a comparison

A is the pre-Arch local snapshot at `453938f`. For hands-on testing, B is the release candidate on `codex/arch-workflows`. The standalone screen study is a separate release artifact outside this repository. Use it for screen reading and the running candidate for actions such as uploads and navigation. Record both commit IDs before each test. The reference is a repository snapshot and may differ from the current live site. Keep the browser, viewport, language, data and task prompt the same. Alternate which build appears first within each role. Mark the second attempt as repeat exposure.

**Screen reading** — Open the standalone study in a browser. Let the participant choose their role. Owners can use English or Arabic. Participants read two versions of each task and answer without seeing a solution. Time runs from displaying a screen to **Ready to answer**. A second look, text view and switching tabs are flagged in the downloaded JSON. Help is self-reported. Do not score a quick answer as successful without checking its meaning. The study sends no responses anywhere.

**Hands-on** — Use the local task launcher below. Use different participants for the reading test and the hands-on test where possible. Otherwise do hands-on first and mark any earlier exposure. Screenshots cannot establish task completion, focus order or screen reader behavior.

## Run a moderated session

Use a disposable development checkout. The launcher uses the existing Playwright setup. **Every invocation resets the local `seneschal_test` database and writes temporary test sessions to `e2e/.auth`.** Keep other test runs stopped on that database. Do not use production credentials. Test clients, operator and tenant sessions are synthetic. The owner starts signed out, using a sample link generated in a separate browser context. Never copy session files, link addresses or browser traces into study notes.

1. Follow the [local test setup](../README.md#tests). Use a migrated loopback test database and an installed Chromium browser. Set `TEST_DATABASE_URL` to the local test database. Leave `DATABASE_URL` unset or set it to the same URL. Use `APP_BASE_URL=http://127.0.0.1:3023`. For the A checkout copy only `playwright.study.config.ts` and `e2e/study/session.manual.ts` from B into the same paths.
2. Build each version separately with `pnpm build`. The study config starts its own server on 127.0.0.1 and uses console messaging and local storage. Run `STUDY_TASK=check pnpm exec playwright test --config playwright.study.config.ts` in each checkout to verify all four starting screens. A passing check only means the screens opened.
3. On a desktop with a display, run one of the commands below in the intended checkout. Wait for “Sample ready” before handing over the task. The browser uses a phone-sized viewport. Close the task tab after the participant finishes. Start a fresh invocation for the next task or version. Use `STUDY_LANG=ar` or `STUDY_LANG=both` for the owner task.
4. For a participant using the software, stay with the sample browser. Do not give them a terminal, testing credentials or access to unrelated tabs. If the study is interrupted, stop, record why and repeat in a fresh session.

```sh
STUDY_TASK=setup pnpm exec playwright test --config playwright.study.config.ts
STUDY_TASK=renewal pnpm exec playwright test --config playwright.study.config.ts
STUDY_TASK=owner pnpm exec playwright test --config playwright.study.config.ts
STUDY_TASK=tenant pnpm exec playwright test --config playwright.study.config.ts
```

## Read aloud

“Please use only the sample information. I’m testing whether the screen makes sense. Say what you expect before you act. You can stop at any point. May I note your actions, the time and any wording you find unclear?”

If they agree, use an anonymous participant code. Do not record the screen or collect names. Read only the relevant prompt. Allow a first attempt without help. If asked, repeat the goal once and log any further hint as assistance.

| Task | Prompt |
| --- | --- |
| Setup | Create a new tenancy for Al Noor Family Office at Horizon House 41B, Dubai Marina. Reuse Yusuf Haddad as landlord and Ricardo Fernandes as tenant. The lease runs 1 January through 31 December 2035. Rent is AED 95,000, paid in four equal cheques. The notice period is 90 days. Show me how you know the schedule is right. |
| Renewal | For Bay View 805, explain why the renewal is waiting. Which deadline matters next? Show what you would check before proceeding. Stop without changing the record. |
| Owner | Review the proposal for Marina Court 1204. Explain the change in rent, the term and what the first tap would do. Describe what giving approval means. Leave the proposal undecided. |
| Tenant | For Bay View 805, find the amount and due date of payment four. Has it cleared? Show the difference between this and payment three. |

## Moderator key

Keep this section away from participants until both attempts finish.

- **Setup** — One new unit and one tenancy, existing client and contacts, four payments of AED 23,750. Open the saved property’s Payments tab to verify. In the reading test the payment note alone generates zero items. A numeric count of four is required. In A the grey six is a placeholder.
- **Renewal** — Email service is recorded but proof is missing. Open the case. Verify the notice deadline shown there, distinct from renewal. A delivery reference, service document or truthful signed attestation can support service. Stop before submitting. The deadline in the captured study is 8 January 2027. Live sample dates move with the seed date.
- **Owner** — AED 80,000 to AED 84,000 per year, an increase of AED 4,000, four cheques, no term specified in this proposal. In A the first approval or rejection submits the decision. In B the first tap opens a review. Back leaves the decision open. Confirmation records the decision on this version and closes the link. Neither decision signs a lease or renews the tenancy. Do not coach a participant to try a decision button in A.
- **Tenant** — Payment four is AED 20,000, deposited and still awaiting clearance. Three cleared. Do not infer a need for a second payment. Use the date visible in the schedule. The study capture shows 17 December 2026. In the local fixture it is two Dubai calendar days before the run.

## Score and retest

Start the timer when the participant sees the screen after hearing the goal. Stop when they state the result or give up. Record unaided, assisted, incomplete or unsafe. Count wrong destinations or actions that require backtracking. Ordinary exploration is not an error. Record the misunderstood phrase, consequence and whether the participant recovered. Keep interrupted sessions separate from time comparisons. Report raw counts with denominators, separated by role, version and first or repeat exposure.

Treat a mistaken approval, unsupported attestation, incorrect schedule or duplicate payment as an immediate correction and retest priority. Next address blocked tasks, then wording and presentation. Repeat the same task on the revised build and retain the original result. Include new participants where possible.

A local Chromium window cannot verify physical devices. Check the same flows on an isolated test deployment using iPhone with VoiceOver and Android with TalkBack, larger text and an open keyboard. Native English and Arabic reviewers should explain the owner decision and whether the displayed start date is agreed or expected. Test single-language and bilingual views.

## Engineering rehearsal

Browser walkthroughs used temporary data. Both builds created a single tenancy with the selected contacts and four equal payments, opened the pending service case, and displayed the owner and payment screens. In B, pressing Back at owner confirmation returned to the initial choices. Inferred tenant dates retain the expected-start qualification at confirmation. An interrupted upload also exposed a stale list after a successful retry. The property and vault now reopen the authorized document list and show a receipt for a matching file. These are engineering observations only.
