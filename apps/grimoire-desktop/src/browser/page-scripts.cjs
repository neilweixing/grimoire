// Functions serialized into the embedded page through Runtime.evaluate.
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

module.exports = {
  snapshotPage,
  prepareAction,
  agentCursorShow,
  selectOption,
  scrollPage,
  checkWaitCondition,
  clearSnapshot,
  measureScreenshot,
};
