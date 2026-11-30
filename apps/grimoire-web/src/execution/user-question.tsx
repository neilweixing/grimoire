/*
 * Question form adapted from assistant-ui's ToolFallbackApprovalQuestions:
 * https://github.com/assistant-ui/assistant-ui/blob/main/packages/ui/src/components/react/assistant-ui/elements/tool-fallback.aui.tsx
 *
 * MIT License
 * Copyright (c) 2026 AgentbaseAI Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { useId, useRef, useState } from "react";
import type { PiHostUiResponse } from "@assistant-ui/react-pi";
import type { AskUserInput } from "@grimoire/core";
import { Check, MessageCircleQuestion } from "lucide-react";
import { useI18n } from "../i18n/i18n";

export function UserQuestion({
  requestId,
  question,
  respond,
}: {
  requestId: string;
  question: AskUserInput;
  respond: (response: PiHostUiResponse) => Promise<void>;
}) {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState<string>();
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const answer = [selected, typed.trim()].filter(Boolean).join("\n\n");
  const submit = async (dismissed = false) => {
    if (sending.current || (!dismissed && !answer)) return;
    sending.current = true;
    setPending(true);
    setError("");
    try {
      await respond(
        dismissed
          ? { requestId, dismissed: true }
          : { requestId, value: answer },
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : t("requestFailed"));
    } finally {
      sending.current = false;
      setPending(false);
    }
  };
  return (
    <form
      className="mb-3 flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 text-sm leading-5 text-ink"
      aria-labelledby={`${id}-question`}
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p
        id={`${id}-question`}
        className="m-0 flex items-start gap-2 whitespace-pre-wrap [overflow-wrap:anywhere]"
      >
        <MessageCircleQuestion
          size={16}
          className="mt-0.5 shrink-0 text-muted"
          aria-hidden="true"
        />
        {question.question}
      </p>
      {question.options?.length ? (
        <div
          role="group"
          aria-label={t("answerOptions")}
          className="flex flex-col gap-2"
        >
          {[...new Set(question.options)].map((option, index) => (
            <button
              key={option}
              type="button"
              aria-pressed={selected === option}
              disabled={pending}
              onClick={() =>
                setSelected(selected === option ? undefined : option)
              }
              className="flex min-h-9 w-full cursor-pointer items-start gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm leading-5 text-ink hover:border-accent-border aria-pressed:border-accent aria-pressed:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded border border-border text-xs text-text"
              >
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {option}
              </span>
              <Check
                size={16}
                aria-hidden="true"
                className={`mt-0.5 shrink-0 text-accent ${selected === option ? "" : "invisible"}`}
              />
            </button>
          ))}
        </div>
      ) : null}
      <textarea
        aria-label={t("yourAnswer")}
        placeholder={t(
          question.options?.length ? "orTypeAnswer" : "typeAnswer",
        )}
        disabled={pending}
        maxLength={100_000}
        rows={2}
        value={typed}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => setTyped(event.target.value)}
        className="box-border w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm leading-5 text-ink disabled:opacity-50"
      />
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="m-0 text-xs text-[color:var(--theme-danger)]"
        >
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => void submit(true)}
          className="min-h-9 cursor-pointer rounded-lg border border-border bg-surface px-3 py-2 text-sm leading-5 text-ink hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending || !answer}
          className="min-h-9 cursor-pointer rounded-lg border border-accent bg-accent px-3 py-2 text-sm leading-5 [color:var(--theme-on-accent,_#fffaf5)] disabled:cursor-not-allowed disabled:border-border disabled:bg-accent-soft disabled:[color:var(--text)] disabled:opacity-100"
        >
          {t("continueAction")}
        </button>
      </div>
    </form>
  );
}
