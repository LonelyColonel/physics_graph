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

function updateReport(report) {
  $("nodeCount").textContent = report.node_count;
  $("relationCount").textContent = report.relation_count;
  $("cycleCount").textContent = report.cycle_count_sample;
  const errors = report.errors || [];
  $("compileStatus").textContent = errors.length ? "ЕСТЬ ОШИБКИ" : "СОБРАНО";
  $("compileStatus").style.color = errors.length ? "#ef7c83" : "#4fc69a";

  let html = errors.length
    ? errors.map(error => `<div class="report-error">• ${escapeHtml(error)}</div>`).join("")
    : "<div>Ошибок структуры не обнаружено.</div>";
  if ((report.isolated_nodes || []).length) {
    html += `<div class="report-note">Изолированные вершины: ${report.isolated_nodes.map(escapeHtml).join(", ")}</div>`;
  }
  if (report.cycle_count_sample) {
    html += `<div class="report-note">${escapeHtml(report.note || "В графе есть циклы.")}</div>`;
  }
  for (const check of report.logical_checks || []) {
    html += `<div class="report-note">${escapeHtml(check.message || check.code || "Логическая проверка")}</div>`;
  }
  $("validationReport").innerHTML = html;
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
    ...node.position(), w: node.outerWidth() + 24, h: node.outerHeight() + 24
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
        changed = true;
        if (overlapX < overlapY) {
          const delta = (overlapX + 1) / 2 * (dx >= 0 ? 1 : -1);
          a.x -= delta; b.x += delta;
        } else {
          const delta = (overlapY + 1) / 2 * (dy >= 0 ? 1 : -1);
          a.y -= delta; b.y += delta;
        }
      }
    }
    if (!changed) break;
  }
  nodes.positions((node, index) => ({ x: positions[index].x, y: positions[index].y }));
}

function reflowVisible() {
  if (!cy) return;
  const visible = cy.elements(":visible");
  if (!visible.length) return;
  visible.layout({
    name: "cose", animate: false, randomize: true, idealEdgeLength: 235,
    nodeRepulsion: 34000, nodeDimensionsIncludeLabels: true, padding: 45, fit: false
  }).run();
  separateNodes(visible.nodes());
  cy.fit(visible, 45);
}

function makeGraph(elements) {
  if (cy) {
    cy.destroy();
    cy = null;
  }
  const savedPositions = currentLayout?.nodes || {};
  const positionEntries = Object.keys(savedPositions);
  const layoutPositions = {};
  elements.filter(element => element.data.kind).forEach((element, index) => {
    const saved = savedPositions[element.data.id];
    layoutPositions[element.data.id] = saved
      ? { x: Number(saved.x), y: Number(saved.y) }
      : { x: (index % 6) * 260, y: Math.floor(index / 6) * 150 };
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
      { selector: ".faded", style: { opacity: 0.12 } }
    ]
  });

  cy.nodes().forEach(node => {
    if (savedPositions[node.id()]?.locked) node.lock();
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

  applySearch();
  if (cy.nodes().length) {
    separateNodes(cy.nodes());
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
  currentGraphId = selectId;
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
  currentGraphId = graphId;
  readerOpen = false;
  closeReader();
  clearSelectedObject();
  $("searchInput").value = "";
  $("disciplineFilter").value = "";
  $("navMode").value = "all";
  await loadGraphList(graphId);
  await loadGraph();
}

async function loadGraph() {
  try {
    const [data, layout] = await Promise.all([
      api(graphUrl("/api/graph")), api(graphUrl("/api/layout"))
    ]);
    currentLayout = layout;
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

    updateReport(data.report);
    makeGraph(data.elements);
    populateNodeSelectors();
    $("graphTitle").textContent = currentGraphName;
    $("emptyGraphState").hidden = data.report.node_count !== 0 || data.report.relation_count !== 0;
    // A relation cannot be created until at least one vertex exists.
    $("newRelationButton").disabled = cachedNodes.length === 0;
    $("newRelationButton").title = cachedNodes.length === 0 ? "Сначала добавь хотя бы одну вершину" : "Создать связь";
  } catch (error) {
    $("compileStatus").textContent = "ОШИБКА";
    $("validationReport").innerHTML = `<div class="report-error">${escapeHtml(error.message)}</div>`;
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

async function saveCurrentLayout() {
  if (!cy) return;
  try {
    currentLayout = await api(graphUrl("/api/layout"), {
      method: "POST", body: JSON.stringify(collectLayout())
    });
    showToast("Раскладка сохранена");
  } catch (error) {
    showToast(error.message, true);
  }
}

async function restoreLayout() {
  try {
    await loadGraph();
    showToast("Раскладка восстановлена");
  } catch (error) {
    showToast(error.message, true);
  }
}

function autoLayout() {
  if (!cy?.nodes().length) return;
  cy.elements().layout({
    name: "cose", animate: false, randomize: true, idealEdgeLength: 265,
    nodeRepulsion: 38000, edgeElasticity: 90, gravity: 0.25,
    nodeDimensionsIncludeLabels: true, padding: 45, fit: false
  }).run();
  separateNodes(cy.nodes());
  cy.fit(cy.elements(":visible"), 45);
}

function toggleSelectedLock(locked) {
  if (!cy || !currentSelection || currentSelection.kind !== "node") {
    showToast("Сначала выберите вершину", true);
    return;
  }
  const node = cy.getElementById(`n:${currentSelection.id}`);
  if (locked) node.lock(); else node.unlock();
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
    if ($("navMode").value !== "all") reflowVisible();
    if (readerOpen) renderReader(item);
    else setTab("details");
  } catch (error) {
    showToast(error.message, true);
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
  return { kindLabel, typeLabel, metadata };
}

function structuredSummary(item) {
  const assumptions = (item.assumptions || []).map(item => escapeHtml(item.text || "")).filter(Boolean);
  const steps = (item.steps || item.derivation_steps || []).map(item => escapeHtml(item.title || item.body || "")).filter(Boolean);
  const references = (item.references || []).map(item => escapeHtml(item.title || "")).filter(Boolean);
  const list = (title, values) => values.length
    ? `<div class="structured-group"><div class="field-help">${title}</div><ul>${values.map(value => `<li>${value}</li>`).join("")}</ul></div>`
    : "";
  const assumptionsHtml = item.kind === "relation" ? list("Физические предположения", assumptions) : "";
  const stepsHtml = item.kind === "relation" ? list("Шаги вывода", steps) : "";
  const content = `${assumptionsHtml}${stepsHtml}${list("Источники", references)}`;
  return content ? `<div class="structured-summary">${content}</div>` : "";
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
  $("editSelected").addEventListener("click", () => {
    if (item.kind === "node") openNodeEditor(item);
    else openRelationEditor(item);
  });
  $("deleteSelected").addEventListener("click", () => deleteSelected(item));
  bindGraphLinks(box);
  typesetMath($("renderedBody"));
}

function renderReader(item) {
  const { kindLabel, typeLabel, metadata } = objectMeta(item);
  $("readerKicker").textContent = `${kindLabel} · ${typeLabel}`;
  $("readerTitle").textContent = item.title;
  $("readerSubtitle").textContent = `${item.id}  ·  ${metadata}`;
  const body = $("readerBody");
  if (window.MathJax?.typesetClear) window.MathJax.typesetClear([body]);
  body.innerHTML = structuredSummary(item) + (item.html || `<pre>${escapeHtml(item.body || "")}</pre>`);
  $("readerLinks").innerHTML = relatedLinks(item) || '<p class="muted">Пока нет связанных объектов.</p>';
  bindGraphLinks($("readerLinks"));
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
  $("nodeReferences").value = (item?.references || []).map(reference => reference.title || "").join("\n");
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
  $("relationAssumptions").value = (item?.assumptions || []).map(assumption => assumption.text || "").join("\n");
  $("relationSteps").value = (item?.steps || item?.derivation_steps || []).map(step => step.body || step.text || "").join("\n");
  $("relationReferences").value = (item?.references || []).map(reference => reference.title || "").join("\n");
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
  if (!confirm(`Удалить объект «${item.title}»? Файл Markdown будет удалён.`)) return;
  try {
    await api(graphUrl(`/api/item/${item.kind}/${encodeURIComponent(item.id)}`), { method: "DELETE" });
    closeReader();
    clearSelectedObject();
    await loadGraph();
    await loadGraphList(currentGraphId);
  } catch (error) {
    showToast(error.message, true);
  }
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
  const payload = {
    name: $("newGraphName").value.trim(),
    id: $("newGraphId").value.trim()
  };
  try {
    const graph = await api("/api/graphs", { method: "POST", body: JSON.stringify(payload) });
    closeNewGraphModal();
    await loadGraphList(graph.id);
    clearSelectedObject();
    $("searchInput").value = "";
    $("disciplineFilter").value = "";
    $("navMode").value = "all";
    await loadGraph();
    showToast(`Создан пустой граф «${graph.name}»`);
  } catch (error) {
    showFormMessage("newGraphMessage", error.message, true);
  }
}

// Node creation/editing
$("nodeForm").addEventListener("submit", async event => {
  event.preventDefault();
  const payload = {
    id: $("nodeId").value.trim(),
    create_only: !$("nodeId").readOnly,
    title: $("nodeTitle").value.trim(),
    type: $("nodeType").value,
    discipline: $("nodeDiscipline").value.trim(),
    tags: $("nodeTags").value.split(",").map(value => value.trim()).filter(Boolean),
    references: $("nodeReferences").value.split("\n").map(value => value.trim()).filter(Boolean),
    body: $("nodeBody").value
  };
  try {
    const saved = await api(graphUrl("/api/item/node"), { method: "POST", body: JSON.stringify(payload) });
    showFormMessage("nodeMessage", `Сохранено: ${saved.source_file}`);
    await loadGraph();
    await loadGraphList(currentGraphId);
    await openItem("node", saved.id);
  } catch (error) {
    showFormMessage("nodeMessage", error.message, true);
  }
});

// Relation creation/editing
$("relationForm").addEventListener("submit", async event => {
  event.preventDefault();
  const payload = {
    id: $("relationId").value.trim(),
    create_only: !$("relationId").readOnly,
    title: $("relationTitle").value.trim(),
    relation_type: $("relationType").value,
    sources: selectedValues($("relationSources")),
    targets: selectedValues($("relationTargets")),
    conditions: $("relationConditions").value.split("\n").map(value => value.trim()).filter(Boolean),
    logical_status: $("relationLogicalStatus").value,
    assumptions: $("relationAssumptions").value.split("\n").map(value => value.trim()).filter(Boolean),
    steps: $("relationSteps").value.split("\n").map(value => value.trim()).filter(Boolean),
    references: $("relationReferences").value.split("\n").map(value => value.trim()).filter(Boolean),
    body: $("relationBody").value
  };
  try {
    const saved = await api(graphUrl("/api/item/relation"), { method: "POST", body: JSON.stringify(payload) });
    showFormMessage("relationMessage", `Сохранено: ${saved.source_file}`);
    await loadGraph();
    await loadGraphList(currentGraphId);
    await openItem("relation", saved.id);
  } catch (error) {
    showFormMessage("relationMessage", error.message, true);
  }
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
  await loadGraph();
  await loadGraphList(currentGraphId);
});
$("searchInput").addEventListener("input", applySearch);
$("fitGraph").addEventListener("click", () => {
  if (cy?.nodes().length) cy.fit(cy.elements(":visible"), 45);
});
$("saveLayout").addEventListener("click", saveCurrentLayout);
$("restoreLayout").addEventListener("click", restoreLayout);
$("autoLayout").addEventListener("click", autoLayout);
$("lockSelected").addEventListener("click", () => toggleSelectedLock(true));
$("unlockSelected").addEventListener("click", () => toggleSelectedLock(false));
$("zoomIn").addEventListener("click", () => cy && cy.zoom({
  level: cy.zoom() * 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 }
}));
$("zoomOut").addEventListener("click", () => cy && cy.zoom({
  level: cy.zoom() / 1.2, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 }
}));
$("disciplineFilter").addEventListener("change", () => { applySearch(); reflowVisible(); });
$("navMode").addEventListener("change", () => { applySearch(); reflowVisible(); });
$("resetView").addEventListener("click", () => {
  $("searchInput").value = "";
  $("disciplineFilter").value = "";
  $("navMode").value = "all";
  applySearch();
  reflowVisible();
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
    if (!$("newGraphModal").hidden) closeNewGraphModal();
    else if (readerOpen) closeReader();
  }
});

async function initialize() {
  try {
    await loadGraphList("main");
    await loadGraph();
  } catch (error) {
    $("compileStatus").textContent = "ОШИБКА";
    $("validationReport").innerHTML = `<div class="report-error">${escapeHtml(error.message)}</div>`;
  }
}

initialize();
export { openItem, openReader, closeReader };
