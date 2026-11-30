// Customer chat page: sign-in, streamed conversation, request confirmation and request statuses.
import { api, el, readEvents, sessionStore, signIn } from "/assets/common.js";

const DEMO_ACCOUNTS = [
  { email: "ivan@example.com", password: "ivan123" },
  { email: "olha@example.com", password: "olha123" },
  { email: "petro@example.com", password: "petro123" },
];
const REQUEST_LABELS = { cancel_order: "Cancellation", return_order: "Return" };
const POLL_MS = 5000;

const $ = (id) => document.getElementById(id);
const store = sessionStore("customer");

let session = store.load();
let threadId = null;
let knownStatuses = "";
/** True while a turn is being streamed. */
let busy = false;
/** Set when the history must be reloaded but a turn is still in progress. */
let reloadPending = false;

function threadKey() {
  return `login_net.thread.${session.user.id}`;
}

function newThread() {
  threadId = crypto.randomUUID();
  localStorage.setItem(threadKey(), threadId);
  $("log").replaceChildren();
}

function addMessage(role, text) {
  const node = el("div", `msg ${role}`, text);
  $("log").append(node);
  node.scrollIntoView({ block: "end" });
  return node;
}

function describeResult(result) {
  const parts = [`outcome: ${result.outcome}`];
  if (result.intent) parts.push(`intent: ${result.intent}`);
  if (result.toolCalls.length > 0) parts.push(`tools: ${result.toolCalls.map((call) => call.name).join(", ")}`);
  if (result.citations.length > 0) parts.push(`sources: ${result.citations.map((c) => `[${c.n}] ${c.source} > ${c.title}`).join("; ")}`);
  return parts.join(" · ");
}

/** Buttons for a request that waits for the customer's confirmation. */
function showConfirmation(draft) {
  const box = el("div", "confirm");
  box.append(el("strong", null, `${REQUEST_LABELS[draft.type] ?? draft.type} request for order ${draft.orderId}`));
  for (const warning of draft.warnings) box.append(el("div", "muted", `Note: ${warning}`));

  const actions = el("div", "actions");
  const confirm = el("button", null, "Confirm");
  const decline = el("button", "secondary", "Do not send");
  confirm.type = decline.type = "button";
  confirm.onclick = () => {
    box.remove();
    runTurn({ confirm: true });
  };
  decline.onclick = () => {
    box.remove();
    runTurn({ confirm: false });
  };
  actions.append(confirm, decline);
  box.append(actions);
  $("log").append(box);
  box.scrollIntoView({ block: "end" });
}

/** Sends one turn and renders the streamed events. */
async function runTurn(body) {
  busy = true;
  $("send").disabled = true;
  document.querySelectorAll(".confirm").forEach((node) => node.remove());
  const bubble = addMessage("bot", "…");
  let streamed = "";

  try {
    const response = await fetch("/chat/stream", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ threadId, ...body }),
    });
    if (response.status === 401) return signOut();
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      bubble.textContent = data.summary ?? (data.details ?? ["Something went wrong."]).join(" ");
      return;
    }

    for await (const { event, data } of readEvents(response)) {
      if (event === "token") {
        streamed += data.text;
        bubble.textContent = streamed;
      } else if (event === "tool_call") {
        bubble.before(el("div", "tool", `using ${data.name}…`));
      } else if (event === "confirmation") {
        showConfirmation(data.draft);
      } else if (event === "done") {
        bubble.textContent = data.result.summary || streamed;
        bubble.append(el("div", "meta", describeResult(data.result)));
      } else if (event === "error") {
        bubble.textContent = data.message;
      }
    }
  } catch {
    bubble.textContent = "Connection problem. Please try again.";
  } finally {
    busy = false;
    $("send").disabled = false;
    $("text").focus();
    if (reloadPending) {
      reloadPending = false;
      await loadHistory();
    }
    refreshRequests();
  }
}

async function loadHistory() {
  const { ok, data } = await api(`/chat/history/${threadId}`, { token: session.token });
  if (!ok) return;
  $("log").replaceChildren();
  for (const message of data.messages) addMessage(message.role === "user" ? "user" : "bot", message.text);
}

/** Shows the customer's requests; reloads the chat when an administrator has decided one. */
async function refreshRequests() {
  if (!session) return;
  const { ok, data } = await api("/chat/requests", { token: session.token });
  if (!ok) return;

  const items = data.requests.map((request) => {
    const item = el("li", null, `${request.id} · ${REQUEST_LABELS[request.type] ?? request.type} of ${request.orderId} · `);
    item.append(el("span", `badge ${request.status}`, request.status));
    return item;
  });
  $("request-list").replaceChildren(...items);
  $("requests").classList.toggle("hidden", items.length === 0);

  const statuses = data.requests.map((request) => `${request.id}:${request.status}`).join(",");
  // A decision adds a message on the server. Reloading now would wipe an answer that is still streaming.
  if (knownStatuses && statuses !== knownStatuses) {
    if (busy) reloadPending = true;
    else await loadHistory();
  }
  knownStatuses = statuses;
}

function signOut() {
  store.clear();
  session = null;
  render();
}

async function render() {
  const signedIn = Boolean(session);
  $("login").classList.toggle("hidden", signedIn);
  $("chat").classList.toggle("hidden", !signedIn);
  $("new-thread").classList.toggle("hidden", !signedIn);
  $("sign-out").classList.toggle("hidden", !signedIn);
  $("who").textContent = signedIn ? session.user.name : "";
  if (!signedIn) return;

  threadId = localStorage.getItem(threadKey());
  if (!threadId) newThread();
  knownStatuses = "";
  await loadHistory();
  await refreshRequests();
}

$("login").onsubmit = async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    const data = await signIn($("email").value, $("password").value);
    if (data.user.role !== "customer") throw new Error("This account is for the admin page.");
    session = data;
    store.save(session);
    $("password").value = "";
    await render();
  } catch (error) {
    $("login-error").textContent = error.message;
  }
};

$("composer").onsubmit = (event) => {
  event.preventDefault();
  const message = $("text").value.trim();
  if (!message || busy) return;
  $("text").value = "";
  addMessage("user", message);
  runTurn({ message });
};

$("new-thread").onclick = newThread;
$("sign-out").onclick = signOut;

for (const account of DEMO_ACCOUNTS) {
  const button = el("button", null, account.email);
  button.type = "button";
  button.onclick = () => {
    $("email").value = account.email;
    $("password").value = account.password;
  };
  $("demo-accounts").append(button);
}

const health = await api("/health");
if (!health.ok) {
  $("unavailable").classList.remove("hidden");
  $("send").disabled = true;
  $("text").disabled = true;
}

await render();
setInterval(refreshRequests, POLL_MS);
