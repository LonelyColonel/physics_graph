import {c as cytoscape} from "./vendor/cytoscape.mjs";

let cy = null;
let cachedNodes = [];
let currentSelection = null;
let currentItem = null;
let currentGraphId = "main";
let currentGraphName = "Основная карта";
let readerOpen = false;
let currentLayout = { version: 1, nodes: {} };
let mathQueue = Promise.resolve();
let requestSerial = 0;
let currentLayoutName = "default";
const selectedLayouts = new Map();
let busy = false;
let pendingSave = null;
let saveTimer = null;
let saveChain = Promise.resolve();
let latestSave = null;
const layoutUrl = (graph = currentGraphId, name = currentLayoutName) =>
  `/api/layout?graph_id=${encodeURIComponent(graph)}&name=${encodeURIComponent(name)}`;
let workspaceId = "";
const journalKey = (graph, name) => `pg-layout-pending:${workspaceId}:${graph}:${name}`;
function journalGet(graph, name) {
  try { return JSON.parse(localStorage.getItem(journalKey(graph, name))); } catch { return null; }
}
function journalPut(graph, name, value) {
  try { localStorage.setItem(journalKey(graph, name), JSON.stringify(value)); } catch { /* disk save still attempted */ }
}
function journalClear(graph, name, value) {
  try { if (JSON.stringify(journalGet(graph, name)) === JSON.stringify(value)) localStorage.removeItem(journalKey(graph, name)); } catch { }
}
async function exclusive(action) {
  if (busy) return;
  busy = true;
  requestSerial++;
  document.querySelector(".workspace").inert = true;
  document.querySelector(".topbar").inert = true;
  $("readerOverlay").inert = true;
  try { await flushLayout(); await action(); }
  catch (error) { showToast(error.message, true); }
  finally {
    busy = false;
    document.querySelector(".workspace").inert = false;
    document.querySelector(".topbar").inert = false;
    $("readerOverlay").inert = false;
    $("graphSelect").value = currentGraphId;
    $("layoutSelect").value = currentLayoutName;
  }
}

const relationNames = {
  derivation: "Вывод", equivalence: "Эквивалентность", limit: "Предельный переход",
  special_case: "Частный случай", construction: "Построение", assumption: "Допущение",
  interpretation: "Интерпретация", application: "Применение"
};
const disciplineNames = {
  classical_mechanics: "Классическая механика", mathematics: "Математика",
  field_theory: "Теория поля", quantum_mechanics: "Квантовая механика",
  statistical_physics: "Статистическая физика"
};
const nodePrefix = kind => kind === "node" ? "n:" : "r:";
const $ = id => document.getElementById(id);
const measure = document.createElement("canvas").getContext("2d");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
}

function graphUrl(url) {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}graph_id=${encodeURIComponent(currentGraphId)}`;
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function setTab(tabId) {
  document.querySelectorAll(".tab").forEach(tab => {
    if (tab.dataset.tab) tab.classList.toggle("active", tab.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-content").forEach(panel => {
    panel.classList.toggle("active", panel.id === tabId);
  });
}

function showToast(message, isError = false) {
  const el = $("compileStatus");
  el.textContent = message;
  el.style.color = isError ? "#ef7c83" : "#4fc69a";
  window.setTimeout(() => {
    if (el.textContent === message) el.textContent = "СОБРАНО";
  }, 2800);
}

function showFormMessage(id, message, isError = false) {
  const el = $(id);
  el.textContent = message;
  el.className = isError ? "form-message error" : "form-message";
}

let lastReport = null;
function updateReport(report) {
  lastReport = report;
  $("nodeCount").textContent = report.node_count;
  $("relationCount").textContent = report.relation_count;
  $("cycleCount").textContent = report.cycle_count_sample + (report.cycles_truncated ? "+" : "");
  const errors = report.errors || [];
  $("compileStatus").textContent = errors.length ? "ЕСТЬ ОШИБКИ" : "СОБРАНО";
  $("compileStatus").style.color = errors.length ? "#ef7c83" : "#4fc69a";
  const strict = $("strictDiagnostics").value === "strict";
  const checks = [...(report.logical_checks || []), ...(strict ? (report.strict_checks || []) : [])];
  const grouped = (values) => {
    const groups = new Map();
    for (const check of values) {
      if (!groups.has(check.code)) groups.set(check.code, {message: check.message, objects: new Map()});
      const group = groups.get(check.code);
      for (const id of check.relation_ids || (check.relation_id ? [check.relation_id] : [])) group.objects.set(`r:${id}`, ["relation", id]);
      if (check.node_id) group.objects.set(`n:${check.node_id}`, ["node", check.node_id]);
    }
    return [...groups.values()].map(g => `<details class="diagnostic-group"><summary>${escapeHtml(g.message)} (${g.objects.size})</summary><div>${[...g.objects.values()].map(([kind,id]) => itemLink(kind,id)).join("")}</div></details>`).join("");
  };
  const warnings = checks.filter(c => c.level === "warning" && c.code !== "missing_assumptions");
  const info = checks.filter(c => !warnings.includes(c));
  let html = errors.length ? `<details open><summary class="report-error">Ошибки: ${errors.length}</summary>${errors.map(e => `<div class="report-error">${escapeHtml(e)}</div>`).join("")}</details>` : "<div>Структурных ошибок: 0</div>";
  if (warnings.length) html += `<details><summary class="report-note">Логические предупреждения: ${warnings.length}</summary>${grouped(warnings)}</details>`;
  if (info.length) html += `<details ${strict ? "open" : ""}><summary>Рекомендации: ${info.length}</summary>${grouped(info)}</details>`;
  if (report.isolated_nodes?.length) html += `<details><summary>Изолированные вершины: ${report.isolated_nodes.length}</summary>${report.isolated_nodes.map(id => itemLink("node",id)).join("")}</details>`;
  if (report.cycle_count_sample) html += `<details><summary>Циклы (допустимы)</summary>${escapeHtml(report.note)}</details>`;
  $("validationReport").innerHTML = html;
  bindGraphLinks($("validationReport"));
}

function wrapLabel(title, width = 170) {
  measure.font = "600 12px Arial";
  const lines = [];
  let line = "";
  for (const word of String(title).split(/\s+/)) {
    if (measure.measureText((line ? line + " " : "") + word).width <= width) {
      line += (line ? " " : "") + word;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const ch of word) {
      if (measure.measureText(line + ch).width > width && line) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function prepareElements(elements) {
  return elements.map(element => {
    const data = element.data;
    if (!data.kind) return element;
    let lines = wrapLabel(data.label, data.kind === "relation" ? 105 : 168);
    if (data.kind === "relation" && lines.length > 2) {
      lines = lines.slice(0, 2);
      while (measure.measureText(lines[1] + "…").width > 105) lines[1] = lines[1].slice(0, -1);
      lines[1] += "…";
    }
    return {
      ...element,
      data: {
        ...data,
        displayLabel: lines.join("\n"),
        boxWidth: data.kind === "relation" ? 244 : 190,
        boxHeight: data.kind === "relation"
          ? Math.max(124, lines.length * 36 + 52)
          : Math.max(60, lines.length * 17 + 24)
      }
    };
  });
}

function separateNodes(nodes) {
  const list = nodes.toArray();
  if (list.length < 2) return;
  const positions = list.map(node => ({
    ...node.position(), locked: node.locked(), w: node.outerWidth() + 24, h: node.outerHeight() + 24
  }));
  for (let pass = 0; pass < 70; pass++) {
    let changed = false;
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const a = positions[i], b = positions[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const overlapX = (a.w + b.w) / 2 - Math.abs(dx);
        const overlapY = (a.h + b.h) / 2 - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        if (a.locked && b.locked) continue;
        changed = true;
        const divisor = a.locked || b.locked ? 1 : 2;
        if (overlapX < overlapY) {
          const delta = (overlapX + 1) / divisor * (dx >= 0 ? 1 : -1);
          if (!a.locked) a.x -= delta; if (!b.locked) b.x += delta;
        } else {
          const delta = (overlapY + 1) / divisor * (dy >= 0 ? 1 : -1);
          if (!a.locked) a.y -= delta; if (!b.locked) b.y += delta;
        }
      }
    }
    if (!changed) break;
  }
  nodes.positions((node, index) => ({ x: positions[index].x, y: positions[index].y }));
}

function makeGraph(elements) {
  if (cy) {
    cy.destroy();
    cy = null;
  }
  const savedPositions = currentLayout?.nodes || {};
  const positionEntries = Object.keys(savedPositions);
  const layoutPositions = {};
  const maxX = positionEntries.reduce((max, id) => Math.max(max, savedPositions[id].x), 0);
  let newIndex = 0;
  elements.filter(element => element.data.kind).forEach((element, index) => {
    const saved = savedPositions[element.data.id];
    layoutPositions[element.data.id] = saved
      ? { x: Number(saved.x), y: Number(saved.y) }
      : { x: maxX + 350 + (newIndex % 4) * 300, y: Math.floor(newIndex++ / 4) * 200 };
  });
  const hasSavedLayout = positionEntries.length > 0;
  cy = cytoscape({
    container: $("cy"),
    elements: prepareElements(elements),
    layout: {
      name: hasSavedLayout ? "preset" : (elements.length ? "cose" : "preset"),
      positions: hasSavedLayout ? node => layoutPositions[node.id()] : undefined,
      animate: false, animationDuration: 450,
      nodeRepulsion: 38000, idealEdgeLength: 265, edgeElasticity: 90,
      gravity: 0.25, padding: 45, randomize: true, nodeDimensionsIncludeLabels: true
    },
    minZoom: 0.15,
    maxZoom: 2.5,
    style: [
      {
        selector: "node[kind='node']",
        style: {
          label: "data(displayLabel)", "text-wrap": "wrap", "font-family": "Arial",
          "text-max-width": 174, "font-size": 12, "font-weight": 600,
          color: "#f0f5ff", "text-valign": "center", "text-halign": "center",
          width: "data(boxWidth)", height: "data(boxHeight)", shape: "round-rectangle",
          "background-color": "#367ce9", "border-width": 1,
          "border-color": "#8bb6ff", padding: "0px"
        }
      },
      { selector: "node[type='definition'], node[type='concept']", style: { "background-color": "#238f83", "border-color": "#6bd1c4" } },
      { selector: "node[type='theorem']", style: { "background-color": "#7954b8", "border-color": "#b79ae8" } },
      { selector: "node[type='postulate']", style: { "background-color": "#b8792e", "border-color": "#edc17d" } },
      { selector: "node[type='method']", style: { "background-color": "#477b87", "border-color": "#91c5d0" } },
      { selector: "node[type='model']", style: { "background-color": "#536d9c", "border-color": "#a5bce5" } },
      {
        selector: "node[kind='relation']",
        style: {
          label: "data(displayLabel)", "text-wrap": "wrap", "font-family": "Arial",
          "text-max-width": 112, "font-size": 12, "font-weight": 600,
          color: "#fff6e3", "text-valign": "center", "text-halign": "center",
          width: "data(boxWidth)", height: "data(boxHeight)", shape: "diamond",
          "background-color": "#a9782c", "border-width": 1,
          "border-color": "#f1c36e", padding: "0px"
        }
      },
      { selector: "node[relation_type='equivalence']", style: { "background-color": "#7e68b2", "border-color": "#c2b1ed" } },
      { selector: "node[relation_type='limit']", style: { "background-color": "#367c8c", "border-color": "#8dd4df" } },
      {
        selector: "edge",
        style: {
          width: 1.7, "line-color": "#7085a6", "target-arrow-color": "#9db4d8",
          "target-arrow-shape": "triangle", "curve-style": "bezier", "arrow-scale": 0.9
        }
      },
      { selector: "node:selected", style: { "border-width": 3, "border-color": "#ffffff", "overlay-opacity": 0.12, "overlay-color": "#8ab7ff" } },
      { selector: "node[?shared_from]", style: { "border-width": 3, "border-color": "#70d6cf", "border-style": "dashed" } },
      { selector: ".pinned", style: { "border-width": 3, "border-style": "double" } },
      { selector: ".faded", style: { opacity: 0.12 } }
    ]
  });

  cy.nodes().forEach(node => {
    if (savedPositions[node.id()]?.locked) { node.lock(); node.addClass("pinned"); }
  });

  cy.on("tap", "node", event => {
    const data = event.target.data();
    openItem(data.kind, data.object_id);
  });
  cy.on("tap", "edge", event => {
    const relation = [event.target.source(), event.target.target()].find(node => node.data("kind") === "relation");
    if (relation) openItem("relation", relation.data("object_id"));
  });
  cy.on("mouseover", "node", event => { $("cy").title = event.target.data("label"); });
  cy.on("mouseout", "node", () => { $("cy").title = ""; });

  cy.on("dragfree", "node", () => scheduleLayoutSave());
  if (currentSelection) cy.getElementById(nodePrefix(currentSelection.kind) + currentSelection.id).select();
  applySearch();
  if (cy.nodes().length) {
    if (!hasSavedLayout) separateNodes(cy.nodes());
    cy.fit(cy.elements(":visible"), 45);
  }
}

async function loadGraphList(selectId = currentGraphId) {
  const graphs = await api("/api/graphs");
  const select = $("graphSelect");
  select.replaceChildren();
  for (const graph of graphs) {
    const label = `${graph.name} · ${graph.node_count} в. / ${graph.relation_count} с.`;
    select.add(new Option(label, graph.id));
  }
  if (!graphs.some(graph => graph.id === selectId)) selectId = "main";
  select.value = selectId;
  const selected = graphs.find(graph => graph.id === selectId);
  currentGraphName = selected?.name || selectId;
  $("graphTitle").textContent = currentGraphName;
  return graphs;
}

function clearSelectedObject() {
  currentSelection = null;
  currentItem = null;
  $("itemDetails").hidden = true;
  $("emptyDetails").hidden = false;
  if (cy) cy.nodes().unselect();
}

async function switchGraph(graphId) {
  await exclusive(async () => {
    if (cy) { cy.destroy(); cy = null; }
    currentGraphId = graphId;
    currentLayoutName = selectedLayouts.get(graphId) || "default";
    closeReader();
    clearSelectedObject();
    cachedNodes = [];
    openNodeEditor();
    openRelationEditor();
    setTab("details");
    $("searchInput").value = "";
    $("disciplineFilter").value = "";
    $("navMode").value = "all";
    await loadGraphList(graphId);
    await loadLayoutList();
    await loadGraph();
  });
}

async function loadLayoutList() {
  const names = await api(graphUrl("/api/layouts"));
  if (!names.includes(currentLayoutName)) currentLayoutName = "default";
  $("layoutSelect").replaceChildren(...names.map(name => new Option(name === "default" ? "Основная" : name, name)));
  $("layoutSelect").value = currentLayoutName;
}

async function loadGraph() {
  try {
    const [data, layout] = await Promise.all([
      api(graphUrl("/api/graph")), api(layoutUrl())
    ]);
    workspaceId = data.workspace_id || "legacy";
    const recovered = journalGet(currentGraphId, currentLayoutName);
    currentLayout = recovered || layout;
    $("layoutStatus").textContent = "Раскладка загружена";
    cachedNodes = [];
    for (const element of data.elements) {
      if (element.data.kind === "node") {
        cachedNodes.push({ id: element.data.object_id, title: element.data.label });
      }
    }

    const filter = $("disciplineFilter"), old = filter.value;
    filter.replaceChildren(new Option("Все дисциплины", ""));
    const disciplines = [...new Set(
      data.elements.filter(element => element.data.kind === "node")
        .map(element => element.data.discipline).filter(Boolean)
    )].sort();
    for (const discipline of disciplines) {
      filter.add(new Option(disciplineNames[discipline] || discipline, discipline));
    }
    filter.value = disciplines.includes(old) ? old : "";

    makeGraph(data.elements);
    updateReport(data.report);
    if (recovered || cy.nodes().some(node => !currentLayout.nodes[node.id()]) || Object.keys(currentLayout.nodes).some(id => !cy.getElementById(id).length)) scheduleLayoutSave();
    populateNodeSelectors();
    await refreshSharedOptions().catch(error => { $("sharedStatus").textContent=error.message; });
    $("graphTitle").textContent = currentGraphName;
    $("emptyGraphState").hidden = data.report.node_count !== 0 || data.report.relation_count !== 0;
    // A relation cannot be created until at least one vertex exists.
    $("newRelationButton").disabled = cachedNodes.length === 0;
    $("newRelationButton").title = cachedNodes.length === 0 ? "Сначала добавь хотя бы одну вершину" : "Создать связь";
  } catch (error) {
    $("compileStatus").textContent = "ОШИБКА";
    $("validationReport").innerHTML = `<div class="report-error">${escapeHtml(error.message)}</div>`;
    if (cy) { cy.destroy(); cy = null; }
    cachedNodes = [];
    populateNodeSelectors();
    throw error;
  }
}

function collectLayout() {
  const nodes = {};
  cy?.nodes().forEach(node => {
    const data = node.data();
    nodes[data.id] = { x: node.position("x"), y: node.position("y"), locked: node.locked() };
  });
  return { version: 1, nodes };
}

function scheduleLayoutSave() {
  if (!cy) return;
  const job = { graph: currentGraphId, name: currentLayoutName, data: collectLayout() };
  pendingSave = job;
  latestSave = job;
  journalPut(job.graph, job.name, job.data);
  $("layoutStatus").textContent = "Сохранение…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => flushLayout().catch(error => showToast(error.message, true)), 180);
}

async function flushLayout() {
  clearTimeout(saveTimer);
  const job = pendingSave;
  pendingSave = null;
  if (!job) return saveChain;
  const task = saveChain.catch(() => {}).then(async () => {
    try {
      const saved = await api(layoutUrl(job.graph, job.name), { method: "POST", body: JSON.stringify(job.data) });
      journalClear(job.graph, job.name, job.data);
      if (latestSave === job) latestSave = null;
      if (currentGraphId === job.graph && currentLayoutName === job.name && !latestSave) {
        currentLayout = saved;
        $("layoutStatus").textContent = "Раскладка сохранена";
      }
    } catch (error) {
      if (!pendingSave && latestSave === job) pendingSave = job;
      $("layoutStatus").textContent = "Не сохранено — повторите сохранение";
      throw error;
    }
  });
  saveChain = task;
  return task;
}

async function saveCurrentLayout() {
  scheduleLayoutSave();
  try { await flushLayout(); } catch (error) { showToast(error.message, true); }
}

async function restoreLayout() {
  await exclusive(async () => { await loadGraph(); showToast("Раскладка восстановлена"); });
}

function autoLayout() {
  if (!cy?.nodes().length) return;
  const locked = cy.nodes().filter(node => node.locked());
  const fixed = new Map(locked.map(node => [node.id(), {...node.position()}]));
  cy.elements().layout({
    name: "cose", animate: false, randomize: true, idealEdgeLength: 265,
    nodeRepulsion: 38000, edgeElasticity: 90, gravity: 0.25,
    nodeDimensionsIncludeLabels: true, padding: 45, fit: false
  }).run();
  // CoSE can translate its output. Explicitly restore every pinned coordinate.
  locked.forEach(node => { node.unlock(); node.position(fixed.get(node.id())); node.lock(); });
  separateNodes(cy.nodes());
  cy.fit(cy.elements(":visible"), 45);
  scheduleLayoutSave();
}

function toggleSelectedLock(locked) {
  if (!cy || !currentSelection) {
    showToast("Сначала выберите вершину", true);
    return;
  }
  const node = cy.getElementById(nodePrefix(currentSelection.kind) + currentSelection.id);
  if (!node.length) return;
  if (locked) node.lock(); else node.unlock();
  node.toggleClass("pinned", locked);
  scheduleLayoutSave();
  showToast(locked ? "Вершина закреплена" : "Вершина откреплена");
}

function applySearch() {
  if (!cy) return;
  const query = $("searchInput").value.trim().toLowerCase();
  const discipline = $("disciplineFilter").value;
  const mode = $("navMode").value;
  let visible = cy.nodes();

  if (query || discipline) {
    const matched = cy.nodes().filter(node => {
      const text = (node.data("label") + " " + node.data("object_id")).toLowerCase();
      const disciplineOK = !discipline || (
        node.data("kind") === "node"
          ? node.data("discipline") === discipline
          : node.neighborhood("node").some(neighbor => neighbor.data("discipline") === discipline)
      );
      return disciplineOK && (!query || text.includes(query));
    });
    const relations = matched.filter("[kind='relation']")
      .union(matched.neighborhood("node[kind='relation']"));
    visible = matched.union(relations).union(relations.neighborhood("node"));
  }

  if (mode !== "all" && currentSelection) {
    const origin = cy.getElementById(nodePrefix(currentSelection.kind) + currentSelection.id);
    if (origin.length) {
      let focus = origin;
      if (mode === "incoming") focus = focus.union(origin.predecessors().nodes());
      if (mode === "outgoing") focus = focus.union(origin.successors().nodes());
      if (mode === "neighbors") focus = focus.union(origin.neighborhood("node"));
      focus = focus.union(focus.filter("[kind='relation']").incomers("node"));
      if (mode === "neighbors") focus = focus.union(focus.filter("[kind='relation']").neighborhood("node"));
      visible = focus;
    }
  }

  cy.batch(() => {
    cy.elements().style("display", "none");
    visible.style("display", "element");
    cy.edges().filter(edge => visible.contains(edge.source()) && visible.contains(edge.target()))
      .style("display", "element");
  });
}

function itemLink(kind, id) {
  const found = cy?.getElementById(nodePrefix(kind) + id);
  const title = found?.length ? found.data("label") : id;
  return `<button class="graph-link" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(id)}">${escapeHtml(title)}</button>`;
}

function relationCard(relationNode) {
  const relationId = relationNode.data("object_id");
  const premises = relationNode.incomers("node[kind='node']")
    .map(node => itemLink("node", node.data("object_id"))).join("") || '<span class="muted small">Не указаны</span>';
  const results = relationNode.outgoers("node[kind='node']")
    .map(node => itemLink("node", node.data("object_id"))).join("") || '<span class="muted small">Не указаны</span>';
  return `<div class="route-card">
    ${itemLink("relation", relationId)}
    <div class="field-help">Совместные предпосылки</div>${premises}
    <div class="field-help">Результаты</div>${results}
  </div>`;
}

function relatedLinks(item) {
  if (!cy) return "";
  const origin = cy.getElementById(nodePrefix(item.kind) + item.id);
  if (!origin.length) return '<p class="muted">Для этого объекта пока нет связей.</p>';

  if (item.kind === "relation") {
    return `<div class="related">
      <h3>Все исходные вершины (совместно)</h3>${(item.sources || []).map(id => itemLink("node", id)).join("") || '<p class="muted">Нет предпосылок.</p>'}
      <h3>Результаты вывода</h3>${(item.targets || []).map(id => itemLink("node", id)).join("") || '<p class="muted">Нет результатов.</p>'}
    </div>`;
  }

  const incoming = origin.incomers("node[kind='relation']");
  const outgoing = origin.outgoers("node[kind='relation']");
  const incomingHtml = incoming.map(relationCard).join("") || '<p class="muted">Нет записанных способов получить эту вершину.</p>';
  const outgoingHtml = outgoing.map(relationCard).join("") || '<p class="muted">Нет записанных следствий.</p>';
  return `<div class="related">
    <h3>Способы получить эту вершину</h3>${incomingHtml}
    <h3>Следствия и применения</h3>${outgoingHtml}
  </div>`;
}

function bindGraphLinks(container) {
  container.querySelectorAll(".graph-link").forEach(button => {
    button.addEventListener("click", () => openItem(button.dataset.kind, button.dataset.id));
  });
}

function typesetMath(element) {
  if (!element) return;
  mathQueue = mathQueue.catch(() => {}).then(async () => {
    if (!element.isConnected) return;
    if (!window.MathJax?.startup?.promise) throw new Error("MathJax не загружен");
    await window.MathJax.startup.promise;
    if (element.isConnected) await window.MathJax.typesetPromise([element]);
  }).catch(error => {
    if (element.isConnected) {
      const warning = document.createElement("p");
      warning.className = "report-error";
      warning.textContent = "Ошибка отображения формул: " + error.message;
      element.prepend(warning);
    }
  });
}

async function openItem(kind, id) {
  const serial = ++requestSerial;
  try {
    const item = await api(graphUrl(`/api/item/${kind}/${encodeURIComponent(id)}`));
    if (serial !== requestSerial) return;
    currentSelection = { kind, id };
    currentItem = item;
    cy?.nodes().unselect();
    cy?.getElementById(nodePrefix(kind) + id).select();
    renderDetails(item);
    applySearch();

    if (readerOpen) renderReader(item);
    else setTab("details");
  } catch (error) {
    if (serial === requestSerial) showToast(error.message, true);
  }
}

function objectMeta(item) {
  const kindLabel = item.kind === "node" ? "ВЕРШИНА" : "СВЯЗЬ / ВЫВОД";
  const typeLabel = item.kind === "node" ? item.type : (relationNames[item.relation_type] || item.relation_type);
  let metadata = "";
  if (item.kind === "node") {
    metadata = `Дисциплина: ${escapeHtml(disciplineNames[item.discipline] || item.discipline || "—")} · Теги: ${escapeHtml((item.tags || []).join(", ") || "—")}`;
  } else {
    metadata = `Предпосылки: ${(item.sources || []).length} · Результаты: ${(item.targets || []).length} · Шаги: ${(item.steps || item.derivation_steps || []).length} · Статус: ${escapeHtml(item.logical_status || "proposed")} · Условия: ${escapeHtml((item.conditions || []).join("; ") || "не указаны")}`;
  }
  if (item.shared_from) metadata += ` · Общая вершина из ${escapeHtml(item.shared_from)} (редактируется в исходной карте)`;
  return { kindLabel, typeLabel, metadata };
}

function structuredSummary(item) {
  const assumptions = (item.assumptions || []).map((a, i) => `<li><div class="field-help">${escapeHtml(a.kind)} · ${escapeHtml(a.status || "stated")}</div>${item.assumption_html?.[i] || escapeHtml(a.text)}</li>`);
  const steps = (item.steps || item.derivation_steps || []).map((step, i) => `<section class="structured-step" data-step-id="${escapeHtml(step.id)}"><h3>${escapeHtml(step.title || `Шаг ${i + 1}`)}</h3>${item.step_html?.[i] || `<pre>${escapeHtml(step.body || step.text)}</pre>`}${step.justification ? `<h4>Обоснование</h4>${item.justification_html?.[i] || escapeHtml(step.justification)}` : ""}</section>`);
  const refs = (item.references || []).map(ref => `<li><strong>${escapeHtml(ref.title)}</strong>${ref.locator ? ` · ${escapeHtml(ref.locator)}` : ""}${ref.id ? ` · ${escapeHtml(ref.id)}` : ""}${ref.url ? `<div>${escapeHtml(ref.url)}</div>` : ""}${ref.note ? `<div>${escapeHtml(ref.note)}</div>` : ""}${[ ["Том",ref.volume], ["Издание",ref.edition], ["Глава",ref.chapter], ["§",ref.section], ["Стр.",ref.page], ["Формула",ref.equation] ].filter(x=>x[1]).map(x=>`<div>${x[0]}: ${escapeHtml(x[1])}</div>`).join("")}</li>`);
  const list = (title, values) => values.length ? `<div class="structured-group"><h3>${title}</h3><ul>${values.join("")}</ul></div>` : "";
  const fields = [["formula","Формула"],["notation","Обозначения"],["physical_meaning","Физический смысл"],["applicability","Условия применимости"]].filter(([key])=>item[key]).map(([key,title])=>`<section class="structured-group"><h2>${title}</h2>${item.field_html?.[key] || escapeHtml(item[key])}</section>`).join("");
  const content = fields + list("Предположения", assumptions) + (steps.length ? `<div class="structured-group"><h2>Шаги вывода</h2>${steps.join("")}</div>` : "") + list("Источники", refs);
  return content ? `<div class="structured-summary tex2jax_ignore">${content}</div>` : "";
}

function readStructured(id) {
  const value = $(id).value.trim();
  if (!value) return [];
  if (value.startsWith("[") || value.startsWith("{")) {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) throw new Error("Структурированное поле должно быть массивом JSON");
    return parsed;
  }
  return value.split("\n").map(line => line.trim()).filter(Boolean);
}

function renderDetails(item) {
  $("emptyDetails").hidden = true;
  const box = $("itemDetails");
  box.hidden = false;
  const { kindLabel, typeLabel, metadata } = objectMeta(item);
  const safeBody = item.html || `<pre>${escapeHtml(item.body || "")}</pre>`;
  if (window.MathJax?.typesetClear) window.MathJax.typesetClear([box]);
  box.innerHTML = `
    <div class="detail-kicker">${kindLabel}</div>
    <h1 class="detail-title">${escapeHtml(item.title)}</h1>
    <div class="detail-id">${escapeHtml(item.id)}</div>
    <div class="detail-badges"><span class="pill">${escapeHtml(typeLabel)}</span></div>
    <div class="detail-meta">${metadata}</div>
    ${structuredSummary(item)}
    <div class="detail-actions">
      <button class="button button-primary" id="openReaderButton" type="button">Читать на весь экран</button>
      <button class="button button-secondary" id="editSelected" type="button">Редактировать</button>
      <button class="button button-quiet" id="deleteSelected" type="button">Удалить</button>
    </div>
    <div class="detail-body tex2jax_ignore" id="renderedBody">${safeBody}</div>
    ${relatedLinks(item)}
  `;

  $("openReaderButton").addEventListener("click", () => openReader(item));
  $("editSelected").disabled = Boolean(item.shared_from);
  if (item.shared_from) $("deleteSelected").textContent = "Убрать ссылку";
  $("editSelected").addEventListener("click", () => {
    if (item.kind === "node") openNodeEditor(item);
    else openRelationEditor(item);
  });
  $("deleteSelected").addEventListener("click", () => deleteSelected(item));
  bindGraphLinks(box);
  typesetMath(box);
}

function renderReader(item) {
  const { kindLabel, typeLabel, metadata } = objectMeta(item);
  $("readerKicker").textContent = `${kindLabel} · ${typeLabel}`;
  $("readerTitle").textContent = item.title;
  $("readerSubtitle").textContent = `${item.id}  ·  ${metadata}`;
  const body = $("readerBody");
  if (window.MathJax?.typesetClear) window.MathJax.typesetClear([body]);
  destroyStepGraph();
  body.innerHTML = (item.step_graph?.nodes?.length ? `<details class="step-map"><summary>Внутренний граф вывода (${item.step_graph.nodes.length} шагов)</summary><div class="step-canvas"></div><p class="field-help">Нажми на шаг, чтобы перейти к формуле и обоснованию.</p></details>` : "") + structuredSummary(item) + (item.html || `<pre>${escapeHtml(item.body || "")}</pre>`);
  $("readerLinks").innerHTML = relatedLinks(item) || '<p class="muted">Пока нет связанных объектов.</p>';
  bindGraphLinks($("readerLinks"));
  $("readerEdit").disabled = Boolean(item.shared_from);
  if (item.step_graph?.nodes?.length) mountStepGraph(body, item.step_graph);
  $("readerEdit").onclick = () => {
    closeReader();
    if (item.kind === "node") openNodeEditor(item);
    else openRelationEditor(item);
  };
  typesetMath(body);
}

function openReader(item = currentItem) {
  if (!item) return;
  readerOpen = true;
  $("readerOverlay").hidden = false;
  document.body.classList.add("reader-active");
  renderReader(item);
  window.scrollTo(0, 0);
}

function closeReader() {
  destroyStepGraph();
  $("readerOverlay").hidden = true;
  document.body.classList.remove("reader-active");
  readerOpen = false;
  if (cy) cy.resize();
}

function populateNodeSelectors() {
  for (const selectId of ["relationSources", "relationTargets"]) {
    const select = $(selectId);
    const previous = Array.from(select.selectedOptions).map(option => option.value);
    select.replaceChildren();
    cachedNodes.forEach(node => {
      const option = new Option(`${node.title} · ${node.id}`, node.id);
      option.selected = previous.includes(node.id);
      select.add(option);
    });
  }
}

function selectedValues(select) {
  return Array.from(select.selectedOptions).map(option => option.value);
}

function openNodeEditor(item = null) {
  closeReader();
  $("nodeFormTitle").textContent = item ? "Редактировать вершину" : "Новая вершина";
  $("nodeId").value = item?.id || "";
  $("nodeId").readOnly = Boolean(item);
  $("nodeTitle").value = item?.title || "";
  $("nodeType").value = item?.type || "equation";
  $("nodeDiscipline").value = item?.discipline || "classical_mechanics";
  $("nodeTags").value = (item?.tags || []).join(", ");
  $("nodeReferences").value = JSON.stringify(item?.references || [], null, 2);
  for (const [key,id] of nodeFields) $(id).value = item?.[key] || "";
  $("nodeBody").value = item?.body || "";
  $("nodeMessage").textContent = "";
  $("nodeMessage").className = "form-message";
  setTab("nodeEditor");
}

function openRelationEditor(item = null) {
  closeReader();
  populateNodeSelectors();
  $("relationFormTitle").textContent = item ? "Редактировать связь" : "Новая связь";
  $("relationId").value = item?.id || "";
  $("relationId").readOnly = Boolean(item);
  $("relationTitle").value = item?.title || "";
  $("relationType").value = item?.relation_type || "derivation";
  $("relationConditions").value = (item?.conditions || []).join("\n");
  $("relationLogicalStatus").value = item?.logical_status || "proposed";
  $("relationAssumptions").value = JSON.stringify(item?.assumptions || [], null, 2);
  $("relationSteps").value = JSON.stringify(item?.steps || item?.derivation_steps || [], null, 2);
  $("relationReferences").value = JSON.stringify(item?.references || [], null, 2);
  $("relationBody").value = item?.body || "";
  for (const [selectId, values] of [
    ["relationSources", item?.sources || []], ["relationTargets", item?.targets || []]
  ]) {
    Array.from($(selectId).options).forEach(option => { option.selected = values.includes(option.value); });
  }
  $("relationMessage").textContent = "";
  $("relationMessage").className = "form-message";
  setTab("relationEditor");
}

async function deleteSelected(item) {
  if (!confirm(item.shared_from ? `Убрать ссылку на «${item.title}»? Исходный файл сохранится.` : `Удалить объект «${item.title}»? Файл Markdown будет удалён.`)) return;
  await exclusive(async () => {
  try {
    await api(graphUrl(`/api/item/${item.kind}/${encodeURIComponent(item.id)}`), { method: "DELETE" });
    closeReader();
    clearSelectedObject();
    await loadGraph();
    await loadGraphList(currentGraphId);
  } catch (error) {
    showToast(error.message, true);
  }
  });
}

function openNewGraphModal() {
  $("newGraphForm").reset();
  $("newGraphId").dataset.edited = "false";
  showFormMessage("newGraphMessage", "");
  $("newGraphModal").hidden = false;
  $("newGraphName").focus();
}

function closeNewGraphModal() {
  $("newGraphModal").hidden = true;
}

async function createNewGraph(event) {
  event.preventDefault();
  if (busy) return;
  await exclusive(async () => {
  try {
  const payload = {
    name: $("newGraphName").value.trim(),
    id: $("newGraphId").value.trim()
  };
    const graph = await api("/api/graphs", { method: "POST", body: JSON.stringify(payload) });
    closeNewGraphModal();
    if (cy) { cy.destroy(); cy = null; }
    currentGraphId = graph.id;
    currentLayoutName = "default";
    await loadGraphList(graph.id);
    await loadLayoutList();
    clearSelectedObject();
    cachedNodes = [];
    openNodeEditor();
    openRelationEditor();
    setTab("details");
    $("searchInput").value = "";
    $("disciplineFilter").value = "";
    $("navMode").value = "all";
    await loadGraph();
    showToast(`Создан пустой граф «${graph.name}»`);
  } catch (error) {
    showFormMessage("newGraphMessage", error.message, true);
  }
  });
}

// Node creation/editing
$("nodeForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (busy) return;
  await exclusive(async () => {
  try {
  const payload = {
    id: $("nodeId").value.trim(),
    create_only: !$("nodeId").readOnly,
    title: $("nodeTitle").value.trim(),
    type: $("nodeType").value,
    discipline: $("nodeDiscipline").value.trim(),
    tags: $("nodeTags").value.split(",").map(value => value.trim()).filter(Boolean),
    references: readStructured("nodeReferences"),
    ...Object.fromEntries(nodeFields.map(([key,id])=>[key,$(id).value])),
    body: $("nodeBody").value
  };
    const saved = await api(graphUrl("/api/item/node"), { method: "POST", body: JSON.stringify(payload) });
    showFormMessage("nodeMessage", `Сохранено: ${saved.source_file}`);
    await loadGraph();
    await loadGraphList(currentGraphId);
    await openItem("node", saved.id);
  } catch (error) {
    showFormMessage("nodeMessage", error.message, true);
  }
  });
});

// Relation creation/editing
$("relationForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (busy) return;
  await exclusive(async () => {
  try {
  const payload = {
    id: $("relationId").value.trim(),
    create_only: !$("relationId").readOnly,
    title: $("relationTitle").value.trim(),
    relation_type: $("relationType").value,
    sources: selectedValues($("relationSources")),
    targets: selectedValues($("relationTargets")),
    conditions: $("relationConditions").value.split("\n").map(value => value.trim()).filter(Boolean),
    logical_status: $("relationLogicalStatus").value,
    assumptions: readStructured("relationAssumptions"),
    steps: readStructured("relationSteps"),
    references: readStructured("relationReferences"),
    body: $("relationBody").value
  };
    const saved = await api(graphUrl("/api/item/relation"), { method: "POST", body: JSON.stringify(payload) });
    showFormMessage("relationMessage", `Сохранено: ${saved.source_file}`);
    await loadGraph();
    await loadGraphList(currentGraphId);
    await openItem("relation", saved.id);
  } catch (error) {
    showFormMessage("relationMessage", error.message, true);
  }
  });
});

// Graph selector and empty-graph creation
$("graphSelect").addEventListener("change", event => switchGraph(event.target.value));
$("newGraphButton").addEventListener("click", openNewGraphModal);
$("closeNewGraph").addEventListener("click", closeNewGraphModal);
$("cancelNewGraph").addEventListener("click", closeNewGraphModal);
$("newGraphModal").addEventListener("click", event => {
  if (event.target === $("newGraphModal")) closeNewGraphModal();
});
$("newGraphForm").addEventListener("submit", createNewGraph);
$("newGraphName").addEventListener("input", event => {
  const idInput = $("newGraphId");
  if (idInput.dataset.edited === "true") return;
  idInput.value = event.target.value.toLowerCase()
    .replace(/[а-яё]/g, char => ({
      а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"yo",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"kh",ц:"ts",ч:"ch",ш:"sh",щ:"shch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya"
    }[char] || ""))
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
});
$("newGraphId").addEventListener("input", event => { event.target.dataset.edited = "true"; });
$("emptyGraphAddNode").addEventListener("click", () => openNodeEditor());

// General navigation and controls
$("newNodeButton").addEventListener("click", () => openNodeEditor());
$("newRelationButton").addEventListener("click", () => openRelationEditor());
$("clearNodeForm").addEventListener("click", () => openNodeEditor());
$("clearRelationForm").addEventListener("click", () => openRelationEditor());
$("reloadGraph").addEventListener("click", async () => {
  await exclusive(async () => { await loadGraph(); await loadGraphList(currentGraphId); });
});
$("searchInput").addEventListener("input", applySearch);
$("fitGraph").addEventListener("click", () => {
  if (cy?.nodes().length) cy.fit(cy.elements(":visible"), 45);
});
$("saveLayout").addEventListener("click", saveCurrentLayout);
$("restoreLayout").addEventListener("click", restoreLayout);
$("autoLayout").addEventListener("click", autoLayout);
$("layoutSelect").addEventListener("change", event => {
  const name = event.target.value;
  exclusive(async () => { currentLayoutName = name; selectedLayouts.set(currentGraphId, name); await loadGraph(); });
});
$("newLayout").addEventListener("click", () => {
  const name = prompt("ID новой раскладки (латиница, цифры, дефис, подчёркивание)");
  if (!name || !cy) return;
  exclusive(async () => {
    const names = await api(graphUrl("/api/layouts"));
    if (names.includes(name)) throw new Error("Раскладка уже существует");
    await api(layoutUrl(currentGraphId, name), { method: "POST", body: JSON.stringify(collectLayout()) });
    currentLayoutName = name;
    selectedLayouts.set(currentGraphId, name);
    await loadLayoutList();
    await loadGraph();
  });
});
$("resetLayout").addEventListener("click", () => {
  if (!cy || !confirm("Сбросить координаты и закрепления текущей раскладки?")) return;
  exclusive(async () => {
    await api(layoutUrl(), { method: "DELETE" });
    await loadGraph();
    scheduleLayoutSave();
    await flushLayout();
    await loadLayoutList();
  });
});
window.addEventListener("beforeunload", event => {
  if (pendingSave || latestSave || journalGet(currentGraphId, currentLayoutName)) { event.preventDefault(); event.returnValue = ""; }
});
$("lockSelected").addEventListener("click", () => toggleSelectedLock(true));
$("unlockSelected").addEventListener("click", () => toggleSelectedLock(false));
$("zoomIn").addEventListener("click", () => cy && cy.zoom({
  level: cy.zoom() * 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 }
}));
$("zoomOut").addEventListener("click", () => cy && cy.zoom({
  level: cy.zoom() / 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 }
}));
$("disciplineFilter").addEventListener("change", applySearch);
$("navMode").addEventListener("change", applySearch);
$("resetView").addEventListener("click", () => {
  $("searchInput").value = "";
  $("disciplineFilter").value = "";
  $("navMode").value = "all";
  applySearch();
});
$("wideReader").addEventListener("click", () => {
  document.querySelector(".workspace").classList.toggle("reader-wide");
  cy?.resize();
});

// Full-screen reader controls. Navigation links keep the reader open while moving between objects.
$("readerBack").addEventListener("click", closeReader);
$("readerClose").addEventListener("click", closeReader);
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    if (!$("logicModal").hidden) $("logicModal").hidden = true;
    else if (!$("newGraphModal").hidden) closeNewGraphModal();
    else if (readerOpen) closeReader();
  }
});

const nodeFields = [["formula","nodeFormula"],["notation","nodeNotation"],["physical_meaning","nodePhysicalMeaning"],["applicability","nodeApplicability"]];
let stepCy = null;
function destroyStepGraph() { if (stepCy) { stepCy.destroy(); stepCy = null; } }
function mountStepGraph(body, graph) {
  const details = body.querySelector(".step-map");
  details.addEventListener("toggle", () => {
    if (!details.open || stepCy || !details.isConnected) return;
    stepCy = cytoscape({container: details.querySelector(".step-canvas"),
      elements: [...graph.nodes.map(n=>({data:{id:`step:${n.id}`,label:n.title,stepId:n.id}})), ...graph.edges.map((e,i)=>({data:{id:`edge:${i}`,source:`step:${e.source}`,target:`step:${e.target}`}}))],
      layout:{name:"breadthfirst",directed:true,padding:25,spacingFactor:1.6},
      style:[{selector:"node",style:{label:"data(label)","text-wrap":"wrap","text-max-width":130,"font-size":11,"color":"#fff","text-valign":"center","text-halign":"center",width:150,height:65,shape:"round-rectangle","background-color":"#326eb3"}}, {selector:"edge",style:{"target-arrow-shape":"triangle","target-arrow-color":"#a0b7d6","line-color":"#7085a6","curve-style":"bezier",width:2}}]});
    stepCy.on("tap","node",ev=>{ [...body.querySelectorAll("[data-step-id]")].find(el=>el.dataset.stepId===ev.target.data("stepId"))?.scrollIntoView({block:"start",behavior:"smooth"}); });
  });
}
$("strictDiagnostics").addEventListener("change",()=>lastReport && updateReport(lastReport));
let sharedSerial = 0;
async function refreshSharedOptions() {
  const graphs = await api("/api/graphs");
  const select = $("sharedOwner"), old = select.value;
  select.replaceChildren(...graphs.filter(g=>g.id!==currentGraphId).map(g=>new Option(g.name,g.id)));
  if ([...select.options].some(o=>o.value===old)) select.value=old;
  await loadSharedCandidates();
}
async function loadSharedCandidates() {
  const serial = ++sharedSerial, owner = $("sharedOwner").value, target = currentGraphId;
  $("sharedNode").replaceChildren(); $("addShared").disabled = true;
  if (!owner) return;
  try {
    const data = await api(`/api/graph?graph_id=${encodeURIComponent(owner)}`);
    if (serial!==sharedSerial || target!==currentGraphId) return;
    const existing = new Set(cachedNodes.map(n=>n.id));
    const nodes = data.elements.map(e=>e.data).filter(d=>d.kind==="node" && !d.shared_from && !existing.has(d.object_id));
    $("sharedNode").replaceChildren(...nodes.map(n=>new Option(n.label,n.object_id)));
    $("addShared").disabled = !nodes.length;
  } catch(e) { if(serial===sharedSerial) $("sharedStatus").textContent=e.message; }
}
$("sharedOwner").addEventListener("change",loadSharedCandidates);
$("addShared").addEventListener("click",()=>exclusive(async()=>{
  const owner=$("sharedOwner").value,id=$("sharedNode").value;
  if(!id) return;
  try { await api(graphUrl("/api/shared"),{method:"POST",body:JSON.stringify({owner,id})}); await loadGraph(); await loadGraphList(currentGraphId); await openItem("node",id); $("sharedStatus").textContent="Вершина подключена"; }
  catch(e) { $("sharedStatus").textContent=e.message; }
}));
let logicOptions = null, logicGraph = null;
$("openLogic").addEventListener("click",async()=>{
  const graph=currentGraphId;
  $("logicModal").hidden=false; $("logicResult").textContent="Загрузка…"; $("runLogic").disabled=true;
  try {
    const options=await api(graphUrl("/api/logic/options"));
    if(graph!==currentGraphId || $("logicModal").hidden) return;
    logicOptions=options; logicGraph=graph;
    $("logicSeeds").replaceChildren(...options.nodes.map(n=>new Option(n.title,n.id)));
    if(currentSelection?.kind==="node") for(const o of $("logicSeeds").options) o.selected=o.value===currentSelection.id;
    $("logicConditions").innerHTML=options.conditions.map(r=>`<label class="logic-condition"><input type="checkbox" value="${escapeHtml(r.id)}"><span>${escapeHtml(r.title)} (${escapeHtml(r.type)})<small>${escapeHtml([...r.conditions,...r.assumptions.map(a=>a.text)].join("; ") || "Требует явного допущения")}</small></span></label>`).join("") || "Нет условных связей";
    $("logicResult").textContent=""; $("runLogic").disabled=false;
  } catch(e) { $("logicResult").textContent=e.message; }
});
$("closeLogic").addEventListener("click",()=>{$("logicModal").hidden=true;});
$("seedPostulates").addEventListener("click",()=>{const ids=new Set((logicOptions?.nodes||[]).filter(n=>["definition","postulate"].includes(n.type)).map(n=>n.id));for(const o of $("logicSeeds").options)o.selected=ids.has(o.value);});
$("runLogic").addEventListener("click",async()=>{
  if(logicGraph!==currentGraphId) return;
  $("runLogic").disabled=true;
  const graph=currentGraphId;
  try {
    const result=await api(graphUrl("/api/logic/infer"),{method:"POST",body:JSON.stringify({seeds:selectedValues($("logicSeeds")),accepted:[...$("logicConditions").querySelectorAll("input:checked")].map(n=>n.value)})});
    if(graph!==currentGraphId || $("logicModal").hidden)return;
    const derived=result.derived.map(id=>`<div class="route-card">${itemLink("node",id)}<small>Доступные связи (не обязательно независимые доказательства)</small>${(result.alternatives[id]||[]).map(r=>itemLink("relation",r)).join("")}</div>`).join("");
    const trace=result.trace.map(t=>`<div class="route-card">${t.sources.map(id=>itemLink("node",id)).join("")}${itemLink("relation",t.relation_id)} → ${t.new_targets.map(id=>itemLink("node",id)).join("")}</div>`).join("");
    const blocked=result.blocked.map(r=>`<div class="route-card">${itemLink("relation",r.relation_id)}${r.missing.length?`<small>Не хватает:</small>${r.missing.map(id=>itemLink("node",id)).join("")}`:""}${r.requires_acceptance?"<small>Условия не приняты</small>":""}</div>`).join("");
    $("logicResult").innerHTML=`<h3>Получено новых утверждений: ${result.derived.length}</h3>${derived||"Нет новых утверждений"}<details><summary>Порядок получения (${result.trace.length})</summary>${trace}</details><details><summary>Недоступные связи (${result.blocked.length})</summary>${blocked}</details><p class="field-help">${escapeHtml(result.note)}</p>`;
    $("logicResult").querySelectorAll(".graph-link").forEach(b=>b.onclick=()=>{$("logicModal").hidden=true;openItem(b.dataset.kind,b.dataset.id);});
  }catch(e){$("logicResult").textContent=e.message;}finally{$("runLogic").disabled=false;}
});

async function initialize() {
  try {
    await exclusive(async () => { await loadGraphList("main"); await loadLayoutList(); await loadGraph(); });
  } catch (error) {
    $("compileStatus").textContent = "ОШИБКА";
    $("validationReport").innerHTML = `<div class="report-error">${escapeHtml(error.message)}</div>`;
  }
}

initialize();
export { openItem, openReader, closeReader, collectLayout, flushLayout };
