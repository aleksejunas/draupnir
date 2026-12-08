// Optional vim-style keyboard navigation. Off by default and stored per device,
// so touch/mouse users never meet it. Uses helpers defined in app.js at runtime.

const Vim = {
  enabled: localStorage.getItem("draupnir-vim") === "1",
  selected: {}, // data-nav key per tab
  selectedIndex: {}, // position per tab, for when the selected row is gone
  pending: "",
  pendingTimer: null,

  init() {
    const toggle = document.getElementById("vimToggle");
    toggle.checked = this.enabled;
    toggle.addEventListener("change", () => this.setEnabled(toggle.checked));
    document.getElementById("vimHelpBtn").addEventListener("click", () => this.showHelp());
    document.getElementById("closeHelpBtn").addEventListener("click", () =>
      document.getElementById("helpDialog").close());
    document.addEventListener("keydown", (e) => this.onKey(e));
    document.addEventListener("focusin", () => this.updateMode());
    document.addEventListener("focusout", () => setTimeout(() => this.updateMode(), 0));
    this.setEnabled(this.enabled);
  },

  setEnabled(on) {
    this.enabled = on;
    localStorage.setItem("draupnir-vim", on ? "1" : "0");
    document.body.classList.toggle("vim-on", on);
    this.afterRender();
    this.updateMode();
  },

  // ---- Selection ----

  rows() {
    // Rows in folded cards and closed sections are not on screen: skip them
    return [...document.querySelectorAll(`#view-${currentTab} [data-nav]`)].filter((n) => n.getClientRects().length);
  },

  current() {
    const key = this.selected[currentTab];
    return key ? document.querySelector(`#view-${currentTab} [data-nav="${CSS.escape(key)}"]`) : null;
  },

  // Re-apply the highlight after a re-render; if the row is gone (e.g. a missing
  // amount was filled in), keep the same position in the list
  afterRender() {
    for (const n of document.querySelectorAll(".kb-selected")) n.classList.remove("kb-selected");
    if (!this.enabled) return;
    const rows = this.rows();
    if (!rows.length) return;
    let node = this.current();
    if (!node) {
      node = rows[Math.min(this.selectedIndex[currentTab] ?? 0, rows.length - 1)];
      this.selected[currentTab] = node.dataset.nav;
    }
    this.selectedIndex[currentTab] = rows.indexOf(node);
    node.classList.add("kb-selected");
  },

  select(index) {
    const rows = this.rows();
    if (!rows.length) return;
    this.selectNode(rows[Math.max(0, Math.min(index, rows.length - 1))]);
  },

  selectNode(node) {
    this.selected[currentTab] = node.dataset.nav;
    this.afterRender();
    this.reveal(node);
  },

  // The top row scrolls the page to the very top, so the filter, titles and
  // category header above it come back into view. Otherwise scroll just enough,
  // keeping the margin from [data-nav] { scroll-margin } as context.
  reveal(node) {
    const top = node.getBoundingClientRect().top;
    const isTopRow = !this.rows().some((row) => row.getBoundingClientRect().top < top - 1);
    if (isTopRow) window.scrollTo({ top: 0 });
    else node.scrollIntoView({ block: "nearest" });
  },

  // Navigation follows the layout on screen, not the DOM order: with two
  // columns, j/k stay in the current column and h/l jump across.
  // Rows in the same column are the ones that overlap horizontally.
  move(steps) {
    let node = this.current();
    if (!node) return this.select(0);
    const dir = Math.sign(steps);
    for (let n = 0; n < Math.abs(steps); n++) {
      const cur = node.getBoundingClientRect();
      let best = null;
      let bestTop = dir > 0 ? Infinity : -Infinity;
      for (const row of this.rows()) {
        if (row === node) continue;
        const r = row.getBoundingClientRect();
        if (r.right <= cur.left || r.left >= cur.right) continue; // other column
        if (dir > 0 ? r.top > cur.top && r.top < bestTop : r.top < cur.top && r.top > bestTop) {
          best = row;
          bestTop = r.top;
        }
      }
      if (!best) break;
      node = best;
    }
    this.selectNode(node);
  },

  // Nearest column to the left/right, then the row closest in height
  moveSideways(dir) {
    const node = this.current();
    if (!node) return this.select(0);
    const cur = node.getBoundingClientRect();
    const curMid = (cur.top + cur.bottom) / 2;
    const candidates = this.rows()
      .map((row) => ({ row, r: row.getBoundingClientRect() }))
      .filter(({ r }) => (dir > 0 ? r.left >= cur.right : r.right <= cur.left));
    if (!candidates.length) return;
    const edge = (r) => (dir > 0 ? r.left : -r.right);
    const nearest = Math.min(...candidates.map(({ r }) => edge(r)));
    const column = candidates.filter(({ r }) => edge(r) - nearest < 40);
    const dist = ({ r }) => Math.abs((r.top + r.bottom) / 2 - curMid);
    column.sort((a, b) => dist(a) - dist(b));
    this.selectNode(column[0].row);
  },

  selectedItem() {
    const id = this.current()?.dataset.item;
    return id ? Store.item(id) : null;
  },

  // ---- Modes ----

  isTyping(node = document.activeElement) {
    return !!node && (node.matches?.("input, select, textarea") || node.isContentEditable);
  },

  updateMode() {
    const badge = document.getElementById("vimMode");
    const insert = this.isTyping() || document.querySelector("dialog[open]");
    badge.textContent = insert ? "INSERT" : "NORMAL";
    badge.classList.toggle("insert", !!insert);
  },

  // ---- Keys ----

  onKey(e) {
    if (!this.enabled) return;

    // In a field: Esc goes back to normal mode, Enter in a month row moves on.
    // Check the event target: the field may already have blurred itself.
    if (this.isTyping(e.target)) {
      const field = e.target;
      if (e.key === "Escape" && field.closest(".main")) {
        e.preventDefault();
        field.blur();
      } else if (e.key === "Enter" && field.closest(".month-row")) {
        setTimeout(() => this.move(1), 0);
      }
      return;
    }
    if (document.querySelector("dialog[open]")) return;
    if (e.ctrlKey && (e.key === "d" || e.key === "u")) {
      e.preventDefault();
      this.move(e.key === "d" ? 8 : -8);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const seq = this.pending + e.key;
    const handled = this.run(seq);
    if (handled === "pending") {
      this.pending = seq;
      clearTimeout(this.pendingTimer);
      this.pendingTimer = setTimeout(() => { this.pending = ""; }, 900);
      e.preventDefault();
    } else {
      this.pending = "";
      if (handled) e.preventDefault();
    }
  },

  // Returns true if handled, "pending" if the key starts a longer sequence
  run(seq) {
    const tabs = ["overview", "month", "items", "spar", "settings"];
    switch (seq) {
      case "j": case "ArrowDown": this.move(1); return true;
      case "k": case "ArrowUp": this.move(-1); return true;
      case "h": case "ArrowLeft": this.moveSideways(-1); return true;
      case "l": case "ArrowRight": this.moveSideways(1); return true;
      case "H": case "[": if (currentTab === "overview" || currentTab === "month") goMonth(-1); return true;
      case "L": case "]": if (currentTab === "overview" || currentTab === "month") goMonth(1); return true;
      case "t": goToday(); return true;
      case "1": case "2": case "3": case "4": case "5": setTab(tabs[Number(seq) - 1]); return true;
      case "g": case "d": return "pending";
      case "gg": this.select(0); return true;
      case "G": this.select(Infinity); return true;
      case "gt": setTab(tabs[(tabs.indexOf(currentTab) + 1) % tabs.length]); return true;
      case "gT": setTab(tabs[(tabs.indexOf(currentTab) + tabs.length - 1) % tabs.length]); return true;
      case "go": setTab("overview"); return true;
      case "gm": setTab("month"); return true;
      case "gp": setTab("items"); return true;
      case "gs": setTab("settings"); return true;
      case "p": cyclePersonFilter(); return true;
      case "Enter": case "i": case "a": return this.activate();
      case "e": {
        const item = this.selectedItem();
        if (item) openItemDialog(item);
        return true;
      }
      case "o": case "O": {
        // o: new item in the selected item's category, O: blank new item
        const item = seq === "o" ? this.selectedItem() : null;
        openItemDialog(null, item
          ? { kind: item.kind, category: item.category, subcategory: item.subcategory, person_id: item.person_id }
          : { person_id: defaultPerson() });
        return true;
      }
      case "dd": {
        const item = this.selectedItem();
        if (item) deleteItem(item);
        return true;
      }
      case "x": {
        // Clear this month's entered amount (fixed items fall back to budget)
        const item = this.selectedItem();
        if (item && currentTab !== "items") {
          Store.setActual(item.id, viewYm, null);
          render();
        }
        return true;
      }
      case "u": undoSteps(1); return true;
      case "m": {
        // ⋯ menu of the selected row
        this.current()?.querySelector(".more-btn")?.click();
        return true;
      }
      case "?": this.showHelp(); return true;
      case "/": openSearch(); return true;
      case "Escape": this.pending = ""; return true;
      default: return false;
    }
  },

  // Enter/i: type into the row's amount field, or press the row's button
  activate() {
    const node = this.current();
    if (!node) return true;
    const input = node.querySelector("input");
    if (input) {
      input.focus();
      input.select();
    } else {
      (node.querySelector(".item-main") || node).click();
    }
    return true;
  },

  showHelp() {
    document.getElementById("helpDialog").showModal();
  },
};
