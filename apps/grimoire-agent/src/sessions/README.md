# Native session ownership

Execution, retries, and context compaction remain in Pi's native agent loop.
Grimoire owns per-chat input queues, resource lifetimes, and permissions.

Extension instances belong to a `PiService`. Conversation state must additionally
be scoped by Pi session ID. Do not store a mutable active conversation at module
scope. Clear pending callbacks on cancellation, branch changes, and shutdown;
recheck authorization immediately before dispatch after any asynchronous work.
Detach session bindings before host disposal: Pi invalidates captured extension
APIs during disposal without emitting `session_shutdown`. The host's settled
notification comes from Pi's native `agent_settled` event relay after all extension
handlers have finished. Release waiting user input only after that notification.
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
| Stop during an accepted run                | Let Pi abort its run; invalidate waiting input.                                                                                                  |
| Reload before replacement                  | Checkpoint the session, detach integration/input bindings, then dispose the native host.                                                         |
| Reload fails while opening its replacement | Clear the reload promise and partial bindings. The next explicit access can reopen and retry, reconnecting existing event subscribers.           |
| Cancelled cold open completes late         | Its configure-session signal must prevent session-start handlers from publishing bindings into the new host.                                     |
| Archive                                    | Invalidate pending requests and stop the run before marking the native chat archived; unarchive never restores execution permission.             |

Once Pi accepts an input, taking back follow-ups must not stop an executing tool.
Stop and archive independently invalidate waiting input. Read-only preparation can be abandoned, but started native model
changes remain a barrier because their auth checks may complete after Stop.

Integration and input bindings have an owner (the registering Pi API). A late
shutdown may clear only its own binding. Sequence numbers remain monotonic across native replacements.
The same replacement path handles normal reload and cancelled preflight;
subscriptions are reattached to the new native host and old events are ignored.
