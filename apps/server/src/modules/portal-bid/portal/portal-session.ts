/// <reference lib="dom" />
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { chromium, type Browser, type Frame, type Page } from "playwright-core";

import type { Widget } from "../portal-bid.types.js";

// The only tabs this driver will ever open. Check and Submit live in the portal's toolbar and
// nothing in this file clicks them. The one toolbar button it can press is Save, and only through
// `save()`, which a caller must ask for explicitly.
const TABS = ["Questions", "Items", "Conditions"] as const;
export type PortalTab = (typeof TABS)[number];

export interface PortalHeader {
  responseNumber: string;
  rfxNumber: string;
  deadline: string | null;
  totalValue: string | null;
}

export interface ConditionRow {
  itemCode: string;
  conditions: Record<string, string>;
}

type GridView = {
  items: ConditionItem[];
  /** Condition rows above the window's first item node: the tail of an item cut off by the window. */
  leading: Record<string, { id: string; value: string }>;
  signature: string;
  scroll: { position: number; max: number; min: number; page: number } | null;
};
type ConditionItem = { itemCode: string; itemNo: number; conditions: Record<string, { id: string; value: string }> };
const hasConditions = (item: ConditionItem | undefined) => Object.keys(item?.conditions ?? {}).length > 0;
// The grid may show a typed amount reformatted ("3" as "3.00", "1234.5" as "1,234.50").
const sameAmount = (shown: string, typed: string) => {
  const number = (text: string) => (text.trim() === "" ? NaN : Number(text.replace(/[,\s]/g, "")));
  return shown.trim() === typed.trim() || number(shown) === number(typed);
};
const escapeRegExp =(text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const collapse = (text: string) => text.replace(/[\s\u00a0]+/g, " ").trim();
const KEY_DELAY_MS = 8;
const DOM_QUIET_MS = 150;
const QUIET_CAP_MS = 3000;
const CLICK_TIMEOUT_MS = 5000;
const ATTEMPTS = 3;
const STALE_CELL_CLICK_MS = 1500;
// A grid of 100 rows per window and 12 rows per item stays well under these.
const MAX_SCROLLS = 80;
const MAX_SEEK_STEPS = 40;
// Wheel notches (or arrow clicks) per scroll step: small enough never to jump past a whole window.
const WHEEL_NOTCHES = 5;
// A "page" step aims to move this share of a window, so consecutive windows always overlap.
const PAGE_SHARE = 0.6;
const SCROLL_WAYS = ["mouse wheel", "scrollbar button", "PageDown/PageUp"] as const;
/** Where a real portal session keeps its grid log and page snapshots (`fill.log`, `*.html`). */
export const defaultFillCaptureDir = () => path.join(os.homedir(), ".bmp-portal-capture", "fill");

/**
 * Drives one SAIL ISP (SAP Web Dynpro) tab in a Chrome the user already logged in to. Control ids
 * (`WD0979`) change every session, so fields are found by label text: each label's `f` attribute
 * names its control. Values are typed with real key events because Web Dynpro only commits a
 * field on the keystroke / blur round trip, never on a scripted `.value =`.
 */
export class PortalSession {
  /**
   * `frame` is the document holding the Web Dynpro app. Under /irj/portal that is an iframe, not
   * the top document, so every lookup and locator goes through it; only keystrokes and load-state
   * waits belong to the page.
   */
  constructor(
    private readonly page: Page,
    private readonly frame: Frame = page.mainFrame(),
    /** Folder for the grid walk's log and page snapshots; none in tests. */
    private readonly captureDir: string | null = null,
  ) {
    // Count only the portal's own action POSTs: it also keeps other connections open for good,
    // which is why waiting for "network idle" always ran into its timeout.
    const isAction = (request: { method(): string; url(): string }) =>
      request.method() === "POST" && request.url().includes("/webdynpro/");
    const onRequest = (request: { method(): string; url(): string }) => {
      if (isAction(request)) this.inFlight += 1;
    };
    const onDone = (request: { method(): string; url(): string }) => {
      if (isAction(request)) this.inFlight = Math.max(0, this.inFlight - 1);
    };
    page.on("request", onRequest);
    page.on("requestfinished", onDone);
    page.on("requestfailed", onDone);
    // A long-lived browser outlives many sessions, so each one must be able to take its listeners off.
    this.detach = () => {
      page.off("request", onRequest);
      page.off("requestfinished", onDone);
      page.off("requestfailed", onDone);
    };
  }

  private readonly detach: () => void;
  private inFlight = 0;
  /** Portal item number of each item code, learned by `readConditionRows`, to know which way to scroll. */
  private itemNos = new Map<string, number>();
  /** Index into SCROLL_WAYS of the way that last moved the grid. */
  private scrollWay = 0;
  private scrollWayKnown = false;
  /** Grid rows one wheel notch (or arrow click) moved, the most seen; null until measured. */
  private rowsPerNotch: number | null = null;
  private browser: Browser | undefined;

  static async attach(cdpUrl: string): Promise<PortalSession> {
    const browser = await chromium.connectOverCDP(cdpUrl);
    const pages = browser.contexts().flatMap((context) => context.pages());
    const portalPages = pages.filter((candidate) => /sailisp\.co\.in/.test(candidate.url()));
    if (portalPages.length === 0) {
      await browser.close();
      throw new Error(`No SAIL ISP tab is open in the Chrome at ${cdpUrl}`);
    }
    const session = await PortalSession.findIn(portalPages);
    if (!session) {
      await browser.close();
      throw new Error("None of the SAIL ISP tabs is showing an RFx response; open the response first");
    }
    session.browser = browser;
    return session;
  }

  /**
   * Stops listening to the page. For a session attached over CDP it also lets go of the connection,
   * which leaves that Chrome open; a session on the bundled browser never closes the window.
   */
  async disconnect(): Promise<void> {
    this.detach();
    await this.browser?.close();
  }

  /** The first frame, in any of `pages`, that shows an RFx response header; null if none does. */
  static async findIn(pages: Page[]): Promise<PortalSession | null> {
    for (const page of pages) {
      for (const frame of page.frames()) {
        const session = new PortalSession(page, frame, defaultFillCaptureDir());
        if (await session.isResponsePage().catch(() => false)) return session;
        session.detach();
      }
    }
    return null;
  }

  async isResponsePage(): Promise<boolean> {
    return (await this.controlIds("RFx Number")).length > 0;
  }

  async readHeader(): Promise<PortalHeader> {
    const optional = (label: string) => this.readField(label).catch(() => null);
    return {
      responseNumber: await this.readField("Number"),
      rfxNumber: await this.readField("RFx Number"),
      deadline: await optional("Submission Deadline"),
      totalValue: await optional("Total Value"),
    };
  }

  async openTab(name: PortalTab): Promise<void> {
    if (!TABS.includes(name)) throw new Error(`"${name}" is not an allowed tab`);
    // A tab is a Web Dynpro HCNP item whose text includes a hidden "text helper" copy of its own
    // label ("QuestionsQuestions"), so an exact text match misses it and hits the hidden copy.
    const label = new RegExp(`^\\s*${name}\\s*(?:${name})?\\s*$`);
    await this.frame
      .locator('[ct="HCNPI_standards"], [ct="HCNPMI_standards"]')
      .filter({ hasText: label })
      .filter({ visible: true })
      .first()
      .click({ timeout: 10_000 });
    await this.settle();
  }

  async readField(label: string): Promise<string> {
    const id = await this.controlId(label);
    const value = await this.run((controlId) => {
      const el = document.getElementById(controlId);
      if (!el) return null;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
      if (el.getAttribute("ct") === "RG") {
        const checked = Array.from(el.querySelectorAll('[ct="R_standards"]')).find((radio) =>
          /lsRadioButton--checked/.test(radio.className),
        );
        return (checked?.textContent ?? "").trim();
      }
      return (el.textContent ?? "").trim();
    }, id);
    if (value === null) throw new Error(`label not found: ${label}`);
    return value;
  }

  /** The free-text Comment cell on the same row as `label` (empty string when it has none). */
  async readComment(label: string): Promise<string> {
    const id = await this.controlId(label);
    const commentId = await this.commentId(id);
    return commentId ? this.frame.locator(`#${commentId}`).inputValue() : "";
  }

  async writeField(label: string, value: string, widget: Widget, options?: { comment?: string }): Promise<void> {
    if (widget === "radio" && value !== "Yes" && value !== "No") {
      throw new Error(`radio answer must be Yes or No, got "${value}"`);
    }
    await this.withFreshControl(label, async (id) => {
      if (widget === "radio") {
        await this.frame
          .locator(`#${id} [ct="R_standards"]`)
          .filter({ hasText: new RegExp(`^\\s*${value}\\s*$`) })
          .click({ timeout: CLICK_TIMEOUT_MS });
        await this.settle();
        if ((await this.readField(label)) !== value) throw new Error(`radio did not take ${value}: ${label}`);
        return;
      }
      if (widget === "combo") {
        // A combo box is a read-only field with a list behind its arrow: pick the entry, never type.
        await this.frame.locator(`#${id}-btn`).click({ timeout: CLICK_TIMEOUT_MS });
        const entry = this.frame
          .locator('[ct="LIB_I"]')
          .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(value)}\\s*$`) })
          .filter({ visible: true })
          .first();
        const listed = await entry
          .waitFor({ state: "visible", timeout: CLICK_TIMEOUT_MS })
          .then(() => true)
          .catch(() => false);
        if (!listed) {
          await this.page.keyboard.press("Escape");
          throw new Error(`value not offered: ${value}`);
        }
        await entry.click({ timeout: CLICK_TIMEOUT_MS });
        await this.settle();
        if ((await this.readField(label)) !== value) throw new Error(`value not offered: ${value}`);
        return;
      }
      await this.typeInto(id, value);
      // The portal can lose a commit it re-renders over; reading back is how that shows.
      if ((await this.readField(label)) !== value) throw new Error(`field did not keep "${value}": ${label}`);
    });
    if (options?.comment !== undefined) {
      await this.withFreshControl(label, async (id) => {
        const commentId = await this.commentId(id);
        if (!commentId) throw new Error(`no comment cell on the row of: ${label}`);
        await this.typeInto(commentId, options.comment!);
        if ((await this.readComment(label)) !== options.comment) {
          throw new Error(`comment did not keep "${options.comment}": ${label}`);
        }
      });
    }
  }

  /** Presses the toolbar's Save button once (never Check or Submit). Throws unless exactly one exists. */
  async save(): Promise<void> {
    // The toolbar button is a Web Dynpro `ct="B"` titled "Save Document"; Check and Submit have other titles.
    const button = this.frame.locator('[ct="B"][title="Save Document"]');
    const count = await button.count();
    if (count !== 1) throw new Error(`expected one Save button, found ${count}`);
    await button.click({ timeout: CLICK_TIMEOUT_MS });
    await this.settle();
  }

  /** Presses the toolbar's Edit button once (the response opens read-only after a Save). */
  async edit(): Promise<void> {
    const button = this.frame
      .locator('[ct="B"]')
      .filter({ has: this.frame.locator(".lsButton__text", { hasText: /^Edit$/ }) })
      .filter({ visible: true });
    const count = await button.count();
    if (count !== 1) throw new Error(`expected one Edit button, found ${count}`);
    await button.click({ timeout: CLICK_TIMEOUT_MS });
    await this.settle();
  }

  /**
   * Every item on the Conditions grid with its condition amounts. The grid (an SAP SapTable) only
   * renders a window of about 100 rows (~8 expanded items) and fetches the next window from the
   * server when it is scrolled, so this expands everything, goes to the top and reads window by
   * window on the way down.
   */
  async readConditionRows(): Promise<ConditionRow[]> {
    await this.expandAll();
    await this.pollItems((items) => items.some(hasConditions));
    await this.capture("conditions-start");
    for (let step = 0; step < MAX_SCROLLS && (await this.scrollStep("up", "page")); step += 1);
    const seen = new Map<string, ConditionItem>();
    let lastCode: string | null = null;
    for (let step = 0; step < MAX_SCROLLS; step += 1) {
      const { items, leading, signature, scroll } = await this.gridView();
      this.trace(`read window at row ${scroll?.position ?? "?"}: ${signature.slice(0, 200)}`);
      // Rows above the window's first item node are the tail of the item just before it (or, in a
      // window with no node at all, of the last item seen).
      const first = items[0];
      const carried = first
        ? [...seen.values()].find((item) => item.itemNo === first.itemNo - 1)
        : lastCode
          ? seen.get(lastCode)
          : undefined;
      if (carried) carried.conditions = { ...carried.conditions, ...leading };
      for (const item of items) {
        const before = seen.get(item.itemCode);
        seen.set(item.itemCode, { ...item, conditions: { ...before?.conditions, ...item.conditions } });
      }
      lastCode = items[items.length - 1]?.itemCode ?? lastCode;
      if (!(await this.scrollStep("down", "page"))) break;
    }
    const rows = [...seen.values()].sort((a, b) => a.itemNo - b.itemNo);
    this.itemNos = new Map(rows.map((row) => [row.itemCode, row.itemNo]));
    if (rows.length > 0 && !rows.some(hasConditions)) {
      this.trace("no condition rows recognised under any item");
      await this.capture("conditions-unrecognised");
    }
    return rows.map(({ itemCode, conditions }) => ({
      itemCode,
      conditions: Object.fromEntries(Object.entries(conditions).map(([type, cell]) => [type, cell.value])),
    }));
  }

  /**
   * Types one condition amount. When the item is outside the rendered window this scrolls the grid
   * toward it (the portal commits what was typed with that scroll's round trip) and waits for the
   * new window before typing.
   */
  async writeCondition(itemCode: string, conditionType: string, amount: string): Promise<void> {
    if (!this.itemNos.has(itemCode)) await this.readConditionRows();
    const target = this.itemNos.get(itemCode);
    if (target === undefined) throw new Error(`item not found: ${itemCode}`);
    // A re-render already on its way (the grid redraws a moment after it looks quiet) can replace the
    // cell, under a new id, before the click (the click then waits for an id that never returns) or
    // between the click and the keystrokes (they land nowhere and the old amount stays). Either way:
    // find the cell again and retype, and only trust what the grid shows afterwards.
    const kept = (items: ConditionItem[]) => {
      const shown = items.find((i) => i.itemCode === itemCode)?.conditions[conditionType]?.value;
      return shown !== undefined && sameAmount(shown, amount);
    };
    for (let attempt = 1; ; attempt += 1) {
      const cellId = await this.seekCondition(itemCode, conditionType, target);
      const last = attempt >= ATTEMPTS;
      try {
        await this.typeInto(cellId, amount, last ? CLICK_TIMEOUT_MS : STALE_CELL_CLICK_MS);
      } catch (error) {
        if (last) throw error;
        this.trace(`cell for ${itemCode} ${conditionType} was replaced before the click; finding it again`);
        continue;
      }
      if (kept(await this.pollItems(kept, 1500))) return;
      if (last) throw new Error(`condition did not keep "${amount}": ${itemCode} ${conditionType}`);
      this.trace(`${itemCode} ${conditionType} did not keep "${amount}"; typing it again`);
    }
  }

  /** Scrolls (and expands) until the item's condition cell is in the rendered window; returns its id. */
  private async seekCondition(itemCode: string, conditionType: string, target: number): Promise<string> {
    const hasCell = (items: ConditionItem[]) => Boolean(items.find((i) => i.itemCode === itemCode)?.conditions[conditionType]);
    // A previous edit may still be re-rendering the grid; give it a moment before moving anything.
    let items = await this.pollItems(hasCell, 1500);
    for (let step = 0; !hasCell(items); step += 1) {
      if (step >= MAX_SEEK_STEPS) {
        await this.capture(`unreachable-${itemCode}`);
        throw new Error(`could not bring item ${itemCode} into view on the Conditions grid`);
      }
      const index = items.findIndex((i) => i.itemCode === itemCode);
      const shown = items[index];
      // Rows under an item end where the next item's row begins; the last item in view may be cut off.
      const complete = shown !== undefined && index < items.length - 1;
      if (complete && hasConditions(shown)) throw new Error(`condition not found: ${conditionType}`);
      if (complete) {
        await this.setNode(itemCode, "Expand");
      } else {
        const numbers = items.map((i) => i.itemNo);
        const direction = !shown && numbers.length > 0 && target < Math.min(...numbers) ? "up" : "down";
        // In view but cut off at the bottom: nudge one notch, or a full step would jump past it.
        if (!(await this.scrollStep(direction, shown ? 1 : WHEEL_NOTCHES))) {
          // The bottom of the grid: nothing more will come into view under the last item.
          if (shown && hasConditions(shown)) throw new Error(`condition not found: ${conditionType}`);
          if (shown) await this.setNode(itemCode, "Expand");
          else if (step > 0) {
            await this.capture(`unreachable-${itemCode}`);
            throw new Error(`could not scroll the Conditions grid to item ${itemCode}`);
          }
        }
      }
      items = await this.pollItems(hasCell, 1500);
    }
    return items.find((row) => row.itemCode === itemCode)!.conditions[conditionType]!.id;
  }

  /** Re-reads the grid until `done` holds or the timeout passes; returns the last reading. */
  private async pollItems(done: (items: ConditionItem[]) => boolean, timeoutMs = 5000): Promise<ConditionItem[]> {
    const deadline = Date.now() + timeoutMs;
    let items = (await this.gridView()).items;
    while (!done(items) && Date.now() < deadline) {
      await this.page.waitForTimeout(120);
      items = (await this.gridView()).items;
    }
    return items;
  }

  private async expandAll(): Promise<void> {
    const link = this.frame.locator('a[ct="LN"]').filter({ hasText: /^\s*Expand All\s*$/ }).filter({ visible: true });
    if ((await link.count()) === 0) {
      this.trace("no Expand All link; reading the grid as it is");
      return;
    }
    await link.first().click({ timeout: CLICK_TIMEOUT_MS });
    await this.settle();
  }

  /**
   * Moves the grid's rendered window one step and reports whether it moved. The window only changes
   * after a server round trip, so it first lets any pending edit go through, then tries the mouse
   * wheel, the scrollbar's arrow button and PageDown/PageUp in turn, starting with whichever worked
   * last time.
   */
  private async scrollStep(direction: "up" | "down", size: number | "page" = WHEEL_NOTCHES): Promise<boolean> {
    await this.quiet();
    const { signature: before, scroll } = await this.gridView();
    // The grid's own scrollbar says where the window is: at an edge there is nothing to wait for.
    if (scroll && (direction === "up" ? scroll.position <= scroll.min : scroll.position >= scroll.max)) return false;
    // How far one notch moves the grid is learned from the scrollbar after the first step.
    const notches =
      size !== "page"
        ? size
        : scroll && this.rowsPerNotch
          ? Math.max(1, Math.floor((scroll.page * PAGE_SHARE) / this.rowsPerNotch))
          : WHEEL_NOTCHES;
    const ways = [
      () => this.wheelGrid(direction, notches),
      () => this.pressScrollButton(direction, notches),
      () => this.pageKey(direction),
    ];
    // Once a way has moved the grid, a step it cannot move means the edge, not a wrong way.
    for (let n = 0; n < (this.scrollWayKnown ? 1 : ways.length); n += 1) {
      const way = (this.scrollWay + n) % ways.length;
      if (!(await ways[way]!().catch(() => false))) continue;
      if (await this.waitForChange(before)) {
        if (way !== this.scrollWay) this.trace(`scrolling ${direction} works via ${SCROLL_WAYS[way]}`);
        const after = (await this.gridView()).scroll;
        const moved = scroll && after ? Math.abs(after.position - scroll.position) : 0;
        if (way !== 2 && moved > 0) this.rowsPerNotch = Math.max(this.rowsPerNotch ?? 0, moved / notches);
        this.scrollWay = way;
        this.scrollWayKnown = true;
        return true;
      }
    }
    this.trace(`grid did not move ${direction}`);
    return false;
  }

  private async waitForChange(before: string, timeoutMs = 4000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await this.quiet();
      if ((await this.gridView()).signature !== before) return true;
      await this.page.waitForTimeout(150);
    }
    return false;
  }

  /** Marks the SapTable holding the item rows so locators can reach it; false when there is none. */
  private markGrid(): Promise<boolean> {
    return this.run(() => {
      document.querySelectorAll("[data-bmp-grid]").forEach((el) => el.removeAttribute("data-bmp-grid"));
      const node = Array.from(document.querySelectorAll('span[ct="TV"]')).find((el) =>
        /^\s*Item\s+\d+\s*-/.test(el.textContent ?? ""),
      );
      const grid = node?.closest('[ct="ST"]') ?? node?.closest("table");
      grid?.setAttribute("data-bmp-grid", "1");
      return Boolean(grid);
    });
  }

  private async wheelGrid(direction: "up" | "down", notches: number): Promise<boolean> {
    if (!(await this.markGrid())) return false;
    const grid = this.frame.locator('[data-bmp-grid="1"]');
    await grid.scrollIntoViewIfNeeded({ timeout: CLICK_TIMEOUT_MS }).catch(() => undefined);
    const box = await grid.boundingBox();
    if (!box) return false;
    // The page around the grid scrolls too (the outer scrollbar), so the grid can sit partly above
    // or below the window: aim at the middle of the part that is on screen, or the wheel misses it.
    const height = await this.page.evaluate(() => window.innerHeight);
    const top = Math.max(box.y, 0);
    const bottom = Math.min(box.y + box.height, height);
    if (bottom <= top) return false;
    await this.page.mouse.move(box.x + box.width * 0.4, (top + bottom) / 2);
    for (let notch = 0; notch < notches; notch += 1) {
      await this.page.mouse.wheel(0, direction === "down" ? 120 : -120);
    }
    return true;
  }

  private async pressScrollButton(direction: "up" | "down", clicks: number): Promise<boolean> {
    if (!(await this.markGrid())) return false;
    const suffix = direction === "down" ? "Nxt" : "Prev";
    const button = this.frame
      .locator(`[id$="-scrollV-${suffix}"], [data-bmp-grid="1"] [id*="vscroll"][id$="${suffix}"]`)
      .filter({ visible: true });
    if ((await button.count()) === 0) return false;
    for (let click = 0; click < clicks; click += 1) await button.first().click({ timeout: CLICK_TIMEOUT_MS });
    return true;
  }

  /** Focuses the last (or first) amount cell in view and presses PageDown (PageUp); types nothing. */
  private async pageKey(direction: "up" | "down"): Promise<boolean> {
    const cells = (await this.gridView()).items.flatMap((item) => Object.values(item.conditions));
    const cell = direction === "down" ? cells[cells.length - 1] : cells[0];
    if (!cell) return false;
    await this.frame.locator(`#${cell.id}`).focus({ timeout: CLICK_TIMEOUT_MS });
    await this.page.keyboard.press(direction === "down" ? "PageDown" : "PageUp");
    return true;
  }

  /** Opens or closes an item's node; a no-op when the node is already in that state or absent. */
  private async setNode(itemCode: string, state: "Expand" | "Collapse"): Promise<void> {
    const toggle = this.frame
      .locator('td[cc="1"]')
      .filter({
        has: this.frame.locator('[ct="TV"]', {
          hasText: new RegExp(`^\\s*Item\\s+\\d+\\s*-\\s*${escapeRegExp(itemCode)}\\b`),
        }),
      })
      .locator(`[title="${state} Node"]`);
    if ((await toggle.count()) === 0) return;
    await toggle.first().click({ timeout: CLICK_TIMEOUT_MS });
    await this.settle();
  }

  /** One line of what the grid walk did, appended to the capture folder's fill.log. */
  private trace(line: string): void {
    if (!this.captureDir) return;
    try {
      mkdirSync(this.captureDir, { recursive: true });
      appendFileSync(path.join(this.captureDir, "fill.log"), `${new Date().toISOString()} ${line}\n`);
    } catch {
      // Diagnostics only; the fill does not depend on them.
    }
  }

  /** Saves the page as the portal drew it, for studying a grid the walk could not handle. */
  private async capture(name: string): Promise<void> {
    if (!this.captureDir) return;
    const html = await this.frame.content().catch(() => null);
    if (!html) return;
    try {
      mkdirSync(this.captureDir, { recursive: true });
      writeFileSync(path.join(this.captureDir, `${name}.html`), html);
      this.trace(`saved ${name}.html`);
    } catch {
      // Diagnostics only.
    }
  }

  /** Read-only: which of `labels` are absent from the page, and which match more than one control. */
  async checkLabels(labels: string[]): Promise<{ missing: string[]; ambiguous: string[] }> {
    const missing: string[] = [];
    const ambiguous: string[] = [];
    for (const label of labels) {
      const ids = await this.controlIds(label);
      if (ids.length === 0) missing.push(label);
      else if (ids.length > 1) ambiguous.push(label);
    }
    return { missing, ambiguous };
  }

  private controlIds(label: string): Promise<string[]> {
    return this.run((wanted) => {
      const normalise = (text: string) => text.replace(/[\s\u00a0]+/g, " ").trim();
      return Array.from(document.querySelectorAll('label[ct="L"]'))
        .filter((el) => normalise(el.textContent ?? "") === wanted)
        .map((el) => el.getAttribute("f"))
        .filter((id): id is string => Boolean(id));
    }, collapse(label));
  }

  // A generic label ("Address", "Email") can occur twice on a page; typing into the first match
  // would leave the real question empty while the read-back (same lookup) still agrees.
  private async controlId(label: string): Promise<string> {
    const ids = await this.controlIds(label);
    if (ids.length === 0) throw new Error(`label not found: ${label}`);
    if (ids.length > 1) throw new Error(`label ambiguous: ${label}`);
    return ids[0]!;
  }

  private commentId(controlId: string): Promise<string | null> {
    return this.run((id) => {
      const row = document.getElementById(id)?.closest("tr");
      // Comment cells are plain (ct="I") or suggest (ct="CBS") inputs; any text input but the reply.
      const inputs = Array.from(row?.querySelectorAll("input, textarea") ?? []).filter((input) => input.id !== id);
      return inputs.length > 0 ? inputs[inputs.length - 1]!.id : null;
    }, controlId);
  }

  /**
   * The items in the grid's rendered window with their condition cells, plus a signature of what
   * is in view (it changes when the window moves). Cells are grouped by the row's `rr` index rather
   * than by `<tr>`: a SapTable can draw one row as several `<tr>`s (fixed and scrolling columns).
   */
  private gridView(): Promise<GridView> {
    return this.run(() => {
      const rows = new Map<string, Element[]>();
      // Only real grid rows: the tree's hierarchy cells hold nested tables with their own <tr>s.
      const trs = Array.from(document.querySelectorAll("tr")).filter((tr) => tr.querySelector(":scope > td[cc]"));
      trs.forEach((tr, index) => {
        const rr = tr.getAttribute("rr");
        const key = rr === null ? `#${index}` : `${tr.closest('[ct="ST"]')?.id ?? ""}:${rr}`;
        const cells = Array.from(tr.children).filter((cell) => cell.hasAttribute("cc"));
        rows.set(key, [...(rows.get(key) ?? []), ...cells]);
      });
      // A cell names its column in lsdata (`8:'Condition\x20Type'`); column order differs per tender.
      const column = (cell: Element) =>
        (/8:'([^']*)'/.exec(cell.getAttribute("lsdata") ?? "")?.[1] ?? "").replace(/\\x20/g, " ");
      type Cells = Record<string, { id: string; value: string }>;
      type Item = { itemCode: string; itemNo: number; conditions: Cells };
      const items: Item[] = [];
      const leading: Cells = {};
      const seen: string[] = [];
      let current: Item | null = null;
      for (const cells of rows.values()) {
        const at = (cc: string) => cells.find((cell) => cell.getAttribute("cc") === cc);
        const node = (at("1")?.querySelector('span[ct="TV"]')?.textContent ?? "").trim();
        if (node) {
          seen.push(node);
          const match = /^Item\s+(\d+)\s*-\s*(\S+)/.exec(node);
          current = match ? { itemNo: Number(match[1]), itemCode: match[2]!, conditions: {} } : null;
          if (current) items.push(current);
          continue;
        }
        const last = cells.reduce<Element | undefined>(
          (best, cell) => (!best || Number(cell.getAttribute("cc")) > Number(best.getAttribute("cc")) ? cell : best),
          undefined,
        );
        const amountCell = cells.find((cell) => column(cell) === "Amount") ?? at("3");
        const typeCell = cells.find((cell) => column(cell) === "Condition Type") ?? last;
        const amount = amountCell?.querySelector("input") as HTMLInputElement | null;
        const type = (typeCell?.querySelector("input") as HTMLInputElement | null)?.value;
        if (type) seen.push(type);
        if (!amount || !type) continue;
        // Header conditions sit under the Header node (current is null there); only rows above
        // every node are a previous window's item carried over.
        if (current) current.conditions[type] = { id: amount.id, value: amount.value };
        else if (items.length === 0 && !seen.some((text) => /^Header$/.test(text))) leading[type] = { id: amount.id, value: amount.value };
      }
      // The SapTable's vertical scrollbar: {0: first row in view, 1: last possible first row, 2: first, 3: rows per window}.
      const gridId = document
        .evaluate('//span[@ct="TV"][starts-with(normalize-space(.), "Item ")]', document, null, 9, null)
        .singleNodeValue?.parentElement?.closest('[ct="ST"]')?.id;
      const bar = gridId ? document.getElementById(`${gridId}-scrollV`) : null;
      const data = bar?.getAttribute("lsdata") ?? "";
      const num = (key: number) => Number(new RegExp(`[{,]${key}:(\\d+)`).exec(data)?.[1] ?? NaN);
      const scroll = bar && !Number.isNaN(num(0))
        ? { position: num(0), max: num(1), min: num(2) || 1, page: num(3) }
        : null;
      return { items, leading, signature: `${scroll?.position ?? ""}|${seen.join("|")}`, scroll };
    });
  }

  private async typeInto(id: string, value: string, clickTimeoutMs = CLICK_TIMEOUT_MS): Promise<void> {
    await this.frame.locator(`#${id}`).click({ timeout: clickTimeoutMs });
    await this.page.keyboard.press("ControlOrMeta+A");
    await this.page.keyboard.type(value, { delay: KEY_DELAY_MS });
    await this.page.keyboard.press("Tab");
    await this.settle();
  }

  // Each keystroke and each commit is a server round trip; wait for the page to go quiet. A
  // portal that never idles must not hang the run, so a timeout is not an error here.
  // The portal re-renders after each round trip and hands out new control ids, so an id resolved
  // a moment ago can be gone by the time it is used. Resolve fresh, act, and retry on failure.
  private async withFreshControl<T>(label: string, action: (id: string) => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      try {
        await this.quiet();
        return await action(await this.controlId(label));
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : "";
        if (message.startsWith("label not found") || message.startsWith("label ambiguous")) throw error;
      }
    }
    throw lastError;
  }

  /** Resolves once no portal action is in flight and the DOM has been still for a moment (3 s cap). */
  private async quiet(): Promise<void> {
    const deadline = Date.now() + QUIET_CAP_MS;
    while (Date.now() < deadline) {
      if (this.inFlight > 0) {
        await this.page.waitForTimeout(40);
        continue;
      }
      await this.frame.evaluate(`new Promise((resolve) => {
        let timer;
        const done = () => { observer.disconnect(); resolve(true); };
        const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, ${DOM_QUIET_MS}); });
        observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
        timer = setTimeout(done, ${DOM_QUIET_MS});
        setTimeout(done, 1000);
      })`);
      // A request can start while the DOM settles; only a calm moment on both counts is done.
      if (this.inFlight === 0) return;
    }
  }

  // In-page code is compiled by tsx/esbuild, which wraps named functions in a `__name()` helper
  // that does not exist inside the portal's page; without this shim every lookup throws there.
  private async run<R, A = undefined>(fn: (arg: A) => R, arg?: A): Promise<Awaited<R>> {
    await this.frame.evaluate("globalThis.__name = globalThis.__name || ((target) => target)");
    return this.frame.evaluate(fn as never, arg as never) as Promise<Awaited<R>>;
  }

  private async settle(): Promise<void> {
    await this.quiet();
  }
}
