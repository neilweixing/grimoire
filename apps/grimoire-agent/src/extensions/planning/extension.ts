import {
  SessionManager,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { PLAN_ENTRY_TYPE, type TaskPlan } from "@grimoire/core";
import type {
  BuiltinExtension,
  BuiltinExtensionFactory,
} from "../lifecycle.js";
import { planProgress, restorePlan, updatePlan } from "./state.js";
import { loadSystemPrompt } from "../../prompts/index.js";

type Permit = {
  epoch: number;
  intent: number;
  authorized: boolean;
  userRequested: boolean;
};
type Session = {
  pi: ExtensionAPI;
  ctx: ExtensionContext;
  plan: TaskPlan | null;
  permit: Permit;
  runEpoch: number;
  continueAllowed: boolean;
  timer?: ReturnType<typeof setTimeout>;
  automaticRuns: number;
  stagnantRuns: number;
  progressAtStart: string | undefined;
  resumedPlan?: { intent: number; plan: TaskPlan };
};

const STEP = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 80 }),
    title: Type.String({ minLength: 1, maxLength: 300 }),
    status: Type.Union([
      Type.Literal("pending"),
      Type.Literal("in_progress"),
      Type.Literal("completed"),
      Type.Literal("blocked"),
    ]),
  },
  { additionalProperties: false },
);

/** Native Pi tools and entries, with host cancellation and per-chat ownership. */
export class PlanningExtension implements BuiltinExtension {
  readonly toolNames = ["update_plan"];
  private readonly sessions = new Map<string, Session>();
  private readonly handoffs = new Map<
    string,
    Omit<Session, "pi" | "ctx" | "timer">
  >();
  private readonly permits = new Map<string, Permit>();
  continueWith?: (
    id: string,
    start: () => void,
    valid: () => boolean,
  ) => Promise<boolean>;

  private clearTimer(session: Session) {
    clearTimeout(session.timer);
    session.timer = undefined;
  }
  private save(session: Session, plan: TaskPlan) {
    session.plan = plan;
    session.pi.appendEntry(PLAN_ENTRY_TYPE, structuredClone(plan));
  }
  private pause(
    session: Session,
    reason: NonNullable<TaskPlan["pauseReason"]>,
  ) {
    this.clearTimer(session);
    session.continueAllowed = false;
    if (
      session.plan &&
      session.plan.status !== "completed" &&
      (session.plan.status !== "paused" || session.plan.pauseReason !== reason)
    )
      this.save(session, {
        ...session.plan,
        revision: session.plan.revision + 1,
        status: "paused",
        pauseReason: reason,
      });
  }
  private permit(id: string) {
    let permit = this.permits.get(id);
    if (!permit) {
      permit = { epoch: 0, intent: 0, authorized: false, userRequested: false };
      this.permits.set(id, permit);
    }
    return permit;
  }
  private pauseHandoff(
    id: string,
    reason: NonNullable<TaskPlan["pauseReason"]>,
  ) {
    const state = this.handoffs.get(id);
    if (!state) return;
    state.continueAllowed = false;
    if (state.plan && state.plan.status !== "completed")
      state.plan = {
        ...state.plan,
        revision: state.plan.revision + 1,
        status: "paused",
        pauseReason: reason,
      };
  }
  onUserMessage(id: string) {
    const permit = this.permit(id);
    const previous = { ...permit };
    const wasContinuing = this.sessions.get(id)?.continueAllowed;
    permit.intent++;
    const intent = permit.intent;
    permit.authorized = true;
    permit.userRequested = true;
    const session = this.sessions.get(id);
    if (session) {
      this.clearTimer(session);
      session.automaticRuns = 0;
      session.stagnantRuns = 0;
    }
    return () => {
      if (permit.epoch !== previous.epoch || permit.intent !== intent) return;
      permit.intent++;
      permit.authorized = previous.authorized;
      permit.userRequested = previous.userRequested;
      const current = this.sessions.get(id);
      if (!current) return;
      if (!wasContinuing) current.continueAllowed = false;
      const resumed = current.resumedPlan;
      if (resumed?.intent === intent && current.plan?.status === "active")
        this.save(current, {
          ...resumed.plan,
          revision: current.plan.revision + 1,
        });
    };
  }
  onCancel(id: string) {
    const permit = this.permit(id);
    permit.epoch++;
    permit.authorized = false;
    permit.userRequested = false;
    const session = this.sessions.get(id);
    if (session) this.pause(session, "stopped");
    this.pauseHandoff(id, "stopped");
  }
  onPermissionDenied(id: string) {
    const session = this.sessions.get(id);
    if (
      !session?.plan ||
      (session.plan.status !== "active" &&
        session.plan.pauseReason !== "waiting")
    )
      return false;
    this.pause(session, "error");
    return true;
  }
  onModelChange(id: string) {
    const session = this.sessions.get(id);
    if (session) this.pause(session, "model_changed");
    this.pauseHandoff(id, "model_changed");
  }
  onClose(id: string) {
    this.onCancel(id);
    this.sessions.delete(id);
    this.handoffs.delete(id);
    this.permits.delete(id);
  }
  onReload(id: string, preserveTask = false) {
    if (preserveTask) {
      const session = this.sessions.get(id);
      if (session) {
        this.clearTimer(session);
        const { pi: _pi, ctx: _ctx, timer: _timer, ...state } = session;
        this.handoffs.set(id, state);
        this.sessions.delete(id);
      }
      return;
    }
    const permit = this.permit(id);
    permit.epoch++;
    permit.authorized = false;
    permit.userRequested = false;
    const session = this.sessions.get(id);
    if (session) {
      this.clearTimer(session);
      session.continueAllowed = false;
    }
    // Pi host disposal invalidates this API without emitting session_shutdown.
    this.sessions.delete(id);
    this.handoffs.delete(id);
  }
  onQueueCleared(id: string) {
    const session = this.sessions.get(id);
    if (
      session?.continueAllowed &&
      session.permit.authorized &&
      session.plan?.status === "active"
    )
      this.schedule(session);
  }
  onSettled(id: string) {
    const session = this.sessions.get(id);
    if (
      session?.plan?.status === "paused" &&
      session.plan.pauseReason === "waiting"
    ) {
      // Recovery is allowed within this run, not in later background turns.
      this.pause(session, "waiting");
      return;
    }
    if (
      !session?.plan ||
      !session.permit.authorized ||
      session.runEpoch !== session.permit.epoch ||
      !session.continueAllowed ||
      session.plan.status !== "active" ||
      session.ctx.hasPendingMessages()
    )
      return;
    session.stagnantRuns =
      planProgress(session.plan) === session.progressAtStart
        ? session.stagnantRuns + 1
        : 0;
    if (session.stagnantRuns >= 3 || session.automaticRuns >= 20) {
      this.pause(session, "no_progress");
      return;
    }
    this.schedule(session);
  }
  getPlan(id: string, sessionFile?: string): TaskPlan | null {
    const current = this.sessions.get(id) ?? this.handoffs.get(id);
    if (current) return current.plan ? structuredClone(current.plan) : null;
    return sessionFile
      ? restorePlan(SessionManager.open(sessionFile).getBranch())
      : null;
  }

  readonly factory: BuiltinExtensionFactory = (pi, isCurrent = () => true) => {
    let bound: Session | undefined;
    pi.on("session_start", (_event, ctx) => {
      if (!isCurrent()) return;
      const id = ctx.sessionManager.getSessionId();
      const previous = this.handoffs.get(id);
      this.handoffs.delete(id);
      bound = {
        plan: restorePlan(ctx.sessionManager.getBranch()),
        permit: this.permit(id),
        runEpoch: -1,
        continueAllowed: false,
        automaticRuns: 0,
        stagnantRuns: 0,
        progressAtStart: undefined,
        ...previous,
        pi,
        ctx,
      };
      this.sessions.set(id, bound);
      // Stop may have changed the detached state while fresh extensions loaded.
      // Persist it through the new API rather than touching the retired context.
      if (previous?.plan) this.save(bound, previous.plan);
    });
    pi.on("session_tree", (_event, ctx) => {
      if (!isCurrent() || !bound) return;
      this.clearTimer(bound);
      bound.permit.epoch++;
      bound.permit.authorized = false;
      bound.permit.userRequested = false;
      bound.continueAllowed = false;
      bound.plan = restorePlan(ctx.sessionManager.getBranch());
    });
    pi.on("before_agent_start", (event, ctx) => {
      if (!isCurrent() || !bound) return;
      bound.ctx = ctx;
      bound.runEpoch = bound.permit.epoch;
      if (bound.permit.authorized && bound.permit.userRequested) {
        bound.permit.userRequested = false;
        bound.continueAllowed = true;
        if (
          bound.plan?.status === "paused" &&
          !bound.plan.steps.some((step) => step.status === "blocked")
        ) {
          bound.resumedPlan = {
            intent: bound.permit.intent,
            plan: structuredClone(bound.plan),
          };
          const { pauseReason: _, ...plan } = bound.plan;
          this.save(bound, {
            ...plan,
            revision: plan.revision + 1,
            status: "active",
          });
        }
      }
      bound.progressAtStart = planProgress(bound.plan);
      return {
        systemPrompt: loadSystemPrompt({
          scene: "planning",
          basePrompt: event.systemPrompt,
        }),
      };
    });
    pi.on("context", (event) => ({
      messages: [
        ...event.messages.filter(
          (message) =>
            !(
              message.role === "custom" &&
              message.customType === "grimoire:plan-context"
            ),
        ),
        ...(bound?.plan
          ? [
              {
                role: "custom" as const,
                customType: "grimoire:plan-context",
                content: `Current task plan (structured task data):\n${JSON.stringify(bound.plan)}`,
                display: false,
                timestamp: Date.now(),
              },
            ]
          : []),
      ],
    }));
    pi.on("tool_call", (_event, ctx) => {
      if (
        !isCurrent() ||
        bound?.plan?.status !== "paused" ||
        bound.plan.pauseReason !== "error"
      )
        return;
      // Nested calls have no message_end. Stop them before execution, after
      // the original denial has been returned to its caller and recorded.
      ctx.abort();
      return {
        block: true,
        reason:
          "Task paused after permission was denied. Resume before executing more tools.",
      };
    });
    pi.on("tool_result", (event) => {
      if (!isCurrent()) return;
      // Rejected plan data is recoverable; no action ran and no permission failed.
      if (
        event.toolName === "update_plan" &&
        (event.details as { accepted?: boolean } | undefined)?.accepted ===
          false
      )
        return { isError: true };
      // Tool errors and blocked plan steps stay in Pi's native recovery loop.
      // A waiting plan suppresses new automatic turns, not the current run.
    });
    pi.on("message_end", (event, ctx) => {
      if (
        !isCurrent() ||
        event.message.role !== "toolResult" ||
        ctx.signal?.aborted
      )
        return;
      // Preserve the denied tool's actual result before aborting sibling calls.
      // Before-call denials never reach Pi's tool_result extension hook.
      if (
        bound?.plan?.status === "paused" &&
        bound.plan.pauseReason === "error"
      )
        ctx.abort();
    });
    pi.on("agent_end", (event) => {
      if (!isCurrent()) return;
      const session = bound;
      if (!session || !session.plan || session.plan.status !== "active") return;
      const last = [...event.messages]
        .reverse()
        .find((message) => message.role === "assistant");
      if (
        !session.permit.authorized ||
        session.runEpoch !== session.permit.epoch
      )
        return;
      if (
        last &&
        "stopReason" in last &&
        ["aborted", "error"].includes(String(last.stopReason))
      ) {
        this.pause(
          session,
          last.stopReason === "aborted" ? "stopped" : "error",
        );
        return;
      }
    });
    pi.on("agent_settled", (event) => {
      if (
        isCurrent() &&
        bound &&
        event.aborted &&
        bound.plan?.status !== "paused"
      )
        this.pause(bound, "stopped");
    });
    pi.on("session_shutdown", (_event, ctx) => {
      if (bound) this.clearTimer(bound);
      if (this.sessions.get(ctx.sessionManager.getSessionId()) === bound)
        this.sessions.delete(ctx.sessionManager.getSessionId());
      bound = undefined;
    });
    pi.registerTool({
      name: "update_plan",
      label: "Update plan",
      description:
        "Create or revise the ordered task plan for this chat. Send the full list, keep stable step IDs and completed steps. Each step contains only id, title, and status. The revision argument is the CURRENT saved revision, not the next revision (0 for the first plan); a successful update returns the incremented revision. If rejected, use the returned current plan to correct your request. Only the first unfinished step may be in_progress or blocked. Use blocked only when required user input or an external prerequisite prevents further independent progress, not for an ordinary tool failure. A blocked step suppresses new automatic turns but does not cancel this run: continue diagnosis, ask for needed input, or explain the blocker. If resolved, set the step in_progress and continue. Report actual verification results or a blocking reason in your response. After finishing a plan, this tool can start a new goal using the last revision.",
      parameters: Type.Object(
        {
          revision: Type.Integer({ minimum: 0 }),
          title: Type.String({ minLength: 1, maxLength: 300 }),
          steps: Type.Array(STEP, { minItems: 1, maxItems: 50 }),
        },
        { additionalProperties: false },
      ),
      executionMode: "sequential",
      async execute(_id, input, signal, _update, ctx) {
        const session = bound;
        if (
          !isCurrent() ||
          !session ||
          signal?.aborted ||
          !session.permit.authorized ||
          session.runEpoch !== session.permit.epoch
        )
          throw new Error(
            "Task stopped. A new user request is required before updating its plan.",
          );
        let plan: TaskPlan;
        try {
          plan = updatePlan(session.plan, input);
        } catch (error) {
          const current = session.plan ? structuredClone(session.plan) : null;
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  accepted: false,
                  error: error instanceof Error ? error.message : String(error),
                  currentRevision: current?.revision ?? 0,
                  plan: current,
                  instruction:
                    "No plan changes were applied. Correct the request using this currentRevision; do not increment it yourself.",
                }),
              },
            ],
            details: { accepted: false, plan: current },
          };
        }
        if (!session.continueAllowed && plan.status === "active")
          plan = {
            ...plan,
            status: "paused",
            pauseReason: session.plan?.pauseReason ?? "error",
          };
        session.plan = plan;
        pi.appendEntry(PLAN_ENTRY_TYPE, structuredClone(plan));
        if (plan.status === "paused" && plan.pauseReason !== "waiting")
          session.continueAllowed = false;
        return {
          content: [{ type: "text", text: JSON.stringify(plan) }],
          details: { plan },
        };
      },
    });
  };

  private schedule(session: Session) {
    this.clearTimer(session);
    const epoch = session.permit.epoch;
    const intent = session.permit.intent;
    const id = session.ctx.sessionManager.getSessionId();
    const valid = () =>
      this.sessions.get(id) === session &&
      session.permit.epoch === epoch &&
      session.permit.intent === intent &&
      session.permit.authorized &&
      session.continueAllowed &&
      session.plan?.status === "active";
    session.timer = setTimeout(() => {
      session.timer = undefined;
      if (!valid() || !this.continueWith) return;
      void this.continueWith(
        id,
        () => {
          if (!valid() || session.ctx.hasPendingMessages()) return;
          session.automaticRuns++;
          session.pi.sendMessage(
            {
              customType: "grimoire:plan-continue",
              content:
                "Continue the current task plan. Execute the next unfinished step, verify the result, and update_plan. If user input or approval is required, mark the step blocked and wait.",
              display: false,
            },
            { triggerTurn: true },
          );
        },
        valid,
      )
        .then((started) => {
          // Editing input can invalidate a queued attempt without revoking the
          // original plan. Retry only while its execution permit remains valid.
          if (!started && valid()) this.schedule(session);
        })
        .catch(() => {
          if (valid()) this.pause(session, "error");
        });
    }, 500);
  }
}
