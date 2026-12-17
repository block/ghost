import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runInit, startServer } from "../ghost-site.mjs";
import { contrastRatio } from "../lib/extract-tokens.mjs";

const TEMP_DIRS: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

afterEach(async () => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop();
    if (!dir) continue;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        await fs.promises.rm(dir, { recursive: true, force: true });
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT") break;
        if ((code === "ENOTEMPTY" || code === "EBUSY") && attempt < 19) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          continue;
        }
        throw err;
      }
    }
  }
});

function findChromiumBinary(): string | null {
  const envPath = process.env.CHROME_PATH || process.env.CHROMIUM_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  for (const cmd of [
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
  ]) {
    try {
      const resolved = execFileSync("which", [cmd], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (resolved && fs.existsSync(resolved)) return resolved;
    } catch {
      // Not installed under this name
    }
  }
  return null;
}

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message?: string };
}

class CdpSession {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (val: Record<string, unknown>) => void;
      reject: (err: Error) => void;
    }
  >();
  readonly pageErrors: string[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as CdpMessage;
      if (msg.method === "Runtime.exceptionThrown") {
        const details = msg.params?.exceptionDetails as
          | { text?: string; exception?: { description?: string } }
          | undefined;
        this.pageErrors.push(
          details?.exception?.description ||
            details?.text ||
            "Uncaught page exception",
        );
      }
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || "CDP error"));
        } else {
          entry.resolve(msg.result ?? {});
        }
      }
    });
    ws.addEventListener("close", () => {
      for (const entry of this.pending.values()) {
        entry.reject(new Error("CDP WebSocket closed"));
      }
      this.pending.clear();
    });
  }

  static async connect(wsUrl: string): Promise<CdpSession> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener(
        "error",
        () => reject(new Error(`Failed to open CDP WebSocket: ${wsUrl}`)),
        { once: true },
      );
    });
    return new CdpSession(ws);
  }

  send(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      const details = res.exceptionDetails as {
        text?: string;
        exception?: { description?: string };
      };
      throw new Error(
        details.exception?.description || details.text || "Evaluation failed",
      );
    }
    const remote = res.result as { value?: T } | undefined;
    return remote?.value as T;
  }

  async waitFor<T>(
    expression: string,
    timeoutMs = 10_000,
    intervalMs = 50,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await this.evaluate<T>(expression);
      if (value) return value;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`Timed out waiting for browser condition: ${expression}`);
  }

  close() {
    this.ws.close();
  }
}

async function launchBrowser(chromeBin: string, profileDir: string) {
  const useProcessGroup = process.platform !== "win32";
  const proc = spawn(
    chromeBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], detached: useProcessGroup },
  );

  const signalBrowserTree = (signal: NodeJS.Signals) => {
    if (useProcessGroup && proc.pid) {
      try {
        process.kill(-proc.pid, signal);
        return;
      } catch {
        // Fall through to direct child kill when the group already exited.
      }
    }
    try {
      proc.kill(signal);
    } catch {
      // Already exited.
    }
  };

  const port = await new Promise<number>((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out starting Chromium. stderr:\n${stderr}`));
    }, 15_000);

    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(
        new Error(
          `Chromium exited early with code ${code}. stderr:\n${stderr}`,
        ),
      );
    });

    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      const match = stderr.match(
        /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//,
      );
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
  });

  const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets = (await targetsRes.json()) as Array<{
    type: string;
    webSocketDebuggerUrl?: string;
  }>;
  const pageTarget = targets.find(
    (t) => t.type === "page" && t.webSocketDebuggerUrl,
  );
  if (!pageTarget?.webSocketDebuggerUrl) {
    signalBrowserTree("SIGKILL");
    throw new Error("Could not find Chromium page target WebSocket URL");
  }

  const cdp = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");

  const close = async () => {
    const exitPromise =
      proc.exitCode !== null
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            proc.once("close", () => resolve());
          });

    await Promise.race([
      cdp.send("Browser.close").catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 1000)),
    ]);
    cdp.close();

    if (proc.exitCode === null) {
      await Promise.race([
        exitPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    if (proc.exitCode === null) {
      signalBrowserTree("SIGTERM");
      await Promise.race([
        exitPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    if (proc.exitCode === null) {
      signalBrowserTree("SIGKILL");
      await Promise.race([
        exitPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 1000)),
      ]);
    }
    if (useProcessGroup && proc.pid) {
      try {
        process.kill(-proc.pid, "SIGKILL");
      } catch {
        // Process group already exited.
      }
    }
  };

  return { cdp, close };
}

const CHROME_BIN = findChromiumBinary();
const SHOULD_SKIP = !CHROME_BIN && process.env.CI !== "true";

describe.skipIf(SHOULD_SKIP)("ghost-site real browser smoke test", () => {
  it("reveals filtered prerequisite targets on click, updates hash, handles mobile drawer inert/focus, and reuses icon SVGs", async () => {
    expect(
      CHROME_BIN,
      "Chromium/Chrome binary must be installed to run browser smoke test",
    ).toBeTruthy();

    const pkgDir = makeTempDir("ghost-site-browser-pkg-");
    const outDir = makeTempDir("ghost-site-browser-out-");
    const profileDir = makeTempDir("ghost-site-browser-profile-");

    fs.mkdirSync(path.join(pkgDir, "materials/icons"), { recursive: true });
    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      [
        "schema: ghost.package/v1",
        "id: browser-smoke-brand",
        "core:",
        "  - brand",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: browser smoke test brand\n---\n# Browser Smoke Brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "foundation.base.md"),
      [
        "---",
        "for: base spacing and grid tokens",
        "---",
        "# Base System",
        "",
        "## Overview",
        "",
        "Core basalt-unique foundation tokens.",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "foundation.dependent.md"),
      [
        "---",
        "for: dependent layout rules",
        "requires:",
        "  - foundation.base",
        "---",
        "# Dependent Rules",
        "",
        "## Details",
        "",
        "  ### Indented Heading",
        "",
        "Uses quartz-unique layout spacing. See [Run `ghost gather`](https://example.com/cli_(v1)).",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials/icons/star.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/></svg>',
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials/icons/star-filled.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/></svg>',
    );

    await runInit({ packageDir: pkgDir, outDir });
    const { server, port } = await startServer({ outDir, port: 0 });
    const browser = await launchBrowser(CHROME_BIN as string, profileDir);

    try {
      const { cdp } = browser;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });

      await cdp.send("Page.navigate", {
        url: `http://127.0.0.1:${port}/theme/`,
      });

      await cdp.waitFor(
        `Boolean(document.getElementById("node-foundation-dependent") && document.getElementById("node-foundation-base"))`,
      );

      // 1. Verify indented markdown heading + parens/code link rendered in real browser
      const mdCheck = await cdp.evaluate<{
        hasHeading: boolean;
        linkHref: string | null;
        linkCodeText: string | null;
      }>(`(() => {
          const art = document.getElementById("node-foundation-dependent");
          const h3 = [...art.querySelectorAll("h3")].find((n) => n.textContent.trim() === "Indented Heading");
          const link = art.querySelector('a[href="https://example.com/cli_(v1)"]');
          return {
            hasHeading: Boolean(h3),
            linkHref: link ? link.getAttribute("href") : null,
            linkCodeText: link?.querySelector("code")?.textContent ?? null,
          };
        })()`);
      expect(mdCheck).toEqual({
        hasHeading: true,
        linkHref: "https://example.com/cli_(v1)",
        linkCodeText: "ghost gather",
      });

      // 2. Filter out the prerequisite (foundation.base), keeping foundation.dependent visible
      const filterState = await cdp.evaluate<{
        baseDisplay: string;
        dependentDisplay: string;
        bannerHidden: boolean;
      }>(`(() => {
          const input = document.getElementById("guide-search");
          input.value = "quartz-unique";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          const base = document.getElementById("node-foundation-base");
          const dep = document.getElementById("node-foundation-dependent");
          const banner = document.querySelector(".search-banner");
          return {
            baseDisplay: getComputedStyle(base).display,
            dependentDisplay: getComputedStyle(dep).display,
            bannerHidden: banner.hidden,
          };
        })()`);
      expect(filterState.baseDisplay).toBe("none");
      expect(filterState.dependentDisplay).not.toBe("none");
      expect(filterState.bannerHidden).toBe(false);

      // 3. Modified click (Ctrl+click) must not clear filter or preventDefault
      const modifiedClick = await cdp.evaluate<{
        defaultPrevented: boolean;
        baseStillHidden: boolean;
      }>(`(() => {
          const chip = document.querySelector('#node-foundation-dependent a.requires-chip[href="#node-foundation-base"]');
          const ev = new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            button: 0,
            ctrlKey: true,
          });
          // Prevent actual navigation during synthetic test dispatch if browser handles it
          let preventedByListener = false;
          chip.dispatchEvent(ev);
          preventedByListener = ev.defaultPrevented;
          const base = document.getElementById("node-foundation-base");
          return {
            defaultPrevented: preventedByListener,
            baseStillHidden: getComputedStyle(base).display === "none",
          };
        })()`);
      expect(modifiedClick).toEqual({
        defaultPrevented: false,
        baseStillHidden: true,
      });

      // 4. Real primary mouse click on the prerequisite link from the visible result
      const chipPoint = await cdp.evaluate<{ x: number; y: number }>(`(() => {
          const chip = document.querySelector('#node-foundation-dependent a.requires-chip[href="#node-foundation-base"]');
          chip.scrollIntoView({ behavior: "instant", block: "center" });
          const rect = chip.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`);
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: chipPoint.x,
        y: chipPoint.y,
        button: "left",
        clickCount: 1,
      });
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: chipPoint.x,
        y: chipPoint.y,
        button: "left",
        clickCount: 1,
      });

      const afterClick = await cdp.waitFor<{
        baseDisplay: string;
        hasHiddenClass: boolean;
        hash: string;
        searchValue: string;
      }>(`(() => {
          const base = document.getElementById("node-foundation-base");
          if (window.location.hash !== "#node-foundation-base") return null;
          return {
            baseDisplay: getComputedStyle(base).display,
            hasHiddenClass: base.classList.contains("is-hidden-by-filter"),
            hash: window.location.hash,
            searchValue: document.getElementById("guide-search").value,
          };
        })()`);
      expect(afterClick.baseDisplay).not.toBe("none");
      expect(afterClick.hasHiddenClass).toBe(false);
      expect(afterClick.hash).toBe("#node-foundation-base");
      expect(afterClick.searchValue).toBe("");

      // 5. Desktop sidebar stays focusable (not inert); mobile closed drawer is inert,
      //    '/' opens drawer and focuses search, Escape closes drawer and restores focus to #nav-toggle
      expect(
        await cdp.evaluate<boolean>(
          `document.getElementById("site-sidebar").inert`,
        ),
      ).toBe(false);

      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });

      await cdp.waitFor(
        `document.getElementById("site-sidebar").inert === true`,
      );

      await cdp.evaluate(`document.body.focus()`);
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "/",
        code: "Slash",
        text: "/",
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "/",
        code: "Slash",
      });

      const afterSlash = await cdp.evaluate<{
        isOpen: boolean;
        inert: boolean;
        activeId: string;
      }>(`({
          isOpen: document.getElementById("site-sidebar").classList.contains("is-open"),
          inert: document.getElementById("site-sidebar").inert,
          activeId: document.activeElement?.id ?? "",
        })`);
      expect(afterSlash).toEqual({
        isOpen: true,
        inert: false,
        activeId: "guide-search",
      });

      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Escape",
        code: "Escape",
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Escape",
        code: "Escape",
      });

      const afterEscape = await cdp.evaluate<{
        isOpen: boolean;
        inert: boolean;
        activeId: string;
      }>(`({
          isOpen: document.getElementById("site-sidebar").classList.contains("is-open"),
          inert: document.getElementById("site-sidebar").inert,
          activeId: document.activeElement?.id ?? "",
        })`);
      expect(afterEscape).toEqual({
        isOpen: false,
        inert: true,
        activeId: "nav-toggle",
      });

      // Switch back to desktop and confirm sidebar becomes focusable again
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.waitFor(
        `document.getElementById("site-sidebar").inert === false`,
      );

      // 6. Paired icon SVGs are preserved on weight/size updates and rebuilt only when fill crosses 0.5
      const iconCheck = await cdp.evaluate<{
        sameAfterWeight: boolean;
        sameAfterSubThresholdFill: boolean;
        replacedAfterFilled: boolean;
        filledFlag: string | undefined;
        sameAfterWeightWhileFilled: boolean;
      }>(`(() => {
          const heroWrap = document.querySelector(".icon-hero-graphic");
          const gridGlyph = document.querySelector(".icon-grid-glyph");
          const weightInput = document.querySelector('input.axis-range[aria-label="Weight"]');
          const fillInput = document.querySelector('input.axis-range[aria-label="Fill"]');

          const initialHero = heroWrap.querySelector("svg");
          const initialGrid = gridGlyph.querySelector("svg");

          weightInput.value = "600";
          weightInput.dispatchEvent(new Event("input", { bubbles: true }));
          const sameAfterWeight =
            heroWrap.querySelector("svg") === initialHero &&
            gridGlyph.querySelector("svg") === initialGrid;

          fillInput.value = "0.3";
          fillInput.dispatchEvent(new Event("input", { bubbles: true }));
          const sameAfterSubThresholdFill =
            heroWrap.querySelector("svg") === initialHero &&
            gridGlyph.querySelector("svg") === initialGrid;

          fillInput.value = "1";
          fillInput.dispatchEvent(new Event("input", { bubbles: true }));
          const filledHero = heroWrap.querySelector("svg");
          const filledGrid = gridGlyph.querySelector("svg");
          const replacedAfterFilled =
            filledHero !== initialHero && filledGrid !== initialGrid;

          weightInput.value = "250";
          weightInput.dispatchEvent(new Event("input", { bubbles: true }));
          const sameAfterWeightWhileFilled =
            heroWrap.querySelector("svg") === filledHero &&
            gridGlyph.querySelector("svg") === filledGrid;

          return {
            sameAfterWeight,
            sameAfterSubThresholdFill,
            replacedAfterFilled,
            filledFlag: filledHero?.dataset?.filledVariant,
            sameAfterWeightWhileFilled,
          };
        })()`);
      expect(iconCheck).toEqual({
        sameAfterWeight: true,
        sameAfterSubThresholdFill: true,
        replacedAfterFilled: true,
        filledFlag: "true",
        sameAfterWeightWhileFilled: true,
      });

      expect(cdp.pageErrors).toEqual([]);
    } finally {
      await browser.close();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 30_000);

  it("keeps the overview and navigation readable when page and sidebar grounds differ", async () => {
    const packageDir = makeTempDir("ghost-site-layout-pkg-");
    const outDir = makeTempDir("ghost-site-layout-out-");
    const profileDir = makeTempDir("ghost-site-layout-profile-");
    const materials = path.join(packageDir, "materials");
    for (const dir of ["logos", "captures/product", "examples/editorial"]) {
      fs.mkdirSync(path.join(materials, dir), { recursive: true });
    }
    fs.writeFileSync(
      path.join(packageDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: northwood\ncover: brand\n",
    );
    fs.writeFileSync(
      path.join(packageDir, "brand.md"),
      "---\nfor: brand\n---\n# Northwood\n\nWe make useful objects for everyday work.\n",
    );
    fs.writeFileSync(
      path.join(materials, "tokens.json"),
      JSON.stringify({
        directions: {
          night: {
            palette: {
              background: "#121212",
              surface: "#eeeeee",
              accent: "#6688a0",
            },
          },
          day: {
            palette: {
              background: "#888888",
              surface: "#252525",
              accent: "#3366ff",
            },
          },
        },
      }),
    );
    for (const [name, paint] of [
      ["wordmark-a", "rgb(0, 0, 0)"],
      ["wordmark-b", "white"],
    ]) {
      fs.writeFileSync(
        path.join(materials, "logos", `${name}.svg`),
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 104 25"><rect width="104" height="25" fill="${paint}"/></svg>`,
      );
    }
    const wideImage = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAKAAAAAoCAIAAAD2TmbPAAAAeklEQVR4nO3RAQkAIBDAwE9hHntZ3hQijIMLMNisfQib7wU8ZXCcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEGxxkcZ3CcwXEXFNtqLS90Y5kAAAAASUVORK5CYII=",
      "base64",
    );
    fs.writeFileSync(
      path.join(materials, "captures/product/calendar.png"),
      wideImage,
    );
    fs.writeFileSync(
      path.join(materials, "examples/editorial/workshop.png"),
      wideImage,
    );

    await runInit({ packageDir, outDir });
    const { server, port } = await startServer({ outDir, port: 0 });
    const browser = await launchBrowser(CHROME_BIN as string, profileDir);
    try {
      const { cdp } = browser;
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await cdp.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await cdp.send("Page.navigate", {
        url: `http://127.0.0.1:${port}/theme/`,
      });
      await cdp.waitFor(`document.querySelector("#overview .home-wordmark")?.complete &&
        document.querySelector(".home-photo-tile img")?.naturalWidth === 160`);
      const readAppearance = () =>
        cdp.evaluate<{
          overview: string;
          sidebar: string;
          canvas: string;
          surface: string;
          ink: string;
          muted: string;
          link: string;
          active: string;
          placeholder: string;
        }>(`(() => {
        const hex = (color) => "#" + color.match(/\\d+/g)
          .slice(0, 3).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("");
        const style = (selector, pseudo) => getComputedStyle(document.querySelector(selector), pseudo);
        return {
          overview: document.querySelector(".home-wordmark").getAttribute("src"),
          sidebar: document.querySelector(".sidebar-logo").getAttribute("src"),
          canvas: hex(getComputedStyle(document.body).backgroundColor),
          surface: hex(style(".sidebar").backgroundColor),
          ink: hex(style(".home-statement").color),
          muted: hex(style(".sidebar-meta").color),
          link: hex(style('.nav-link[href="#color"]').color),
          active: hex(style('.nav-link[href="#overview"]').color),
          placeholder: hex(style(".sidebar-search", "::placeholder").color),
        };
      })()`);
      const night = await readAppearance();
      expect(night.overview).toContain("wordmark-b.svg");
      expect(night.sidebar).toContain("wordmark-a.svg");
      await cdp.evaluate(`[...document.querySelectorAll(".sidebar .direction-btn")].find(
        (button) => button.textContent === "Day"
      ).click()`);
      await cdp.waitFor(`document.documentElement.dataset.direction === "day" &&
        document.querySelector(".home-wordmark").getAttribute("src").endsWith("wordmark-a.svg") &&
        getComputedStyle(document.body).backgroundColor === "rgb(136, 136, 136)"`);
      const day = await readAppearance();
      expect(day.sidebar).toContain("wordmark-b.svg");
      expect(
        await cdp.evaluate(`(() => {
        const canvasChip = document.querySelector('.home-color-chip[aria-label="Copy Background #888888"]');
        return canvasChip?.classList.contains("home-color-chip--outlined") &&
          getComputedStyle(canvasChip).borderTopColor !== getComputedStyle(document.body).backgroundColor;
      })()`),
      ).toBe(true);

      for (const styles of [night, day]) {
        for (const role of ["ink", "active", "placeholder"] as const) {
          expect(
            contrastRatio(styles[role], styles.canvas),
            `${role}, ${JSON.stringify(styles)}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        for (const text of [styles.muted, styles.link]) {
          expect(contrastRatio(text, styles.surface)).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
      expect(
        await cdp.evaluate(
          `document.querySelector(".home-photo-tile img").getAttribute("src")`,
        ),
      ).toContain("workshop.png");
      expect(
        await cdp.evaluate(
          `getComputedStyle(document.querySelector(".home-photo-tile img")).objectFit`,
        ),
      ).toBe("contain");
      expect(
        await cdp.evaluate(`(() => {
        const preview = document.querySelector(".home-photo-tile");
        preview.focus();
        return document.activeElement === preview;
      })()`),
      ).toBe(true);
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: " ",
        code: "Space",
        text: " ",
        windowsVirtualKeyCode: 32,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
      });
      await cdp.waitFor(`document.getElementById("media-modal").open`, 2000);
      expect(
        await cdp.evaluate(
          `document.querySelector("#media-modal img").getAttribute("src")`,
        ),
      ).toContain("workshop.png");
      await cdp.evaluate(
        `document.getElementById("media-modal").close(); window.scrollTo(0, 0)`,
      );

      for (const width of [1280, 390]) {
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 800,
          deviceScaleFactor: 1,
          mobile: width === 390,
        });
        expect(
          await cdp.evaluate(`(() => {
          const shortcut = document.querySelector(".home-chapter-pill");
          const heading = document.querySelector("#overview h1");
          const media = document.querySelector(".home-quadrants");
          return document.documentElement.scrollWidth <= innerWidth &&
            heading.getBoundingClientRect().top < innerHeight / 2 &&
            shortcut.getBoundingClientRect().bottom < innerHeight &&
            (media.getBoundingClientRect().top > shortcut.getBoundingClientRect().top) === (innerWidth < 1080) &&
            [...document.querySelectorAll(".home-chapter-pill")].every(link => document.querySelector(link.hash));
        })()`),
        ).toBe(true);
      }
      expect(cdp.pageErrors).toEqual([]);
    } finally {
      await browser.close();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 30_000);

  it("blocks HTML parser-bypass XSS, SVG asset script execution, and inline SVG style leakage on a plain static host without CSP headers", async () => {
    expect(CHROME_BIN).toBeTruthy();

    const pkgDir = makeTempDir("ghost-site-static-xss-pkg-");
    const outDir = makeTempDir("ghost-site-static-xss-out-");
    const profileDir = makeTempDir("ghost-site-static-xss-profile-");

    fs.mkdirSync(path.join(pkgDir, "materials/examples"), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, "materials/logos"), { recursive: true });
    fs.mkdirSync(path.join(pkgDir, "materials/icons"), { recursive: true });

    fs.writeFileSync(
      path.join(pkgDir, "manifest.yml"),
      "schema: ghost.package/v1\nid: static-xss-brand\ncore:\n  - brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "brand.md"),
      "---\nfor: brand\n---\n# Static XSS Brand\n",
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials/examples/bypass.html"),
      '<!doctype html><html><body><textarea><head></textarea><img title=">" onerror="window.__htmlXss=1" src=x></body></html>',
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials/logos/mark.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="window.__svgXss=1"><script>window.__svgXss=2</script><style media="screen">@media (min-width: 1px){.mark{fill:#1769aa;position:fixed}} @media (max-width: 0px){.mark{fill:red}}</style><style media="print">.mark{fill:blue}</style><path class="mark" d="M2 2h20v20H2z"/></svg>',
    );
    fs.writeFileSync(
      path.join(pkgDir, "materials/icons/star.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>body{background:rgb(255,0,0)!important}</style><path style="fill:none;stroke:currentColor;position:fixed;inset:0;z-index:9999" d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/></svg>',
    );

    await runInit({ packageDir: pkgDir, outDir });

    // Plain static HTTP server with NO Content-Security-Policy headers (simulates GitHub Pages)
    const mimeByExt: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".svg": "image/svg+xml; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
    };
    const plainServer = http.createServer((req, res) => {
      let reqPath = decodeURIComponent(
        new URL(req.url || "/", "http://127.0.0.1").pathname,
      );
      if (reqPath.endsWith("/")) reqPath += "index.html";
      const filePath = path.join(outDir, reqPath);
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": mimeByExt[ext] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(res);
    });
    await new Promise<void>((resolve) =>
      plainServer.listen(0, "127.0.0.1", () => resolve()),
    );
    const addr = plainServer.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const browser = await launchBrowser(CHROME_BIN as string, profileDir);

    try {
      const { cdp } = browser;

      // 1. Open generated HTML example directly on plain static host (no CSP header)
      await cdp.send("Page.navigate", {
        url: `http://127.0.0.1:${port}/generated/assets/examples/bypass.html`,
      });
      await cdp.waitFor(`document.readyState === "complete"`);
      await new Promise((r) => setTimeout(r, 150));

      const htmlResult = await cdp.evaluate<{
        xssRan: boolean;
        firstHeadMetaHttpEquiv: string | null;
        hasOnerrorAttr: boolean;
      }>(`({
        xssRan: Boolean(window.__htmlXss),
        firstHeadMetaHttpEquiv: document.head?.firstElementChild?.getAttribute("http-equiv") ?? null,
        hasOnerrorAttr: Boolean(document.querySelector("img")?.hasAttribute("onerror")),
      })`);
      expect(htmlResult).toEqual({
        xssRan: false,
        firstHeadMetaHttpEquiv: "Content-Security-Policy",
        hasOnerrorAttr: false,
      });

      // 2. Open generated logo SVG directly on plain static host (no CSP header)
      await cdp.send("Page.navigate", {
        url: `http://127.0.0.1:${port}/generated/assets/logos/mark.svg`,
      });
      await cdp.waitFor(
        `document.documentElement?.tagName?.toLowerCase() === "svg"`,
      );
      await new Promise((r) => setTimeout(r, 150));

      const svgResult = await cdp.evaluate<{
        xssRan: boolean;
        hasScript: boolean;
        pathFill: string;
        pathPosition: string;
      }>(`(() => {
        const style = getComputedStyle(document.querySelector("path"));
        return {
          xssRan: Boolean(window.__svgXss),
          hasScript: Boolean(document.querySelector("script")),
          pathFill: style.fill,
          pathPosition: style.position,
        };
      })()`);
      expect(svgResult).toEqual({
        xssRan: false,
        hasScript: false,
        pathFill: "rgb(23, 105, 170)",
        pathPosition: "static",
      });

      // 3. Open guideline theme and verify inline SVG <style> / unsafe style cannot restyle document
      await cdp.send("Page.navigate", {
        url: `http://127.0.0.1:${port}/theme/`,
      });
      await cdp.waitFor(
        `Boolean(document.querySelector(".icon-hero-graphic svg"))`,
      );

      const themeResult = await cdp.evaluate<{
        bodyBg: string;
        hasSvgStyleTag: boolean;
        heroPathPosition: string;
      }>(`(() => {
        const heroSvg = document.querySelector(".icon-hero-graphic svg");
        const pathEl = heroSvg?.querySelector("path");
        return {
          bodyBg: getComputedStyle(document.body).backgroundColor,
          hasSvgStyleTag: Boolean(heroSvg?.querySelector("style")),
          heroPathPosition: pathEl ? getComputedStyle(pathEl).position : "",
        };
      })()`);
      expect(themeResult.bodyBg).not.toBe("rgb(255, 0, 0)");
      expect(themeResult.hasSvgStyleTag).toBe(false);
      expect(themeResult.heroPathPosition).not.toBe("fixed");
      expect(cdp.pageErrors).toEqual([]);
    } finally {
      await browser.close();
      plainServer.closeAllConnections?.();
      await new Promise((resolve) => plainServer.close(resolve));
    }
  }, 30_000);
});
