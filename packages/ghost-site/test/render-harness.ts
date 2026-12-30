import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const RENDER_JS_PATH = path.resolve(
  import.meta.dirname,
  "../starter-theme/render.js",
);

class FakeClassList {
  private set = new Set<string>();

  add(...tokens: string[]) {
    for (const token of tokens) {
      if (token) this.set.add(token);
    }
  }

  remove(...tokens: string[]) {
    for (const token of tokens) {
      this.set.delete(token);
    }
  }

  toggle(token: string, force?: boolean): boolean {
    if (force === true) {
      this.set.add(token);
      return true;
    }
    if (force === false) {
      this.set.delete(token);
      return false;
    }
    if (this.set.has(token)) {
      this.set.delete(token);
      return false;
    }
    this.set.add(token);
    return true;
  }

  contains(token: string): boolean {
    return this.set.has(token);
  }

  toString(): string {
    return [...this.set].join(" ");
  }
}

export class FakeNode {
  parentNode: FakeElement | null = null;
  nodeValue = "";

  constructor(
    public readonly nodeType: number,
    text = "",
  ) {
    this.nodeValue = text;
  }

  get textContent(): string {
    return this.nodeValue;
  }

  set textContent(value: string) {
    this.nodeValue = String(value ?? "");
  }
}

export class FakeElement extends FakeNode {
  readonly tagName: string;
  readonly children: FakeNode[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  readonly style = {
    setProperty(name: string, value: string) {
      Object.assign(this, { [name]: value });
    },
  };
  readonly classList = new FakeClassList();
  hidden = false;
  value = "";
  open = false;
  clientWidth = 640;

  constructor(tagName: string) {
    super(1);
    this.tagName = tagName.toUpperCase();
  }

  get id(): string {
    return this.attributes.get("id") ?? "";
  }

  set id(val: string) {
    this.setAttribute("id", val);
  }

  get className(): string {
    return this.classList.toString();
  }

  set className(val: string) {
    const next = String(val ?? "");
    this.attributes.set("class", next);
    for (const cls of next.split(/\s+/).filter(Boolean)) {
      this.classList.add(cls);
    }
  }

  get href(): string {
    return this.attributes.get("href") ?? "";
  }

  set href(val: string) {
    this.setAttribute("href", val);
  }

  get src(): string {
    return this.attributes.get("src") ?? "";
  }

  set src(val: string) {
    this.setAttribute("src", val);
  }

  get title(): string {
    return this.attributes.get("title") ?? "";
  }

  set title(val: string) {
    this.setAttribute("title", val);
  }

  override get textContent(): string {
    return this.children.map((child) => child.textContent).join("");
  }

  override set textContent(val: string) {
    this.children.length = 0;
    if (val !== undefined && val !== null && String(val).length > 0) {
      this.append(new FakeNode(3, String(val)));
    }
  }

  setAttribute(name: string, val: string) {
    const str = String(val);
    this.attributes.set(name, str);
    if (name === "class") {
      for (const cls of str.split(/\s+/).filter(Boolean)) {
        this.classList.add(cls);
      }
    } else if (name.startsWith("data-")) {
      const camel = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = str;
    }
  }

  getAttribute(name: string): string | null {
    if (name === "class") return this.className || null;
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: Array<FakeNode | string>) {
    for (const item of nodes) {
      if (item === null || item === undefined) continue;
      const node =
        typeof item === "string" ? new FakeNode(3, item) : (item as FakeNode);
      node.parentNode = this;
      this.children.push(node);
    }
  }

  appendChild<T extends FakeNode>(node: T): T {
    this.append(node);
    return node;
  }

  replaceChildren(...nodes: Array<FakeNode | string>) {
    this.children.length = 0;
    this.append(...nodes);
  }

  addEventListener(_type: string, _listener: unknown) {}

  focus() {}

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
  }

  private descendants(): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (el: FakeElement) => {
      for (const child of el.children) {
        if (child instanceof FakeElement) {
          out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }

  matches(selector: string): boolean {
    const trimmed = selector.trim();
    if (trimmed.startsWith("#")) {
      return this.id === trimmed.slice(1);
    }
    const attrMatch = trimmed.match(
      /^([a-z0-9-]*)?\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i,
    );
    if (attrMatch) {
      const [, tag, attr, expected] = attrMatch;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      const actual =
        attr.startsWith("data-") &&
        this.dataset[
          attr.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
        ] !== undefined
          ? this.dataset[
              attr
                .slice(5)
                .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
            ]
          : this.getAttribute(attr);
      if (expected === undefined) return actual !== null;
      return actual === expected;
    }
    const parts = trimmed.split(".");
    const tagPart = parts[0];
    const classParts = parts.slice(1);
    if (tagPart && this.tagName !== tagPart.toUpperCase()) return false;
    return classParts.every((cls) => this.classList.contains(cls));
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.descendants().filter((el) => el.matches(selector));
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

export interface RenderedThemeDom {
  document: {
    documentElement: FakeElement;
    head: FakeElement;
    body: FakeElement;
    title: string;
    getElementById(id: string): FakeElement | null;
    querySelectorAll(selector: string): FakeElement[];
    querySelector(selector: string): FakeElement | null;
  };
}

export async function renderStarterTheme(
  brandData: unknown,
): Promise<RenderedThemeDom> {
  const documentElement = new FakeElement("html");
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  documentElement.append(head, body);

  const shellIds = [
    ["main", "main-content"],
    ["nav", "sidebar-nav"],
    ["span", "sidebar-title"],
    ["a", "sidebar-brand"],
    ["p", "sidebar-meta"],
    ["footer", "sidebar-foot"],
    ["div", "sidebar-directions"],
    ["span", "mobile-brand-title"],
    ["div", "mobile-direction-slot"],
    ["input", "guide-search"],
    ["aside", "site-sidebar"],
    ["button", "nav-toggle"],
    ["div", "sidebar-backdrop"],
    ["dialog", "media-modal"],
    ["span", "modal-title"],
    ["span", "modal-subtitle"],
    ["div", "modal-body"],
    ["button", "modal-prev"],
    ["button", "modal-next"],
    ["a", "modal-open-raw"],
    ["button", "modal-close"],
  ] as const;

  for (const [tag, id] of shellIds) {
    const node = new FakeElement(tag);
    node.id = id;
    body.append(node);
  }

  const fakeDocument = {
    documentElement,
    head,
    body,
    title: "",
    activeElement: null,
    createElement(tag: string) {
      return new FakeElement(tag);
    },
    createTextNode(text: string) {
      return new FakeNode(3, text);
    },
    getElementById(id: string): FakeElement | null {
      return documentElement.querySelector(`#${id}`);
    },
    querySelectorAll(selector: string): FakeElement[] {
      return documentElement.querySelectorAll(selector);
    },
    querySelector(selector: string): FakeElement | null {
      return documentElement.querySelector(selector);
    },
    addEventListener(_type: string, _listener: unknown) {},
    importNode<T>(node: T): T {
      return node;
    },
    execCommand() {
      return false;
    },
  };

  let bootDoneResolve!: () => void;
  const bootDone = new Promise<void>((resolve) => {
    bootDoneResolve = resolve;
  });

  const code = fs
    .readFileSync(RENDER_JS_PATH, "utf8")
    .replace(/\nboot\(\);\s*$/, "\nboot().finally(__onBootDone);\n");

  const sandbox = {
    document: fakeDocument,
    window: {
      matchMedia: () => ({ matches: false }),
    },
    navigator: {
      clipboard: { writeText: async () => {} },
    },
    requestAnimationFrame: (cb: () => void) => cb(),
    setTimeout,
    clearTimeout,
    URL,
    console,
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => brandData,
    }),
    __onBootDone: bootDoneResolve,
  };

  vm.runInNewContext(code, sandbox, { filename: RENDER_JS_PATH });
  await bootDone;

  return { document: fakeDocument };
}
