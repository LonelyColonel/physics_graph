import {c as cytoscape} from "./vendor/cytoscape.mjs";
let cy = null;
let cachedNodes = [];
let currentSelection = null;
let mathQueue = Promise.resolve();
let requestSerial = 0;
const relationNames = {derivation:"Вывод", equivalence:"Эквив.", limit:"Предел", special_case:"Частный случай", construction:"Построение", assumption:"Допущение", interpretation:"Интерпретация", application:"Применение"};
const nodePrefix = kind => kind === "node" ? "n:" : "r:";
const measure = document.createElement("canvas").getContext("2d");
function wrapLabel(title, width=170) {
  measure.font = "600 12px Arial";
  const lines=[]; let line="";
  for(const word of String(title).split(/\s+/)) {
    if(measure.measureText((line ? line+" " : "")+word).width <= width) {line += (line ? " " : "")+word; continue;}
    if(line) lines.push(line); line="";
    for(const ch of word) {if(measure.measureText(line+ch).width>width && line){lines.push(line);line="";} line+=ch;}
  }
  if(line) lines.push(line);
  return lines;
}
function prepareElements(elements){
  return elements.map(el=>{
    const d=el.data;
    if(!d.kind) return el;
    // Full titles are always retained; long diamond labels are abbreviated.
    let lines=wrapLabel(d.label, d.kind==="relation"?105:168);
    if(d.kind==="relation"&&lines.length>2){lines=lines.slice(0,2);while(measure.measureText(lines[1]+"…").width>105)lines[1]=lines[1].slice(0,-1);lines[1]+="…";}
    return {...el,data:{...d, displayLabel:lines.join("\n"), boxWidth:d.kind==="relation"?244:190, boxHeight:d.kind==="relation"?Math.max(124,lines.length*36+52):Math.max(60,lines.length*17+24)}};
  });
}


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
    if(tab.dataset.tab) tab.classList.toggle("active", tab.dataset.tab === tabId);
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

// A small deterministic collision pass after the force layout.
function separateNodes(nodes){
  const list=nodes.toArray();
  const pos=list.map(n=>({...n.position(),w:n.outerWidth()+24,h:n.outerHeight()+24}));
  for(let pass=0;pass<70;pass++){
    let changed=false;
    for(let i=0;i<pos.length;i++)for(let j=i+1;j<pos.length;j++){
      const a=pos[i],b=pos[j],dx=b.x-a.x,dy=b.y-a.y;
      const ox=(a.w+b.w)/2-Math.abs(dx),oy=(a.h+b.h)/2-Math.abs(dy);
      if(ox<=0||oy<=0)continue;changed=true;
      if(ox<oy){const d=(ox+1)/2*(dx>=0?1:-1);a.x-=d;b.x+=d;}
      else{const d=(oy+1)/2*(dy>=0?1:-1);a.y-=d;b.y+=d;}
    }
    if(!changed)break;
  }
  nodes.positions((n,i)=>({x:pos[i].x,y:pos[i].y}));
}
function reflowVisible(){
  if(!cy)return;
  const visible=cy.elements(":visible");
  if(!visible.length)return;
  visible.layout({name:"cose",animate:false,randomize:true,idealEdgeLength:235,nodeRepulsion:34000,nodeDimensionsIncludeLabels:true,padding:45,fit:false}).run();
  separateNodes(visible.nodes());cy.fit(visible,45);
}
function makeGraph(elements) {
  if (cy) {
    cy.destroy();
    cy = null;
  }
  cy = cytoscape({
    container: $("cy"),
    elements: prepareElements(elements),
    layout: {
      name: "cose",
      animate: false,
      animationDuration: 450,
      nodeRepulsion: 38000,
      idealEdgeLength: 265,
      edgeElasticity: 90,
      gravity: 0.25,
      padding: 45,
      randomize: true,
      nodeDimensionsIncludeLabels: true
    },
    minZoom: 0.15,
    maxZoom: 2.5,
    style: [
      {
        selector: "node[kind='node']",
        style: {
          "label": "data(displayLabel)",
          "text-wrap": "wrap",
          "font-family": "Arial",
          "text-max-width": 174,
          "font-size": 12,
          "font-weight": 600,
          "color": "#f0f5ff",
          "text-valign": "center",
          "text-halign": "center",
          "width": "data(boxWidth)",
          "height": "data(boxHeight)",
          "shape": "round-rectangle",
          "background-color": "#367ce9",
          "border-width": 1,
          "border-color": "#8bb6ff",
          "padding": "0px"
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
          "label": "data(displayLabel)",
          "text-wrap": "wrap",
          "font-family": "Arial",
          "text-max-width": 112,
          "font-size": 12,
          "font-weight": 600,
          "color": "#fff6e3",
          "text-valign": "center",
          "text-halign": "center",
          "width": "data(boxWidth)",
          "height": "data(boxHeight)",
          "shape": "diamond",
          "background-color": "#a9782c",
          "border-width": 1,
          "border-color": "#f1c36e",
          "padding": "0px"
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

  cy.on("tap", "edge", event=>{
    const rel=[event.target.source(),event.target.target()].find(n=>n.data("kind")==="relation");
    if(rel) openItem("relation",rel.data("object_id"));
  });
  cy.on("mouseover", "node",event=>{$("cy").title=event.target.data("label");});
  cy.on("mouseout", "node",()=>{$("cy").title="";});
  applySearch();
  separateNodes(cy.nodes());
  cy.fit(cy.elements(":visible"),45);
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
    const filter=$("disciplineFilter"), old=filter.value;
    filter.replaceChildren(new Option("Все дисциплины",""));
    const disciplines=[...new Set(data.elements.filter(e=>e.data.kind==="node").map(e=>e.data.discipline).filter(Boolean))].sort();
    for(const d of disciplines) filter.add(new Option(({classical_mechanics:"Классическая механика",mathematics:"Математика",field_theory:"Теория поля",quantum_mechanics:"Квантовая механика",statistical_physics:"Статистическая физика"})[d]||d,d));
    filter.value=disciplines.includes(old)?old:"";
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
  const query=$("searchInput").value.trim().toLowerCase(), discipline=$("disciplineFilter").value;
  const mode=$("navMode").value;
  let visible=cy.nodes();
  if(query || discipline){
    const matched=cy.nodes().filter(n=>{
      const text=(n.data("label")+" "+n.data("object_id")).toLowerCase();
      const disciplineOK=!discipline||(n.data("kind")==="node"?n.data("discipline")===discipline:n.neighborhood("node").some(x=>x.data("discipline")===discipline));
      return disciplineOK && (!query||text.includes(query));
    });
    const rels=matched.filter("[kind='relation']").union(matched.neighborhood("node[kind='relation']"));
    // Do not hide co-premises of a displayed relation.
    visible=matched.union(rels).union(rels.neighborhood("node"));
  }
  if(mode!=="all" && currentSelection){
    const origin=cy.getElementById(nodePrefix(currentSelection.kind)+currentSelection.id);
    if(origin.length){
      let focus=origin;
      if(mode==="incoming") focus=focus.union(origin.predecessors().nodes());
      if(mode==="outgoing") focus=focus.union(origin.successors().nodes());
      if(mode==="neighbors") focus=focus.union(origin.neighborhood("node"));
      // A forward relation may require extra premises which are not consequences.
      focus=focus.union(focus.filter("[kind='relation']").incomers("node"));
      if(mode==="neighbors") focus=focus.union(focus.filter("[kind='relation']").neighborhood("node"));
      visible=focus;
    }
  }
  cy.batch(()=>{
    cy.elements().style("display","none");
    visible.style("display","element");
    cy.edges().filter(e=>visible.contains(e.source())&&visible.contains(e.target())).style("display","element");
  });
}
function itemLink(kind,id){
  const title=cy?.getElementById(nodePrefix(kind)+id).data("label")||id;
  return `<button class="graph-link" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(id)}">${escapeHtml(title)}</button>`;
}
function relatedLinks(item){
  if(!cy) return "";
  const origin=cy.getElementById(nodePrefix(item.kind)+item.id);
  if(item.kind==="relation") return `<div class="related"><h3>Все исходные вершины (совместно)</h3>${(item.sources||[]).map(id=>itemLink("node",id)).join("")}<h3>Результаты</h3>${(item.targets||[]).map(id=>itemLink("node",id)).join("")}</div>`;
  const group=(nodes)=>nodes.map(n=>{
    const premises=n.incomers("node").map(x=>itemLink("node",x.data("object_id"))).join("");
    return `<div class="route-card">${itemLink("relation",n.data("object_id"))}<div class="field-help">Все предпосылки:</div>${premises}</div>`;
  }).join("")||'<p class="muted">Нет записанных связей.</p>';
  return `<div class="related"><h3>Способы получить эту вершину</h3>${group(origin.incomers("node[kind='relation']"))}<h3>Прямые следствия / применения</h3>${group(origin.outgoers("node[kind='relation']"))}</div>`;
}

async function openItem(kind, id) {
  const serial=++requestSerial;
  try {
    const item = await api(`/api/item/${kind}/${encodeURIComponent(id)}`);
    if(serial!==requestSerial)return;
    currentSelection = { kind, id };
    cy?.nodes().unselect();
    cy?.getElementById(nodePrefix(kind)+id).select();
    renderDetails(item);
    applySearch();
    if($("navMode").value!=="all") reflowVisible();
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
  const typeLabel = item.kind === "node" ? item.type : (relationNames[item.relation_type]||item.relation_type);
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

  const safeBody = item.html || `<pre>${escapeHtml(item.body || "")}</pre>`;
  if(window.MathJax?.typesetClear) window.MathJax.typesetClear([box]);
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
    <div class="detail-body tex2jax_ignore" id="renderedBody">${safeBody}</div>
    ${relatedLinks(item)}
  `;

  $("editSelected").addEventListener("click", () => {
    if (item.kind === "node") openNodeEditor(item);
    else openRelationEditor(item);
  });
  $("deleteSelected").addEventListener("click", () => deleteSelected(item));

  box.querySelectorAll(".graph-link").forEach(button=>button.onclick=()=>openItem(button.dataset.kind,button.dataset.id));
  const body=$("renderedBody");
  mathQueue=mathQueue.catch(()=>{}).then(async()=>{
    if(!body.isConnected)return;
    if(!window.MathJax?.startup?.promise) throw new Error("MathJax не загружен");
    await window.MathJax.startup.promise;
    if(body.isConnected) await window.MathJax.typesetPromise([body]);
  }).catch(err=>{if(body.isConnected){const warning=document.createElement("p");warning.className="report-error";warning.textContent="Ошибка отображения формул: "+err.message;body.prepend(warning);}});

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
    create_only: !$("nodeId").readOnly,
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
    create_only: !$("relationId").readOnly,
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
$("fitGraph").addEventListener("click", () => cy && cy.fit(cy.elements(":visible"), 45));
$("zoomIn").addEventListener("click", () => cy && cy.zoom({ level: cy.zoom() * 1.2, renderedPosition: { x: cy.width()/2, y: cy.height()/2 } }));
$("zoomOut").addEventListener("click", () => cy && cy.zoom({ level: cy.zoom() / 1.2, renderedPosition: { x: cy.width()/2, y: cy.height()/2 } }));

document.querySelectorAll(".tab").forEach((tab) => {
  if(tab.dataset.tab) tab.addEventListener("click", () => setTab(tab.dataset.tab));
});

$("disciplineFilter").addEventListener("change",()=>{applySearch();reflowVisible();});
$("navMode").addEventListener("change",()=>{applySearch();reflowVisible();});
$("resetView").addEventListener("click",()=>{ $("searchInput").value=""; $("disciplineFilter").value=""; $("navMode").value="all";applySearch();reflowVisible();});
$("wideReader").addEventListener("click",()=>{document.querySelector(".workspace").classList.toggle("reader-wide");cy?.resize();});
loadGraph();
export {openItem};
