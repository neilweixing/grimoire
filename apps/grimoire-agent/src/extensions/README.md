# Built-in extensions

Application-owned Pi extensions live here. Register each extension once in
`index.ts`; keep its tools, state rules, and event handlers in its own directory.
The host forwards user-message, cancellation, model-change, permission-denial,
reload, settled, and close boundaries through `lifecycle.ts`. Execution remains in Pi's native agent loop.

Extension instances belong to a `PiService`. Conversation state must additionally
be scoped by Pi session ID. Do not store a mutable active conversation at module
scope. Clear pending callbacks on cancellation, branch changes, and shutdown;
recheck authorization immediately before dispatch after any asynchronous work.
Detach session bindings before host disposal: Pi invalidates captured extension
APIs during disposal without emitting `session_shutdown`. The host's settled
notification comes from Pi's native `agent_settled` event relay after all extension
handlers have finished. Schedule continuation from that notification so a slow
handler cannot lose work or leave a deferred run that starts after cancellation.
Register user input with the host before awaiting integration preparation. The
host keeps that preparation in the chat's send queue and checks the original
cancellation revision before dispatch, so Stop also invalidates requests that
have not reached Pi yet. An explicit new request uses a new revision.
User input also waits in the host queue between native `agent_end` and the next
`agent_start` or relayed `agent_settled`. This avoids Pi's deferred settlement
queue, whose entries are not removed by native abort. Stop and take-back wake
cancelled waiters without declaring the underlying hooks finished; fresh input
keeps waiting. Check the host cancellation latch from `before_agent_start` as
well, since an asynchronous input hook can finish after native abort returned.
Capture insertion revisions before enqueueing. Archiving invalidates pending
queue operations, and every dispatch checks the chat's archived state.

## Host lifecycle and ownership

Cancellation has two separate jobs: invalidate the request's authorization and
release its host queue slot. Native abort alone does not finish asynchronous
`input` handlers. While a native send is awaiting preflight, Stop releases that
wait through a host cancellation signal, cancels any active native run, and
replaces that chat's native supervisor. Fresh input waits for the replacement,
not for the cancelled handler. Native leases stop retired handlers from publishing
state into the replacement. Keep a retired preflight context alive until its native
send settles: Pi can await auth after input hooks, and its final
`before_agent_start` cancellation must still have a usable context. Only then
dispose it. The final host input handler checks the original request revision
before touching its context or allowing Pi to queue/start it.
Keep this handler after third-party handlers and keep notification wrapping lazy
so it cannot access an invalid context before the cancellation check.

| Boundary                                   | Required result                                                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stop during host preparation or settlement | Release cancelled preparation waits and discard late results. Fresh input still respects unfinished native configuration changes and settlement. |
| Stop during native preflight               | Release the send queue, retire the old native host, and discard late handler results/errors.                                                     |
| Stop during an accepted run                | Let Pi abort its run; revoke automatic continuation.                                                                                             |
| Reload before replacement                  | Checkpoint the session, detach integration/input/planning bindings, then dispose the native host.                                                |
| Reload fails while opening its replacement | Clear the reload promise and partial bindings. The next explicit access can reopen and retry, reconnecting existing event subscribers.           |
| Cancelled cold open completes late         | Its configure-session signal must prevent session-start handlers from publishing bindings into the new host.                                     |
| Archive                                    | Invalidate pending requests and stop the run before marking the native chat archived; unarchive never restores execution permission.             |

Once Pi accepts an input, its queue cancellation check no longer applies to
automatic work inheriting that async context. Taking back follow-ups must not
revoke the active plan; Stop and archive use the independent host/planning
authorization. Read-only preparation can be abandoned, but started native model
changes remain a barrier because their auth checks may complete after Stop.

Integration and input bindings have an owner (the registering Pi API). A late
shutdown may clear only its own binding. Planning additionally checks its bound
session identity. Sequence numbers remain monotonic across native replacements.
The same replacement path handles normal reload and cancelled preflight;
subscriptions are reattached to the new native host and old events are ignored.

## Planning

`planning/state.ts` validates ordered updates and restores the selected branch.
`planning/extension.ts` registers `update_plan`, persists snapshots through Pi's
custom entries, supplies current plan context, and requests bounded continuation
through the host's existing queue. Shared wire schemas live in
`packages/grimoire-core/src/planning.ts`; React presentation lives in
`apps/grimoire-web/src/chat/planning/`.

Plan steps contain only an ID, title, and status. Verification results and
blocking reasons belong in assistant responses. Historical step descriptions
are discarded when restoring a plan.

The current turn keeps its completed plan as a collapsed summary above the
composer. A later user message retires that completed summary; active and paused
plans remain available. Accepted `update_plan` results stay in the conversation's
tool history, where each snapshot expands into read-only steps and statuses.

The workflow takes behavioral inspiration from
[harms-haus/pi-tasks](https://github.com/harms-haus/pi-tasks), particularly explicit
state transitions, session snapshots, and continuation after an unfinished run.
The implementation is application-owned and does not load or patch that package.

After a run ends with a paused plan, resume requires an explicit user message or
Continue action. Restoring a session or selecting a model never authorizes
execution. Automatic continuation stops on cancellation, blocked steps, failed
model runs, explicit host permission denials, three runs without step-status
progress, or twenty automatic runs since the last user request.
Ordinary revisions do not reset those limits. Completion is the model's report
based on actual execution results, not independent certification by the planner.

A rejected plan update leaves the saved plan unchanged and returns its current
revision and snapshot so the model can correct the request. These validation
failures and ordinary tool errors do not pause automatic continuation. Tool
errors retain their native error state so the model can recover. Only typed host
permission denials trigger the `onPermissionDenied` boundary; exit codes and
output wording never decide whether the run must stop. A blocked step pauses new
automatic turns without aborting the current native run or revoking its execution
permit. The agent can investigate, ask for input, explain what is missing, or
restore the step to in_progress and continue without another user message.
Recovery preserves the existing automatic-run and no-progress limits. If the
agent finishes with the step still blocked, settlement revokes its continuation
permit. Later background extension messages cannot reactivate automatic work;
a new user message or Continue action is required.
Once a permission denial pauses the plan, the tool-call hook blocks further calls,
including calls nested inside codemode, and aborts the native run before they execute. Preserve the
original denial result before stopping sibling calls. Pausing after a denial
also revokes the owning chat's outstanding approvals so concurrent codemode calls
cannot stay pending or execute after a late approval.
