/* eslint-disable @typescript-eslint/no-require-imports -- Offline integration tests. */
const assert = require("node:assert/strict");
const test = require("node:test");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { dashboardHarness, request: fixture } = require("./helpers/dashboard-harness.cjs");

const request = { ...fixture, quote: { ...fixture.quote, sender_snapshot: { name: "Alex Morgan", email: "alex@example.test" } } };
const row = (id, workflow = null, extra = {}) => ({
  id, user_id: "customer", created_at: "2026-09-15T01:20:00Z", type: "buy_aud", status: "pending",
  reference_code: `ZE-${id}`, amount_aud: 100, equivalent_toman: 10000000,
  request: workflow ? { ...request, id: `request-${id}`, transaction_id: id, reference_code: `ZE-${id}`, ...workflow } : null,
  profiles: { first_name: "Taylor", last_name: "Smith", email: "taylor@example.test" }, ...extra,
});
function manualApproval({ transactionId }) { return React.createElement("button", { "data-manual": transactionId }, "Manual approval"); }
const tableMocks = {
  "./AdminDialog": { AdminDialog: ({ children, labelledBy, variant }) => React.createElement("section", { role: "dialog", "aria-labelledby": labelledBy, "data-variant": variant }, children) },
  "@/components/admin/ui/AdminDialog": { AdminDialog: ({ children, labelledBy, variant }) => React.createElement("section", { role: "dialog", "aria-labelledby": labelledBy, "data-variant": variant }, children) },
  "@/components/admin/TransactionApproveButton": { TransactionApproveButton: manualApproval },
  "@/components/admin/EditableReferenceCode": { EditableReferenceCode: ({ transactionId }) => React.createElement("button", { "data-edit-ref": transactionId }, "Edit reference") },
  "@/components/admin/EditableAmount": { EditableAmount: ({ transactionId }) => React.createElement("button", { "data-edit-amount": transactionId }, "Edit amount") },
  "@/components/admin/SendReceiptButton": { SendReceiptButton: () => null },
  "./CompletionEmailAction": { CompletionEmailAction: () => null },
  "@/components/admin/RejectApprovedButton": { RejectApprovedButton: () => null },
};
const queueHarness = () => dashboardHarness({ mocks: tableMocks });
const markup = tree => renderToStaticMarkup(tree);
function nodes(tree, match) {
  if (!tree || typeof tree !== "object") return [];
  return [...(match(tree) ? [tree] : []), ...React.Children.toArray(tree.props?.children).flatMap(child => nodes(child, match))];
}
const text = tree => typeof tree === "string" || typeof tree === "number" ? String(tree) : React.Children.toArray(tree?.props?.children).map(text).join("");
const workspaceSnapshot = (overrides = {}) => ({ pending: [], history: [], total: 0,
  statusCounts: { all: 0, approved: 0, rejected: 0, archived: 0 }, bankAccounts: [], ...overrides });

test("one queue preserves manual approval and routes linked transfers through their workflow", () => {
  const h = queueHarness();
  const { TransactionQueue } = h.load("components/admin/transactions/TransactionQueue.tsx");
  const rows = [row("manual"), row("online", { status: "ready" })];
  const html = markup(h.render(TransactionQueue, { rows, bankAccounts: [] }));
  assert.equal((html.match(/class="AdminWorkspace_recordRow"/g) ?? []).length, 2);
  assert.match(html, /Review transfer/);
  assert.doesNotMatch(html, /data-manual="manual"/);
  assert.doesNotMatch(html, /data-manual="online"/);
  assert.match(html, /href="\/admin\/transactions\/requests\/request-online"/);
  assert.match(html, /Review settlement/);
});

test("funding updates change next step; funded holds and customer questions cannot enter To complete", () => {
  const h = queueHarness();
  const { TransactionQueue } = h.load("components/admin/transactions/TransactionQueue.tsx");
  const rows = [row("hold", {}), row("ready", { status: "ready" }), row("reply", { status: "ready", customer_action_required: "Please clarify" })];
  let tree = h.render(TransactionQueue, { rows, bankAccounts: [] });
  nodes(tree, node => node.type === "button" && text(node).startsWith("To complete"))[0].props.onClick();
  tree = h.render(TransactionQueue, { rows, bankAccounts: [] });
  assert.match(markup(tree), /ZE-ready/);
  assert.doesNotMatch(markup(tree), /ZE-hold|ZE-reply/);
  const updated = rows.map(item => item.id === "hold" ? { ...item, request: { ...item.request, status: "ready" } } : item);
  assert.match(markup(h.render(TransactionQueue, { rows: updated, bankAccounts: [] })), /ZE-hold/);
});

test("queue search covers snapshot customers, manual customers and transaction codes", () => {
  const h = queueHarness();
  const { TransactionQueue } = h.load("components/admin/transactions/TransactionQueue.tsx");
  const props = { rows: [row("manual"), row("online", {})], bankAccounts: [] };
  for (const [search, found, absent] of [["alex morgan", "ZE-online", "ZE-manual"], ["ZE-manual", "ZE-manual", "ZE-online"]]) {
    const tree = h.render(TransactionQueue, props);
    nodes(tree, node => node.type === "input")[0].props.onChange({ target: { value: search } });
    const html = markup(h.render(TransactionQueue, props));
    assert.ok(html.includes(found)); assert.ok(!html.includes(absent));
  }
});

test("request rows show one blue workflow action; rejection sits in the details drawer without email or duplicate view", () => {
  const h = queueHarness();
  const { TransactionTable } = h.load("components/admin/transactions/TransactionTable.tsx");
  const props = { isPending: true, bankAccounts: [], rows: [
    row("review", { status: "under_review" }), row("paying", { status: "processing" }), row("done", { status: "completed" }),
  ] };
  const closed = markup(h.render(TransactionTable, props));
  assert.equal((closed.match(/AdminWorkspace_transferAction(?=[" ])/g) || []).length, 3); // exact class token, not sub-classes like transferActionLabel
  assert.doesNotMatch(closed, /intent=email|View details for ZE-/);
  assert.match(closed, />Trade</); assert.doesNotMatch(closed, /Customer trade/);
  assert.match(closed, /Rate \/ AUD/);
  assert.doesNotMatch(closed, /request-review\?intent=reject/);
  assert.doesNotMatch(closed, /data-manual/);
  // Rejecting is offered in the drawer, and only while the request can still be rejected.
  for (const [id, canReject] of [["review", true], ["paying", false], ["done", false]]) {
    const view = queueHarness();
    const { TransactionTable: Table } = view.load("components/admin/transactions/TransactionTable.tsx");
    const tree = view.render(Table, props);
    nodes(tree, node => node.props["aria-label"] === `Details and more actions for ZE-${id}`)[0].props.onClick();
    const opened = markup(view.render(Table, props));
    assert.equal(opened.includes(`request-${id}?intent=reject`), canReject, `reject link for ${id}`);
    assert.doesNotMatch(opened, /intent=email/);
  }
});

test("request shortcuts accept only explicit email or reject intents", async () => {
  const h = dashboardHarness({ mocks: {
    "@/components/requests/RequestDetailView": { RequestDetailView: () => null },
  } });
  const page = h.load("app/(panel)/admin/(protected)/transactions/requests/[id]/page.tsx").default;
  for (const intent of ["email", "reject", "complete", ["reject"]]) {
    const tree = await page({ params: Promise.resolve({ id: "test-request" }), searchParams: Promise.resolve({ intent }) });
    const view = nodes(tree, node => node.props.id === "test-request")[0];
    assert.equal(view.props.initialIntent, intent === "email" || intent === "reject" ? intent : undefined);
  }
});

test("refund work takes precedence even after cancellation, and earliest due transfer sorts first", () => {
  const h = dashboardHarness();
  const { transactionQueueState, sortTransactionQueue } = h.load("lib/admin-transaction-workspace.ts");
  const refund = row("refund", { status: "cancelled", funding_status: "refund_pending" });
  assert.equal(transactionQueueState(refund).stage, "refund");
  const due = row("due", { handling_due_at: "2026-09-15T03:00:00Z" });
  const rows = [refund, row("manual"), due];
  assert.equal(sortTransactionQueue(rows)[0].id, "due");
  assert.equal(rows[0], refund);
  assert.equal(transactionQueueState(row("terminal", { status: "completed" })).stage, "closed");
});

test("history keeps exports and legacy edits but does not offer incompatible edits or approval for online requests", () => {
  const h = dashboardHarness({ pathname: "/admin/transactions", query: "view=history", mocks: {
    ...tableMocks,
    "@/app/actions/admin.actions": {},
    "@/components/admin/TransactionApproveButton": { TransactionApproveButton: manualApproval },
    "@/components/admin/EditableReferenceCode": { EditableReferenceCode: ({ transactionId }) => React.createElement("button", { "data-edit-ref": transactionId }, "Edit reference") },
    "@/components/admin/EditableAmount": { EditableAmount: ({ transactionId }) => React.createElement("button", { "data-edit-amount": transactionId }, "Edit amount") },
    "@/components/admin/SendReceiptButton": { SendReceiptButton: ({ transactionId }) => React.createElement("button", { "data-email": transactionId }, "Send receipt") },
    "@/components/admin/RejectApprovedButton": { RejectApprovedButton: ({ transactionId }) => React.createElement("button", { "data-reject": transactionId }, "Reject") },
    "@/components/admin/AdminPagination": { AdminPagination: () => null },
    "@/components/ui/SelectBox/SelectBox": { SelectBox: () => null },
    "@/components/ui/DatePicker/CustomDatePicker": { __esModule: true, default: () => null },
  } });
  const { TransactionTable } = h.load("components/admin/transactions/TransactionTable.tsx");
  const props = { rows: [row("manual", null, { status: "approved" }), row("online", { status: "completed" }, { status: "approved" })], isPending: false, bankAccounts: [] };
  let tree = h.render(TransactionTable, props);
  assert.doesNotMatch(markup(tree), /data-edit-ref/);
  assert.doesNotMatch(markup(tree), /data-email/);
  // Reject lives in the drawer now, not in every table row.
  assert.doesNotMatch(markup(tree), /data-reject/);
  assert.match(markup(tree), /<strong><bdi>Taylor Smith<\/bdi><\/strong>/);
  nodes(tree, node => node.props["aria-label"] === "View details · ZE-manual")[0].props.onClick();
  tree = h.render(TransactionTable, props);
  const html = markup(tree);
  assert.match(html, /data-edit-ref="manual"/);
  assert.doesNotMatch(html, /data-email/);
  assert.match(html, /data-reject="manual"/);
  assert.doesNotMatch(html, /data-(?:edit-ref|edit-amount|reject|email)="online"/);
  assert.match(html, /Select transaction ZE-online/);
  assert.match(html, /role="dialog"[^>]+data-variant="drawer-right"/);
  const detail = nodes(tree, node => node.type?.name === "TransactionDetails")[0];
  detail.props.onClose();
  tree = h.render(TransactionTable, props);
  assert.doesNotMatch(markup(tree), /role="dialog"/);
  assert.match(markup(tree), /href="\/admin\/transactions\/requests\/request-online"/);
});

test("manual review opens the existing approval controls and a refreshed request never gains manual editing", () => {
  const h = queueHarness();
  const { TransactionTable } = h.load("components/admin/transactions/TransactionTable.tsx");
  const props = { rows: [row("manual")], isPending: true, bankAccounts: [] };
  let tree = h.render(TransactionTable, props);
  nodes(tree, node => node.props["aria-label"] === "Step 1: Review transfer · ZE-manual")[0].props.onClick();
  assert.match(markup(h.render(TransactionTable, props)), /data-manual="manual"/);
  const refreshed = markup(h.render(TransactionTable, { ...props, rows: [row("manual", { status: "ready" })] }));
  assert.match(refreshed, /Review settlement/);
  assert.doesNotMatch(refreshed, /data-manual|data-edit-ref|data-edit-amount/);
});

test("settings sections keep both forms mounted when switching; old deep links open service settings", () => {
  const originalWindow = global.window;
  global.window = { location: { hash: "#request-notifications" }, history: { replaceState() {} }, addEventListener() {}, removeEventListener() {} };
  try {
    const h = dashboardHarness({ mocks: { "@/components/requests/RequestSettingsForm": { RequestSettingsForm: () => null } } });
    const { SettingsWorkspace } = h.load("components/admin/SettingsWorkspace.tsx");
    const platform = React.createElement("input", { defaultValue: "Unsaved rate" });
    h.render(SettingsWorkspace, { platform }); h.effects();
    let tree = h.render(SettingsWorkspace, { platform });
    assert.equal(nodes(tree, node => node.props.id === "transfer-settings")[0].props.hidden, false);
    nodes(tree, node => node.type === "button" && node.props["aria-controls"] === "platform-settings")[0].props.onClick();
    tree = h.render(SettingsWorkspace, { platform });
    assert.equal(nodes(tree, node => node.props.id === "platform-settings")[0].props.children, platform);
    assert.equal(nodes(tree, node => node.props.id === "transfer-settings").length, 1);
  } finally { global.window = originalWindow; }
});

test("old request URLs redirect into Transactions and keep the exact request identity", async () => {
  const destinations = [];
  const h = dashboardHarness({ mocks: { "next/navigation": { redirect: href => destinations.push(href) } } });
  h.load("app/(panel)/admin/(protected)/requests/page.tsx").default();
  await h.load("app/(panel)/admin/(protected)/requests/[id]/page.tsx").default({ params: Promise.resolve({ id: "existing-request" }) });
  assert.deepEqual(destinations, ["/admin/transactions", "/admin/transactions/requests/existing-request"]);
});

test("refresh updates workflow data atomically and retains the last good records on a failed read", async () => {
  let fail = false;
  const actions = {
    getAdminTransactionWorkspace: async () => { if (fail) throw Error("Unavailable"); return workspaceSnapshot({ pending: [row("online", { status: "ready" })] }); },
  };
  const h = dashboardHarness({ mocks: { ...tableMocks, "@/app/actions/admin.actions": actions,
    "@/components/admin/AdminPagination": { AdminPagination: () => null },
    "@/components/ui/SelectBox/SelectBox": { SelectBox: () => null },
    "@/components/ui/DatePicker/CustomDatePicker": { __esModule: true, default: () => null },
  } });
  const { TransactionsManager } = h.load("components/admin/transactions/TransactionsManager.tsx");
  const props = { view: "active", search: "", pending: [row("online", {})], history: [], total: 0,
    currentPage: 1, pageSize: 10, historyStatus: "all", historyDirection: "all", startDate: "", endDate: "",
    statusTabs: [{ key: "all", label: "All", count: 0 }], bankAccounts: [] };
  let tree = h.render(TransactionsManager, props);
  await nodes(tree, node => node.type === "button" && text(node) === "Refresh")[0].props.onClick();
  tree = h.render(TransactionsManager, props);
  assert.equal(nodes(tree, node => node.type?.name === "TransactionQueue")[0].props.rows[0].request.status, "ready");
  fail = true;
  await nodes(tree, node => node.type === "button" && text(node) === "Refresh")[0].props.onClick();
  tree = h.render(TransactionsManager, props);
  assert.equal(nodes(tree, node => node.type?.name === "TransactionQueue")[0].props.rows[0].request.status, "ready");
  const notice = nodes(tree, node => node.type?.name === "AdminRefreshNotice")[0];
  assert.equal(notice.props.error, true);
  assert.match(markup(notice), /last loaded information/);
});

test("transaction pages request one authorized snapshot with the selected view and history filters", async () => {
  for (const view of ["active", "history"]) {
    const reads = [];
    const h = dashboardHarness({ mocks: {
      "@/app/actions/admin.actions": {
        getAdminTransactionWorkspace: async (...args) => {
          reads.push(args);
          return workspaceSnapshot({ pending: [row("pending")], history: view === "history" ? [row("closed", null, { status: "approved" })] : [],
            total: view === "history" ? 1 : 0, statusCounts: { all: 1, approved: 1, rejected: 0, archived: 0 } });
        },
      },
      "@/components/admin/transactions/TransactionsManager": { TransactionsManager: () => null },
    } });
    const Page = h.load("app/(panel)/admin/(protected)/transactions/page.tsx").default;
    const tree = await Page({ searchParams: Promise.resolve({ view, status: "approved", page: "2", pageSize: "25", q: "Alex" }) });
    assert.equal(reads.length, 1);
    assert.equal(tree.props.history.length, view === "history" ? 1 : 0);
    assert.equal(tree.props.statusTabs[0].count, 1, "both view badges retain accurate totals");
    assert.equal(reads[0][0], view);
    assert.equal(reads[0][1], 2);
    assert.equal(reads[0][3].status, "approved");
    assert.equal(reads[0][3].search, "Alex");
  }
});

test("active transactions mount only the queue and refresh with a single active snapshot request", async () => {
  const reads = [];
  const h = dashboardHarness({ mocks: { ...tableMocks,
    "@/app/actions/admin.actions": {
      getAdminTransactionWorkspace: async (...args) => { reads.push(args); return workspaceSnapshot({ pending: [row("online", { status: "ready" })] }); },
    },
  } });
  const { TransactionsManager } = h.load("components/admin/transactions/TransactionsManager.tsx");
  const props = { view: "active", search: "", pending: [row("online", {})], history: [], total: 0,
    currentPage: 1, pageSize: 10, historyStatus: "all", historyDirection: "all", startDate: "", endDate: "",
    statusTabs: [{ key: "all", label: "All", count: 0 }], bankAccounts: [] };
  const tree = h.render(TransactionsManager, props);
  assert.equal(nodes(tree, node => node.type?.name === "TransactionQueue").length, 1);
  assert.equal(nodes(tree, node => node.props["aria-label"] === "Transaction history filters").length, 0);
  await nodes(tree, node => node.type === "button" && text(node) === "Refresh")[0].props.onClick();
  assert.equal(reads.length, 1);
  assert.equal(reads[0][0], "active");
});

test("new server snapshots replace previously refreshed data and an in-flight read cannot undo a committed update", async () => {
  let resolvePending;
  const h = dashboardHarness({ mocks: { ...tableMocks,
    "@/app/actions/admin.actions": {
      getAdminTransactionWorkspace: () => new Promise(resolve => { resolvePending = resolve; }),
    },
  } });
  const { TransactionsManager } = h.load("components/admin/transactions/TransactionsManager.tsx");
  const props = { view: "active", search: "", pending: [row("online", {})], history: [], total: 0,
    currentPage: 1, pageSize: 10, historyStatus: "all", historyDirection: "all", startDate: "", endDate: "",
    statusTabs: [{ key: "all", label: "All", count: 0 }], bankAccounts: [] };
  let tree = h.render(TransactionsManager, props);
  const inFlight = nodes(tree, node => node.type === "button" && text(node) === "Refresh")[0].props.onClick();
  await Promise.resolve(); // The refresh queue starts its read in the next microtask.
  const committedProps = { ...props, pending: [] };
  tree = h.render(TransactionsManager, committedProps);
  assert.equal(nodes(tree, node => node.type?.name === "TransactionQueue")[0].props.rows.length, 0);
  resolvePending(workspaceSnapshot({ pending: [row("online", {})] }));
  await inFlight;
  tree = h.render(TransactionsManager, committedProps);
  assert.equal(nodes(tree, node => node.type?.name === "TransactionQueue")[0].props.rows.length, 0);
});

test("manual approval refreshes only after a successful commit and keeps failed approvals open", async () => {
  for (const failure of [false, true]) {
    const calls = [];
    const h = dashboardHarness({ mocks: {
      "@/app/actions/admin.actions": { approveTransaction: async (...args) => { calls.push(args); return failure ? { error: "Approval failed" } : { success: true }; } },
      "next/navigation": { useRouter: () => ({ refresh: () => calls.push("refresh") }) },
      "@/components/admin/ui/useAdminFeedback": { useAdminFeedback: () => ({ confirm() {}, showToast: toast => calls.push(toast.type), dialogProps: {}, toastProps: {} }) },
      "./ui/AdminDialog": { AdminDialog: () => null },
      "@/components/admin/ui/AdminConfirmDialog": { AdminConfirmDialog: () => null },
      "@/components/admin/ui/AdminToast": { AdminToast: () => null },
    } });
    const { TransactionApproveButton } = h.load("components/admin/TransactionApproveButton.tsx");
    const props = { transactionId: "manual", transactionAmountToman: 100000, transactionType: "sell_aud", bankAccounts: [] };
    let tree = h.render(TransactionApproveButton, props);
    nodes(tree, node => node.props.title === "Approve transaction")[0].props.onClick();
    tree = h.render(TransactionApproveButton, props);
    const accounts = nodes(tree, node => node.type === "select");
    accounts[0].props.onChange({ target: { value: "receiver" } });
    accounts[1].props.onChange({ target: { value: "payer" } });
    tree = h.render(TransactionApproveButton, props);
    await nodes(tree, node => node.type === "button" && text(node) === "تایید قطعی و ثبت")[0].props.onClick();
    assert.deepEqual(calls[0], ["manual", "payer", "receiver", "free"]);
    assert.deepEqual(calls.slice(1), failure ? ["error"] : ["success", "refresh"]);
    tree = h.render(TransactionApproveButton, props);
    assert.equal(nodes(tree, node => typeof node.props.open === "boolean")[0].props.open, failure);
  }
});

test("KYC and approved-transaction decisions refresh committed data and leave failed decisions unchanged", async () => {
  for (const failure of [false, true]) {
    for (const [file, component, props, title] of [
      ["components/admin/KycActionButtons.tsx", "KycActionButtons", { userId: "customer", currentStatus: "pending" }, "Approve KYC"],
      ["components/admin/KycActionButtons.tsx", "KycActionButtons", { userId: "customer", currentStatus: "pending" }, "Reject KYC"],
      ["components/admin/KycActionButtons.tsx", "KycActionButtons", { userId: "customer", currentStatus: "pending" }, "Archive — incomplete/abandoned"],
      ["components/admin/RejectApprovedButton.tsx", "RejectApprovedButton", { transactionId: "manual" }, "Reject this transaction"],
    ]) {
      const calls = [];
      let confirmation;
      const decide = async () => { calls.push("commit"); return failure ? { error: "Decision failed" } : { success: true }; };
      const h = dashboardHarness({ mocks: {
        "@/app/actions/admin.actions": { approveKyc: decide, rejectKyc: decide, archiveKyc: decide, rejectTransaction: decide },
        "next/navigation": { useRouter: () => ({ refresh: () => calls.push("refresh") }) },
        "@/components/admin/ui/useAdminFeedback": { useAdminFeedback: () => ({ confirm: value => { confirmation = value; }, showToast: toast => calls.push(toast.type), dialogProps: {}, toastProps: {} }) },
        "@/components/admin/ui/AdminConfirmDialog": { AdminConfirmDialog: () => null },
        "@/components/admin/ui/AdminToast": { AdminToast: () => null },
      } });
      const tree = h.render(h.load(file)[component], props);
      nodes(tree, node => node.props.title === title)[0].props.onClick();
      await confirmation.onConfirm();
      assert.deepEqual(calls, failure ? ["commit", "error"] : ["commit", "success", "refresh"], title);
    }
  }
});

test("a report selection cannot become a delete selection after a refreshed status change", async () => {
  const approved = row("selected", null, { status: "approved" });
  const h = dashboardHarness({ mocks: { ...tableMocks, "@/app/actions/admin.actions": {
    getAdminTransactionWorkspace: async () => workspaceSnapshot({ history: [{ ...approved, status: "rejected" }], total: 1,
      statusCounts: { all: 1, approved: 0, rejected: 1, archived: 0 } }),
  },
  "@/components/admin/AdminPagination": { AdminPagination: () => null },
  "@/components/ui/SelectBox/SelectBox": { SelectBox: () => null },
  "@/components/ui/DatePicker/CustomDatePicker": { __esModule: true, default: () => null },
  } });
  const { TransactionsManager } = h.load("components/admin/transactions/TransactionsManager.tsx");
  const props = { view: "history", search: "", pending: [], history: [approved], total: 1, currentPage: 1, pageSize: 10,
    historyStatus: "all", historyDirection: "all", startDate: "", endDate: "", statusTabs: [{ key: "all", label: "All", count: 1 }], bankAccounts: [] };
  let tree = h.render(TransactionsManager, props);
  nodes(tree, node => node.type?.name === "TransactionTable")[0].props.onToggleRow("selected", true);
  tree = h.render(TransactionsManager, props);
  assert.equal(nodes(tree, node => node.type?.name === "TransactionTable")[0].props.selectionAction, "export");
  await nodes(tree, node => node.type === "button" && text(node) === "Refresh")[0].props.onClick();
  tree = h.render(TransactionsManager, props);
  const table = nodes(tree, node => node.type?.name === "TransactionTable")[0];
  assert.equal(table.props.selectedIds.size, 0);
  assert.equal(table.props.selectionAction, null);
  assert.equal(nodes(tree, node => node.type === "button" && text(node) === "Delete selected").length, 0);
});

test("date filters keep drafts, reject reversed ranges and preserve other filters when applied", () => {
  const pushed = [];
  const h = dashboardHarness({ mocks: { ...tableMocks,
    "next/navigation": {
      usePathname: () => "/admin/transactions",
      useSearchParams: () => new URLSearchParams("view=history&status=approved&q=Alex&page=3"),
      useRouter: () => ({ push: url => pushed.push(url) }),
    },
    "@/app/actions/admin.actions": {},
    "@/components/admin/AdminPagination": { AdminPagination: () => null },
    "@/components/ui/SelectBox/SelectBox": { SelectBox: () => null },
    "@/components/ui/DatePicker/CustomDatePicker": { __esModule: true, default: () => null },
  } });
  const { TransactionsManager } = h.load("components/admin/transactions/TransactionsManager.tsx");
  const props = { view: "history", search: "Alex", pending: [], history: [], total: 0, currentPage: 3, pageSize: 10,
    historyStatus: "approved", historyDirection: "all", startDate: "", endDate: "", statusTabs: [], bankAccounts: [] };
  let tree = h.render(TransactionsManager, props);
  assert.equal(nodes(tree, node => node.props.id === "history-date-filters")[0].props.hidden, true);
  nodes(tree, node => node.props["aria-controls"] === "history-date-filters")[0].props.onClick();
  nodes(tree, node => node.props.placeholder === "Start date")[0].props.onChange("2026-09-20");
  nodes(tree, node => node.props.placeholder === "End date")[0].props.onChange("2026-09-10");
  tree = h.render(TransactionsManager, props);
  nodes(tree, node => node.type === "button" && text(node) === "Apply dates")[0].props.onClick();
  tree = h.render(TransactionsManager, props);
  assert.match(text(nodes(tree, node => node.props.role === "alert")[0]), /end date must be on or after/);
  assert.equal(pushed.length, 0);
  nodes(tree, node => node.props["aria-controls"] === "history-date-filters")[0].props.onClick();
  tree = h.render(TransactionsManager, props);
  assert.equal(nodes(tree, node => node.props.placeholder === "Start date")[0].props.value, "2026-09-20");
  nodes(tree, node => node.props.placeholder === "End date")[0].props.onChange("2026-09-25");
  tree = h.render(TransactionsManager, props);
  nodes(tree, node => node.type === "button" && text(node) === "Apply dates")[0].props.onClick();
  const query = new URL(pushed[0], "https://example.test").searchParams;
  for (const [key, value] of Object.entries({ status: "approved", q: "Alex", page: "1", start: "2026-09-20", end: "2026-09-25" })) assert.equal(query.get(key), value);
});

test("list rows carry the transfer page's milestone numbers and names, with a note only when the transfer is held", () => {
  const h = dashboardHarness();
  const { transactionMilestonePresentation, transactionActionPresentation, TRANSFER_MILESTONE_STEPS } = h.load("lib/admin-transaction-workspace.ts");
  const journey = h.load("lib/requests/journey.ts");
  const fresh = { status: "submitted", funding_status: "unpaid", payment_approved_at: null, evidence_submitted_at: null, funds_confirmed_at: null };
  const approved = { ...fresh, status: "awaiting_funds", payment_approved_at: "2026-09-15T01:30:00Z" };
  const cases = [
    ["new", fresh, 1, "Request Review", null],
    ["approved", approved, 2, "Approved (Ready to Pay)", null],
    ["receipt", { ...approved, status: "under_review", evidence_submitted_at: "2026-09-15T02:00:00Z" }, 3, "Receipt Review", null],
    ["funded", { status: "ready" }, 4, "Funds Confirmed", null],
    ["done", { status: "completed" }, 5, "Transfer Completed", null],
    ["question", { ...fresh, customer_action_required: "Please check the Sheba number" }, 1, "Request Review", "Waiting for customer reply"],
    ["hold", { status: "under_review" }, 4, "Funds Confirmed", "On hold for review"],
    ["refund", { status: "cancelled", funding_status: "refund_pending" }, "alert", "Refund required", null],
    ["expired", { ...fresh, status: "expired" }, "alert", "Expired", null],
  ];
  for (const [id, workflow, step, label, note] of cases) {
    const record = row(id, workflow);
    assert.deepEqual(transactionMilestonePresentation(record), { step, label, note }, id);
    if (typeof step !== "number") continue;
    // Same name and number as the last milestone the transfer page lists as done.
    const reached = journey.requestMilestones(record.request).filter(milestone => milestone.done).at(-1);
    assert.equal(reached.label[0], label, id);
    assert.equal(journey.REQUEST_STEP_BY_MILESTONE[reached.key], step, id);
    // Open work shares the milestone colour; a finished transfer keeps a neutral "View details".
    assert.equal(transactionActionPresentation(record).step, id === "done" ? null : step, id);
  }
  assert.deepEqual(TRANSFER_MILESTONE_STEPS.map(milestone => milestone.label),
    journey.requestMilestones(row("all", { status: "completed" }).request).map(milestone => milestone.label[0]));
  assert.deepEqual(transactionMilestonePresentation(row("manual")), { step: 1, label: "Request Review", note: null });
  assert.equal(transactionMilestonePresentation(row("booked", null, { status: "approved" })).step, 5);
  assert.equal(transactionMilestonePresentation(row("archived", null, { status: "archived" })).step, null);
});

test("the list shows the reference in its own column and the recipient under the sender", () => {
  const h = queueHarness();
  const { TransactionQueue } = h.load("components/admin/transactions/TransactionQueue.tsx");
  const exam = row("exam", { status: "ready", quote: { ...request.quote, institution_name: "OET Exam Centre", recipient_snapshot: {}, payment_link: "https://pay.example.test/oet" } });
  const unsafe = row("unsafe", { status: "ready", quote: { ...request.quote, payment_link: "javascript:alert(1)" } });
  const rows = [row("online", { status: "ready" }), exam, unsafe, row("manual", null, { recipients: { full_name: "Sam Lee" } })];
  const html = markup(h.render(TransactionQueue, { rows, bankAccounts: [] }));
  assert.match(html, />Reference</); assert.match(html, />Sender \/ recipient</);
  for (const name of ["Alex Morgan", "Sam Lee"]) assert.match(html, new RegExp(`Recipient: </span><bdi>${name}</bdi>`));
  // Payment requests link to the institution's payment page instead of naming a recipient.
  assert.match(html, /href="https:\/\/pay\.example\.test\/oet" target="_blank" rel="noopener noreferrer" title="Open payment page · OET Exam Centre">.*?Payment link/);
  assert.doesNotMatch(html, /javascript:/);
  assert.match(html, /data-step="4"><span[^>]*>4<\/span>.*?Funds Confirmed/);
  for (const label of ["Request Review", "Approved (Ready to Pay)", "Receipt Review", "Funds Confirmed", "Transfer Completed"]) assert.ok(html.includes(label), label);
});
