/**
 * Client-side helpers shared across pages.
 * Requests to /api send JSON or multipart and surface translated error replies.
 */
(() => {
  async function api(method, url, body, sampleMember) {
    const headers = { Accept: "application/json" };
    if (sampleMember) headers["X-Sample-Member"] = sampleMember;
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
    const logoutForm = page.querySelector("[data-account-logout]");
    const logoutButton = logoutForm?.querySelector("button[type=submit]");

    if (logoutForm && logoutButton) {
      logoutForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (logoutButton.disabled) return;
        saveButton.disabled = deleteButton.disabled = logoutButton.disabled = true;
        deleteFeedback.textContent = "";
        try {
          await api("POST", logoutForm.action);
          window.location.assign("/");
        } catch (error) {
          deleteFeedback.textContent = error.userMessage || page.dataset.requestError;
          saveButton.disabled = deleteButton.disabled = logoutButton.disabled = false;
        }
      });
    }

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
    const locale = document.documentElement.lang || undefined;
    for (const el of root.querySelectorAll("time[data-local-time]")) {
      const iso = el.getAttribute("datetime");
      if (!iso) continue;
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) continue;
      el.textContent = new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
    }
  }

  /** Matches the server's due date format: a calendar date, read in UTC. */
  function formatDueDate(iso) {
    const lang = document.documentElement.lang;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang || undefined, {
      day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    }).format(date);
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

  function groupApi(page) {
    return (method, url, body) => api(method, url, body, page?.dataset.sampleMember);
  }

  function setupGroupForm(form) {
    const api = groupApi(form.closest("[data-group-page]"));
    const submit = form.querySelector("button[type=submit]");
    const feedback = form.querySelector("[data-group-form-feedback]");
    const fileInput = form.querySelector("[data-brief-file]");
    const upload = form.querySelector("[data-brief-upload]");
    const brief = form.elements.namedItem("brief");
    const uploadFeedback = form.querySelector("[data-brief-feedback]");
    const fallback = form.dataset.requestError;

    if (upload && fileInput) {
      upload.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files[0];
        if (!file || submit.disabled) return;
        submit.disabled = upload.disabled = brief.readOnly = true;
        uploadFeedback.textContent = uploadFeedback.dataset.extracting;
        try {
          const body = new FormData();
          body.append("file", file);
          const { text, truncated } = await api("POST", "/api/briefs/extract", body);
          brief.value = text;
          uploadFeedback.textContent = truncated ? uploadFeedback.dataset.truncated : "";
        } catch (error) {
          showError(uploadFeedback, error, fallback);
        } finally {
          fileInput.value = "";
          submit.disabled = upload.disabled = brief.readOnly = false;
        }
      });
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      if (upload) upload.disabled = true;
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
        submit.disabled = false;
        if (upload) upload.disabled = false;
      }
    });
    submit.disabled = false;
    if (upload) upload.disabled = false;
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

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderEffort(page, effort) {
    const bar = page.querySelector("[data-effort-bar]");
    const legend = page.querySelector("[data-effort-legend]");
    const svg = (tag) => document.createElementNS("http://www.w3.org/2000/svg", tag);
    page.querySelector("[data-effort-total]").textContent = effort.totalLabel;
    bar.toggleAttribute("hidden", effort.totalEffort === 0);
    const makeRect = (segment, className) => {
      const rect = svg("rect");
      for (const [name, value] of Object.entries({ class: className, x: segment.x, y: 0, width: segment.width, height: 20 })) {
        rect.setAttribute(name, value);
      }
      return rect;
    };
    bar.querySelector("[data-effort-segments]").replaceChildren(...effort.segments.flatMap((segment) => {
      const rect = makeRect(segment, segment.className);
      const title = svg("title");
      title.textContent = segment.label;
      rect.append(title);
      if (!segment.hatched) return [rect];
      const hatch = makeRect(segment, "effort-hatch-overlay");
      hatch.setAttribute("aria-hidden", "true");
      return [rect, hatch];
    }));
    const entry = (name, label, color) => {
      const item = element("li");
      const swatch = element("span", `effort-swatch ${color}`);
      swatch.setAttribute("aria-hidden", "true");
      const description = element("div");
      description.append(element("strong", null, name), element("span", null, label));
      item.append(swatch, description);
      return item;
    };
    legend.replaceChildren(
      ...effort.members.map((member) => entry(member.displayName, member.label, `effort-color-${member.colorIndex}`)),
      entry(legend.dataset.unclaimed, effort.unclaimedLabel, "effort-open"),
    );
  }

  function renderEvents(page, events) {
    const list = page.querySelector("[data-group-events]");
    list.replaceChildren(...events.map((event) => {
      const row = element("li");
      const time = element("time", "muted", event.createdAt);
      time.dateTime = event.createdAt;
      time.dataset.localTime = "";
      row.append(event.message, " · ", time);
      return row;
    }));
    page.querySelector("[data-events-empty]").hidden = events.length !== 0;
    formatLocalTimes(list);
  }

  function taskButton(action, label, position) {
    const button = element("button", "button button-secondary", label);
    button.type = "button";
    button.dataset.taskAction = action;
    if (position !== undefined) button.dataset.position = position;
    return button;
  }

  function renderTaskRow(row, task, index, length, isLeader, labels, colorIndex) {
    const title = element("strong", "task-title");
    const titleText = element("span", null, task.title);
    titleText.dataset.taskTitle = "";
    title.append(titleText);
    const description = element("p", "task-description", task.description);
    description.dataset.taskDescription = "";
    const meta = element("div", "task-meta");
    meta.append(element("small", "task-badge", task.effortLabel),
      element("small", `task-badge task-status-${task.status}`, task.statusLabel), element("small", null, task.holderLabel));
    const actions = element("div", "actions");
    for (const action of task.actions) {
      if (action !== "finish") actions.append(taskButton(action, labels[action]));
    }
    if (isLeader) {
      actions.append(taskButton("edit", labels.edit), taskButton("assign", labels.assign));
      if (index > 0) actions.append(taskButton("move", labels.moveUp, index - 1));
      if (index < length - 1) actions.append(taskButton("move", labels.moveDown, index + 1));
      actions.append(taskButton("delete", labels.delete));
    }
    row.className = colorIndex === undefined ? "task-row" : `task-row effort-color-${colorIndex}`;
    row.dataset.taskId = task.id;
    row.dataset.effort = task.effort;
    row.dataset.status = task.status;
    row.dataset.holder = task.holderMemberId ?? "";
    const evidenceUrl = task.evidenceUrl || "";
    const link = task.status === "done" && evidenceUrl ? evidenceLink(evidenceUrl, labels) : null;
    const mode = task.actions.includes("finish") ? "finish"
      : task.status === "done" && (isLeader || task.actions.includes("reopen")) ? "evidence" : null;
    const existingForm = row.querySelector("[data-task-form]");
    const retained = mode && existingForm?.dataset.taskForm === mode ? existingForm : null;
    const editor = retained?.closest("[data-task-evidence-editor]") || retained;
    // Polling can refresh the saved value without erasing a Member's unsaved edit.
    if (retained) {
      const input = retained.elements.evidenceUrl;
      const dirty = input.value !== input.defaultValue;
      if (input.defaultValue !== evidenceUrl) {
        input.defaultValue = evidenceUrl;
        if (!dirty) input.value = evidenceUrl;
      }
    }
    for (const child of Array.from(row.children)) {
      if (child !== editor) child.remove();
    }
    row.prepend(title, ...(task.description ? [description] : []), meta, ...(link ? [link] : []),
      ...(actions.childElementCount ? [actions] : []));
    if (mode && !editor) row.append(evidenceEditor(mode, evidenceUrl, labels));
  }

  function evidenceLink(url, labels) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const link = element("a", null, labels.evidenceLink);
    link.href = parsed.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer nofollow ugc";
    const wrapper = element("span", "evidence-link");
    wrapper.append(link, " ", element("small", "muted", labels.evidenceSelfReported));
    return wrapper;
  }

  function evidenceEditor(mode, url, labels) {
    const form = element("form", "task-evidence-form");
    form.method = "post";
    form.dataset.taskForm = mode;
    const label = element("label", "field");
    const input = element("input");
    input.name = "evidenceUrl";
    input.inputMode = "url";
    input.maxLength = 500;
    input.defaultValue = url;
    label.append(element("span", null, labels.evidenceOptional), input);
    const fileLabel = element("label", "field");
    const fileInput = element("input");
    fileInput.type = "file";
    fileInput.name = "evidenceFile";
    fileInput.accept = ".pdf,.docx,.pptx,.xlsx,.zip,.txt,.md,.csv,image/png,image/jpeg,image/webp";
    fileLabel.append(element("span", null, labels.evidenceFile || ""), fileInput);
    const submit = element("button", "button button-primary", mode === "finish" ? labels.finish : labels.saveEvidence);
    submit.type = "submit";
    const feedback = element("p", "form-feedback");
    feedback.dataset.taskEvidenceFeedback = "";
    feedback.setAttribute("role", "status");
    form.append(label, fileLabel, submit, feedback);
    if (mode === "finish") return form;
    const details = element("details", "task-evidence-editor");
    details.dataset.taskEvidenceEditor = "";
    details.append(element("summary", null, labels.editEvidence), form);
    return details;
  }

  function applyTaskFilter(section) {
    const filter = section.querySelector("[data-task-filter]");
    const list = section.querySelector("[data-group-tasks]");
    const emptyFilter = section.querySelector("[data-tasks-filter-empty]");
    const rows = Array.from(list.children);
    const wrapper = filter?.closest(".task-filter");
    if (wrapper) wrapper.hidden = rows.length === 0;
    const value = filter ? filter.value : "all";
    let visible = 0;
    for (const row of rows) {
      const holder = row.dataset.holder || "";
      const matches = value === "all" || (value === "unclaimed" ? !holder : holder === value);
      row.hidden = !matches;
      if (matches) visible++;
    }
    if (emptyFilter) emptyFilter.hidden = rows.length === 0 || visible > 0;
  }

  function renderTasks(section, tasks, isLeader, members = []) {
    const list = section.querySelector("[data-group-tasks]");
    const colors = new Map(members.map((member, index) => [member.id, index]));
    const rows = new Map(Array.from(list.children, (row) => [Number(row.dataset.taskId), row]));
    const focused = document.activeElement;
    tasks.forEach((task, index) => {
      const row = rows.get(task.id) || element("li", "task-row");
      rows.delete(task.id);
      const colorIndex = task.holderMemberId == null ? undefined : colors.get(task.holderMemberId);
      const data = JSON.stringify([task, index, tasks.length, colorIndex]);
      if (row.dataset.rendered !== data) {
        renderTaskRow(row, task, index, tasks.length, isLeader, section.dataset, colorIndex);
        row.dataset.rendered = data;
      }
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
    });
    for (const row of rows.values()) row.remove();
    if (focused !== document.activeElement && list.contains(focused)) focused.focus({ preventScroll: true });
    section.querySelector("[data-tasks-empty]").hidden = tasks.length !== 0;
    applyTaskFilter(section);
  }

  function setupTaskControls(section, path, mutate, api) {
    const labels = section.dataset;
    const feedback = section.querySelector("[data-task-feedback]");
    const notices = section.querySelector("[data-task-notices]");
    const editors = new Map(Array.from(section.querySelectorAll("[data-task-editor]"), (form) => [form.dataset.taskEditor, form]));
    let editor;
    let opener;
    const taskPath = (id) => "/api/tasks/" + encodeURIComponent(id);
    const act = (id, action, body) => api("POST", `${taskPath(id)}/${action}`, body);

    function offerUndo(id, action) {
      const notice = element("div", "task-notice");
      const message = element("span", null, action === "release" ? labels.released : labels.reopened);
      message.setAttribute("role", "status");
      const button = element("button", "button button-secondary", labels.undo);
      button.type = "button";
      const timer = window.setTimeout(() => notice.remove(), 5000);
      button.addEventListener("click", () => void mutate(button, feedback, async () => {
        window.clearTimeout(timer);
        notice.remove();
        await act(id, action === "release" ? "claim" : "finish");
      }));
      notice.append(message, button);
      notices.append(notice);
    }

    function closeEditor(restoreFocus = false) {
      if (!editor) return;
      editor.hidden = true;
      editor = undefined;
      if (restoreFocus && opener?.isConnected) opener.focus();
      opener = undefined;
    }

    function syncHolder(form) {
      const open = form.elements.status.value === "open";
      form.elements.holderMemberId.disabled = open;
      form.elements.holderMemberId.required = !open;
    }

    function openEditor(mode, row, button) {
      if (mode === "create" && editor && editor === editors.get(mode)) {
        editor.elements.namedItem("title").focus();
        return;
      }
      if (editor && !window.confirm(labels.discard)) return;
      closeEditor();
      editor = editors.get(mode);
      opener = button;
      editor.reset();
      editor.dataset.taskId = row?.dataset.taskId ?? "";
      editor.querySelector("[data-task-editor-feedback]").textContent = "";
      if (row) editor.querySelector("[data-task-editor-title]").textContent = row.querySelector("[data-task-title]").textContent;
      if (mode === "edit") {
        editor.elements.title.value = row.querySelector("[data-task-title]").textContent;
        editor.elements.description.value = row.querySelector("[data-task-description]")?.textContent ?? "";
        editor.elements.effort.value = row.dataset.effort;
      } else if (mode === "assign") {
        editor.elements.status.value = row.dataset.status;
        editor.elements.holderMemberId.value = row.dataset.holder;
        syncHolder(editor);
      }
      editor.hidden = false;
      (editor.elements.namedItem(mode === "assign" ? "status" : "title")).focus();
    }

    section.querySelectorAll("button[disabled]").forEach((button) => { button.disabled = false; });
    const createButton = section.querySelector("[data-task-action=create]");
    const createEditor = editors.get("create");
    if (createEditor && !createEditor.hidden) {
      editor = createEditor;
      opener = createButton;
    }
    section.addEventListener("click", (event) => {
      if (event.target.closest("[data-task-cancel]")) {
        closeEditor(true);
        return;
      }
      const button = event.target.closest("[data-task-action]");
      if (!button) return;
      const action = button.dataset.taskAction;
      const row = button.closest("[data-task-id]");
      if (editors.has(action)) {
        openEditor(action, row, button);
        return;
      }
      if (action === "delete" && !window.confirm(labels.confirmDelete)) return;
      const id = row.dataset.taskId;
      void mutate(button, feedback, async () => {
        if (action === "delete") {
          await api("DELETE", taskPath(id));
          if (editor?.dataset.taskId === id) closeEditor();
        } else if (action === "move") {
          await api("PATCH", taskPath(id), { position: Number(button.dataset.position) });
        } else {
          await act(id, action);
          if (action === "release" || action === "reopen") offerUndo(id, action);
        }
      });
    });

    section.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.target;
      const button = event.submitter || form.querySelector("button[type=submit]");
      const body = Object.fromEntries(new FormData(form));
      const mode = form.dataset.taskEditor;
      if (mode) {
        const id = form.dataset.taskId;
        const formFeedback = form.querySelector("[data-task-editor-feedback]");
        void mutate(button, formFeedback, async () => {
          if (mode === "assign") {
            await act(id, "assign", { status: body.status, holderMemberId: body.holderMemberId ? Number(body.holderMemberId) : null });
          } else {
            body.effort = Number(body.effort);
            if (mode === "create") await api("POST", path + "/tasks", body);
            else await api("PATCH", taskPath(id), body);
          }
          if (editor === form && editor.dataset.taskId === id) closeEditor(true);
        });
      } else if (form.dataset.taskForm) {
        const id = form.closest("[data-task-id]").dataset.taskId;
        const fileInput = form.elements.evidenceFile;
        const file = fileInput?.files?.[0];
        let evidenceUrl = body.evidenceUrl.trim();
        const formFeedback = form.querySelector("[data-task-evidence-feedback]");
        void mutate(button, formFeedback, async () => {
          if (file) {
            if (labels.evidenceUploading) formFeedback.textContent = labels.evidenceUploading;
            const uploadData = new FormData();
            uploadData.append("file", file);
            const uploaded = await api("POST", `${taskPath(id)}/evidence-file`, uploadData);
            evidenceUrl = uploaded.url;
            fileInput.value = "";
          }
          if (form.dataset.taskForm === "finish") {
            await act(id, "finish", { evidenceUrl });
          } else {
            await api("PATCH", `${taskPath(id)}/evidence`, { evidenceUrl });
            const input = form.elements.evidenceUrl;
            input.defaultValue = evidenceUrl;
            input.value = evidenceUrl;
            formFeedback.textContent = labels.evidenceSaved;
          }
        });
      }
    });

    const assignment = editors.get("assign");
    assignment?.elements.status.addEventListener("change", () => syncHolder(assignment));
    const filterSelect = section.querySelector("[data-task-filter]");
    filterSelect?.addEventListener("change", () => applyTaskFilter(section));
    applyTaskFilter(section);
    return {
      openManualEntry() {
        if (createEditor) openEditor("create", null, createButton);
      },
      updateHolderOptions(members) {
        const option = (value, text) => {
          const node = element("option", null, text);
          node.value = value;
          return node;
        };
        if (assignment) {
          const select = assignment.elements.holderMemberId;
          const current = select.value;
          select.replaceChildren(option("", select.dataset.noHolder), ...members.map((member) => option(member.id, member.displayName)));
          select.value = current;
          if (select.selectedIndex < 0) select.value = "";
        }
        if (filterSelect) {
          const current = filterSelect.value;
          filterSelect.replaceChildren(
            option("all", filterSelect.dataset.filterAll),
            option("unclaimed", filterSelect.dataset.filterUnclaimed),
            ...members.map((member) => option(member.id, member.displayName)),
          );
          filterSelect.value = current;
          if (filterSelect.selectedIndex < 0) filterSelect.value = "all";
          applyTaskFilter(section);
        }
      },
    };
  }

  function setupLecturerLink(page, path, mutate) {
    const banner = page.querySelector("[data-lecturer-banner]");
    const dismiss = page.querySelector("[data-lecturer-dismiss]");
    const prompt = page.querySelector("[data-lecturer-prompt]");
    const opened = page.querySelector("[data-lecturer-opened]");
    const unopened = page.querySelector("[data-lecturer-unopened]");
    const time = opened?.querySelector("time");
    const toggle = page.querySelector("[data-lecturer-toggle]");
    const field = page.querySelector("[data-lecturer-url-field]");
    const link = page.querySelector("[data-lecturer-url]");
    const copy = page.querySelector("[data-lecturer-copy]");
    const feedback = page.querySelector("[data-lecturer-feedback]");

    if (dismiss) {
      const promptFeedback = page.querySelector("[data-lecturer-prompt-feedback]");
      dismiss.disabled = false;
      dismiss.addEventListener("click", () => void mutate(dismiss, promptFeedback, async () => {
        await api("POST", path + "/lecturer-prompt/dismiss");
        prompt.hidden = true;
      }));
    }
    if (toggle) {
      toggle.disabled = copy.disabled = false;
      toggle.addEventListener("click", () => void mutate(toggle, feedback, () =>
        api("POST", path + "/lecturer-link", { on: toggle.dataset.on !== "true" })));
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(link.value);
          feedback.textContent = copy.dataset.copied;
        } catch {
          link.focus();
          link.select();
          feedback.textContent = copy.dataset.copyManually;
        }
      });
    }

    return ({ on, lastOpenedAt, showNamePrompt, url }) => {
      if (banner) {
        banner.hidden = !on;
        prompt.hidden = !showNamePrompt;
        opened.hidden = !lastOpenedAt;
        unopened.hidden = Boolean(lastOpenedAt);
        if (time.getAttribute("datetime") !== lastOpenedAt) {
          if (lastOpenedAt) time.dateTime = lastOpenedAt;
          else time.removeAttribute("datetime");
          time.textContent = lastOpenedAt ?? "";
          formatLocalTimes(opened);
        }
      }
      if (toggle) {
        toggle.dataset.on = String(on);
        toggle.textContent = on ? toggle.dataset.turnOff : toggle.dataset.turnOn;
        field.hidden = copy.hidden = !url;
        if (link.value !== (url ?? "")) link.value = url ?? "";
      }
    };
  }

  function setupGroupPage(page) {
    const api = groupApi(page);
    const path = page.dataset.groupPage;
    const fallback = page.dataset.requestError;
    const members = page.querySelector("[data-group-members]");
    const taskSection = page.querySelector("[data-task-section]");
    const memberFeedback = page.querySelector("[data-member-feedback]");
    const panels = new Map();
    let refreshId = 0;
    let polling = false;
    let mutating = false;

    async function refresh(force = false) {
      if (mutating || (!force && (document.visibilityState !== "visible" || polling))) return;
      const id = ++refreshId;
      polling = true;
      try {
        const state = await api("GET", path + "/state");
        if (id !== refreshId || mutating) return;
        const { viewer } = state;
        if (String(viewer.signedIn) !== page.dataset.signedIn ||
            String(viewer.isMember) !== page.dataset.isMember || String(viewer.isLeader) !== page.dataset.isLeader) {
          window.location.reload();
          return;
        }
        const update = (key, value, render) => {
          const next = JSON.stringify(value);
          if (panels.get(key) !== next) render();
          panels.set(key, next);
        };
        update("group", state.group, () => {
          const titleEl = page.querySelector("[data-group-title]");
          if (titleEl) titleEl.textContent = state.group.title;
          const dueEl = page.querySelector("[data-group-due-date]");
          if (dueEl) {
            dueEl.setAttribute("datetime", state.group.dueDate);
            dueEl.textContent = formatDueDate(state.group.dueDate);
          }
          const briefEl = page.querySelector("[data-brief-text]");
          const briefEmpty = page.querySelector("[data-brief-empty]");
          const briefToggle = page.querySelector("[data-brief-toggle]");
          const hasBrief = Boolean(state.group.brief);
          if (briefEl) {
            briefEl.textContent = state.group.brief;
            briefEl.hidden = !hasBrief;
          }
          if (briefEmpty) briefEmpty.hidden = hasBrief;
          if (briefToggle && !hasBrief) briefToggle.hidden = true;
        });
        update("members", state.members, () => {
          renderMembers(members, state.members, viewer.isLeader);
          taskControls.updateHolderOptions(state.members);
        });
        update("tasks", [state.tasks, state.members], () => renderTasks(taskSection, state.tasks, viewer.isLeader, state.members));
        update("effort", state.effort, () => renderEffort(page, state.effort));
        update("splitSummary", state.splitSummary, () => {
          const summary = taskSection.querySelector("[data-split-summary]");
          summary.hidden = !state.splitSummary;
          summary.textContent = state.splitSummary ?? "";
        });
        update("events", state.events, () => renderEvents(page, state.events));
        update("lecturerLink", state.lecturerLink, () => renderLecturerLink(state.lecturerLink));
        update("ai", state.ai.isRedraft, () => {
          if (draftButton) setDraftLabel(state.ai.isRedraft);
        });
      } catch (error) {
        if (id === refreshId && !mutating) {
          if (error.code === "invalid_sample_member") window.location.replace(window.location.pathname);
          else if (error.status === 404) window.location.reload();
        }
      } finally {
        if (id === refreshId) polling = false;
      }
    }

    async function mutate(button, feedback, run) {
      if (mutating) return;
      mutating = button.disabled = true;
      feedback.textContent = "";
      try {
        await run();
      } catch (error) {
        showError(feedback, error, fallback);
      } finally {
        mutating = button.disabled = false;
        // Supersede any poll started before the mutation, even after a conflict.
        void refresh(true);
      }
    }

    const renderLecturerLink = setupLecturerLink(page, path, mutate);
    const taskControls = setupTaskControls(taskSection, path, mutate, api);
    const switcher = page.querySelector("[data-sample-switcher]");
    switcher?.addEventListener("submit", (event) => {
      // Don't change actors while a Claim or other Task change is still being saved.
      if (mutating) event.preventDefault();
    });
    const splitButton = taskSection.querySelector("[data-group-split]");
    if (splitButton) {
      const feedback = taskSection.querySelector("[data-task-feedback]");
      splitButton.addEventListener("click", () => void mutate(splitButton, feedback, () => api("POST", path + "/split")));
    }
    const draftButton = taskSection.querySelector("[data-task-draft]");
    function setDraftLabel(isRedraft) {
      draftButton.dataset.isRedraft = String(isRedraft);
      draftButton.textContent = isRedraft ? draftButton.dataset.redraft : draftButton.dataset.draft;
    }
    if (draftButton) {
      const feedback = taskSection.querySelector("[data-draft-feedback]");
      draftButton.addEventListener("click", () => void mutate(draftButton, feedback, async () => {
        draftButton.textContent = draftButton.dataset.drafting;
        try {
          await api("POST", path + "/draft");
          setDraftLabel(true);
        } catch (error) {
          setDraftLabel(draftButton.dataset.isRedraft === "true");
          showError(feedback, error, draftButton.dataset.error);
          taskControls.openManualEntry();
        }
      }));
    }
    page.querySelectorAll("[data-remove-member]").forEach((button) => { button.disabled = false; });
    members.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-member]");
      if (button) void mutate(button, memberFeedback, () => api("DELETE", path + "/members/" + encodeURIComponent(button.dataset.removeMember)));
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
    document.addEventListener("visibilitychange", () => refresh());
  }

  function setupReceiptActions(actions) {
    const copy = actions.querySelector("[data-copy-receipt]");
    const print = actions.querySelector("[data-print-receipt]");
    const feedback = actions.querySelector("[data-receipt-feedback]");
    const field = actions.querySelector("[data-receipt-copy-field]");
    const text = actions.querySelector("[data-receipt-text]");
    copy.disabled = print.disabled = false;

    copy.addEventListener("click", async () => {
      feedback.textContent = "";
      try {
        await navigator.clipboard.writeText(text.value);
        field.hidden = true;
        feedback.textContent = copy.dataset.copied;
      } catch {
        field.hidden = false;
        text.focus();
        text.select();
        feedback.textContent = copy.dataset.copyManually;
      }
    });
    print.addEventListener("click", () => window.print());
  }

  window.siapaCarry = { api, formatLocalTimes };

  function setupThemeToggle(button) {
    const root = document.documentElement;
    const prefersDark = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : prefersDark());
    const sync = () => {
      const dark = isDark();
      const nextLabel = dark ? button.dataset.labelLight : button.dataset.labelDark;
      button.setAttribute("aria-pressed", String(dark));
      if (nextLabel) {
        button.setAttribute("aria-label", nextLabel);
        button.title = nextLabel;
      }
    };
    sync();
    button.addEventListener("click", () => {
      const next = isDark() ? "light" : "dark";
      root.dataset.theme = next;
      document.cookie = `theme=${next};path=/;max-age=31536000;samesite=lax`;
      sync();
    });
  }

  function setupSettingsMenu(menu) {
    const root = document.documentElement;
    const toggles = Array.from(document.querySelectorAll("[data-tutorial-toggle]"));
    const isHidden = () => root.dataset.hideTutorial === "1";
    const sync = () => {
      const hidden = isHidden();
      toggles.forEach((toggle) => toggle.setAttribute("aria-checked", String(hidden)));
    };
    sync();
    toggles.forEach((toggle) => {
      toggle.addEventListener("click", () => {
        const next = !isHidden();
        if (next) root.dataset.hideTutorial = "1";
        else delete root.dataset.hideTutorial;
        document.cookie = `hide_tutorial=${next ? "1" : "0"};path=/;max-age=31536000;samesite=lax`;
        sync();
      });
    });
    document.addEventListener("click", (event) => {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menu.open) {
        menu.open = false;
        menu.querySelector("summary")?.focus();
      }
    });
  }

  function setupLanguageSwitch(langSwitch) {
    const current = langSwitch.dataset.currentLang;
    langSwitch.querySelectorAll("[data-lang]").forEach((option) => {
      option.disabled = option.dataset.lang === current;
      option.addEventListener("click", () => {
        // One year, then reload so server-rendered text and `lang` re-render.
        document.cookie = `lang=${encodeURIComponent(option.dataset.lang)};path=/;max-age=31536000;samesite=lax`;
        window.location.reload();
      });
    });
  }

  function setupSampleStart(form) {
    const submit = form.querySelector("button[type=submit]");
    const feedback = form.closest("section")?.querySelector("[data-sample-feedback]");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      if (feedback) feedback.textContent = "";
      try {
        const { id } = await api("POST", form.action);
        window.location.assign("/g/" + encodeURIComponent(id));
      } catch (error) {
        if (feedback) showError(feedback, error, form.dataset.requestError);
        submit.disabled = false;
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    formatLocalTimes();
    const themeToggle = document.querySelector("[data-theme-toggle]");
    if (themeToggle) setupThemeToggle(themeToggle);
    const settingsMenu = document.querySelector("[data-settings-menu]");
    if (settingsMenu) setupSettingsMenu(settingsMenu);
    const langSwitch = document.querySelector("[data-language-switch]");
    if (langSwitch) setupLanguageSwitch(langSwitch);
    const sampleStart = document.querySelector("[data-sample-start]");
    if (sampleStart) setupSampleStart(sampleStart);
    const devLogin = document.querySelector("[data-dev-login]");
    if (devLogin) setupDevLogin(devLogin);
    const accountPage = document.querySelector("[data-account-page]");
    if (accountPage) setupAccountPage(accountPage);
    document.querySelectorAll("[data-group-form]").forEach(setupGroupForm);
    const groupPage = document.querySelector("[data-group-page]");
    if (groupPage) setupGroupPage(groupPage);
    const receiptActions = document.querySelector("[data-receipt-actions]");
    if (receiptActions) setupReceiptActions(receiptActions);
  });
})();
