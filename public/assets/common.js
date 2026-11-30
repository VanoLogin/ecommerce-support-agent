// Helpers shared by the chat and admin pages.

/** Creates an element. Text is always set as text, never as HTML. */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

/** Session kept for the browser tab, separately for each page. */
export function sessionStore(name) {
  const key = `login_net.${name}`;
  return {
    load() {
      try {
        return JSON.parse(sessionStorage.getItem(key) ?? "null");
      } catch {
        return null;
      }
    },
    save: (session) => sessionStorage.setItem(key, JSON.stringify(session)),
    clear: () => sessionStorage.removeItem(key),
  };
}

/** JSON request. Resolves to { status, ok, data } and never throws on HTTP errors. */
export async function api(path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok, data };
}

/** Signs in and returns { token, user }, or throws with a readable message. */
export async function signIn(email, password) {
  const { ok, data } = await api("/auth/login", { method: "POST", body: { email, password } });
  if (!ok) throw new Error(data.error === "invalid_credentials" ? "Wrong e-mail or password." : "Sign-in failed.");
  return data;
}

/** Reads a server-sent event stream from a fetch response. */
export async function* readEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let end;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) yield { event, data: JSON.parse(data) };
    }
  }
}
