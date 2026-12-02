let cy = null;
let cachedNodes = [];
let currentSelection = null;

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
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
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-content").forEach((panel) => {
    panel.classList.toggle("active", panel.id === tabId);
  });
}

function updateReport(report) {
  $("nodeCount").textContent = report.node_count;
  $("relationCount").textContent = report.relation_count;
  $("cycleCount").textContent = report.cycle_count_sample;
  const reportBox = $("validationReport");
  const errors = report.errors || [];
  $("compileStatus").textContent = errors.length ? "ЕСТЬ ОШИБКИ" : "СОБРАНО";
  $("compileStatus").style.color = errors.length ? "#ef7c83" : "#4fc69a";

  let html = "";
  if (errors.length) {
    html += errors.map((error) => `<div class="report-error">• ${escapeHtml(error)}</div>`).join("");
  } else {
    html += `<div>Ошибок структуры не обнаружено.</div>`;
  }
  if ((report.isolated_nodes || []).length) {
    html += `<div class="report-note">Изолированные вершины: ${report.isolated_nodes.map(escapeHtml).join(", ")}</div>`;
  }
  if (report.cycle_count_sample) {
    html += `<div class="report-note">${escapeHtml(report.note || "В графе есть циклы.")}</div>`;
  }
  reportBox.innerHTML = html;
}

function makeGraph(elements) {
  if (cy) {
    cy.destroy();
    cy = null;
  }
  cy = cytoscape({
    container: $("cy"),
    elements,
    layout: {
      name: "cose",
      animate: true,
      animationDuration: 450,
      nodeRepulsion: 7200,
      idealEdgeLength: 145,
      edgeElasticity: 90,
      gravity: 0.25,
      padding: 45,
      randomize: true
    },
    minZoom: 0.15,
    maxZoom: 2.5,
    style: [
      {
        selector: "node[kind='node']",
        style: {
          "label": "data(label)",
          "text-wrap": "wrap",
          "text-max-width": 132,
          "font-size": 10,
          "font-weight": 600,
          "color": "#f0f5ff",
          "text-valign": "center",
          "text-halign": "center",
          "width": 116,
          "height": 56,
          "shape": "round-rectangle",
          "background-color": "#367ce9",
          "border-width": 1,
          "border-color": "#8bb6ff",
          "padding": "7px"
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
          "label": "data(label)",
          "text-wrap": "wrap",
          "text-max-width": 105,
          "font-size": 9,
          "font-weight": 700,
          "color": "#fff6e3",
          "text-valign": "center",
          "text-halign": "center",
          "width": 82,
          "height": 66,
          "shape": "diamond",
          "background-color": "#a9782c",
          "border-width": 1,
          "border-color": "#f1c36e",
          "padding": "5px"
        }
      },
      { selector: "node[relation_type='equivalence']", style: { "background-color": "#7e68b2", "border-color": "#c2b1ed" } },
      { selector: "node[relation_type='limit']", style: { "background-color": "#367c8c", "border-color": "#8dd4df" } },
      {
        selector: "edge",
        style: {
          "width": 1.7,
          "line-color": "#7085a6",
          "target-arrow-color": "#9db4d8",
          "target-arrow-shape": "triangle",
          "curve-style": "bezier",
          "arrow-scale": 0.9
        }
      },
      { selector: "node:selected", style: { "border-width": 3, "border-color": "#ffffff", "overlay-opacity": 0.12, "overlay-color": "#8ab7ff" } },
      { selector: ".faded", style: { "opacity": 0.12 } }
    ]
  });

  cy.on("tap", "node", async (event) => {
    const data = event.target.data();
    await openItem(data.kind, data.object_id);
  });

  applySearch();
  setTimeout(() => cy && cy.fit(undefined, 45), 500);
}

async function loadGraph() {
  try {
    const data = await api("/api/graph");
    cachedNodes = [];
    for (const element of data.elements) {
      if (element.data.kind === "node") {
        cachedNodes.push({
          id: element.data.object_id,
          title: element.data.label
        });
      }
    }
    updateReport(data.report);
    makeGraph(data.elements);
    populateNodeSelectors();
  } catch (error) {
    $("compileStatus").textContent = "ОШИБКА";
    $("validationReport").innerHTML = `<div class="report-error">${escapeHtml(error.message)}</div>`;
  }
}

function applySearch() {
  if (!cy) return;
  const query = $("searchInput").value.trim().toLowerCase();
  const visible = new Set();

  cy.nodes('[kind="node"]').forEach((node) => {
    const label = String(node.data("label") || "").toLowerCase();
    const id = String(node.data("object_id") || "").toLowerCase();
    if (!query || label.includes(query) || id.includes(query)) visible.add(node.id());
  });

  cy.nodes('[kind="relation"]').forEach((node) => {
    const label = String(node.data("label") || "").toLowerCase();
    const matchesText = !query || label.includes(query) ||
      String(node.data("object_id") || "").toLowerCase().includes(query);
    const touchesVisible = node.neighborhood("node[kind='node']").some((n) => visible.has(n.id()));
    if (matchesText || touchesVisible) visible.add(node.id());
  });

  cy.nodes().forEach((node) => {
    node.style("display", visible.has(node.id()) ? "element" : "none");
  });
  cy.edges().forEach((edge) => {
    const show = visible.has(edge.source().id()) && visible.has(edge.target().id());
    edge.style("display", show ? "element" : "none");
  });
}

async function openItem(kind, id) {
  try {
    const item = await api(`/api/item/${kind}/${encodeURIComponent(id)}`);
    currentSelection = { kind, id };
    renderDetails(item);
    setTab("details");
  } catch (error) {
    showToast(error.message, true);
  }
}

function renderDetails(item) {
  $("emptyDetails").hidden = true;
  const box = $("itemDetails");
  box.hidden = false;

  const kindLabel = item.kind === "node" ? "ВЕРШИНА" : "СВЯЗЬ";
  const typeLabel = item.kind === "node" ? item.type : item.relation_type;
  let metadata = "";
  if (item.kind === "node") {
    metadata = `<div class="detail-meta">Дисциплина: ${escapeHtml(item.discipline || "—")}<br>Теги: ${escapeHtml((item.tags || []).join(", ") || "—")}</div>`;
  } else {
    metadata = `
      <div class="detail-meta">
        Исходные вершины: ${(item.sources || []).map(escapeHtml).join(", ")}<br>
        Результат: ${(item.targets || []).map(escapeHtml).join(", ")}<br>
        Условия: ${(item.conditions || []).map(escapeHtml).join("; ") || "не указаны"}
      </div>`;
  }

  const markdown = window.marked ? marked.parse(item.body || "_Содержание пока не добавлено._") : `<pre>${escapeHtml(item.body || "")}</pre>`;
  const safeBody = window.DOMPurify ? DOMPurify.sanitize(markdown) : markdown;

  box.innerHTML = `
    <div class="detail-kicker">${kindLabel}</div>
    <h1 class="detail-title">${escapeHtml(item.title)}</h1>
    <div class="detail-id">${escapeHtml(item.id)}</div>
    <div class="detail-badges"><span class="pill">${escapeHtml(typeLabel)}</span></div>
    ${metadata}
    <div class="detail-actions">
      <button class="button button-primary" id="editSelected">Редактировать</button>
      <button class="button button-quiet" id="deleteSelected">Удалить</button>
    </div>
    <div class="detail-body" id="renderedBody">${safeBody}</div>
  `;

  $("editSelected").addEventListener("click", () => {
    if (item.kind === "node") openNodeEditor(item);
    else openRelationEditor(item);
  });
  $("deleteSelected").addEventListener("click", () => deleteSelected(item));

  if (window.MathJax && window.MathJax.typesetPromise) {
    window.MathJax.typesetPromise([$("renderedBody")]).catch(() => {});
  }
}

function populateNodeSelectors() {
  for (const selectId of ["relationSources", "relationTargets"]) {
    const select = $(selectId);
    const previous = Array.from(select.selectedOptions).map((option) => option.value);
    select.innerHTML = "";
    cachedNodes.forEach((node) => {
      const option = new Option(`${node.title}  ·  ${node.id}`, node.id);
      option.selected = previous.includes(node.id);
      select.add(option);
    });
  }
}

function selectedValues(select) {
  return Array.from(select.selectedOptions).map((option) => option.value);
}

function openNodeEditor(item = null) {
  $("nodeFormTitle").textContent = item ? "Редактировать вершину" : "Новая вершина";
  $("nodeId").value = item?.id || "";
  $("nodeId").readOnly = Boolean(item);
  $("nodeTitle").value = item?.title || "";
  $("nodeType").value = item?.type || "equation";
  $("nodeDiscipline").value = item?.discipline || "classical_mechanics";
  $("nodeTags").value = (item?.tags || []).join(", ");
  $("nodeBody").value = item?.body || "";
  $("nodeMessage").textContent = "";
  $("nodeMessage").className = "form-message";
  setTab("nodeEditor");
}

function openRelationEditor(item = null) {
  populateNodeSelectors();
  $("relationFormTitle").textContent = item ? "Редактировать связь" : "Новая связь";
  $("relationId").value = item?.id || "";
  $("relationId").readOnly = Boolean(item);
  $("relationTitle").value = item?.title || "";
  $("relationType").value = item?.relation_type || "derivation";
  $("relationConditions").value = (item?.conditions || []).join("\n");
  $("relationBody").value = item?.body || "";
  for (const [selectId, values] of [
    ["relationSources", item?.sources || []],
    ["relationTargets", item?.targets || []]
  ]) {
    Array.from($(selectId).options).forEach((option) => {
      option.selected = values.includes(option.value);
    });
  }
  $("relationMessage").textContent = "";
  $("relationMessage").className = "form-message";
  setTab("relationEditor");
}

async function deleteSelected(item) {
  if (!confirm(`Удалить объект «${item.title}»? Файл Markdown будет удалён.`)) return;
  try {
    await api(`/api/item/${item.kind}/${encodeURIComponent(item.id)}`, { method: "DELETE" });
    currentSelection = null;
    $("itemDetails").hidden = true;
    $("emptyDetails").hidden = false;
    await loadGraph();
  } catch (error) {
    showToast(error.message, true);
  }
}

function showFormMessage(id, message, isError = false) {
  const el = $(id);
  el.textContent = message;
  el.className = isError ? "form-message error" : "form-message";
}

function showToast(message, isError = false) {
  const el = $("compileStatus");
  el.textContent = message;
  el.style.color = isError ? "#ef7c83" : "#4fc69a";
  setTimeout(() => { el.textContent = "СОБРАНО"; }, 2500);
}

$("nodeForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = {
    id: $("nodeId").value.trim(),
    title: $("nodeTitle").value.trim(),
    type: $("nodeType").value,
    discipline: $("nodeDiscipline").value.trim(),
    tags: $("nodeTags").value.split(",").map((x) => x.trim()).filter(Boolean),
    body: $("nodeBody").value
  };
  try {
    const saved = await api("/api/item/node", { method: "POST", body: JSON.stringify(payload) });
    showFormMessage("nodeMessage", `Сохранено: ${saved.source_file}`);
    await loadGraph();
    await openItem("node", saved.id);
  } catch (error) {
    showFormMessage("nodeMessage", error.message, true);
  }
});

$("relationForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = {
    id: $("relationId").value.trim(),
    title: $("relationTitle").value.trim(),
    relation_type: $("relationType").value,
    sources: selectedValues($("relationSources")),
    targets: selectedValues($("relationTargets")),
    conditions: $("relationConditions").value.split("\n").map((x) => x.trim()).filter(Boolean),
    body: $("relationBody").value
  };
  try {
    const saved = await api("/api/item/relation", { method: "POST", body: JSON.stringify(payload) });
    showFormMessage("relationMessage", `Сохранено: ${saved.source_file}`);
    await loadGraph();
    await openItem("relation", saved.id);
  } catch (error) {
    showFormMessage("relationMessage", error.message, true);
  }
});

$("newNodeButton").addEventListener("click", () => openNodeEditor());
$("newRelationButton").addEventListener("click", () => openRelationEditor());
$("clearNodeForm").addEventListener("click", () => openNodeEditor());
$("clearRelationForm").addEventListener("click", () => openRelationEditor());
$("reloadGraph").addEventListener("click", loadGraph);
$("searchInput").addEventListener("input", applySearch);
$("fitGraph").addEventListener("click", () => cy && cy.fit(undefined, 45));
$("zoomIn").addEventListener("click", () => cy && cy.zoom({ level: cy.zoom() * 1.2, renderedPosition: { x: cy.width()/2, y: cy.height()/2 } }));
$("zoomOut").addEventListener("click", () => cy && cy.zoom({ level: cy.zoom() / 1.2, renderedPosition: { x: cy.width()/2, y: cy.height()/2 } }));

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => setTab(tab.dataset.tab));
});

loadGraph();
