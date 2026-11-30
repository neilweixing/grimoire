import { useState, type ReactElement, type ReactNode } from "react";
import * as Primitive from "@radix-ui/react-tooltip";

export function Tooltip({
  children,
  content,
}: {
  children: ReactElement;
  content: ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <Primitive.Provider delayDuration={250}>
      <Primitive.Root>
        <Primitive.Trigger asChild ref={setAnchor}>
          {children}
        </Primitive.Trigger>
        <Primitive.Portal>
          <Primitive.Content
            className={
              "composer-tooltip z-[120] flex flex-col gap-[6px] max-w-[min(_320px,_var(--radix-tooltip-content-available-width,_calc(100vw_-_24px))_)] pt-[10px] pr-[12px] pb-[10px] pl-[12px] [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] text-text text-[12px] leading-[18px] [overflow-wrap:anywhere] [&_strong]:text-ink [&_strong]:font-medium"
            }
            side="top"
            sideOffset={8}
            collisionPadding={12}
            collisionBoundary={
              anchor?.closest<HTMLElement>(".thread") ?? undefined
            }
            onEscapeKeyDown={(event) => event.stopPropagation()}
          >
            {content}
          </Primitive.Content>
        </Primitive.Portal>
      </Primitive.Root>
    </Primitive.Provider>
  );
}
