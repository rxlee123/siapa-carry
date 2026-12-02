/**
 * Client-side helpers shared across pages.
 * Requests to /api send JSON or multipart and surface translated error replies.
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

  function showError(feedback, error, fallback) {
    feedback.textContent = error.userMessage || fallback;
  }

  function setupDevLogin(form) {
    const submit = form.querySelector("button[type=submit]");
    const feedback = form.querySelector("[data-dev-login-feedback]");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      feedback.textContent = "";
      try {
        const body = { ...Object.fromEntries(new FormData(form)), redirect: false };
        const { next } = await api("POST", form.action, body);
        window.location.assign(next);
      } catch (error) {
        showError(feedback, error, form.dataset.requestError);
        submit.disabled = false;
      }
    });
  }

  function setupGroupForm(form) {
    const submit = form.querySelector("button[type=submit]");
    const feedback = form.querySelector("[data-group-form-feedback]");
    const fileInput = form.querySelector("[data-brief-file]");
    const upload = form.querySelector("[data-brief-upload]");
    const brief = form.elements.namedItem("brief");
    const uploadFeedback = form.querySelector("[data-brief-feedback]");
    const fallback = form.dataset.requestError;

    upload.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files[0];
      if (!file || submit.disabled) return;
      submit.disabled = upload.disabled = brief.readOnly = true;
      uploadFeedback.textContent = "";
      try {
        const body = new FormData();
        body.append("file", file);
        const { text, truncated } = await api("POST", "/api/briefs/extract", body);
        brief.value = text;
        if (truncated) uploadFeedback.textContent = uploadFeedback.dataset.truncated;
      } catch (error) {
        showError(uploadFeedback, error, fallback);
      } finally {
        fileInput.value = "";
        submit.disabled = upload.disabled = brief.readOnly = false;
      }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = upload.disabled = true;
      feedback.textContent = "";
      const body = Object.fromEntries(new FormData(form));
      try {
        if (form.dataset.groupForm === "create") {
          const { id } = await api("POST", form.action, body);
          window.location.assign("/g/" + encodeURIComponent(id));
        } else {
          await api("PATCH", form.action, body);
          window.location.reload();
        }
      } catch (error) {
        showError(feedback, error, fallback);
        submit.disabled = upload.disabled = false;
      }
    });
    submit.disabled = upload.disabled = false;
  }

  function setupBriefToggle(page) {
    const brief = page.querySelector("[data-brief-text]");
    const toggle = page.querySelector("[data-brief-toggle]");
    if (!brief || !toggle) return;

    function resize() {
      brief.classList.add("is-collapsed");
      toggle.hidden = brief.scrollHeight <= brief.clientHeight;
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      brief.classList.toggle("is-collapsed", !toggle.hidden && !expanded);
    }

    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.textContent = expanded ? toggle.dataset.showLess : toggle.dataset.showMore;
      brief.classList.toggle("is-collapsed", !expanded);
    });
    resize();
    window.addEventListener("resize", resize);
  }

  function renderMembers(list, members, isLeader) {
    const rows = members.map((member) => {
      const row = document.createElement("li");
      row.className = "member-row";
      const name = document.createElement("span");
      name.textContent = member.displayName;
      row.append(name);
      if (member.role === "leader") {
        const role = document.createElement("small");
        role.className = "member-role";
        role.textContent = list.dataset.leader;
        name.append(role);
      } else if (isLeader) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "button button-secondary";
        remove.dataset.removeMember = member.id;
        remove.textContent = list.dataset.remove;
        row.append(remove);
      }
      return row;
    });
    list.replaceChildren(...rows);
  }

  function renderTasks(list, empty, tasks) {
    const rows = tasks.map((task) => {
      const row = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = task.title;
      row.append(title);
      if (task.description) {
        const description = document.createElement("p");
        description.textContent = task.description;
        row.append(description);
      }
      const status = document.createElement("small");
      status.className = "muted";
      status.textContent = list.dataset[task.status];
      row.append(status);
      return row;
    });
    list.replaceChildren(...rows);
    empty.hidden = tasks.length !== 0;
  }

  function setupGroupPage(page) {
    const path = page.dataset.groupPage;
    const fallback = page.dataset.requestError;
    const members = page.querySelector("[data-group-members]");
    const tasks = page.querySelector("[data-group-tasks]");
    const tasksEmpty = page.querySelector("[data-tasks-empty]");
    const memberFeedback = page.querySelector("[data-member-feedback]");
    let lastMembers;
    let lastTasks;
    let polling = false;
    let removing = false;

    async function refresh() {
      if (document.visibilityState !== "visible" || polling || removing) return;
      polling = true;
      try {
        const state = await api("GET", path + "/state");
        if (removing) return;
        const { viewer } = state;
        if (String(viewer.signedIn) !== page.dataset.signedIn ||
            String(viewer.isMember) !== page.dataset.isMember || String(viewer.isLeader) !== page.dataset.isLeader) {
          window.location.reload();
          return;
        }
        const nextMembers = JSON.stringify(state.members);
        const nextTasks = JSON.stringify(state.tasks);
        if (nextMembers !== lastMembers) renderMembers(members, state.members, viewer.isLeader);
        if (nextTasks !== lastTasks) renderTasks(tasks, tasksEmpty, state.tasks);
        lastMembers = nextMembers;
        lastTasks = nextTasks;
      } catch (error) {
        if (error.status === 404) window.location.reload();
      } finally {
        polling = false;
      }
    }

    page.querySelectorAll("[data-remove-member]").forEach((button) => { button.disabled = false; });
    members.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-remove-member]");
      if (!button || removing) return;
      removing = button.disabled = true;
      memberFeedback.textContent = "";
      try {
        await api("DELETE", path + "/members/" + encodeURIComponent(button.dataset.removeMember));
        window.location.reload();
      } catch (error) {
        showError(memberFeedback, error, fallback);
        removing = button.disabled = false;
      }
    });

    const join = page.querySelector("[data-group-join]");
    if (join) {
      const feedback = page.querySelector("[data-group-feedback]");
      join.disabled = false;
      join.addEventListener("click", async () => {
        join.disabled = true;
        feedback.textContent = "";
        try {
          await api("POST", path + "/join");
          window.location.reload();
        } catch (error) {
          showError(feedback, error, fallback);
          join.disabled = false;
        }
      });
    }

    const deleteForm = page.querySelector("[data-group-delete]");
    if (deleteForm) {
      const submit = deleteForm.querySelector("button[type=submit]");
      const feedback = deleteForm.querySelector("[data-delete-feedback]");
      submit.disabled = false;
      deleteForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        feedback.textContent = "";
        try {
          await api("DELETE", path, Object.fromEntries(new FormData(deleteForm)));
          window.location.assign("/");
        } catch (error) {
          showError(feedback, error, fallback);
          submit.disabled = false;
        }
      });
    }

    const copy = page.querySelector("[data-copy-link]");
    const link = page.querySelector("[data-group-link]");
    const copyFeedback = page.querySelector("[data-copy-feedback]");
    copy.disabled = false;
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(link.value);
        copyFeedback.textContent = copy.dataset.copied;
      } catch {
        link.focus();
        link.select();
        copyFeedback.textContent = copy.dataset.copyManually;
      }
    });

    setupBriefToggle(page);
    window.setInterval(refresh, 10_000);
    document.addEventListener("visibilitychange", refresh);
  }

  window.siapaCarry = { api, formatLocalTimes };

  document.addEventListener("DOMContentLoaded", () => {
    formatLocalTimes();
    const devLogin = document.querySelector("[data-dev-login]");
    if (devLogin) setupDevLogin(devLogin);
    const accountPage = document.querySelector("[data-account-page]");
    if (accountPage) setupAccountPage(accountPage);
    document.querySelectorAll("[data-group-form]").forEach(setupGroupForm);
    const groupPage = document.querySelector("[data-group-page]");
    if (groupPage) setupGroupPage(groupPage);
  });
})();
