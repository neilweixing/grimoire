const { randomUUID } = require("node:crypto");
const { sanitizeDiagnosticUrl } = require("./browser-diagnostics.cjs");

const ALLOWED_TOOLS = new Set([
  "browser_navigate",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_scroll",
  "browser_press_key",
  "browser_select",
  "browser_hover",
  "browser_page_action",
  "browser_wait",
  "browser_screenshot",
  "browser_console",
  "browser_network",
]);

const MODIFIER_BITS = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: 8,
};

const NAMED_KEYS = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  " ": { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: {
    key: "ArrowRight",
    code: "ArrowRight",
    windowsVirtualKeyCode: 39,
  },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
};

const SAFE_PRIMARY_SHORTCUT_KEYS = new Set([
  "enter",
  "backspace",
  "delete",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "home",
  "end",
  "escape",
  "space",
  " ",
  "a",
  "z",
  "y",
  "k",
  "/",
]);

function resolveKeyPress(key, modifiers = []) {
  if (typeof key !== "string" || key.length === 0 || key.length > 32)
    throw new Error("Invalid browser key.");
  if (!Array.isArray(modifiers) || modifiers.length > 4)
    throw new Error("Invalid browser key modifiers.");
  let modifierMask = 0;
  const seen = new Set();
  for (const mod of modifiers) {
    if (
      typeof mod !== "string" ||
      !Object.prototype.hasOwnProperty.call(MODIFIER_BITS, mod) ||
      seen.has(mod)
    )
      throw new Error("Invalid browser key modifiers.");
    seen.add(mod);
    modifierMask |= MODIFIER_BITS[mod];
  }
  const hasPrimaryModifier = seen.has("Control") || seen.has("Meta");
  const hasNonShiftModifier = hasPrimaryModifier || seen.has("Alt");
  const named = NAMED_KEYS[key];
  let spec;
  if (named) {
    spec = { ...named };
  } else {
    const chars = [...key];
    const codePoint = chars[0]?.codePointAt(0) ?? 0;
    if (chars.length !== 1 || codePoint < 0x20 || codePoint === 0x7f)
      throw new Error("Unsupported browser key.");
    const ch = chars[0];
    const upper = ch.toUpperCase();
    spec = { key: ch, text: ch };
    if (/^[A-Z]$/.test(upper)) {
      spec.code = `Key${upper}`;
      spec.windowsVirtualKeyCode = upper.charCodeAt(0);
    } else if (/^[0-9]$/.test(ch)) {
      spec.code = `Digit${ch}`;
      spec.windowsVirtualKeyCode = ch.charCodeAt(0);
    }
  }
  if (hasPrimaryModifier) {
    const normalized = key === " " ? " " : key.toLowerCase();
    if (!SAFE_PRIMARY_SHORTCUT_KEYS.has(normalized))
      throw new Error("That key shortcut is blocked in the built-in browser.");
  }
  if (hasNonShiftModifier) delete spec.text;
  return { ...spec, modifiers: modifierMask };
}

function snapshotPage({ id, context }) {
  const sensitive = (globalThis.__grimoireSensitiveFields ??= new WeakSet());
  for (const node of document.querySelectorAll(
    'input[type="password"],input[autocomplete*="password"]',
  ))
    sensitive.add(node);
  const normalizeText = (value) => (value || "").replace(/\s+/g, " ").trim();
  const label = (node) => {
    const labelledBy = (node.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .filter(Boolean)
      .map((refId) => document.getElementById(refId)?.textContent || "")
      .join(" ");
    return normalizeText(
      node.getAttribute("aria-label") ||
        labelledBy ||
        Array.from(node.labels || [])
          .map((n) => n.textContent)
          .join(" ") ||
        node.innerText ||
        node.getAttribute("placeholder") ||
        node.getAttribute("title") ||
        node.getAttribute("name") ||
        node.tagName.toLowerCase(),
    ).slice(0, 160);
  };
  const visible = (node) => {
    const r = node.getBoundingClientRect(),
      style = getComputedStyle(node);
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.top < innerHeight &&
      r.left < innerWidth &&
      style.visibility !== "hidden" &&
      style.display !== "none"
    );
  };
  const targets = new Map();
  const elements = [];
  for (const node of document.querySelectorAll(
    'a[href],button,summary,input:not([type="hidden"]),textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="switch"],[role="radio"],[role="combobox"],[contenteditable="true"],[contenteditable=""]',
  )) {
    if (!visible(node) || elements.length >= 80) continue;
    const ref = `e${elements.length + 1}`;
    const role = node.getAttribute("role") || "";
    const item = {
      ref,
      label: label(node),
      tag: node.tagName.toLowerCase(),
      type: node.getAttribute("type") || "",
      href: node.href || "",
      role,
    };
    targets.set(ref, { ...item, node });
    const entry = {
      ref: item.ref,
      label: item.label,
      tag: item.tag,
      ...(item.type ? { type: item.type } : {}),
      ...(item.href ? { href: item.href.slice(0, 200) } : {}),
      ...(role ? { role } : {}),
    };
    if (node.disabled || node.getAttribute("aria-disabled") === "true")
      entry.disabled = true;
    const ariaChecked = node.getAttribute("aria-checked");
    if (
      node.tagName === "INPUT" &&
      (node.type === "checkbox" || node.type === "radio")
    )
      entry.checked = Boolean(node.checked);
    else if (ariaChecked === "true" || ariaChecked === "false")
      entry.checked = ariaChecked === "true";
    const ariaSelected = node.getAttribute("aria-selected");
    if (ariaSelected === "true" || ariaSelected === "false")
      entry.selected = ariaSelected === "true";
    const ariaExpanded = node.getAttribute("aria-expanded");
    if (ariaExpanded === "true" || ariaExpanded === "false")
      entry.expanded = ariaExpanded === "true";
    else if (
      node.tagName === "SUMMARY" &&
      node.parentElement?.tagName === "DETAILS"
    )
      entry.expanded = Boolean(node.parentElement.open);
    const ariaCurrent = node.getAttribute("aria-current");
    if (ariaCurrent && ariaCurrent !== "false") entry.current = ariaCurrent;
    if (
      !sensitive.has(node) &&
      node.type !== "password" &&
      typeof node.value === "string" &&
      (node.tagName === "INPUT" ||
        node.tagName === "TEXTAREA" ||
        node.tagName === "SELECT")
    )
      entry.value = node.value.slice(0, 120);
    if (node.tagName === "SELECT") {
      entry.options = Array.from(node.options)
        .slice(0, 30)
        .map((opt) => ({
          value: opt.value.slice(0, 80),
          label: normalizeText(opt.label || opt.textContent).slice(0, 80),
          ...(opt.selected ? { selected: true } : {}),
          ...(opt.disabled ? { disabled: true } : {}),
        }));
    }
    elements.push(entry);
  }
  globalThis.__grimoireSnapshot = {
    id,
    context,
    targets,
    label,
    visible,
  };
  const docEl = document.documentElement;
  const scrollX = Math.round(window.scrollX || docEl?.scrollLeft || 0);
  const scrollY = Math.round(window.scrollY || docEl?.scrollTop || 0);
  const scrollWidth = Math.round(docEl?.scrollWidth || innerWidth);
  const scrollHeight = Math.round(docEl?.scrollHeight || innerHeight);
  return {
    source: "untrusted-webpage",
    snapshotId: id,
    url: location.href,
    title: document.title,
    viewport: {
      width: innerWidth,
      height: innerHeight,
      scrollX,
      scrollY,
      scrollWidth,
      scrollHeight,
      canScrollUp: scrollY > 0,
      canScrollDown: scrollY + innerHeight < scrollHeight - 1,
      canScrollLeft: scrollX > 0,
      canScrollRight: scrollX + innerWidth < scrollWidth - 1,
    },
    text: (document.body?.innerText || "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 12000),
    elements,
  };
}

function prepareAction({ args, context, mode }) {
  const store = globalThis.__grimoireSnapshot;
  if (
    !store ||
    store.id !== args.snapshotId ||
    store.context !== context ||
    location.href !== args.url
  )
    throw new Error(
      "The page or browser context changed. Take a fresh browser_snapshot.",
    );
  const item = store.targets.get(args.ref);
  if (
    !item ||
    !item.node.isConnected ||
    !store.visible(item.node) ||
    store.label(item.node) !== item.label ||
    args.label !== item.label ||
    (item.node.href || "") !== item.href ||
    (item.node.getAttribute("type") || "") !== item.type ||
    (item.node.getAttribute("role") || "") !== item.role
  )
    throw new Error("The target changed. Take a fresh browser_snapshot.");
  const node = item.node;
  if (
    mode !== "hover" &&
    (node.disabled || node.getAttribute("aria-disabled") === "true")
  )
    throw new Error("The target is disabled.");
  if (mode === "type") {
    if (
      node.readOnly ||
      !(
        (node.tagName === "INPUT" &&
          [
            "text",
            "search",
            "email",
            "tel",
            "url",
            "password",
            "number",
          ].includes(node.type)) ||
        node.tagName === "TEXTAREA" ||
        node.isContentEditable
      )
    )
      throw new Error("The target is not an editable text field.");
  }
  const r = node.getBoundingClientRect();
  const point = {
    x: Math.round((Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2),
    y: Math.round((Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2),
  };
  const hit = document.elementFromPoint(point.x, point.y);
  if (hit !== node && !node.contains(hit))
    throw new Error("The target is covered. Take a fresh browser_snapshot.");
  if (mode === "type") {
    node.focus();
    if (typeof node.select === "function") node.select();
    else {
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  } else if (mode === "focus") {
    node.focus();
  }
  delete globalThis.__grimoireSnapshot;
  return point;
}

// Cosmetic agent-presence cursor injected into the page (isolated world); never let it break actions.
function agentCursorShow({ x, y, pulse }) {
  try {
    const state = (globalThis.__grimoireAgentCursor ??= { token: 0 });
    const HOST_ID = "__grimoire-agent-cursor";
    let { host, root, shadow } = state;
    if (!host?.isConnected || !root?.isConnected) {
      host?.remove();
      host = document.createElement("div");
      host.id = HOST_ID;
      const hostStyle = host.style;
      hostStyle.setProperty("position", "fixed");
      hostStyle.setProperty("left", "0");
      hostStyle.setProperty("top", "0");
      hostStyle.setProperty("width", "0");
      hostStyle.setProperty("height", "0");
      hostStyle.setProperty("pointer-events", "none");
      hostStyle.setProperty("z-index", "2147483647");
      hostStyle.setProperty("opacity", "1");
      hostStyle.setProperty("transition", "opacity 240ms ease");
      shadow = host.attachShadow({ mode: "closed" });
      root = document.createElement("div");
      const rootStyle = root.style;
      rootStyle.setProperty("position", "absolute");
      rootStyle.setProperty("left", "0");
      rootStyle.setProperty("top", "0");
      rootStyle.setProperty("width", "0");
      rootStyle.setProperty("height", "0");
      rootStyle.setProperty(
        "transition",
        "transform 220ms cubic-bezier(0.22, 0.75, 0.3, 1)",
      );
      const halo = document.createElement("div");
      const haloStyle = halo.style;
      haloStyle.setProperty("position", "absolute");
      haloStyle.setProperty("left", "-24px");
      haloStyle.setProperty("top", "-24px");
      haloStyle.setProperty("width", "48px");
      haloStyle.setProperty("height", "48px");
      haloStyle.setProperty("border-radius", "50%");
      haloStyle.setProperty(
        "background",
        "radial-gradient(circle closest-side, rgba(88, 140, 212, 0.34) 0%, rgba(88, 140, 212, 0.3) 58%, rgba(88, 140, 212, 0.12) 76%, rgba(88, 140, 212, 0) 100%)",
      );
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 14 19");
      const svgStyle = svg.style;
      svgStyle.setProperty("position", "absolute");
      svgStyle.setProperty("left", "-6px");
      svgStyle.setProperty("top", "-8px");
      svgStyle.setProperty("width", "12px");
      svgStyle.setProperty("height", "16px");
      svgStyle.setProperty("overflow", "visible");
      svgStyle.setProperty(
        "filter",
        "drop-shadow(0 1px 2px rgba(15, 23, 42, 0.35))",
      );
      for (const fill of ["#fdfcfa", "#20242c"]) {
        const part = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "path",
        );
        part.setAttribute(
          "d",
          "M0.6 0.6 L0.6 16.2 L4.7 12.7 L7.4 18.4 L10.1 17.2 L7.5 11.7 L13.2 11.7 Z",
        );
        part.setAttribute("fill", fill);
        if (fill === "#fdfcfa") {
          part.setAttribute("stroke", "#fdfcfa");
          part.setAttribute("stroke-width", "2.2");
          part.setAttribute("stroke-linejoin", "round");
        }
        svg.appendChild(part);
      }
      root.appendChild(halo);
      root.appendChild(svg);
      shadow.appendChild(root);
      document.documentElement.appendChild(host);
      Object.assign(state, { host, root, shadow });
    }
    if (typeof x === "number" && typeof y === "number") {
      root.style.setProperty(
        "transform",
        `translate(${Math.round(x)}px, ${Math.round(y)}px)`,
      );
    }
    state.token += 1;
    const token = state.token;
    clearTimeout(state.timer);
    host.style.setProperty("opacity", "1");
    state.timer = setTimeout(
      () => {
        if (state.token !== token) return;
        const fading = document.getElementById(HOST_ID);
        if (!fading) return;
        fading.style.setProperty("opacity", "0");
        state.timer = setTimeout(() => {
          if (state.token !== token) return;
          document.getElementById(HOST_ID)?.remove();
        }, 280);
      },
      pulse ? 1600 : 1400,
    );
    if (pulse) {
      const ripple = document.createElement("div");
      const rippleStyle = ripple.style;
      rippleStyle.setProperty("position", "absolute");
      rippleStyle.setProperty("left", `${Math.round(x)}px`);
      rippleStyle.setProperty("top", `${Math.round(y)}px`);
      rippleStyle.setProperty("width", "18px");
      rippleStyle.setProperty("height", "18px");
      rippleStyle.setProperty("margin-left", "-9px");
      rippleStyle.setProperty("margin-top", "-9px");
      rippleStyle.setProperty("border-radius", "50%");
      rippleStyle.setProperty("border", "2px solid rgba(88, 140, 212, 0.8)");
      rippleStyle.setProperty(
        "box-shadow",
        "0 0 0 2px rgba(253, 252, 250, 0.4)",
      );
      shadow.appendChild(ripple);
      const animation = ripple.animate(
        [
          { transform: "scale(0.5)", opacity: 0.85 },
          { transform: "scale(2.6)", opacity: 0 },
        ],
        { duration: 520, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
      );
      animation.onfinish = () => ripple.remove();
      animation.oncancel = () => ripple.remove();
      root.firstElementChild?.animate?.(
        [
          { transform: "scale(1)" },
          { transform: "scale(0.84)", offset: 0.35 },
          { transform: "scale(1)" },
        ],
        { duration: 300, easing: "ease-out" },
      );
    }
  } catch {
    // The cursor is cosmetic; never break the underlying action.
  }
  return true;
}

function selectOption({ args, context }) {
  const store = globalThis.__grimoireSnapshot;
  if (
    !store ||
    store.id !== args.snapshotId ||
    store.context !== context ||
    location.href !== args.url
  )
    throw new Error(
      "The page or browser context changed. Take a fresh browser_snapshot.",
    );
  const item = store.targets.get(args.ref);
  if (
    !item ||
    !item.node.isConnected ||
    !store.visible(item.node) ||
    store.label(item.node) !== item.label ||
    args.label !== item.label ||
    (item.node.href || "") !== item.href ||
    (item.node.getAttribute("type") || "") !== item.type ||
    (item.node.getAttribute("role") || "") !== item.role
  )
    throw new Error("The target changed. Take a fresh browser_snapshot.");
  const node = item.node;
  if (node.disabled || node.getAttribute("aria-disabled") === "true")
    throw new Error("The target is disabled.");
  if (node.tagName !== "SELECT")
    throw new Error("The target is not a select element.");
  const r = node.getBoundingClientRect();
  const point = {
    x: Math.round((Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2),
    y: Math.round((Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2),
  };
  const hit = document.elementFromPoint(point.x, point.y);
  if (hit !== node && !node.contains(hit))
    throw new Error("The target is covered. Take a fresh browser_snapshot.");
  const normalize = (text) => (text || "").replace(/\s+/g, " ").trim();
  const wantValue = typeof args.value === "string" ? args.value : undefined;
  const wantOption =
    typeof args.option === "string" ? normalize(args.option) : undefined;
  const matched = Array.from(node.options).find((opt) => {
    const labelText = normalize(opt.label || opt.textContent);
    if (wantValue !== undefined && wantOption !== undefined)
      return opt.value === wantValue && labelText === wantOption;
    if (wantValue !== undefined) return opt.value === wantValue;
    return labelText === wantOption;
  });
  if (!matched) throw new Error("Option not found in select element.");
  if (matched.disabled || matched.parentElement?.disabled)
    throw new Error("The selected option is disabled.");
  node.focus();
  node.value = matched.value;
  matched.selected = true;
  node.dispatchEvent(new Event("input", { bubbles: true }));
  node.dispatchEvent(new Event("change", { bubbles: true }));
  delete globalThis.__grimoireSnapshot;
  return {
    value: node.value,
    option: normalize(matched.label || matched.textContent),
    point,
  };
}

function scrollPage({ args, context }) {
  const isHorizontal = args.direction === "left" || args.direction === "right";
  const getViewport = () => {
    const docEl = document.documentElement;
    const scrollX = Math.round(window.scrollX || docEl?.scrollLeft || 0);
    const scrollY = Math.round(window.scrollY || docEl?.scrollTop || 0);
    const scrollWidth = Math.round(docEl?.scrollWidth || innerWidth);
    const scrollHeight = Math.round(docEl?.scrollHeight || innerHeight);
    return {
      width: innerWidth,
      height: innerHeight,
      scrollX,
      scrollY,
      scrollWidth,
      scrollHeight,
      canScrollUp: scrollY > 0,
      canScrollDown: scrollY + innerHeight < scrollHeight - 1,
      canScrollLeft: scrollX > 0,
      canScrollRight: scrollX + innerWidth < scrollWidth - 1,
    };
  };
  let container;
  if (args.ref !== undefined) {
    const store = globalThis.__grimoireSnapshot;
    if (
      !store ||
      store.id !== args.snapshotId ||
      store.context !== context ||
      location.href !== args.url
    )
      throw new Error(
        "The page or browser context changed. Take a fresh browser_snapshot.",
      );
    const item = store.targets.get(args.ref);
    if (
      !item ||
      !item.node.isConnected ||
      !store.visible(item.node) ||
      store.label(item.node) !== item.label ||
      args.label !== item.label ||
      (item.node.href || "") !== item.href ||
      (item.node.getAttribute("type") || "") !== item.type ||
      (item.node.getAttribute("role") || "") !== item.role
    )
      throw new Error("The target changed. Take a fresh browser_snapshot.");
    let el = item.node;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = getComputedStyle(el);
      const scrollable = isHorizontal
        ? /(auto|scroll|overlay)/.test(style.overflowX) &&
          el.scrollWidth > el.clientWidth + 1
        : /(auto|scroll|overlay)/.test(style.overflowY) &&
          el.scrollHeight > el.clientHeight + 1;
      if (scrollable) {
        container = el;
        break;
      }
      el = el.parentElement;
    }
  }
  if (container) {
    if (args.to === "top") container.scrollTo({ top: 0, behavior: "instant" });
    else if (args.to === "bottom")
      container.scrollTo({
        top: Math.max(0, container.scrollHeight - container.clientHeight),
        behavior: "instant",
      });
    else {
      const step =
        args.amount ??
        Math.round(
          (isHorizontal ? container.clientWidth : container.clientHeight) * 0.8,
        );
      container.scrollBy({
        left:
          args.direction === "left"
            ? -step
            : args.direction === "right"
              ? step
              : 0,
        top:
          args.direction === "up"
            ? -step
            : args.direction === "down"
              ? step
              : 0,
        behavior: "instant",
      });
    }
    delete globalThis.__grimoireSnapshot;
    const scrollLeft = Math.round(container.scrollLeft);
    const scrollTop = Math.round(container.scrollTop);
    return {
      viewport: getViewport(),
      container: {
        scrollLeft,
        scrollTop,
        scrollWidth: Math.round(container.scrollWidth),
        scrollHeight: Math.round(container.scrollHeight),
        clientWidth: Math.round(container.clientWidth),
        clientHeight: Math.round(container.clientHeight),
        canScrollUp: scrollTop > 0,
        canScrollDown:
          scrollTop + container.clientHeight < container.scrollHeight - 1,
        canScrollLeft: scrollLeft > 0,
        canScrollRight:
          scrollLeft + container.clientWidth < container.scrollWidth - 1,
      },
    };
  }
  if (args.to === "top") window.scrollTo({ top: 0, behavior: "instant" });
  else if (args.to === "bottom") {
    const scrollHeight = document.documentElement?.scrollHeight || innerHeight;
    window.scrollTo({
      top: Math.max(0, scrollHeight - innerHeight),
      behavior: "instant",
    });
  } else {
    const step =
      args.amount ??
      Math.round((isHorizontal ? innerWidth : innerHeight) * 0.8);
    window.scrollBy({
      left:
        args.direction === "left"
          ? -step
          : args.direction === "right"
            ? step
            : 0,
      top:
        args.direction === "up" ? -step : args.direction === "down" ? step : 0,
      behavior: "instant",
    });
  }
  delete globalThis.__grimoireSnapshot;
  return { viewport: getViewport() };
}

function checkWaitCondition({ text, textGone, urlContains }) {
  const bodyText = document.body?.innerText || "";
  const href = location.href;
  if (text && !bodyText.includes(text)) return { matched: false, url: href };
  if (textGone && bodyText.includes(textGone))
    return { matched: false, url: href };
  if (urlContains && !href.includes(urlContains))
    return { matched: false, url: href };
  delete globalThis.__grimoireSnapshot;
  return { matched: true, url: href };
}

function clearSnapshot() {
  delete globalThis.__grimoireSnapshot;
  return true;
}

function measureScreenshot({ fullPage }) {
  const docEl = document.documentElement;
  const viewportWidth = Math.max(1, Math.round(innerWidth || 0));
  const viewportHeight = Math.max(1, Math.round(innerHeight || 0));
  const scrollWidth = Math.max(
    viewportWidth,
    Math.round(docEl?.scrollWidth || viewportWidth),
  );
  const scrollHeight = Math.max(
    viewportHeight,
    Math.round(docEl?.scrollHeight || viewportHeight),
  );
  const width = Math.min(fullPage ? scrollWidth : viewportWidth, 1600);
  const height = Math.min(
    fullPage ? scrollHeight : viewportHeight,
    fullPage ? 4000 : 1600,
  );
  return {
    width,
    height,
    truncated:
      (fullPage && (scrollWidth > 1600 || scrollHeight > 4000)) ||
      (!fullPage && (viewportWidth > 1600 || viewportHeight > 1600)),
  };
}

function hasCompleteTarget(args) {
  return (
    typeof args.url === "string" &&
    typeof args.snapshotId === "string" &&
    typeof args.ref === "string" &&
    typeof args.label === "string"
  );
}

function hasAnyTargetField(args) {
  return (
    args.url !== undefined ||
    args.snapshotId !== undefined ||
    args.ref !== undefined ||
    args.label !== undefined
  );
}

function createBrowserAutomation({
  getView,
  navigate,
  reload,
  back,
  forward,
  show,
  getState = () => ({}),
  getDiagnostics = () => undefined,
  withCaptureSurface = (_view, fn) => fn(),
}) {
  let binding;
  let context = randomUUID();
  const matches = (request) =>
    binding?.workspace === request.workspace &&
    binding?.threadId === request.threadId &&
    Boolean(request.threadId);
  const evaluate = async (contents, fn, payload) => {
    const code = `(()=>{try{return {ok:true,value:(${fn.toString()})(${JSON.stringify(payload)})};}catch(error){return {ok:false,error:error.message};}})()`;
    const result = await contents.executeJavaScriptInIsolatedWorld(
      1101,
      [{ code }],
      true,
    );
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
  const ensureStillActive = (request, requestContext, view, contents) => {
    if (
      getView() !== view ||
      contents.isDestroyed() ||
      !matches(request) ||
      context !== requestContext
    )
      throw new Error("The browser context changed.");
  };
  return {
    bind(next) {
      if (
        !next ||
        typeof next.workspace !== "string" ||
        (next.threadId !== null && typeof next.threadId !== "string")
      )
        throw new Error("Invalid browser chat binding.");
      if (
        next.workspace !== binding?.workspace ||
        next.threadId !== binding?.threadId
      )
        context = randomUUID();
      binding = next;
    },
    async execute(request, signal) {
      signal?.throwIfAborted();
      const requestContext = context;
      if (!matches(request))
        throw new Error(
          "Browser tools are restricted to their bound project and session.",
        );
      if (!ALLOWED_TOOLS.has(request.tool))
        throw new Error("Unknown browser tool.");
      const args =
        request.args && typeof request.args === "object" ? request.args : {};
      show();
      if (request.tool === "browser_navigate")
        return {
          ...navigate(args.url),
          message:
            "Navigation started. Read browser_snapshot before interacting.",
        };
      const view = getView();
      if (!view || view.webContents.isDestroyed())
        throw new Error("Open a webpage with browser_navigate first.");
      const contents = view.webContents;
      const checkPage = () => {
        const state = getState();
        if (state.error)
          throw new Error(
            `Browser page failed to load: ${state.errorCode || "unknown error"}. Browser certificate preferences can only be changed by the user in Settings.`,
          );
      };
      if (request.tool === "browser_page_action") {
        if (!["reload", "back", "forward"].includes(args.action))
          throw new Error("Invalid browser page action.");
        if (args.action === "back") {
          if (!contents.navigationHistory?.canGoBack())
            throw new Error(
              "Cannot go back: no previous page in browser history.",
            );
          await evaluate(contents, clearSnapshot, {}).catch(() => {});
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          const state = back
            ? back()
            : (contents.navigationHistory.goBack(), getState());
          return {
            ...state,
            ok: true,
            action: "back",
            message:
              "Navigated back. Read browser_snapshot before interacting.",
          };
        }
        if (args.action === "forward") {
          if (!contents.navigationHistory?.canGoForward())
            throw new Error(
              "Cannot go forward: no next page in browser history.",
            );
          await evaluate(contents, clearSnapshot, {}).catch(() => {});
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          const state = forward
            ? forward()
            : (contents.navigationHistory.goForward(), getState());
          return {
            ...state,
            ok: true,
            action: "forward",
            message:
              "Navigated forward. Read browser_snapshot before interacting.",
          };
        }
        await evaluate(contents, clearSnapshot, {}).catch(() => {});
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        const state = reload ? reload() : (contents.reload(), getState());
        return {
          ...state,
          ok: true,
          action: "reload",
          message: "Reload started. Read browser_snapshot before interacting.",
        };
      }
      if (request.tool === "browser_console") {
        const level = args.level ?? "all";
        const limit = args.limit ?? 50;
        const clear = args.clear ?? false;
        if (
          !["error", "warn", "all"].includes(level) ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 200 ||
          typeof clear !== "boolean"
        )
          throw new Error("Invalid browser console arguments.");
        const diagnostics = getDiagnostics();
        const data = diagnostics
          ? diagnostics.readConsole({ level, limit, clear })
          : { total: 0, counts: { error: 0, warn: 0, total: 0 }, entries: [] };
        return {
          source: "untrusted-webpage",
          url: sanitizeDiagnosticUrl(contents.getURL()),
          ...data,
        };
      }
      if (request.tool === "browser_network") {
        const onlyFailed = args.onlyFailed ?? true;
        const urlContains = args.urlContains;
        const limit = args.limit ?? 50;
        const clear = args.clear ?? false;
        if (
          typeof onlyFailed !== "boolean" ||
          (urlContains !== undefined &&
            (typeof urlContains !== "string" ||
              !urlContains.length ||
              urlContains.length > 200)) ||
          !Number.isInteger(limit) ||
          limit < 1 ||
          limit > 200 ||
          typeof clear !== "boolean"
        )
          throw new Error("Invalid browser network arguments.");
        const diagnostics = getDiagnostics();
        const data = diagnostics
          ? diagnostics.readNetwork({ onlyFailed, urlContains, limit, clear })
          : { total: 0, failedCount: 0, entries: [] };
        return {
          source: "untrusted-webpage",
          url: sanitizeDiagnosticUrl(contents.getURL()),
          ...data,
        };
      }
      const deadline = Date.now() + 10_000;
      checkPage();
      if (!view.getVisible()) {
        if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
        const { width, height } = view.getBounds();
        await contents.debugger.sendCommand(
          "Emulation.setDeviceMetricsOverride",
          {
            width: Math.max(320, width),
            height: Math.max(240, height),
            deviceScaleFactor: 0,
            mobile: false,
          },
        );
      }
      while (contents.isLoadingMainFrame() && Date.now() < deadline) {
        checkPage();
        signal?.throwIfAborted();
        await new Promise((resolve) => setTimeout(resolve, 50));
        ensureStillActive(request, requestContext, view, contents);
      }
      signal?.throwIfAborted();
      checkPage();
      if (contents.isLoadingMainFrame())
        return {
          loading: true,
          url: contents.getURL(),
          message: "The page is still loading. Read another snapshot shortly.",
        };
      if (request.tool === "browser_snapshot") {
        const result = await evaluate(contents, snapshotPage, {
          id: randomUUID(),
          context: requestContext,
        });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        const diagnostics = getDiagnostics();
        return diagnostics
          ? { ...result, diagnostics: diagnostics.summary() }
          : result;
      }
      if (request.tool === "browser_screenshot") {
        const fullPage = args.fullPage ?? false;
        if (typeof fullPage !== "boolean")
          throw new Error("Invalid browser screenshot arguments.");
        const dims = await evaluate(contents, measureScreenshot, { fullPage });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
        const capture = async (quality) => {
          const params = {
            format: "jpeg",
            quality,
            fromSurface: true,
            ...(fullPage
              ? {
                  captureBeyondViewport: true,
                  clip: {
                    x: 0,
                    y: 0,
                    width: dims.width,
                    height: dims.height,
                    scale: 1,
                  },
                }
              : dims.truncated
                ? {
                    clip: {
                      x: 0,
                      y: 0,
                      width: dims.width,
                      height: dims.height,
                      scale: 1,
                    },
                  }
                : {}),
          };
          const response = await new Promise((resolve, reject) => {
            const timer = setTimeout(
              () => reject(new Error("Browser screenshot timed out.")),
              10_000,
            );
            const onAbort = () => {
              clearTimeout(timer);
              reject(signal.reason || new Error("Browser screenshot aborted."));
            };
            signal?.addEventListener("abort", onAbort, { once: true });
            if (signal?.aborted) return onAbort();
            contents.debugger
              .sendCommand("Page.captureScreenshot", params)
              .then((res) => {
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                resolve(res);
              })
              .catch((err) => {
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                reject(err);
              });
          });
          if (!response || typeof response.data !== "string" || !response.data)
            throw new Error("Failed to capture browser screenshot.");
          return response.data;
        };
        const { imageData, bytes } = await withCaptureSurface(
          view,
          async () => {
            signal?.throwIfAborted();
            ensureStillActive(request, requestContext, view, contents);
            let data = await capture(82);
            let size = Buffer.from(data, "base64").length;
            if (size > 2 * 1024 * 1024) {
              signal?.throwIfAborted();
              ensureStillActive(request, requestContext, view, contents);
              data = await capture(60);
              size = Buffer.from(data, "base64").length;
            }
            if (size > 3 * 1024 * 1024)
              throw new Error("Browser screenshot exceeded the size limit.");
            return { imageData: data, bytes: size };
          },
        );
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        return {
          ok: true,
          source: "untrusted-webpage",
          url: contents.getURL(),
          title:
            typeof contents.getTitle === "function" ? contents.getTitle() : "",
          fullPage,
          width: dims.width,
          height: dims.height,
          ...(dims.truncated ? { truncated: true } : {}),
          mimeType: "image/jpeg",
          bytes,
          imageData,
          message: "Screenshot captured.",
        };
      }
      if (request.tool === "browser_wait") {
        const text = args.text;
        const textGone = args.textGone;
        const urlContains = args.urlContains;
        const timeoutMs = args.timeoutMs ?? 5000;
        if (
          (text !== undefined &&
            (typeof text !== "string" || !text.length || text.length > 200)) ||
          (textGone !== undefined &&
            (typeof textGone !== "string" ||
              !textGone.length ||
              textGone.length > 200)) ||
          (urlContains !== undefined &&
            (typeof urlContains !== "string" ||
              !urlContains.length ||
              urlContains.length > 500)) ||
          !Number.isInteger(timeoutMs) ||
          timeoutMs < 100 ||
          timeoutMs > 10000
        )
          throw new Error("Invalid browser wait arguments.");
        const hasCondition = Boolean(text || textGone || urlContains);
        const maxWait = hasCondition ? timeoutMs : Math.min(timeoutMs, 5000);
        const started = Date.now();
        const waitDeadline = started + maxWait;
        if (!hasCondition) {
          while (Date.now() < waitDeadline) {
            signal?.throwIfAborted();
            checkPage();
            ensureStillActive(request, requestContext, view, contents);
            const remaining = waitDeadline - Date.now();
            if (remaining <= 0) break;
            await new Promise((resolve) =>
              setTimeout(resolve, Math.min(100, remaining)),
            );
          }
          signal?.throwIfAborted();
          checkPage();
          ensureStillActive(request, requestContext, view, contents);
          await evaluate(contents, clearSnapshot, {}).catch(() => {});
          return {
            ok: true,
            waitedMs: Date.now() - started,
            url: contents.getURL(),
            message:
              "Wait completed. Take a fresh browser_snapshot to read the page.",
          };
        }
        while (true) {
          signal?.throwIfAborted();
          checkPage();
          ensureStillActive(request, requestContext, view, contents);
          if (!contents.isLoadingMainFrame()) {
            let check;
            try {
              check = await evaluate(contents, checkWaitCondition, {
                text,
                textGone,
                urlContains,
              });
            } catch {
              // Retry transient script errors caused by an in-flight navigation/redirect.
              signal?.throwIfAborted();
              checkPage();
              ensureStillActive(request, requestContext, view, contents);
            }
            signal?.throwIfAborted();
            ensureStillActive(request, requestContext, view, contents);
            if (check?.matched)
              return {
                ok: true,
                matched: true,
                elapsedMs: Date.now() - started,
                url: check.url,
                message:
                  "Condition met. Take a fresh browser_snapshot to read the page.",
              };
          }
          const remaining = waitDeadline - Date.now();
          if (remaining <= 0) break;
          await new Promise((resolve) =>
            setTimeout(resolve, Math.min(100, remaining)),
          );
        }
        await evaluate(contents, clearSnapshot, {}).catch(() => {});
        return {
          ok: false,
          matched: false,
          timedOut: true,
          elapsedMs: Date.now() - started,
          url: contents.getURL(),
          message:
            "Timed out waiting for condition. Take a browser_snapshot to inspect the current page.",
        };
      }
      if (request.tool === "browser_scroll") {
        const hasDirection = args.direction !== undefined;
        const hasTo = args.to !== undefined;
        if (
          (!hasDirection && !hasTo) ||
          (hasDirection &&
            !["up", "down", "left", "right"].includes(args.direction)) ||
          (hasTo && !["top", "bottom"].includes(args.to)) ||
          (args.amount !== undefined &&
            (!Number.isInteger(args.amount) ||
              args.amount < 1 ||
              args.amount > 10000)) ||
          (hasAnyTargetField(args) && !hasCompleteTarget(args))
        )
          throw new Error("Invalid browser scroll arguments.");
        const result = await evaluate(contents, scrollPage, {
          args,
          context: requestContext,
        });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        return {
          ok: true,
          url: contents.getURL(),
          ...result,
          message:
            "Scrolled. Take a fresh browser_snapshot before the next action.",
        };
      }
      if (request.tool === "browser_select") {
        if (
          !hasCompleteTarget(args) ||
          (args.value === undefined && args.option === undefined) ||
          (args.value !== undefined &&
            (typeof args.value !== "string" || args.value.length > 1000)) ||
          (args.option !== undefined &&
            (typeof args.option !== "string" || args.option.length > 1000))
        )
          throw new Error("Invalid browser select arguments.");
        const selected = await evaluate(contents, selectOption, {
          args,
          context: requestContext,
        });
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        if (
          selected &&
          typeof selected.point?.x === "number" &&
          typeof selected.point?.y === "number"
        ) {
          await evaluate(contents, agentCursorShow, {
            x: selected.point.x,
            y: selected.point.y,
            pulse: true,
          }).catch(() => {});
        }
        signal?.throwIfAborted();
        ensureStillActive(request, requestContext, view, contents);
        return {
          ok: true,
          url: contents.getURL(),
          ...selected,
          message:
            "Selection updated. Take a fresh browser_snapshot before the next action.",
        };
      }
      if (request.tool === "browser_press_key") {
        if (hasAnyTargetField(args) && !hasCompleteTarget(args))
          throw new Error("Invalid browser key target.");
        const keySpec = resolveKeyPress(args.key, args.modifiers);
        if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
        const emulatedFocus =
          typeof contents.isFocused === "function"
            ? !contents.isFocused()
            : !view.getVisible();
        if (emulatedFocus) {
          await contents.debugger.sendCommand(
            "Emulation.setFocusEmulationEnabled",
            { enabled: true },
          );
          // Flush focus emulation to the renderer main thread on the same CDP pipe before focusing.
          await contents.debugger.sendCommand("Runtime.evaluate", {
            expression: "void 0",
          });
        }
        let focusPoint = null;
        try {
          if (hasAnyTargetField(args)) {
            focusPoint = await evaluate(contents, prepareAction, {
              args,
              context: requestContext,
              mode: "focus",
            });
          } else {
            await evaluate(contents, clearSnapshot, {});
          }
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          if (emulatedFocus) {
            await contents.debugger.sendCommand("Runtime.evaluate", {
              expression: "void 0",
            });
          }
          if (focusPoint && typeof focusPoint === "object") {
            await evaluate(contents, agentCursorShow, {
              x: focusPoint.x,
              y: focusPoint.y,
              pulse: false,
            }).catch(() => {});
          }
          signal?.throwIfAborted();
          ensureStillActive(request, requestContext, view, contents);
          const { text, ...baseEvent } = keySpec;
          const nativeVirtualKeyCode = baseEvent.windowsVirtualKeyCode;
          await contents.debugger.sendCommand("Input.dispatchKeyEvent", {
            type: text ? "keyDown" : "rawKeyDown",
            ...baseEvent,
            ...(nativeVirtualKeyCode !== undefined
              ? { nativeVirtualKeyCode }
              : {}),
            ...(text ? { text, unmodifiedText: text } : {}),
          });
          await contents.debugger.sendCommand("Input.dispatchKeyEvent", {
            type: "keyUp",
            ...baseEvent,
            ...(nativeVirtualKeyCode !== undefined
              ? { nativeVirtualKeyCode }
              : {}),
          });
        } finally {
          if (emulatedFocus) {
            await contents.debugger
              .sendCommand("Emulation.setFocusEmulationEnabled", {
                enabled: false,
              })
              .catch(() => {});
          }
        }
        return {
          ok: true,
          url: contents.getURL(),
          key: args.key,
          message:
            "Key pressed. Take a fresh browser_snapshot before the next action.",
        };
      }
      if (
        !hasCompleteTarget(args) ||
        (request.tool === "browser_type" &&
          (typeof args.text !== "string" || args.text.length > 8000))
      )
        throw new Error("Invalid browser action.");
      const mode =
        request.tool === "browser_type"
          ? "type"
          : request.tool === "browser_hover"
            ? "hover"
            : "click";
      const point = await evaluate(contents, prepareAction, {
        args,
        context: requestContext,
        mode,
      });
      signal?.throwIfAborted();
      ensureStillActive(request, requestContext, view, contents);
      // CDP targets this WebContents even while another session is visible or focused.
      if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
      await evaluate(contents, agentCursorShow, {
        x: point.x,
        y: point.y,
        pulse: request.tool === "browser_click",
      }).catch(() => {});
      signal?.throwIfAborted();
      ensureStillActive(request, requestContext, view, contents);
      if (request.tool === "browser_type")
        await contents.debugger.sendCommand("Input.insertText", {
          text: args.text,
        });
      else if (request.tool === "browser_hover")
        await contents.debugger.sendCommand("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          ...point,
        });
      else {
        await contents.debugger.sendCommand("Input.dispatchMouseEvent", {
          type: "mousePressed",
          button: "left",
          clickCount: 1,
          ...point,
        });
        await contents.debugger.sendCommand("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          button: "left",
          clickCount: 1,
          ...point,
        });
      }
      return {
        ok: true,
        url: contents.getURL(),
        message:
          "Action completed. Take a fresh browser_snapshot before the next action.",
      };
    },
  };
}
module.exports = { createBrowserAutomation, resolveKeyPress };
