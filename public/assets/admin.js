// Admin page: review approval requests and see tickets handed over to human operators.
import { api, el, sessionStore, signIn } from "/assets/common.js";

const REQUEST_LABELS = { cancel_order: "Cancel order", return_order: "Return order" };
const POLL_MS = 5000;

const $ = (id) => document.getElementById(id);
const store = sessionStore("admin");

let session = store.load();

const formatTime = (iso) => new Date(iso).toLocaleString();

function cell(...children) {
  const td = el("td");
  td.append(...children);
  return td;
}

/** Comment field and the two decision buttons for a pending request. */
function decisionControls(request) {
  const box = el("div", "decision");
  const comment = el("input");
  comment.placeholder = "Comment (optional)";
  comment.title = "Shown to the customer together with the decision";
  comment.maxLength = 500;

  const decide = async (approved) => {
    const { ok, data } = await api(`/admin/api/approvals/${request.id}/decision`, {
      method: "POST",
      token: session.token,
      body: { approved, comment: comment.value.trim() || undefined },
    });
    if (!ok) alert(data.error === "already_decided" ? "This request has already been decided." : "The decision could not be saved.");
    await refresh(true);
  };

  const approve = el("button", null, "Approve");
  const reject = el("button", "danger", "Reject");
  approve.type = reject.type = "button";
  approve.onclick = () => decide(true);
  reject.onclick = () => decide(false);

  const actions = el("div", "actions");
  actions.append(approve, reject);
  box.append(comment, actions);
  return box;
}

function approvalRow(request) {
  const row = el("tr");

  const order = el("div");
  order.append(el("strong", null, request.orderId));
  for (const item of request.items) order.append(el("div", "muted", `${item.name} x ${item.qty}`));
  for (const warning of request.warnings) order.append(el("div", "warning", `Warning: ${warning}`));

  const status = el("div");
  status.append(el("span", `badge ${request.status}`, request.status));
  if (request.comment) status.append(el("div", "muted", `Comment: ${request.comment}`));
  if (request.resultNote) status.append(el("div", "muted", request.resultNote));

  const requestCell = el("div");
  requestCell.append(
    el("strong", null, request.id),
    el("div", "muted", REQUEST_LABELS[request.type] ?? request.type),
    el("div", "muted", formatTime(request.createdAt)),
  );

  const reason = cell(request.reason);
  reason.className = "reason";

  row.append(
    cell(requestCell),
    cell(order),
    cell(request.customerEmail),
    reason,
    cell(status),
    cell(
      request.status === "pending" ? decisionControls(request) : el("span", "muted", request.decidedBy ? `by ${request.decidedBy}` : ""),
    ),
  );
  return row;
}

function ticketRow(ticket) {
  const row = el("tr");
  const idCell = el("div");
  idCell.append(el("strong", null, ticket.id), el("div", "muted", formatTime(ticket.createdAt)));

  const dialog = el("div");
  for (const line of ticket.transcript) dialog.append(el("div", "muted", `${line.role}: ${line.text}`));

  const reason = cell(ticket.reason);
  reason.className = "reason";
  row.append(cell(idCell), cell(ticket.customerEmail ?? "unknown"), reason, cell(dialog));
  return row;
}

/** Reloads both tables. The periodic refresh is skipped while a comment is being typed, so the text is not lost. */
async function refresh(force = false) {
  if (!session) return;
  if (!force && document.activeElement?.matches?.(".decision input")) return;

  const filter = $("filter").value;
  const [approvals, tickets] = await Promise.all([
    api(`/admin/api/approvals${filter ? `?status=${filter}` : ""}`, { token: session.token }),
    api("/admin/api/tickets", { token: session.token }),
  ]);
  if (approvals.status === 401 || approvals.status === 403) return signOut();
  if (!approvals.ok || !tickets.ok) return;

  $("approvals").replaceChildren(...approvals.data.approvals.map(approvalRow));
  $("approvals-empty").classList.toggle("hidden", approvals.data.approvals.length > 0);
  $("tickets").replaceChildren(...tickets.data.tickets.map(ticketRow));
  $("tickets-empty").classList.toggle("hidden", tickets.data.tickets.length > 0);
}

function signOut() {
  store.clear();
  session = null;
  render();
}

async function render() {
  const signedIn = Boolean(session);
  $("login").classList.toggle("hidden", signedIn);
  $("panel").classList.toggle("hidden", !signedIn);
  $("sign-out").classList.toggle("hidden", !signedIn);
  $("who").textContent = signedIn ? session.user.name : "";
  if (signedIn) await refresh();
}

$("login").onsubmit = async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    const data = await signIn($("email").value, $("password").value);
    if (data.user.role !== "admin") throw new Error("This account has no administrator rights.");
    session = data;
    store.save(session);
    $("password").value = "";
    await render();
  } catch (error) {
    $("login-error").textContent = error.message;
  }
};

$("sign-out").onclick = signOut;
$("refresh").onclick = () => refresh(true);
$("filter").onchange = () => refresh(true);

await render();
setInterval(() => refresh(), POLL_MS);
