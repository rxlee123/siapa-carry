/**
 * Client-side helpers shared across pages.
 * All requests to /api send JSON and surface translated `{ error: { code, message } }` replies.
 */
(() => {
  async function api(method, url, body) {
    const headers = { Accept: "application/json" };
    const init = { method, headers, credentials: "same-origin" };
    if (body !== undefined) {
      if (body instanceof FormData) {
        init.body = body;
      } else {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
    } else if (method !== "GET" && method !== "HEAD" && method !== "DELETE") {
      headers["Content-Type"] = "application/json";
      init.body = "{}";
    }

    const res = await fetch(url, init);
    const contentType = res.headers.get("content-type") || "";
    const data = contentType.includes("application/json") ? await res.json() : null;
    if (!res.ok) {
      const err = new Error(data?.error?.message || `Request failed (${res.status})`);
      err.userMessage = data?.error?.message;
      err.code = data?.error?.code || "request_failed";
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function setupAccountPage(page) {
    const renameForm = page.querySelector("[data-account-rename]");
    const saveButton = renameForm.querySelector("button[type=submit]");
    const renameFeedback = renameForm.querySelector("[data-account-feedback]");
    const nameInput = renameForm.elements.namedItem("displayName");
    const deleteButton = page.querySelector("[data-account-delete]");
    const deleteFeedback = deleteButton.parentElement.querySelector("[data-account-feedback]");

    renameForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      saveButton.disabled = deleteButton.disabled = true;
      renameFeedback.textContent = "";
      try {
        const { account } = await api("PATCH", "/api/me", { displayName: nameInput.value });
        nameInput.value = account.displayName;
        document.querySelector("[data-account-name]").textContent = account.displayName;
        renameFeedback.textContent = renameForm.dataset.saved;
      } catch (error) {
        renameFeedback.textContent = error.userMessage || page.dataset.requestError;
      } finally {
        saveButton.disabled = deleteButton.disabled = false;
      }
    });

    deleteButton.addEventListener("click", async () => {
      if (!window.confirm(deleteButton.dataset.confirm)) return;
      saveButton.disabled = deleteButton.disabled = true;
      deleteFeedback.textContent = "";
      try {
        await api("DELETE", "/api/me");
        window.location.assign("/");
      } catch (error) {
        deleteFeedback.textContent = error.userMessage || page.dataset.requestError;
        saveButton.disabled = deleteButton.disabled = false;
      }
    });

    saveButton.disabled = deleteButton.disabled = false;
  }

  function formatLocalTimes(root = document) {
    for (const el of root.querySelectorAll("time[data-local-time]")) {
      const iso = el.getAttribute("datetime");
      if (!iso) continue;
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) continue;
      el.textContent = new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
    }
  }

  window.siapaCarry = { api, formatLocalTimes };

  document.addEventListener("DOMContentLoaded", () => {
    formatLocalTimes();
    const accountPage = document.querySelector("[data-account-page]");
    if (accountPage) setupAccountPage(accountPage);
  });
})();
