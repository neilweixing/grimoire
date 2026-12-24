import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ComposerPrimitive,
  unstable_useTriggerPopoverScopeContext,
  type TriggerAdapter,
  type TriggerMatcher,
} from "@assistant-ui/react";
import { useI18n } from "../../i18n/i18n";
import { searchComposerCommands } from "./command-search";
import {
  triggerPopupClass,
  useComposerTriggerPopup,
} from "./use-composer-trigger-popup";

export type ComposerCommand = {
  id: string;
  label: string;
  description: string;
  keywords: readonly string[];
  icon: ReactNode;
  unavailable?: string;
};

export function ContextMeterIcon({
  percent,
  size = 18,
}: {
  percent: number | null;
  size?: number;
}) {
  const value = Math.min(100, Math.max(0, percent ?? 0));
  const toneClass =
    value >= 85
      ? "[color:var(--diff-removed-text)]"
      : value >= 65
        ? "[color:var(--theme-warning,_#b5812d)]"
        : "[color:var(--diff-added-text)]";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-muted"
    >
      <circle
        cx="9"
        cy="9"
        r="6.25"
        stroke="currentColor"
        strokeWidth="2.5"
        opacity=".3"
      />
      {value > 0 && (
        <circle
          cx="9"
          cy="9"
          r="6.25"
          pathLength="100"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={`${value} 100`}
          transform="rotate(-90 9 9)"
          className={`transition-[stroke-dasharray,color] duration-300 motion-reduce:transition-none ${toneClass}`}
        />
      )}
    </svg>
  );
}

function CommandItems({
  input,
  popup,
  commands,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  popup: HTMLDivElement | null;
  commands: readonly ComposerCommand[];
}) {
  const { t } = useI18n();
  const { registerSelectItemOverride } =
    unstable_useTriggerPopoverScopeContext();
  useComposerTriggerPopup(input, popup, true);
  // The native keyboard handler can select an item even if its button is disabled.
  useEffect(
    () =>
      registerSelectItemOverride((item) =>
        Boolean(commands.find(({ id }) => id === item.id)?.unavailable),
      ),
    [commands, registerSelectItemOverride],
  );
  return (
    <ComposerPrimitive.TriggerPopoverItems aria-label={t("composerCommands")}>
      {(items) =>
        items.length ? (
          items.flatMap((item, index) => {
            const command = commands.find(({ id }) => id === item.id);
            if (!command) return [];
            return (
              <ComposerPrimitive.TriggerPopoverItem
                key={item.id}
                item={item}
                index={index}
                tabIndex={-1}
                disabled={Boolean(command.unavailable)}
                onMouseDown={(event) => event.preventDefault()}
                className="flex min-h-[34px] w-full items-center gap-2 rounded-[var(--menu-row-radius)] bg-transparent px-2 py-1.5 text-left text-ink data-[highlighted]:bg-accent-soft hover:bg-accent-soft disabled:text-muted"
              >
                {command.icon}
                <span className="shrink-0 font-medium">{command.label}</span>
                <span className="min-w-0 text-[12px] leading-[18px] text-muted">
                  {command.unavailable || command.description}
                </span>
              </ComposerPrimitive.TriggerPopoverItem>
            );
          })
        ) : (
          <div className="px-2 py-1.5 text-muted" role="status">
            {t("noMatchingOptions")}
          </div>
        )
      }
    </ComposerPrimitive.TriggerPopoverItems>
  );
}

export function ComposerCommandPopover({
  input,
  commands,
  onExecute,
  composing,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  commands: readonly ComposerCommand[];
  onExecute: (id: string) => void;
  composing: boolean;
}) {
  const { t } = useI18n();
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const adapter = useMemo<TriggerAdapter>(
    () => ({
      categories: () => [],
      categoryItems: () => [],
      search: (query) =>
        searchComposerCommands(commands, query).map(({ id, label }) => ({
          id,
          label,
          type: "command",
        })),
    }),
    [commands],
  );
  const matcher = useCallback<TriggerMatcher>(
    (text, char, cursor) => {
      // A slash inserted into existing text is not a command. After a space,
      // keep the menu open only while the whole query still matches an alias.
      if (cursor !== text.length || !text.startsWith(char)) return null;
      const query = text.slice(char.length);
      if (/[^\p{L}\p{M}\p{N}_ -]/u.test(query) || query.startsWith(" "))
        return null;
      if (query.includes(" ") && !adapter.search?.(query).length) return null;
      return { query, offset: 0, endOffset: cursor };
    },
    [adapter],
  );
  return (
    <ComposerPrimitive.TriggerPopover
      char="/"
      matcher={matcher}
      adapter={composing ? undefined : adapter}
      ref={setPopup}
      popover="manual"
      className={`composer-command-popup ${triggerPopupClass}`}
      aria-label={t("composerCommands")}
    >
      <ComposerPrimitive.TriggerPopover.Action
        removeOnExecute
        onExecute={({ id }) => onExecute(id)}
      />
      <CommandItems input={input} popup={popup} commands={commands} />
    </ComposerPrimitive.TriggerPopover>
  );
}
