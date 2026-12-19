import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";
import { readFile } from "node:fs/promises";

const collections = [
  { _id: "system", name: "System Design" },
  { _id: "backend", name: "Backend" },
  { _id: "frontend", name: "Frontend" },
  { _id: "devops", name: "DevOps" },
  { _id: "personal", name: "Personal" },
];
const source = [
  "A practical guide to system design, covering core principles, a step-by-step process, and patterns for building reliable, maintainable systems.",
  "## 1. Core Principles",
  "Before diving into specific design choices, it’s important to keep a few core principles in mind:",
  "- **Scalability** — Handle growth in users, data, and traffic.\n- **Reliability** — Keep the system available and fault-tolerant.\n- **Maintainability** — Make it easy to evolve and operate over time.\n- **Cost efficiency** — Meet requirements within the budget.",
  "## 2. A Step-by-Step Process",
  "1. **Clarify requirements**\n2. **Estimate scale**\n3. **Design the high-level architecture**\n4. **Dive into key components**\n5. **Review trade-offs and risks**",
  "> Ưu tiên độ tin cậy và khả năng vận hành.",
  "| Distributed architecture component | Operational reliability and throughput guidance |\n| --- | --- |\n| Redis | Use a bounded cache with an explicit expiry policy and instrumentation. |",
  "- [x] Estimate traffic\n- [ ] Verify failover",
  '```js\nconst cacheKey = "' + "very-long-key-".repeat(16) + '";\n```',
].join("\n\n");
const seed = [
  {
    _id: "main",
    title: "System Design: A Practical Guide",
    content: source,
    collections: [collections[0]],
    tags: [
      { _id: "scaling", name: "scalability" },
      { _id: "architecture", name: "architecture" },
    ],
  },
  {
    _id: "api",
    title: "Building a RESTful API with Node.js",
    content:
      "A clean, production-ready setup with Express, validation, and error handling.",
    collections: [collections[1]],
    tags: [],
  },
  {
    _id: "index",
    title: "Database Indexing Best Practices",
    content:
      "How indexes work, when to use them, and common performance pitfalls.",
    collections: [collections[1]],
    tags: [],
  },
  {
    _id: "ci",
    title: "CI/CD for Modern Web Apps",
    content:
      "A practical workflow with GitHub Actions for reliable deployments.",
    collections: [collections[3]],
    tags: [],
  },
  {
    _id: "react",
    title: "React Performance Optimization",
    content: "Techniques to reduce re-renders and improve performance.",
    collections: [collections[2]],
    tags: [],
  },
].map((note) => ({
  ...note,
  createdAt: "2026-01-10T09:00:00Z",
  updatedAt: "2026-01-20T10:24:00Z",
  embeddingStatus: "success",
  favoritedAt: null as string | null,
}));

async function mockWorkspace(
  page: Page,
  plan: "free" | "pro" = "free",
  pageSize = 50,
) {
  let notes = structuredClone(seed);
  let favoriteSequence = 0;
  const requests: string[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    requests.push(method + " " + path);
    const reply = (json: unknown, status = 200) =>
      route.fulfill({ json, status });
    if (path === "/api/auth/session")
      return reply({
        sessionId: "workspace",
        user: {
          id: "workspace-user",
          name: "Lưu Quang Dũng",
          email: "workspace@example.test",
        },
      });
    if (path === "/api/auth/csrf")
      return reply({ csrfToken: "workspace.9999999999.proof" });
    if (path === "/api/subscription")
      return reply({
        plan,
        entitlements: { bulkMarkdownImport: plan === "pro" },
        usage: {
          semanticSearchRequests: 0,
          noteEmbeddingRequests: 0,
          resetAt: "2026-12-01T00:00:00Z",
        },
      });
    if (path === "/api/collections") return reply(collections);
    if (path === "/api/notes/search") return reply({ results: [notes[0]] });
    if (path === "/api/notes/import")
      return reply({
        results: route
          .request()
          .postDataJSON()
          .notes.map(({ key }: { key: string }, index: number) => ({
            index,
            key,
            status: "saved",
            embeddingStatus: "success",
            noteId: "imported",
          })),
      });
    if (path === "/api/notes") {
      if (method === "POST") {
        const note = {
          ...seed[0],
          ...route.request().postDataJSON(),
          _id: "created",
          tags: [],
          collections: [],
        };
        notes = [...notes, note];
        return reply(note, 201);
      }
      if (url.searchParams.get("favorite") === "true")
        return reply(notes.filter((note) => note.favoritedAt));
      const collectionId = url.searchParams.get("collectionId");
      const matching = collectionId
        ? notes.filter((note) =>
            note.collections.some(({ _id }) => _id === collectionId),
          )
        : notes;
      if (url.searchParams.get("page") !== "true") return reply(matching);
      const offset = Number(url.searchParams.get("cursor") ?? 0);
      const next = offset + pageSize;
      return reply({
        notes: matching.slice(offset, next),
        nextCursor: next < matching.length ? String(next) : null,
      });
    }
    if (path.startsWith("/api/notes/")) {
      if (path.endsWith("/favorite") && method === "PUT") {
        const note = notes.find((item) => item._id === path.split("/").at(-2));
        if (!note) return reply({}, 404);
        const { favorite } = route.request().postDataJSON();
        note.favoritedAt = favorite
          ? (note.favoritedAt ??
            new Date(1769000000000 + ++favoriteSequence).toISOString())
          : null;
        return reply({ favoritedAt: note.favoritedAt });
      }
      const id = path.split("/").at(-1);
      const note = notes.find(({ _id }) => _id === id);
      if (method === "PUT" && note) {
        const {
          collections: ids,
          title,
          content,
        } = route.request().postDataJSON();
        Object.assign(note, {
          title,
          content,
          collections: collections.filter(({ _id }) => ids?.includes(_id)),
        });
        return reply(note);
      }
      if (method === "DELETE") {
        notes = notes.filter(({ _id }) => _id !== id);
        return reply({});
      }
      return note
        ? reply({ ...note, relatedNotes: notes.slice(1, 4) })
        : reply({}, 404);
    }
    return route.abort();
  });
  await page.goto("/");
  return requests;
}

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const openNote = (page: Page) => button(page, seed[0].title).click();
const captureDir = process.env.DEVMIND_WORKSPACE_SCREENSHOTS;

test("resizes panels with pointer and keyboard, persists preferences and clamps narrow layouts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  const requests = await mockWorkspace(page);
  await openNote(page);
  const sidebar = page.getByRole("separator", { name: "Resize sidebar" });
  const list = page.getByRole("separator", { name: "Resize note list" });
  const drag = async (handle: typeof sidebar, delta: number) => {
    const box = await handle.boundingBox();
    if (!box) throw new Error("Resize handle must be visible");
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + delta, box.y + 200, {
      steps: 5,
    });
    await page.mouse.up();
  };
  const fetched = requests.length;
  await drag(sidebar, 40);
  await expect(sidebar).toHaveAttribute("aria-valuenow", "264");
  await drag(list, 64);
  await expect(list).toHaveAttribute("aria-valuenow", "352");
  await list.press("End");
  await expect(list).toHaveAttribute("aria-valuenow", "480");
  await list.press("Home");
  await expect(list).toHaveAttribute("aria-valuenow", "240");
  await list.press("Shift+ArrowRight");
  await expect(list).toHaveAttribute("aria-valuenow", "272");
  expect(requests.length).toBe(fetched);
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("devmind-workspace-widths") ?? "null"),
      ),
    )
    .toEqual({ navigation: 264, browse: 272 });
  await button(page, "Collapse navigation").click();
  await page.reload();
  await expect(button(page, "Show navigation")).toBeVisible();
  await button(page, "Show navigation").click();
  await expect(sidebar).toHaveAttribute("aria-valuenow", "264");
  await expect(list).toHaveAttribute("aria-valuenow", "272");
  await button(page, "Focus mode").click();
  await expect(sidebar).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveAttribute("aria-valuenow", "264");
  for (const width of [1024, 801, 768, 390, 320, 1440]) {
    await page.setViewportSize({ width, height: 940 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (width <= 800) await expect(sidebar).toBeHidden();
  }
});

test("navigates note rows without fetching until activation and reopens global search with a shortcut", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  const requests = await mockWorkspace(page);
  const list = page.getByRole("region", { name: "Note list", exact: true });
  await list.focus();
  await list.press("ArrowDown");
  await expect(button(page, seed[0].title)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(button(page, seed[1].title)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(button(page, seed[0].title)).toBeFocused();
  expect(
    requests.filter((request) => request === "GET /api/notes/main"),
  ).toHaveLength(0);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: seed[0].title }),
  ).toBeVisible();
  await expect(button(page, seed[0].title)).toHaveAttribute(
    "aria-current",
    "true",
  );
  await button(page, "Collapse note list").click();
  await button(page, "Focus mode").click();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("textbox", { name: "Search notes" });
  await expect(search).toBeFocused();
  await search.fill("distributed cache");
  expect(
    requests.filter((request) => request === "POST /api/notes/search"),
  ).toHaveLength(0);
  await search.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Search results", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("All notes · “distributed cache”")).toBeVisible();
  expect(
    requests.filter((request) => request === "POST /api/notes/search"),
  ).toHaveLength(1);
  await button(page, "Back to Notes").click();
  await page.getByRole("region", { name: "Note list", exact: true }).focus();
  await page.keyboard.press("Alt+Shift+n");
  await expect(page.locator("#note-title")).toBeFocused();
  await page.locator("#note-content").fill("Keep this unsaved draft");
  await page.locator("#note-content").press("Alt+Shift+n");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#note-content")).toHaveValue(
    "Keep this unsaved draft",
  );
  await page.keyboard.press("Meta+k");
  await expect(search).toBeFocused();
  await expect(page.locator("#note-content")).toHaveValue(
    "Keep this unsaved draft",
  );
});

test("keeps explicit search loading, error and empty states without searching on input", async ({
  page,
}) => {
  const requests = await mockWorkspace(page);
  const release = Promise.withResolvers<void>();
  let fail = true;
  await page.route("**/api/notes/search", async (route) => {
    await release.promise;
    return fail
      ? route.fulfill({
          status: 503,
          json: { message: "Semantic search unavailable" },
        })
      : route.fulfill({ json: { results: [] } });
  });
  const search = page.getByRole("textbox", { name: "Search notes" });
  await search.fill("missing note");
  expect(
    requests.filter((request) => request === "POST /api/notes/search"),
  ).toHaveLength(0);
  await search.press("Enter");
  await expect(button(page, "Searching…")).toBeDisabled();
  release.resolve();
  await expect(
    page.getByText("Semantic search temporarily unavailable."),
  ).toBeVisible();
  await expect(button(page, seed[0].title)).toBeVisible();
  fail = false;
  await search.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Search results", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("No notes matched your search.")).toBeVisible();
  await expect(button(page, "Back to Notes")).toBeVisible();
});

test("ignores other accounts' reading preferences and forgets a deleted last note", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.addInitScript(() => {
    localStorage.setItem("devmind-last-note:another-account", "api");
    localStorage.setItem(
      "devmind-workspace-widths",
      JSON.stringify({ navigation: 99999, browse: -20 }),
    );
  });
  const requests = await mockWorkspace(page);
  await expect(
    page.getByRole("heading", { name: "Choose a note" }),
  ).toBeVisible();
  expect(requests.includes("GET /api/notes/api")).toBe(false);
  await expect(
    page.getByRole("separator", { name: "Resize sidebar" }),
  ).toHaveAttribute("aria-valuenow", "320");
  await expect(
    page.getByRole("separator", { name: "Resize note list" }),
  ).toHaveAttribute("aria-valuenow", "240");
  await openNote(page);
  await button(page, "More note actions").click();
  await button(page, "Delete note").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete note" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("devmind-last-note:workspace-user"),
      ),
    )
    .toBeNull();
});

test("restores the account's last note, respects an explicit URL, and keeps mobile browsing first", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 940 });
  await mockWorkspace(page);
  await openNote(page);
  await expect(
    page.getByRole("heading", { name: seed[0].title }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: seed[0].title }),
  ).toBeVisible();
  await page.goto("/?note=api");
  await expect(
    page.getByRole("heading", { name: seed[1].title }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(button(page, seed[0].title)).toBeVisible();
  await expect(page.getByRole("heading", { name: seed[1].title })).toHaveCount(
    0,
  );
  await page.goto("/?note=main");
  await expect(
    page.getByRole("heading", { name: seed[0].title }),
  ).toBeVisible();
});

test("global results stay distinct from Favorites and collections without changing request scope", async ({
  page,
}) => {
  await mockWorkspace(page);
  await button(page, "Favorites").click();
  const search = page.getByRole("textbox", { name: "Search notes" });
  await expect(search).toHaveAttribute("placeholder", "Search all notes…");
  const bodies: unknown[] = [];
  await page.route("**/api/notes/search", (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { results: [seed[1]] } });
  });
  await search.fill("REST API");
  await search.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Search results", exact: true }),
  ).toBeVisible();
  await button(page, "Back to Favorites").click();
  await expect(page.getByText("No favorites yet.")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Notes and collections" })
    .getByRole("button", { name: /^Backend/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Backend", exact: true }),
  ).toBeVisible();
  await search.fill("global API");
  await search.press("Enter");
  await expect(button(page, "Back to Backend")).toBeVisible();
  expect(bodies).toEqual([
    { query: "REST API", mode: "semantic" },
    { query: "global API", mode: "semantic" },
  ]);
});

for (const theme of ["light", "dark"]) {
  test(`reading typography, metadata and indexing states stay usable in ${theme} mode`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.addInitScript(
      (value) => localStorage.setItem("devmind-theme", value),
      theme,
    );
    await mockWorkspace(page);
    const title = "Long developer note title ".repeat(8);
    const markdown = `${source}\n\n${"https://example.com/" + "long-path/".repeat(50)}`;
    for (const state of ["pending", "success", "failed"] as const) {
      await page.route("**/api/notes/main", (route) =>
        route.fulfill({
          json: {
            ...seed[0],
            title,
            content: markdown,
            embeddingStatus: state,
          },
        }),
      );
      await openNote(page);
      const indicator = page.locator(".indexing-indicator");
      await expect(indicator).toHaveText(
        state === "pending"
          ? "Indexing pending"
          : state === "failed"
            ? "Indexing failed"
            : "Indexed",
      );
      await expect(indicator).toBeVisible();
      expect(
        await indicator.evaluate((node) =>
          Boolean(node.closest(".note-meta-line")),
        ),
      ).toBe(true);
    }
    await expect(page.locator(".note-title")).toHaveCSS("font-size", "31.68px");
    const readerFont = await page
      .locator(".markdown-body")
      .evaluate((node) => getComputedStyle(node).fontFamily);
    expect(readerFont).not.toMatch(/Georgia|Times/);
    await expect(page.locator(".markdown-body")).toHaveCSS("font-size", "16px");
    const noteRow = page
      .locator(".notes-list .note-item")
      .filter({ has: button(page, seed[0].title) });
    await expect(noteRow.locator(".note-row-title")).toHaveCSS(
      "-webkit-line-clamp",
      "2",
    );
    await expect(noteRow.locator(".note-row-excerpt")).toHaveCSS(
      "-webkit-line-clamp",
      "1",
    );
    await expect(noteRow.locator(".note-row-collection")).toHaveText(
      "System Design",
    );
    for (const width of [1440, 1024, 801, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 940 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await expect(button(page, "Edit")).toBeInViewport();
      await expect(button(page, "Focus mode")).toBeInViewport();
    }
    await button(page, "Edit").click();
    await button(page, "Preview").click();
    await expect(
      page.locator(".markdown-editor-preview .markdown-body"),
    ).toHaveCSS("font-family", readerFont);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  });
}

test("switches collections from memory during refresh and updates membership after a move", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-26T12:00:00Z"));
  const requests = await mockWorkspace(page);
  await expect(button(page, seed[0].title)).toBeVisible();
  const navigation = page.getByRole("navigation", {
    name: "Notes and collections",
  });
  const backend = navigation.getByRole("button", { name: /Backend/ });
  const frontend = navigation.getByRole("button", { name: /Frontend/ });
  const system = navigation.getByRole("button", { name: /System Design/ });
  let refreshes = 0;
  const release = Promise.withResolvers<void>();
  await page.route(
    (url) =>
      url.pathname === "/api/notes" && url.searchParams.get("page") === "true",
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      refreshes++;
      await release.promise;
      await route.fallback();
    },
  );

  try {
    await page.clock.setFixedTime(new Date("2026-11-26T12:01:00Z"));
    await backend.click();
    await expect(button(page, seed[1].title)).toBeVisible();
    await expect.poll(() => refreshes).toBe(1);
    await frontend.click();
    await expect(button(page, seed[4].title)).toBeVisible();
    await expect(button(page, seed[1].title)).toHaveCount(0);
    await system.click();
    await expect(button(page, seed[0].title)).toBeVisible();
    expect(refreshes).toBe(1);
    expect(
      requests.filter((request) => request === "GET /api/collections"),
    ).toHaveLength(1);
  } finally {
    release.resolve();
  }

  await openNote(page);
  await button(page, "Edit").click();
  await page.getByLabel("Collection", { exact: true }).selectOption("backend");
  await button(page, "Save changes").click();
  const browse = page.getByRole("complementary", { name: "Browse notes" });
  const movedNote = browse.getByRole("button", {
    name: seed[0].title,
    exact: true,
  });
  await expect(movedNote).toHaveCount(0);
  await backend.click();
  await expect(movedNote).toBeVisible();
});

test("loads more notes within a collection and exports all browse pages", async ({
  page,
}) => {
  await mockWorkspace(page, "free", 1);
  const more = button(page, "Load more notes");
  await expect(button(page, seed[0].title)).toBeVisible();
  await expect(button(page, seed[1].title)).toHaveCount(0);
  await more.click();
  await expect(button(page, seed[1].title)).toBeVisible();

  await page
    .getByRole("navigation", { name: "Notes and collections" })
    .getByRole("button", { name: /Backend/ })
    .click();
  await expect(button(page, seed[0].title)).toHaveCount(0);
  await expect(button(page, seed[1].title)).toBeVisible();
  await expect(button(page, seed[2].title)).toHaveCount(0);
  await more.click();
  await expect(button(page, seed[2].title)).toBeVisible();
  await expect(more).toHaveCount(0);

  await button(page, "Account menu").click();
  const downloaded = page.waitForEvent("download");
  await button(page, "Export all notes").click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("devmind-notes.md");
  const markdown = await readFile(await download.path(), "utf8");
  expect(markdown).toBe(
    seed
      .map(({ title, content }) => `# ${title}\n\n${content}`)
      .join("\n\n---\n\n") + "\n",
  );
});

test("continues exact search with the submitted query and opens full Markdown", async ({
  page,
}) => {
  await mockWorkspace(page);
  const search = page.getByRole("textbox", { name: "Search notes" });
  const phrase = "cache[0]";
  const submitted: unknown[] = [];
  await page.route("**/api/notes/search", (route) => {
    const body = route.request().postDataJSON();
    submitted.push(body);
    const result = body.cursor ? seed[1] : seed[0];
    return route.fulfill({
      json: {
        results: [{ ...result, content: `…before ${phrase} after…` }],
        nextCursor: body.cursor ? null : "next-page",
      },
    });
  });
  await page.route("**/api/notes/api", (route) =>
    route.fulfill({
      json: { ...seed[1], content: "Full Markdown from note detail" },
    }),
  );
  await page.getByRole("radio", { name: "Exact" }).check();
  await search.fill(phrase);
  await button(page, "Search").click();
  await expect(page.locator("mark")).toHaveText(phrase);
  await search.fill("not submitted");
  await button(page, "Load more notes").click();
  await expect(page.locator("mark")).toHaveCount(2);
  await expect(button(page, "Load more notes")).toHaveCount(0);
  expect(submitted).toEqual([
    { query: phrase, mode: "exact", page: true },
    { query: phrase, mode: "exact", page: true, cursor: "next-page" },
  ]);
  await button(page, seed[1].title).click();
  await expect(page.getByText("Full Markdown from note detail")).toBeVisible();
});

test("collapses panels independently and restores the exact layout and draft after focus mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 950 });
  await mockWorkspace(page);
  await openNote(page);
  await expect(
    page.getByRole("complementary", { name: "Note details" }),
  ).toBeVisible();
  await button(page, "Collapse navigation").click();
  await expect(button(page, "Account menu")).toBeVisible();
  await button(page, "Collapse note list").click();
  await expect(
    page.getByRole("complementary", { name: "Browse notes" }),
  ).toBeHidden();
  await button(page, "Collapse note details").click();
  await button(page, "Focus mode").click();
  await button(page, "More note actions").click();
  await page.keyboard.press("Escape");
  await expect(button(page, "Exit focus mode")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "Focus mode")).toBeFocused();
  await expect(button(page, "Show navigation")).toBeVisible();
  await expect(button(page, "Show note list")).toBeVisible();
  await expect(button(page, "Show note details")).toBeVisible();
  await button(page, "Show navigation").click();
  await button(page, "Show note list").click();
  await button(page, "Show note details").click();
  await expect(
    page.getByRole("complementary", { name: "Note details" }),
  ).toBeVisible();
  await button(page, "Edit").click();
  await page.locator("#note-content").fill("Unsaved draft remains.");
  const original = await page.locator("#note-content").elementHandle();
  await button(page, "Focus mode").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#note-content")).toHaveValue(
    "Unsaved draft remains.",
  );
  expect(await original?.evaluate((element) => element.isConnected)).toBe(true);
  await button(page, "Collapse note list").click();
  await page.reload();
  await expect(button(page, "Collapse navigation")).toBeVisible();
  await expect(button(page, "Show note list")).toBeVisible();
});

test("handles account keyboard navigation, placeholders, search, collection filtering and note deletion", async ({
  page,
}) => {
  const requests = await mockWorkspace(page);
  await openNote(page);
  await expect(button(page, "Share, coming soon")).toBeDisabled();
  await expect(button(page, "Favorites")).toBeEnabled();
  await expect(
    page.getByRole("button", { name: `Add to favorites: ${seed[0].title}` }),
  ).toHaveCount(2);
  const trigger = button(page, "Account menu");
  await trigger.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: /Appearance/ })).toBeFocused();
  await expect(button(page, "Language")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await button(page, "Appearance").click();
  await expect(button(page, "Light")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Dark").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(button(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await trigger.click();
  await button(page, "Appearance").click();
  await expect(button(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Light").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Escape");
  await expect(button(page, "Appearance")).toBeFocused();
  await openNote(page);
  await trigger.click();
  await page.getByRole("heading", { name: seed[0].title }).click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await page
    .getByRole("navigation", { name: "Notes and collections" })
    .getByRole("button", { name: /Backend/ })
    .click();
  await expect(button(page, seed[1].title)).toBeVisible();
  await expect(button(page, seed[0].title)).toBeHidden();
  await page.getByRole("radio", { name: "Exact" }).check();
  const searchField = page.getByRole("textbox", { name: "Search notes" });
  const searchCount = requests.filter(
    (entry) => entry === "POST /api/notes/search",
  ).length;
  await searchField.fill("Practical");
  expect(
    requests.filter((entry) => entry === "POST /api/notes/search"),
  ).toHaveLength(searchCount);
  await searchField.press("Enter");
  await expect(page.locator(".note-open mark")).toHaveText([
    "Practical",
    "practical",
  ]);
  await openNote(page);
  await button(page, "More note actions").click();
  await button(page, "Delete note").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete note" })
    .click();
  await expect
    .poll(() => requests.includes("DELETE /api/notes/main"))
    .toBe(true);
  expect(requests.filter((entry) => /favorite|share/.test(entry))).toEqual([]);
});

for (const theme of ["light", "dark"]) {
  test(`import dropdown supports keyboard navigation in ${theme} mode`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(
      (value) => localStorage.setItem("devmind-theme", value),
      theme,
    );
    await mockWorkspace(page, "pro");
    const trigger = button(page, "Import");
    const markdown = button(page, "Import Markdown");
    const bulk = button(page, "Bulk import");
    const collection = page
      .getByRole("navigation", { name: "Notes and collections" })
      .getByRole("button", { name: /^System Design/ });
    const collectionBefore = await collection.boundingBox();
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    await expect(markdown).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(await collection.boundingBox()).toEqual(collectionBefore);
    await expect(markdown.locator("svg")).toHaveCount(1);
    await expect(bulk.locator("svg")).toHaveCount(1);
    await expect(markdown).toHaveCSS("outline-style", "solid");
    await expect(markdown).toHaveCSS("outline-width", "2px");
    await expect(markdown).toHaveCSS("outline-offset", "-2px");
    await page.keyboard.press("ArrowDown");
    await expect(bulk).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(markdown).toBeFocused();
    await page.keyboard.press("End");
    await expect(bulk).toBeFocused();
    await page.keyboard.press("Home");
    await expect(markdown).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(bulk).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(markdown).toBeHidden();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(markdown).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(bulk).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Bulk Markdown import" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.click();
    await button(page, "Favorites").click();
    await expect(markdown).toBeHidden();
    await trigger.click();
    const chooser = page.waitForEvent("filechooser");
    await markdown.click();
    await (
      await chooser
    ).setFiles({
      name: "import.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Imported with the dropdown"),
    });
    await expect(page.locator("#note-content")).toHaveValue(
      "# Imported with the dropdown",
    );
  });
}

test("keeps Markdown overflow local and account and import actions usable on mobile", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page, "pro");
  await openNote(page);
  await page.getByRole("button", { name: "Copy code" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Copied" }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "const cacheKey",
  );
  const table = page.getByRole("region", { name: "Scrollable Markdown table" });
  expect(
    await table.evaluate(
      (element) => element.scrollWidth > element.clientWidth,
    ),
  ).toBe(true);
  await expect(page.getByRole("checkbox", { checked: true })).toBeDisabled();
  await button(page, "Show navigation").click();
  await button(page, "Account menu").click();
  await expect(button(page, "Manage plan")).toBeVisible();
  await button(page, "Manage plan").click();
  await expect(
    page.getByRole("dialog", { name: "Plan & usage" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await button(page, "Import").click();
  await button(page, "Bulk import").click();
  const bulk = page.getByRole("dialog", { name: "Bulk Markdown import" });
  await expect(bulk).toBeVisible();
  await bulk.locator("input[type=file]").setInputFiles({
    name: "redis.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Redis cache"),
  });
  await bulk.getByRole("button", { name: "Import notes" }).click();
  await expect(bulk.getByText("Saved", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.getByLabel("Import Markdown file", { exact: true }).setInputFiles({
    name: "redis.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Redis cache"),
  });
  await expect(page.locator("#note-content")).toHaveValue("# Redis cache");
});

test("keeps the workspace within the viewport at all seven target widths", async ({
  page,
}) => {
  await mockWorkspace(page);
  await openNote(page);
  for (const width of [1920, 1440, 1280, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width >= 1024 ? 940 : 844 });
    await expect(
      page.getByRole("heading", { name: seed[0].title }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (captureDir && [1440, 1280, 390].includes(width)) {
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await page.screenshot({
          path: join(captureDir, `workspace-${width}-${theme}.png`),
          animations: "disabled",
        });
      }
    }
  }
});

test("creates a collection through the anchored popover and preserves input on failure", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWorkspace(page);
  let attempts = 0;
  const release = Promise.withResolvers<void>();
  await page.route("**/api/collections", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts += 1;
    expect(route.request().postDataJSON()).toEqual({ name: "Shared notes" });
    if (attempts === 1) {
      await release.promise;
      return route.fulfill({
        status: 409,
        json: { message: "Collection already exists." },
      });
    }
    return route.fulfill({
      status: 201,
      json: { collection: { _id: "new", name: "Shared notes" } },
    });
  });
  await button(page, "Show navigation").click();
  const selectedCollection = page.getByRole("button", {
    name: /^System Design(?: \d+)?$/,
  });
  await selectedCollection.click();
  await button(page, "Show navigation").click();
  await expect(selectedCollection).toHaveAttribute("aria-pressed", "true");
  const plus = button(page, "Create collection");
  const name = page.getByLabel("Collection name", { exact: true });
  const form = page.getByRole("form", { name: "New collection" });
  await expect(form).toBeHidden();
  await plus.click();
  await expect(name).toBeFocused();
  await expect(button(page, "Create")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(plus).toBeFocused();
  await plus.click();
  await page.getByText("DevMind", { exact: true }).click();
  await expect(form).toBeHidden();
  await plus.click();
  await name.fill("Shared notes");
  try {
    await name.press("Enter");
    await expect(button(page, "Creating…")).toBeDisabled();
    await expect.poll(() => attempts).toBe(1);
    await name.press("Enter");
    expect(attempts).toBe(1);
  } finally {
    release.resolve();
  }
  await expect(form.getByRole("alert")).toHaveText(
    "Collection already exists.",
  );
  await expect(name).toHaveValue("Shared notes");
  await name.press("Enter");
  await expect(form).toBeHidden();
  await expect(plus).toBeFocused();
  await expect(selectedCollection).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: /Shared notes/ }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(attempts).toBe(2);
});

if (captureDir) {
  for (const width of [1440, 390]) {
    for (const theme of ["light", "dark"]) {
      test(`captures ${width}px ${theme} workspace states`, async ({
        page,
      }) => {
        await page.setViewportSize({
          width,
          height: width === 1440 ? 940 : 844,
        });
        await page.addInitScript(
          (value) => localStorage.setItem("devmind-theme", value),
          theme,
        );
        await mockWorkspace(page);
        const capture = (state: string) =>
          page.screenshot({
            path: join(captureDir, `workspace-${width}-${theme}-${state}.png`),
            animations: "disabled",
          });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await openNote(page);
        await capture("reader");
        if (width === 390) await button(page, "Show navigation").click();
        await button(page, "Account menu").click();
        await button(page, "Appearance").click();
        await capture("account");
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await button(page, "Create collection").click();
        await page.getByLabel("Collection name").fill("New collection");
        await capture("collection");
        await button(page, "Cancel").click();
        if (width === 390) await button(page, "Close navigation").click();
        else {
          await button(page, "Collapse navigation").click();
          await capture("collapsed");
          await button(page, "Show navigation").click();
        }
        await button(page, "Edit").click();
        await capture("editor");
        const emptyPage = await page.context().newPage();
        await emptyPage.setViewportSize({
          width,
          height: width === 1440 ? 940 : 844,
        });
        await mockWorkspace(emptyPage);
        // At phone widths browsing is intentionally the first view.
        if (width === 1440) {
          // A second tab restores the account's last opened note.
          await expect(
            emptyPage.getByRole("heading", { name: seed[0].title }),
          ).toBeVisible();
          await emptyPage.screenshot({
            path: join(captureDir, `workspace-${width}-${theme}-restored.png`),
            animations: "disabled",
          });
        } else {
          await expect(button(emptyPage, seed[0].title)).toBeVisible();
          await emptyPage.screenshot({
            path: join(captureDir, `workspace-${width}-${theme}-browse.png`),
            animations: "disabled",
          });
        }
        await emptyPage.close();
      });
    }
  }
}

test("stars stay synchronized and ordered, survive reload, and leave an unstarred reader open", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockWorkspace(page);
  const recent = page.getByRole("region", { name: "Recent favorites" });
  await button(page, "Favorites").click();
  await expect(page.getByText("No favorites yet.")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Search notes" }),
  ).toHaveAttribute("placeholder", "Search all notes…");
  await button(page, "Browse notes").click();
  await openNote(page);
  const reader = page.getByRole("region", { name: "Note detail" });
  const star = (title: string, active = false) =>
    button(page, `${active ? "Remove from" : "Add to"} favorites: ${title}`);
  await reader
    .getByRole("button", { name: `Add to favorites: ${seed[0].title}` })
    .click();
  await expect(star(seed[0].title, true)).toHaveCount(3);
  await star(seed[1].title).click();
  await expect(
    recent.getByRole("button", { name: /^Open favorite:/ }),
  ).toHaveText([/Building a RESTful/, /System Design/]);
  await button(page, "Collapse recent favorites").click();
  await expect(
    recent.getByRole("button", { name: /^Open favorite:/ }).first(),
  ).toBeHidden();
  await button(page, "View all").click();
  await expect(page.getByText("2 favorites", { exact: true })).toBeVisible();
  await reader
    .getByRole("button", { name: `Remove from favorites: ${seed[0].title}` })
    .click();
  await expect(button(page, seed[0].title)).toBeHidden();
  await expect(
    reader.getByRole("heading", { name: seed[0].title }),
  ).toBeVisible();
  await page.reload();
  await button(page, "Favorites").click();
  await expect(button(page, seed[1].title)).toBeVisible();
  await button(page, seed[1].title).click();
  await button(page, "More note actions").click();
  await button(page, "Delete note").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete note" })
    .click();
  await expect(page.getByText("No favorites yet.")).toBeVisible();
});

test("deduplicates a pending star and reconciles a lost response without discarding a draft", async ({
  page,
}) => {
  const requests = await mockWorkspace(page);
  await openNote(page);
  const release = Promise.withResolvers<void>();
  const mutations = { count: 0 };
  let detailFavorite: string | null = null;
  await page.route("**/api/notes/main", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({ json: { ...seed[0], favoritedAt: detailFavorite } });
  });
  await page.route("**/api/notes/main/favorite", async (route) => {
    mutations.count++;
    if (mutations.count === 1) {
      await release.promise;
      detailFavorite = "2026-01-20T10:24:00Z";
    }
    await route.abort();
  });
  const browse = page.getByRole("complementary", { name: "Browse notes" });
  const rowStar = browse.getByRole("button", {
    name: `Add to favorites: ${seed[0].title}`,
  });
  await button(page, "Edit").click();
  await page.locator("#note-content").fill("This draft must be kept.");
  try {
    await rowStar.click();
    await expect(rowStar).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => mutations.count).toBe(1);
    await rowStar.evaluate((element: HTMLElement) => element.click());
    expect(mutations.count).toBe(1);
    await expect(button(page, "Save changes")).toBeEnabled();
  } finally {
    release.resolve();
  }
  const confirmed = browse
    .getByRole("button", { name: `Remove from favorites: ${seed[0].title}` })
    .first();
  await expect(confirmed).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#note-content")).toHaveValue(
    "This draft must be kept.",
  );
  await confirmed.click();
  await expect(
    page.getByText("Could not confirm the favorite change.", { exact: false }),
  ).toBeVisible();
  await expect(confirmed).toHaveAttribute("aria-pressed", "true");
  expect(requests).not.toContain("PUT /api/notes/main");
});

test("ignores an old account's star response after switching sessions", async ({
  page,
}) => {
  await mockWorkspace(page);
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let account: "workspace" | "other" | null = "workspace";
  await page.route("**/api/auth/*", (route) => {
    switch (new URL(route.request().url()).pathname) {
      case "/api/auth/session":
        return account
          ? route.fulfill({
              json: {
                sessionId: account,
                user: { id: account, name: account },
              },
            })
          : route.fulfill({ status: 401, json: { code: "AUTH_REQUIRED" } });
      case "/api/auth/logout":
        account = null;
        return route.fulfill({ status: 204 });
      case "/api/auth/login":
        account = "other";
        return route.fulfill({ json: {} });
      case "/api/auth/csrf":
        return route.fulfill({
          json: {
            csrfToken: new URL(route.request().url()).search
              ? "credential"
              : `${account}.9999999999.proof`,
          },
        });
      default:
        return route.fallback();
    }
  });
  await page.route("**/api/notes?*", (route) =>
    account === "other" ? route.fulfill({ json: [] }) : route.fallback(),
  );
  await page.route("**/api/notes/main/favorite", async (route) => {
    started.resolve();
    await release.promise;
    await route.fulfill({ json: { favoritedAt: "2026-01-20T10:24:00Z" } });
  });
  try {
    await button(page, `Add to favorites: ${seed[0].title}`).click();
    await started.promise;
    const finished = page.waitForEvent("requestfinished", (req) =>
      req.url().endsWith("/main/favorite"),
    );
    await button(page, "Account menu").click();
    await button(page, "Log out").click();
    await page.getByLabel("Email").fill("other@example.test");
    await page.getByLabel("Password").fill("example-password");
    await button(page, "Sign in").click();
    await button(page, "Favorites").click();
    await expect(page.getByText("No favorites yet.")).toBeVisible();
    release.resolve();
    await finished;
    await expect(page.getByText("No favorites yet.")).toBeVisible();
    await expect(button(page, seed[0].title)).toHaveCount(0);
  } finally {
    release.resolve();
  }
});

for (const theme of ["light", "dark"]) {
  test(`favorites work in the mobile drawer in ${theme} mode`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(
      (value) => localStorage.setItem("devmind-theme", value),
      theme,
    );
    await mockWorkspace(page);
    await openNote(page);
    await button(page, `Add to favorites: ${seed[0].title}`).click();
    await expect(
      button(page, `Remove from favorites: ${seed[0].title}`),
    ).toHaveAttribute("aria-pressed", "true");
    await button(page, "Show navigation").click();
    await button(page, "Favorites").click();
    await expect(button(page, seed[0].title)).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  });
}
