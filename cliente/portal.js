/* =====================================================================
   Área do cliente MC Informática
   Consome a Edge Function customer-api do MC Tech (Supabase próprio em
   api.mcinformatica.net.br). O portal só lê o que a API entrega para o
   cliente logado; valores de custo não existem nas respostas e o banco
   bloqueia o cliente de ler cost_price direto (correção de 31/12/2026).
   Tudo que vem da API é tratado como texto (esc/textContent), nunca HTML.
   ===================================================================== */
(() => {
  "use strict";
  const CFG = window.MC_PORTAL || {};
  const API = String(CFG.API_URL || "").replace(/\/+$/, "");
  const FN = API + "/functions/v1/customer-api";
  const WA = "https://wa.me/" + (CFG.WHATSAPP_LOJA || "5516996198688") + "?text=";
  const SESSAO = "mc_portal_sessao";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const brl = (v) => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const dig = (s) => String(s ?? "").replace(/\D/g, "");
  const dataBR = (s) => {
    if (!s) return "";
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s);
  };
  const dataHora = (v) => {
    const d = new Date(v);
    return isNaN(d) ? "" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).replace(", ", " às ");
  };

  // Mesma regra da customer-api (normalizePhoneDigits + buildPhoneLoginEmail)
  const loginDigits = (v) => { const d = dig(v); return d.startsWith("55") && d.length > 11 ? d.slice(2) : d; };
  const loginEmail = (v) => `cliente.${loginDigits(v)}@login.infotech.local`;

  /* ---------------- Sessão ---------------- */
  const lerSessao = () => { try { return JSON.parse(sessionStorage.getItem(SESSAO) || "null"); } catch { return null; } };
  const salvarSessao = (s) => {
    if (!s || !s.access_token) return;
    const sess = { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + num(s.expires_in || 3600) };
    try { sessionStorage.setItem(SESSAO, JSON.stringify(sess)); } catch { /* sem storage: sessão só em memória */ }
    memoria = sess;
  };
  let memoria = lerSessao();
  const limparSessao = () => { memoria = null; try { sessionStorage.removeItem(SESSAO); } catch { /* ok */ } };

  async function authFetch(caminho, corpo) {
    const r = await fetch(API + "/auth/v1/token?grant_type=" + caminho, {
      method: "POST",
      headers: { apikey: CFG.ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(corpo)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error_description || j.msg || "Falha de autenticação"), { status: r.status });
    return j;
  }
  async function tokenValido() {
    if (!memoria) return null;
    if (memoria.expires_at - 60 > Date.now() / 1000) return memoria.access_token;
    try { salvarSessao(await authFetch("refresh_token", { refresh_token: memoria.refresh_token })); return memoria.access_token; }
    catch { limparSessao(); return null; }
  }
  async function api(rota, opcoes = {}) {
    const token = opcoes.publico ? null : await tokenValido();
    if (!opcoes.publico && !token) throw Object.assign(new Error("Sessão expirada"), { status: 401 });
    const r = await fetch(FN + rota, {
      method: opcoes.metodo || "GET",
      headers: Object.assign({ apikey: CFG.ANON_KEY, "Content-Type": "application/json" }, token ? { Authorization: "Bearer " + token } : {}),
      body: opcoes.corpo ? JSON.stringify(opcoes.corpo) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || j.message || "Erro " + r.status), { status: r.status });
    return j;
  }

  /* ---------------- Workflow da OS ---------------- */
  /* Mesma ordem do "Fluxo operacional da OS" do MC Tech desktop */
  const PASSOS = [
    { nome: "Recebido", st: ["aberta", "recebido", "recebida"] },
    { nome: "Início de avaliação", st: ["em_analise", "em_avaliacao"] },
    { nome: "Aguardando aprovação", st: ["aguardando_aprovacao"] },
    { nome: "Aguardando peça", st: ["aguardando_peca"], peca: true },
    { nome: "Fila de manutenção", st: ["aprovada", "fila_manutencao"] },
    { nome: "Em manutenção", st: ["em_manutencao", "em_execucao", "aguardando_pagamento"] },
    { nome: "Pronto para retirada", st: ["concluida", "pronto_retirada"] },
    { nome: "Entregue", st: ["entregue"] }
  ];
  /* A etapa "Aguardando peça" só aparece quando a OS tem peça encomendada */
  const temPeca = (o) => {
    if (String(o.status || "").toLowerCase() === "aguardando_peca") return true;
    const itens = ((o.financial_breakdown || {}).items) || [];
    return itens.some((i) => /aguardando pe[cç]a|previs[aã]o de chegada/i.test(String(i.description || "")));
  };
  /* Prazo de entrega e andamento por item (proposta e compra). Campos opcionais do servidor:
     delivery_time (texto), expected_date (data), fulfillment_status, fulfillment_note, fulfillment_updated_at. */
  const ANDAMENTO = { aguardando_peca: ["Aguardando peça", "warn"], encomendado: ["Encomendado", "warn"], em_transito: ["A caminho", "warn"], chegou: ["Chegou na loja", "ok"], pronto: ["Pronto para retirada", "ok"], pronto_retirada: ["Pronto para retirada", "ok"], entregue: ["Entregue", "ok"] };
  function prazoItem(i) {
    const txt = String(i.delivery_time || "").trim();
    const dt = i.expected_date ? dataBR(i.expected_date) : "";
    return [txt, dt ? "previsão " + dt : ""].filter(Boolean).join(" · ");
  }
  function infoItem(i) {
    const pz = prazoItem(i);
    const a = ANDAMENTO[String(i.fulfillment_status || "").toLowerCase()];
    const nota = String(i.fulfillment_note || "").trim();
    const esperando = i.approval_status === "approved" && i.expected_date && !String(i.fulfillment_status || "").trim()
      ? `<small class="pc-andam"><span class="pc-tag warn">Aguardando chegada · previsão ${esc(dataBR(i.expected_date))}</span></small>` : "";
    return esperando + (pz ? `<small class="pc-prazo"><i class="fa-regular fa-calendar" aria-hidden="true"></i> Prazo de entrega: ${esc(pz)}</small>` : "")
      + (a || nota ? `<small class="pc-andam">${a ? `<span class="pc-tag ${a[1]}">${esc(a[0])}</span>` : ""}${nota ? " " + esc(nota) : ""}${i.fulfillment_updated_at ? ` <span class="pc-mute">· atualizado em ${esc(dataHora(i.fulfillment_updated_at))}</span>` : ""}</small>` : "");
  }
  /* Descrição do item sem prefixos internos ("Venda/peca para aprovacao:") e sem disponibilidade/previsão,
     que já aparecem no aviso de peça e na etiqueta de previsão. */
  function descLimpa(d) {
    return String(d || "").replace(/^\s*venda\s*\/\s*pe[cç]a(\s+para\s+aprova[cç][aã]o)?\s*:\s*/i, "")
      .replace(/\s*[.;-]?\s*disponibilidade\s*:[^.]*\.?/i, "").replace(/\s*[.;-]?\s*previs[aã]o de chegada\s*:?\s*\d{2}\/\d{2}\/\d{4}\.?/i, "").trim() || String(d || "");
  }
  /* Peça da OS: aviso em destaque por peça aprovada com previsão de chegada.
     Recebida = linha do histórico com legacy_source "part-receipt:<id do item>". */
  function pecaOS(o) {
    const itens = (((o.financial_breakdown || {}).items) || []).filter((i) =>
      i.approval_status === "approved" && /venda|pe[cç]a|produto|part/i.test(String(i.item_type || i.type || "")) &&
      /aguardando pe[cç]a|previs[aã]o de chegada/i.test(String(i.description || "")));
    if (!itens.length) return "";
    const hist = Array.isArray(o.history) ? o.history : [];
    const linhas = itens.map((i) => {
      const d = String(i.description || "");
      const m = d.match(/previs[aã]o de chegada:?\s*(\d{2}\/\d{2}\/\d{4})/i) || d.match(/(\d{2}\/\d{2}\/\d{4})/);
      const prev = m ? m[1] : "";
      const nome = d.split(/[.;(]|\s[-–]\s|disponibilidade|previs[aã]o/i)[0].trim() || "Peça";
      const ids = [i.id, i.history_id].filter(Boolean).map(String);
      const rec = hist.find((h) => { const ls = String(h.legacy_source || ""); return ls.startsWith("part-receipt:") && ids.includes(ls.slice(13)); });
      return { nome, prev, chegou: rec ? rec.date : "" };
    });
    const todas = linhas.every((l) => l.chegou);
    return `<section class="pc-peca ${todas ? "ok" : "warn"}" aria-label="Peça da OS"><h3><i class="fa-solid ${todas ? "fa-box-open" : "fa-truck-fast"}" aria-hidden="true"></i> ${todas ? "Peça recebida pela loja" : "Aguardando peça para o seu equipamento"}</h3><ul>`
      + linhas.map((l) => `<li><b>${esc(l.nome)}:</b> ${l.chegou ? `chegou em ${esc(dataBR(l.chegou))}${l.prev ? ` (previsão era ${esc(l.prev)})` : ""}` : `aguardando chegada${l.prev ? ` · previsão ${esc(l.prev)}` : ""}`}</li>`).join("")
      + "</ul>" + (todas ? "" : '<p>Assim que a peça chegar, a loja confirma o recebimento e a OS entra na fila de manutenção. A chegada pode acontecer antes da previsão.</p>') + "</section>";
  }
  const passosDe = (o) => PASSOS.filter((p) => !p.peca || temPeca(o));
  const passoDe = (o) => {
    const ps = passosDe(o), st = String(o.status || "").toLowerCase();
    const i = ps.findIndex((p) => p.st.includes(st));
    return i < 0 ? 0 : i;
  };
  /* Cliente já decidiu todos os itens, mas a loja ainda não moveu a OS */
  const respondida = (o) => {
    const itens = ((o.financial_breakdown || {}).items) || [];
    return itens.length > 0 && !itens.some((i) => i.approval_status === "pending");
  };
  const nomePasso = (o, i) => {
    const st = String(o.status || "").toLowerCase(), nome = passosDe(o)[i].nome;
    if (nome === "Aguardando aprovação" && st === "aguardando_aprovacao" && respondida(o)) return "Aprovação respondida";
    return nome;
  };
  const encerrada = (o) => ["entregue", "recusada", "desistencia", "desistencia_cliente", "cancelada"].includes(String(o.status || "").toLowerCase());

  /* Registro com data e hora: vem das linhas type="status" do histórico da OS.
     O MC Tech não grava o código da etapa, só o texto; por isso a etapa é reconhecida pela frase. */
  const REGRAS_ETAPA = [
    [/encerrada|desist[eê]ncia|cliente recusou/i, "Encerrada"],
    [/^ordem de servi[cç]o aberta|equipamento recebido/i, "Recebido"],
    [/in[ií]cio de avalia/i, "Início de avaliação"],
    [/aguardando aprova/i, "Aguardando aprovação"],
    [/aguardando pe[cç]a/i, "Aguardando peça"],
    [/fila de manuten/i, "Fila de manutenção"],
    [/em manuten/i, "Em manutenção"],
    [/entregue/i, "Entregue"],
    [/^os finalizada|conclus[aã]o t[eé]cnica/i, "Pronto para retirada"]
  ];
  const etapaDe = (txt) => { const r = REGRAS_ETAPA.find(([re]) => re.test(String(txt || ""))); return r ? r[1] : ""; };
  function eventos(o) {
    const lista = [];
    (Array.isArray(o.history) ? o.history : []).forEach((h) => {
      if (h.type !== "status" || !h.date) return;
      const nome = etapaDe(h.description);
      if (nome) lista.push({ at: h.date, nome, etapa: true });
    });
    (((o.financial_breakdown || {}).items) || []).forEach((i) => {
      if (!i.customer_decision_at || !/^(approved|rejected)$/.test(i.approval_status || "")) return;
      lista.push({ at: i.customer_decision_at, nome: (i.approval_status === "approved" ? "Você aprovou: " : "Você recusou: ") + i.description });
    });
    return lista.sort((a, b) => new Date(a.at) - new Date(b.at));
  }
  const duracao = (ms) => {
    const min = Math.max(0, Math.round(ms / 60000));
    if (min < 1) return "menos de 1 min";
    if (min < 60) return min + " min";
    const h = Math.floor(min / 60), m = min % 60;
    if (h < 24) return h + "h" + (m ? " " + m + "min" : "");
    const d = Math.floor(h / 24), hr = h % 24;
    return d + (d === 1 ? " dia" : " dias") + (hr ? " e " + hr + "h" : "");
  };
  function registro(o) {
    const ev = eventos(o);
    if (!ev.length) return "";
    const etapas = ev.filter((e) => e.etapa);
    const linhas = ev.map((e) => {
      let tempo = "";
      if (e.etapa) {
        const prox = etapas[etapas.indexOf(e) + 1];
        tempo = prox ? "durou " + duracao(new Date(prox.at) - new Date(e.at)) : (encerrada(o) ? "" : "há " + duracao(Date.now() - new Date(e.at)));
      }
      return `<li class="${e.etapa ? "et" : "dec"}"><time datetime="${esc(e.at)}">${esc(dataHora(e.at))}</time><span>${esc(e.nome)}</span>${tempo ? `<small>${esc(tempo)}</small>` : ""}</li>`;
    }).join("");
    const total = etapas.length > 1 ? `<p class="pc-mute">Tempo total até agora: ${esc(duracao((encerrada(o) ? new Date(etapas[etapas.length - 1].at) : Date.now()) - new Date(etapas[0].at)))}</p>` : "";
    return `<details class="pc-registro"><summary><i class="fa-regular fa-clock" aria-hidden="true"></i> Ver o registro com data e hora</summary><ul>${linhas}</ul>${total}</details>`;
  }
  /* Primeiro horário em que a OS entrou em cada etapa */
  const horaEtapa = (o) => { const m = {}; eventos(o).forEach((e) => { if (e.etapa && !m[e.nome]) m[e.nome] = e.at; }); return m; };

  function linhaTempo(o) {
    const at = passoDe(o), fim = String(o.status).toLowerCase() === "entregue", ps = passosDe(o), hs = horaEtapa(o);
    return `<ol class="pc-tl n${ps.length}" aria-label="Andamento da ordem de serviço">` + ps.map((p, i) => {
      const cl = i < at || fim ? "feito" : i === at ? "atual" : "";
      const h = cl && hs[p.nome] ? `<small class="pc-tlh">${esc(dataHora(hs[p.nome]).replace(" às ", " · "))}</small>` : cl === "feito" ? '<small class="pc-tlh sem">sem horário registrado</small>' : "";
      return `<li class="${cl}"${cl === "atual" ? ' aria-current="step"' : ""}><span class="pt" aria-hidden="true">${cl === "feito" ? '<i class="fa-solid fa-check"></i>' : i + 1}</span><span class="nm">${esc(nomePasso(o, i))}</span>${h}</li>`;
    }).join("") + "</ol>" + registro(o);
  }
  function itensFinanceiros(o, leitura) {
    const fb = o.financial_breakdown || {};
    const itens = Array.isArray(fb.items) ? fb.items : [];
    if (!itens.length) return "";
    return '<div class="pc-itens">' + itens.map((i) => {
      const pend = !leitura && i.approval_status === "pending";
      const hid = esc(i.history_id || i.id);
      const botoes = pend
        ? `<div class="pc-acoes"><button class="pc-bt ok" type="button" data-decidir="approved" data-os="${esc(o.id)}" data-item="${hid}">Aprovar</button><button class="pc-bt" type="button" data-decidir="rejected" data-os="${esc(o.id)}" data-item="${hid}">Recusar</button></div>`
        : "";
      const prev = (String(i.description || "").match(/previs[aã]o de chegada:?\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1];
      return `<div class="pc-item"><p>${esc(descLimpa(i.description))}${prev && !i.expected_date ? `<br><small class="pc-andam"><span class="pc-tag warn">Previsão de chegada ${esc(prev)}</span></small>` : ""}${infoItem(i)}<br><small>${esc(i.approval_status_label || "")}${i.customer_decision_at ? " em " + esc(dataHora(i.customer_decision_at)) : ""}</small></p><p class="v">${brl(i.value)}</p>${botoes}</div>`;
    }).join("") + "</div>";
  }

  /* Aprovação de orçamento (POST /customer/service-orders/<id>/approval) */
  function pedirConfirmacao(os, item, decisao) {
    const o = (dados.serviceOrders || []).find((x) => x.id === os);
    const it = o && ((o.financial_breakdown || {}).items || []).find((x) => (x.history_id || x.id) === item);
    if (!it) return;
    const alvo = $("conf-" + os);
    const verbo = decisao === "approved" ? "Aprovar" : "Recusar";
    alvo.innerHTML = `<div class="pc-aviso" role="alertdialog" aria-labelledby="ct-${esc(os)}"><p id="ct-${esc(os)}"><b>${verbo} este serviço?</b><br>${esc(it.description)} · ${brl(it.value)}</p>`
      + (decisao === "rejected" ? `<label class="pc-motivo" for="mot-${esc(os)}">Se quiser, conte o motivo da recusa<textarea id="mot-${esc(os)}" maxlength="1000" rows="2" placeholder="Ex.: vou pensar no orçamento, prefiro só o diagnóstico"></textarea></label>` : "")
      + `<div class="pc-acoes"><button class="pc-bt ok" type="button" data-confirmar="${esc(decisao)}" data-os="${esc(os)}" data-item="${esc(item)}">Sim, ${verbo.toLowerCase()}</button><button class="pc-bt" type="button" data-cancelar="${esc(os)}">Voltar</button></div></div>`;
    alvo.querySelector("[data-confirmar]").focus();
  }
  async function enviarDecisao(os, item, decisao, botao) {
    botao.disabled = true; enviando = true;
    const alvo = $("conf-" + os);
    const campo = $("mot-" + os), motivo = campo ? campo.value.trim().slice(0, 1000) : "";
    try {
      await api("/customer/service-orders/" + encodeURIComponent(os) + "/approval", { metodo: "POST", corpo: Object.assign({ decision: decisao, historyIds: [item] }, motivo ? { reason: motivo } : {}) });
      dados = await api("/customer/home"); assinatura = JSON.stringify(dados); ultimaAcao = Date.now(); render();
      const novo = $("conf-" + os);
      if (novo && novo.closest("details")) novo.closest("details").open = true;
      if (novo) novo.innerHTML = `<p class="pc-aviso" role="status">${decisao === "approved" ? "Serviço aprovado. A loja já foi avisada." : "Serviço recusado. A loja já foi avisada."}</p>`;
    } catch (e) {
      tratarErro(e); botao.disabled = false;
      if (alvo) alvo.insertAdjacentHTML("beforeend", `<p class="pc-erro" role="alert">${esc(e.message || "Não foi possível registrar agora.")}</p>`);
    } finally { enviando = false; }
  }

  /* ---------------- Configuração do equipamento ----------------
     equipment.config é texto livre. Ex.: "Ryzen 5 5600 - 32GB RAM DDR4 (8x4) - RTX 5060"
     ou "Equipamento: … Processador: … Placa-mãe: … Memória: …". */
  const ROTULOS = ["Equipamento", "Processador", "CPU", "Placa-mãe", "Placa mãe", "Placa de vídeo", "Placa de video", "GPU", "Vídeo", "Video", "BIOS", "Memória", "Memoria", "RAM", "Armazenamento", "SSD", "HD", "Fonte", "Gabinete", "Sistema", "Windows", "Monitor", "Rede", "Wi-Fi"];
  const ICONE = (t) => {
    const s = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (/processador|cpu|ryzen|intel|core i\d|xeon|athlon|pentium|celeron/.test(s)) return "fa-microchip";
    if (/placa de video|gpu|rtx|gtx|radeon|rx ?\d|arc|geforce|video/.test(s)) return "fa-display";
    if (/memoria|ram|ddr/.test(s)) return "fa-memory";
    if (/ssd|hd\b|nvme|armazenamento|tb\b|m\.2/.test(s)) return "fa-hard-drive";
    if (/fonte|watts?|\d+ ?w\b|80 plus/.test(s)) return "fa-plug";
    if (/placa-mae|placa mae|chipset|b\d{3}|a\d{3}|h\d{3}|x\d{3}|z\d{3}/.test(s)) return "fa-server";
    if (/windows|linux|sistema|bios/.test(s)) return "fa-gear";
    return "fa-circle-check";
  };
  function lerConfig(txt) {
    const t = String(txt || "").replace(/\r/g, "").trim();
    if (!t) return [];
    const re = new RegExp("(" + ROTULOS.map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")\\s*:", "gi");
    const marcas = [...t.matchAll(re)];
    if (marcas.length >= 2) {
      return marcas.map((m, i) => {
        const ini = m.index + m[0].length, fim = i + 1 < marcas.length ? marcas[i + 1].index : t.length;
        return { k: m[1], v: t.slice(ini, fim).replace(/^[\s|;,\-]+|[\s|;,\-]+$/g, "") };
      }).filter((x) => x.v);
    }
    return t.split(/\n|\s\|\s|\|| - |;/).map((x) => x.trim()).filter(Boolean).map((v) => ({ k: "", v }));
  }
  // Nunca mostrar nome de máquina (DESKTOP-XXXX) como especificação.
  const especificacoes = (e) => lerConfig(e.config).filter((x) => !/^(desktop|laptop|notebook)-[a-z0-9]+$/i.test(x.v));

  /* ---------------- Telas ---------------- */
  let dados = null;
  const eqDe = (id) => (dados.equipment || []).find((x) => x.id === id);
  const eqNome = (id) => {
    const e = eqDe(id);
    return e ? [e.type, [e.brand, e.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") : "";
  };
  const statusTexto = (o) => {
    const st = String(o.status || "").toLowerCase();
    if (st === "aguardando_aprovacao" && respondida(o)) return "Resposta enviada";
    return nomePasso(o, passoDe(o));
  };

  let abrirTodas = false;
  /* A história da OS encerrada, na ordem do atendimento:
     motivo da visita, avaliação e diagnóstico, serviços, solução e entrega. */
  function resumoFeito(o) {
    const fb = o.financial_breakdown || {}, itens = Array.isArray(fb.items) ? fb.items : [];
    const recusada = String(o.status).toLowerCase() === "recusada";
    const desc = (i) => String(i.description || i.name || i.title || "").trim();
    const norm = (t) => String(t || "").toLowerCase().replace(/\s+/g, " ").trim();
    const hs = horaEtapa(o);
    const quandoEt = (...n) => { for (const k of n) if (hs[k]) return hs[k]; return ""; };
    const exec = quandoEt("Em manutenção", "Pronto para retirada") || o.completion_date;
    const feitos = itens.filter((i) => i.approval_status !== "rejected" && desc(i));
    const recusados = itens.filter((i) => i.approval_status === "rejected" && desc(i));
    const vistos = new Set(itens.map((i) => norm(desc(i))));
    const extras = (Array.isArray(o.history) ? o.history : []).filter((h) => h.type !== "status" && !/audit|approval|aprova[cç]/i.test(h.type || "") && String(h.description || "").trim() && !vistos.has(norm(h.description)));
    const ehDiag = (h) => /diagn|avalia|teste|an[aá]lise|obs|note|nota/i.test(h.type || "");
    const diagExtras = extras.filter(ehDiag), outros = extras.filter((h) => !ehDiag(h));
    const diagTexto = String(o.diagnosis || o.technical_diagnosis || o.initial_diagnosis || o.diagnostic || "").trim();
    const li = (titulo, sub, v) => `<li><div><b>${esc(titulo)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</div>${v > 0 ? `<span class="v">${brl(v)}</span>` : ""}</li>`;
    const quando = (i) => [i.customer_decision_at ? "Aprovado em " + dataHora(i.customer_decision_at) : "", exec && !recusada ? "executado em " + dataHora(exec) : ""].filter(Boolean).join(" · ");
    const servicos = feitos.map((i) => li(desc(i), quando(i), num(i.value)))
      .concat(outros.map((h) => li((/pe[cç]a|part/i.test(h.type || "") ? "Peça: " : "") + String(h.description).trim(), h.date ? dataHora(h.date) : "", num(h.value || h.amount))));
    const pago = recusada ? 0 : num(o.final_value) > 0 ? num(o.final_value) : num(fb.approved_total);
    const entrada = quandoEt("Recebido") || o.entry_date;
    const aval = quandoEt("Início de avaliação");
    const passo = (n, ic, tit, data, corpo) => `<li class="pc-hpasso"><span class="pc-hnum" aria-hidden="true">${n}</span><div><h4><i class="fa-solid ${ic}" aria-hidden="true"></i> ${tit}${data ? `<time>${esc(data)}</time>` : ""}</h4>${corpo}</div></li>`;
    const dh = (v) => (String(v || "").length > 10 ? dataHora(v) : dataBR(v));
    const p1 = passo(1, "fa-comment-dots", "Motivo da visita", entrada ? "Entrada em " + dh(entrada) : "",
      o.reported_issue ? `<p class="pc-relato">“${esc(o.reported_issue)}”</p><small class="pc-mute">Relato do cliente na abertura da OS</small>` : '<p class="pc-mute">O motivo não foi registrado na abertura da OS.</p>');
    const p2 = passo(2, "fa-stethoscope", "Avaliação e diagnóstico", aval ? "Início em " + dataHora(aval) : "",
      (diagTexto ? `<p>${esc(diagTexto)}</p>` : "")
      + (diagExtras.length ? `<ul class="pc-feito-lista">${diagExtras.map((h) => li(String(h.description).trim(), h.date ? dataHora(h.date) : "", 0)).join("")}</ul>` : "")
      + (!diagTexto && !diagExtras.length ? (recusada && o.final_report ? `<p>${esc(o.final_report)}</p>` : '<p class="pc-mute">A loja não registrou os testes da avaliação nesta OS.</p>') : ""));
    const p3 = recusada
      ? passo(3, "fa-ban", "Orçamento recusado", o.completion_date ? "Encerrada em " + dataBR(o.completion_date) : "",
          recusados.length ? `<ul class="pc-feito-lista">${recusados.map((i) => li(desc(i), i.customer_decision_at ? "Recusado em " + dataHora(i.customer_decision_at) : "", num(i.value))).join("")}</ul>` : "")
      : passo(3, "fa-screwdriver-wrench", "Serviços executados", exec ? "Em " + dh(exec) : "",
          (servicos.length ? `<ul class="pc-feito-lista">${servicos.join("")}</ul>` : '<p class="pc-mute">Os serviços desta OS não foram detalhados no sistema. Fale com a loja se quiser o detalhe.</p>')
          + (recusados.length ? `<p class="pc-recusados">Você recusou: ${recusados.map((i) => esc(desc(i)) + " (" + brl(i.value) + ")").join(", ")}</p>` : ""));
    const entregue = quandoEt("Entregue") || o.delivery_date;
    const p4 = recusada ? "" : passo(4, "fa-circle-check", "Solução e entrega", entregue ? "Entregue em " + dh(entregue) : "",
      (o.final_report ? `<div class="pc-solucao"><small>Solução aplicada (laudo técnico)</small><p>${esc(o.final_report)}</p></div>` : "")
      + `<div class="pc-pago"><span>Você pagou</span><b>${brl(pago)}</b>${o.payment_method ? `<small>${esc(o.payment_method)}</small>` : ""}</div>`);
    return `<section class="pc-feito" aria-label="O que aconteceu nesta OS"><h3><i class="fa-solid fa-clipboard-list" aria-hidden="true"></i> O que aconteceu nesta OS</h3><ol class="pc-hist-passos">${p1}${p2}${p3}${p4}</ol>`
      + (recusada ? `<div class="pc-pago"><span>Valor cobrado</span><b>${brl(0)}</b></div>` : "") + "</section>";
  }
  /* Corpo da OS, usado nas OS em andamento e, só leitura, nas do Histórico */
  /* OS finalizada (Pronto para retirada): quadro no topo com a situação do pagamento registrada na finalização.
     Aceita os campos payment_status / paid / is_paid / amount_paid / amount_due que a customer-api mandar.
     Sem informação de pagamento, mostra só o valor total, sem dizer se foi pago. */
  function prontoOS(o) {
    if (!["concluida", "pronto_retirada", "pronta_retirada", "pronto"].includes(String(o.status || "").toLowerCase())) return "";
    const fb = o.financial_breakdown || {};
    const total = num(o.final_value || fb.final_total || fb.approved_total);
    const st = String(o.payment_status || "").toLowerCase();
    const pagoSim = o.paid === true || o.is_paid === true || /^(pago|paga|paid|quitad|recebid)/.test(st);
    const temDevido = o.amount_due != null || o.balance_due != null;
    const devido = num(o.amount_due != null ? o.amount_due : o.balance_due);
    const pagoNao = o.paid === false || o.is_paid === false || /pendente|aberto|a_receber|aguardando|nao_pago|unpaid|pending/.test(st) || (temDevido && devido > 0);
    const emAberto = temDevido ? devido : Math.max(total - num(o.amount_paid), 0);
    const pag = pagoSim && !(temDevido && devido > 0)
      ? `<p class="pc-pronto-pg ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Valor total já pago${total ? ": <b>" + brl(total) + "</b>" : ""}. É só retirar seu equipamento.</p>`
      : pagoNao
        ? `<p class="pc-pronto-pg warn"><i class="fa-solid fa-wallet" aria-hidden="true"></i> Valor em aberto para pagamento na retirada: <b>${brl(emAberto || total)}</b></p>`
        : (total ? `<p class="pc-pronto-pg">Valor total do serviço: <b>${brl(total)}</b></p>` : "");
    return `<section class="pc-pronto" aria-label="Pronto para retirada"><h3><i class="fa-solid fa-store" aria-hidden="true"></i> Equipamento pronto para retirada</h3>${eqNome(o.equipment_id) ? `<p class="pc-pronto-eq">${esc(eqNome(o.equipment_id))}</p>` : ""}${pag}</section>`;
  }
  function corpoOS(o, leitura) {
    const fb = o.financial_breakdown || {};
    const pend = !leitura && num(fb.pending_total) > 0;
    const msg = encodeURIComponent(`Olá! Sobre a ${o.number || "minha OS"}: `);
    return (leitura ? resumoFeito(o) : prontoOS(o) + pecaOS(o)) + blocoArquivos(o, leitura) + linhaTempo(o)
      + (leitura ? "" : `<div class="pc-meta"><div><small>Entrada</small><b>${esc(dataBR(o.entry_date))}</b></div>`
      + (!leitura && o.estimated_deadline ? `<div><small>Previsão</small><b>${esc(dataBR(o.estimated_deadline))}</b></div>` : "")
      + (o.completion_date ? `<div><small>Finalizada</small><b>${esc(dataBR(o.completion_date))}</b></div>` : "")
      + (o.delivery_date ? `<div><small>Entregue</small><b>${esc(dataBR(o.delivery_date))}</b></div>` : "")
      + (o.reported_issue ? `<div><small>Defeito relatado</small><b>${esc(o.reported_issue)}</b></div>` : "") + "</div>")
      + equipOS(o)
      + (!leitura && o.final_report ? `<p class="pc-laudo"><b>Laudo técnico:</b> ${esc(o.final_report)}</p>` : "")
      + (leitura ? "" : itensFinanceiros(o, false) + `<div class="pc-total"><span>Aprovado até agora</span><b>${brl(fb.approved_total)}</b></div>`)
      + (pend ? `<p class="pc-aviso">Falta decidir ${brl(fb.pending_total)} em serviços. Aprove ou recuse cada item acima.</p>` : "")
      + (leitura ? "" : `<div id="conf-${esc(o.id)}"></div>`)
      + `<div class="pc-acoes"><a class="pc-bt whats" href="${WA + msg}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i> Falar sobre esta OS</a>`
      + "</div>";
  }
  function cartaoOS(o) {
    const fb = o.financial_breakdown || {};
    const pend = num(fb.pending_total) > 0;
    const tag = pend ? '<span class="pc-tag warn"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i> Precisa da sua aprovação</span>' : `<span class="pc-tag">${esc(statusTexto(o))}</span>`;
    const aberta = pend || abrirTodas;
    return `<details class="pc-cartao pc-os" data-k="os-${esc(o.id)}"${aberta ? " open" : ""}><summary class="pc-oshead"><div><h2>${esc(o.number)}</h2><p class="pc-mute">${esc(eqNome(o.equipment_id))}</p></div><span class="pc-osdir">${tag}<i class="fa-solid fa-chevron-down pc-seta" aria-hidden="true"></i></span></summary>`
      + corpoOS(o, false) + "</details>";
  }

  /* Propostas de venda (venda direta, sem OS). Nunca vem custo nem fornecedor. */
  const STATUS_PROP = { pendente: ["Aguardando sua decisão", "warn"], aprovada: ["Aprovada", "ok"], recusada: ["Recusada", ""], expirada: ["Vencida", ""] };
  function validadeAte(p) {
    const m = String(p.date || "").match(/^(\d{4})-(\d{2})-(\d{2})/), dias = num(p.validity_days);
    if (!m || !dias) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + dias));
    return d.toISOString().slice(0, 10);
  }
  /* Mesmo cálculo da proposta impressa do MC Tech: taxa repassada "por dentro",
     total no cartão = valor / (1 - taxa), parcela = total / n, cada um arredondado. Pix sem acréscimo. */
  const TAXAS_CARTAO = { 1: 3.15, 2: 5.39, 3: 6.12, 4: 6.85, 5: 7.57, 6: 8.28, 7: 8.99, 8: 9.69, 9: 10.38, 10: 11.06, 11: 11.74, 12: 12.4 };
  const arred = (v) => Math.round(v * 100) / 100;
  function formasPagamento(base) {
    if (!(base > 0)) return "";
    const linhas = Object.keys(TAXAS_CARTAO).map(Number).map((n) => {
      const total = base / (1 - TAXAS_CARTAO[n] / 100);
      return `<tr><td>${n}x${n === 1 ? " <small>(crédito à vista)</small>" : ""}</td><td>${brl(arred(total / n))}</td><td>${brl(arred(total))}</td></tr>`;
    }).join("");
    return `<div class="pc-pagto"><h3><i class="fa-solid fa-credit-card" aria-hidden="true"></i> Formas de pagamento</h3>`
      + `<p class="pc-pix"><span>PIX ou dinheiro</span><b>${brl(arred(base))}</b><small>sem acréscimo</small></p>`
      + `<table class="pc-parc"><caption>Cartão de crédito</caption><thead><tr><th scope="col">Parcelas</th><th scope="col">Valor da parcela</th><th scope="col">Total</th></tr></thead><tbody>${linhas}</tbody></table>`
      + `<p class="pc-mute pc-nota">Valores para cartão de crédito, bandeiras Visa e Mastercard.</p></div>`;
  }

  /* Cada item da proposta é independente: o cliente pode tirar ou recolocar itens
     antes de aprovar, e a loja recebe só o que ele aprovou. A decisão só aparece
     quando MC_PORTAL.PROPOSTA_DECISAO estiver ligado (precisa da rota no servidor). */
  const DECIDE_PROPOSTA = !!CFG.PROPOSTA_DECISAO;
  const forasProp = {};            // id da proposta -> Set de itens que o cliente tirou
  const modoProp = {};             // id da proposta -> "completa" | "escolher"
  const valorItem = (i) => num(i.total ?? num(i.quantity) * num(i.unit_price));
  function totaisProposta(p, itens) {
    /* Começa com o que o cliente já recusou antes, se ele já respondeu */
    /* Item aprovado fica travado. Depois da 1ª aprovação, os que ficaram de fora
       começam desmarcados e o cliente só pode incluir algum deles. */
    const temAprov = itens.some((i) => i.approval_status === "approved");
    if (!forasProp[p.id]) forasProp[p.id] = new Set(itens.filter((i) => temAprov ? i.approval_status !== "approved" : i.approval_status === "rejected").map((i) => i.id));
    const fora = forasProp[p.id];
    itens.forEach((i) => { if (i.approval_status === "approved") fora.delete(i.id); });
    /* Itens sempre independentes: o total é a soma dos itens menos o desconto
       (no modo "opções" do MC Tech o total gravado é só o maior item). */
    const cheio = itens.reduce((a, i) => a + valorItem(i), 0);
    const desc = num(p.discount);
    const base = cheio > 0 ? arred(Math.max(cheio - desc, 0)) : num(p.total);
    const escolhidos = itens.filter((i) => !fora.has(i.id));
    const parcial = escolhidos.reduce((a, i) => a + valorItem(i), 0);
    /* Desconto repartido na proporção do valor escolhido */
    const pedido = cheio > 0 ? arred(Math.max(parcial - desc * parcial / cheio, 0)) : 0;
    const aprovados = itens.filter((i) => i.approval_status === "approved");
    const novos = escolhidos.filter((i) => i.approval_status !== "approved");
    const jaAprov = aprovados.reduce((a, i) => a + valorItem(i), 0);
    const valorJa = cheio > 0 ? arred(Math.max(jaAprov - desc * jaAprov / cheio, 0)) : 0;
    return { base, pedido, escolhidos, fora, aprovados, novos, valorJa };
  }
  function cartaoProposta(p) {
    const st = String(p.status || "").toLowerCase(), ate = validadeAte(p);
    const vencida = st === "pendente" && ate && ate < new Date().toISOString().slice(0, 10);
    const itens = Array.isArray(p.items) ? p.items : [];
    const respondeu = itens.some((i) => i.approval_status === "approved" || i.approval_status === "rejected");
    const [rot, tom] = vencida ? ["Vencida", ""]
      : st === "aprovada" && itens.some((i) => i.approval_status === "rejected") ? ["Aprovada em parte", "ok"]
      : st === "pendente" && respondeu ? ["Resposta enviada", "ok"]
      : (STATUS_PROP[st] || [p.status || "Proposta", ""]);
    const aberta = st === "pendente" && !vencida;
    const t = totaisProposta(p, itens);
    const jaAprovou = t.aprovados.length > 0;
    const restantes = itens.length - t.aprovados.length;
    const decide = DECIDE_PROPOSTA && aberta && itens.length > 0 && restantes > 0;
    const modo = jaAprovou ? "incluir" : decide && itens.length > 1 ? (modoProp[p.id] || "completa") : "completa";
    const recusouParte = itens.some((i) => i.approval_status === "rejected") && itens.some((i) => i.approval_status === "approved");
    const mudou = (modo === "escolher" && t.fora.size > 0) || recusouParte || (jaAprovou && restantes > 0);
    const msg = encodeURIComponent(`Olá! Sobre a proposta ${p.number || ""}: `);
    const info = [["Data", dataBR(p.date)], ["Válida até", ate ? dataBR(ate) : ""], ["Prazo de entrega", p.delivery_time], ["Garantia", p.warranty], ["Envio", p.shipping_method]].filter(([, v]) => v);
    const pid = esc(p.id);

    const linhaItem = (i) => {
      const iid = esc(i.id), tirado = t.fora.has(i.id), dec = i.approval_status;
      const quando = i.customer_decision_at ? " em " + dataHora(i.customer_decision_at) : "";
      const marca = dec === "approved"
        ? `<span class="pc-tag ok"><i class="fa-solid fa-lock" aria-hidden="true"></i> Aprovado${esc(quando)}</span>`
        : modo === "escolher"
          ? `<label class="pc-incl"><input type="checkbox" data-pritem="${iid}" data-prop="${pid}"${tirado ? "" : " checked"}> <span>${tirado ? "Fora do pedido" : "No pedido"}</span></label>`
          : modo === "incluir" && decide
            ? `<label class="pc-incl"><input type="checkbox" data-pritem="${iid}" data-prop="${pid}"${tirado ? "" : " checked"}> <span>${tirado ? "Incluir no pedido" : "Vai entrar no pedido"}</span></label>`
            : (dec === "rejected" ? '<span class="pc-tag">Ficou de fora</span>' : "");
      return `<div class="pc-item${tirado && (modo === "escolher" || modo === "incluir") ? " pc-fora" : ""}"><p>${esc(i.description)}<br><small>${esc(num(i.quantity))} × ${brl(i.unit_price)}</small>${infoItem(i)}</p><p class="v">${brl(valorItem(i))}</p>${marca}</div>`;
    };

    return `<details class="pc-cartao pc-os" data-k="pr-${esc(p.id)}"${aberta ? " open" : ""}><summary class="pc-oshead"><div><h2>Proposta ${esc(p.number || "")}</h2><p class="pc-mute">${esc(dataBR(p.date))}</p></div><span class="pc-osdir"><span class="pc-tag ${tom}">${esc(rot)}</span><i class="fa-solid fa-chevron-down pc-seta" aria-hidden="true"></i></span></summary>`
      + (info.length ? '<div class="pc-meta">' + info.map(([k, v]) => `<div><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join("") + "</div>" : "")
      + (decide && !jaAprovou && itens.length > 1 ? `<div class="pc-modos" role="group" aria-label="Como ver a proposta"><button type="button" data-prmodo="completa" data-prop="${pid}" aria-pressed="${modo === "completa"}">Proposta completa</button><button type="button" data-prmodo="escolher" data-prop="${pid}" aria-pressed="${modo === "escolher"}">Escolher itens</button></div>`
        + (modo === "escolher" ? '<p class="pc-mute pc-dica">Desmarque o que você não quer agora. O total e as parcelas mudam na hora.</p>' : "") : "")
      + (modo === "incluir" && decide ? `<p class="pc-mute pc-dica">Os itens aprovados já estão com a loja e não precisam ser aprovados de novo. Se quiser, marque algum item que ficou de fora pra incluir no pedido${ate ? " até " + esc(dataBR(ate)) : ""}.</p>` : "")
      + (itens.length ? '<div class="pc-itens">' + itens.map(linhaItem).join("") + "</div>" : "")
      + (num(p.discount) > 0 ? `<div class="pc-total"><span>Desconto</span><b>− ${brl(p.discount)}</b></div>` : "")
      + `<div class="pc-total${mudou ? " pc-riscado" : ""}"><span>Total da proposta</span><b>${brl(t.base)}</b></div>`
      + (jaAprovou ? `<div class="pc-total pc-pedido"><span>Você já aprovou: ${t.aprovados.length} de ${itens.length} itens</span><b>${brl(t.valorJa)}</b></div>`
          + (t.novos.length ? `<div class="pc-total pc-pedido"><span>Com ${t.novos.length === 1 ? "o item novo" : "os " + t.novos.length + " itens novos"}: ${t.escolhidos.length} itens</span><b>${brl(t.pedido)}</b></div>` : "")
        : mudou ? `<div class="pc-total pc-pedido"><span>${recusouParte ? "Você aprovou" : "Seu pedido"}: ${t.escolhidos.length} de ${itens.length} itens</span><b>${brl(t.pedido)}</b></div>` : "")
      + formasPagamento(mudou ? t.pedido : t.base)
      + (decide && respondeu && !jaAprovou ? '<p class="pc-mute pc-dica">A loja já recebeu a sua resposta. Enquanto a proposta estiver válida, você ainda pode aprovar itens.</p>' : "")
      + (decide && jaAprovou ? `<div id="pconf-${pid}"></div><div class="pc-acoes"><button class="pc-bt ok" type="button" data-prdecidir="approved" data-prop="${pid}"${t.novos.length ? "" : " disabled"}>${t.novos.length ? `Incluir ${t.novos.length} ${t.novos.length === 1 ? "item" : "itens"} no pedido` : "Marque um item pra incluir"}</button></div>`
        : decide ? `<div id="pconf-${pid}"></div><div class="pc-acoes"><button class="pc-bt ok" type="button" data-prdecidir="approved" data-prop="${pid}"${t.escolhidos.length ? "" : " disabled"}>${t.escolhidos.length === itens.length ? "Aprovar a proposta" : `Aprovar ${t.escolhidos.length} ${t.escolhidos.length === 1 ? "item" : "itens"}`}</button><button class="pc-bt" type="button" data-prdecidir="rejected" data-prop="${pid}">Recusar a proposta</button></div>`
        : jaAprovou && aberta ? '<p class="pc-mute pc-dica">Todos os itens desta proposta já foram aprovados e estão com a loja.</p>'
        : (aberta ? '<p class="pc-aviso">Pra aprovar ou tirar dúvidas sobre esta proposta, fale com a loja pelo WhatsApp.</p>' : ""))
      + `<div class="pc-acoes"><a class="pc-bt whats" href="${WA + msg}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i> Falar sobre esta proposta</a></div></details>`;
  }

  function confirmarProposta(id, decisao) {
    const p = (dados.proposals || []).find((x) => x.id === id);
    if (!p) return;
    const itens = p.items || [], t = totaisProposta(p, itens), alvo = $("pconf-" + id);
    const recusarTudo = decisao === "rejected";
    if (t.aprovados.length && (recusarTudo || !t.novos.length)) return;
    const fora = recusarTudo ? itens : itens.filter((i) => t.fora.has(i.id));
    if (t.aprovados.length) {
      alvo.innerHTML = `<div class="pc-aviso" role="alertdialog" aria-labelledby="pct-${esc(id)}"><p id="pct-${esc(id)}"><b>Incluir ${t.novos.length} ${t.novos.length === 1 ? "item" : "itens"} no pedido?</b></p>`
        + '<ul class="pc-lista">' + t.novos.map((i) => `<li>${esc(i.description)} · ${brl(valorItem(i))}</li>`).join("") + "</ul>"
        + `<p class="pc-mute">Seu pedido passa a ter ${t.escolhidos.length} itens, no total de ${brl(t.pedido)}. Os itens que você já aprovou continuam como estão.</p>`
        + `<div class="pc-acoes"><button class="pc-bt ok" type="button" data-prconfirmar="approved" data-prop="${esc(id)}">Sim, incluir</button><button class="pc-bt" type="button" data-prvoltar="${esc(id)}">Voltar</button></div></div>`;
      alvo.querySelector("[data-prconfirmar]").focus();
      return;
    }
    alvo.innerHTML = `<div class="pc-aviso" role="alertdialog" aria-labelledby="pct-${esc(id)}"><p id="pct-${esc(id)}"><b>${recusarTudo ? "Recusar toda a proposta?" : `Aprovar ${t.escolhidos.length} ${t.escolhidos.length === 1 ? "item" : "itens"} por ${brl(t.pedido)}?`}</b></p>`
      + (!recusarTudo ? '<ul class="pc-lista">' + t.escolhidos.map((i) => `<li>${esc(i.description)} · ${brl(valorItem(i))}</li>`).join("") + "</ul>" : "")
      + (fora.length && !recusarTudo ? `<p class="pc-mute">Ficam de fora: ${fora.map((i) => esc(i.description)).join("; ")}.</p>` : "")
      + (fora.length ? `<label class="pc-motivo" for="pmot-${esc(id)}">Se quiser, conte o motivo<textarea id="pmot-${esc(id)}" maxlength="1000" rows="2"></textarea></label>` : "")
      + `<p class="pc-mute">A loja recebe o seu pedido e combina o pagamento e a entrega com você.</p>`
      + `<div class="pc-acoes"><button class="pc-bt ok" type="button" data-prconfirmar="${esc(decisao)}" data-prop="${esc(id)}">Sim, ${recusarTudo ? "recusar" : "aprovar"}</button><button class="pc-bt" type="button" data-prvoltar="${esc(id)}">Voltar</button></div></div>`;
    alvo.querySelector("[data-prconfirmar]").focus();
  }
  async function enviarProposta(id, decisao, botao) {
    const p = (dados.proposals || []).find((x) => x.id === id);
    if (!p) return;
    const itens = p.items || [], t = totaisProposta(p, itens);
    if (decisao === "rejected" && t.aprovados.length) return;
    const aprovados = decisao === "approved" ? t.escolhidos.map((i) => i.id) : [];
    t.aprovados.forEach((i) => { if (!aprovados.includes(i.id)) aprovados.push(i.id); });
    const recusados = itens.map((i) => i.id).filter((x) => !aprovados.includes(x));
    const campo = $("pmot-" + id), motivo = campo ? campo.value.trim().slice(0, 1000) : "";
    botao.disabled = true; enviando = true;
    try {
      await api("/customer/proposals/" + encodeURIComponent(id) + "/decision", { metodo: "POST", corpo: Object.assign({ approvedItemIds: aprovados, rejectedItemIds: recusados }, motivo ? { reason: motivo } : {}) });
      delete forasProp[id]; delete modoProp[id];
      dados = await api("/customer/home"); assinatura = JSON.stringify(dados); ultimaAcao = Date.now(); render(); aba("pr");
      const novo = $("pconf-" + id) || $("v-pr");
      novo.insertAdjacentHTML("afterbegin", `<p class="pc-aviso" role="status">${decisao === "approved" && t.aprovados.length ? "Itens incluídos no pedido. A loja já foi avisada." : decisao === "approved" ? "Pedido enviado. A loja já foi avisada e vai combinar o pagamento e a entrega com você." : "Proposta recusada. A loja já foi avisada."}</p>`);
    } catch (e) {
      tratarErro(e); botao.disabled = false;
      const alvo = $("pconf-" + id);
      if (alvo) alvo.insertAdjacentHTML("beforeend", `<p class="pc-erro" role="alert">${esc(e.message || "Não foi possível registrar agora.")}</p>`);
     } finally { enviando = false; }
  }
  function renderPropostas() {
    const props = Array.isArray(dados.proposals) ? dados.proposals.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))) : [];
    $("v-pr").innerHTML = props.length ? props.map(cartaoProposta).join("")
      : '<div class="pc-cartao"><p>Quando a loja montar uma proposta de venda pra você, como uma peça ou um computador novo, ela aparece aqui.</p></div>';
  }

  /* Compras: as vendas do próprio cliente, inclusive as geradas quando ele aprova uma proposta.
     Nunca vem custo nem fornecedor. */
  const STATUS_VENDA = (s) => {
    const st = String(s.status || s.payment_status || "").toLowerCase();
    if (/cancel/.test(st)) return ["Cancelada", ""];
    if (/aguard|pendente|aberta|a_receber|parcial/.test(st)) return ["Aguardando pagamento", "warn"];
    if (/pag|conclu|finaliz|receb|quitad/.test(st)) return ["Pago", "ok"];
    return null;
  };
  function cartaoCompra(s, aberta) {
    const itens = Array.isArray(s.items) ? s.items : [];
    const st = STATUS_VENDA(s);
    const titulo = itens.length === 1 ? itens[0].description : `Compra de ${itens.length || ""} ${itens.length === 1 ? "item" : "itens"}`.replace("  ", " ");
    const msg = encodeURIComponent(`Olá! Sobre a minha compra de ${dataBR(s.date)}: `);
    const pagto = String(s.payment_method || "").trim();
    const desc = num(s.discount);
    return `<details class="pc-cartao pc-os" data-k="co-${esc(s.id)}"${aberta ? " open" : ""}><summary class="pc-oshead"><div><h2>${esc(titulo || "Compra na loja")}</h2><p class="pc-mute">${esc(dataBR(s.date))}${s.proposal_number ? " · da proposta " + esc(s.proposal_number) : ""}</p></div><span class="pc-osdir">${st ? `<span class="pc-tag ${st[1]}">${esc(st[0])}</span>` : ""}<b class="pc-cvalor">${brl(s.total)}</b><i class="fa-solid fa-chevron-down pc-seta" aria-hidden="true"></i></span></summary>`
      + (itens.length ? '<div class="pc-itens">' + itens.map((i) => `<div class="pc-item"><p>${esc(i.description)}<br><small>${esc(num(i.quantity) || 1)} × ${brl(i.unit_price)}</small>${infoItem(i)}</p><p class="v">${brl(num(i.total) || num(i.quantity || 1) * num(i.unit_price))}</p></div>`).join("") + "</div>" : "")
      + (desc > 0 ? `<div class="pc-total"><span>Desconto</span><b>− ${brl(desc)}</b></div>` : "")
      + `<div class="pc-total"><span>Total da compra</span><b>${brl(s.total)}</b></div>`
      + `<div class="pc-meta"><div><small>Data</small><b>${esc(dataBR(s.date))}</b></div>${pagto ? `<div><small>Pagamento</small><b>${esc(pagto)}</b></div>` : ""}${st ? `<div><small>Situação</small><b>${esc(st[0])}</b></div>` : ""}</div>`
      + (st && st[1] === "warn" ? '<p class="pc-aviso">A loja vai combinar o pagamento e a entrega com você.</p>' : "")
      + `<div class="pc-acoes"><a class="pc-bt whats" href="${WA + msg}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i> Falar sobre esta compra</a></div></details>`;
  }
  function renderCompras() {
    const vendas = (Array.isArray(dados.sales) ? dados.sales.slice() : []).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    $("v-co").innerHTML = vendas.length
      ? vendas.map((s, i) => { const st = STATUS_VENDA(s); return cartaoCompra(s, (st && st[1] === "warn") || (i === 0 && vendas.length === 1)); }).join("")
      : '<div class="pc-cartao"><p>Quando você comprar na loja ou aprovar uma proposta, a compra aparece aqui.</p></div>';
  }

  /* Equipamento vinculado à OS, como o MC Tech mostra na tela da OS (nunca a senha) */
  function equipOS(o) {
    const e = eqDe(o.equipment_id);
    if (!e) return "";
    const specs = especificacoes(e);
    const nome = [e.brand, e.model].filter(Boolean).join(" ") || "Equipamento";
    const tipo = String(e.type || "").toLowerCase();
    const ic = /note|laptop/.test(tipo) ? "fa-laptop" : /monitor/.test(tipo) ? "fa-tv" : /impress/.test(tipo) ? "fa-print" : /celular|smart|tablet/.test(tipo) ? "fa-mobile-screen" : "fa-desktop";
    const extra = [["Nº de série", e.serial_number], ["Acessórios", e.accessories]].filter(([, v]) => v);
    return `<section class="pc-oseq" aria-label="Equipamento desta OS"><div class="pc-oseq-top"><span class="pc-oseq-ic" aria-hidden="true"><i class="fa-solid ${ic}"></i></span><div><small>Equipamento desta OS</small><b>${esc(nome)}</b>${e.type ? `<span class="pc-tag">${esc(e.type)}</span>` : ""}</div></div>`
      + (extra.length ? `<dl>${extra.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "")
      + (specs.length ? '<ul class="pc-spec pc-spec2" aria-label="Configuração">' + specs.map((x) =>
          `<li><i class="fa-solid ${ICONE(x.k + " " + x.v)}" aria-hidden="true"></i><span>${x.k ? `<small>${esc(x.k)}</small>` : ""}${esc(x.v)}</span></li>`).join("") + "</ul>"
        : "")
      + "</section>";
  }

  function cartaoEquip(e, ordens) {
    const n = ordens.filter((o) => o.equipment_id === e.id).length;
    const specs = especificacoes(e);
    const extra = [["Nº de série", e.serial_number], ["Acessórios", e.accessories]].filter(([, v]) => v);
    return `<article class="pc-cartao pc-eq"><span class="pc-tag">${esc(e.type || "Equipamento")}</span>`
      + `<h3>${esc([e.brand, e.model].filter(Boolean).join(" ") || "Equipamento")}</h3>`
      + `<span class="pc-mute">${n} ${n === 1 ? "atendimento" : "atendimentos"}</span>`
      + (specs.length ? '<ul class="pc-spec" aria-label="Configuração">' + specs.map((s) =>
          `<li><i class="fa-solid ${ICONE(s.k + " " + s.v)}" aria-hidden="true"></i><span>${s.k ? `<small>${esc(s.k)}</small>` : ""}${esc(s.v)}</span></li>`).join("") + "</ul>"
        : '<p class="pc-mute">Configuração ainda não registrada.</p>')
      + (extra.length ? `<dl>${extra.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : "")
      + "</article>";
  }

  function render() {
    const c = (dados.viewer && dados.viewer.client) || {};
    $("olaNome").textContent = "Olá, " + (String(c.name || "").split(" ")[0] || "cliente");
    $("olaSub").textContent = c.city ? `${c.city}${c.state ? "/" + c.state : ""}` : "";
    const ordens = Array.isArray(dados.serviceOrders) ? dados.serviceOrders : [];
    const ativas = ordens.filter((o) => !encerrada(o));
    abrirTodas = ativas.length === 1;
    $("v-os").innerHTML = ativas.length ? ativas.map(cartaoOS).join("")
      : '<div class="pc-cartao"><h2>Nenhuma OS em andamento</h2><p class="pc-mute">Quando seu equipamento der entrada na loja, ele aparece aqui.</p></div>';

    const eqs = Array.isArray(dados.equipment) ? dados.equipment : [];
    $("v-eq").innerHTML = eqs.length ? '<div class="pc-grade">' + eqs.map((e) => cartaoEquip(e, ordens)).join("") + "</div>"
      : '<div class="pc-cartao"><p>Nenhum equipamento cadastrado ainda.</p></div>';

    renderPropostas();
    renderCompras();

    const feitas = ordens.filter(encerrada);
    const vendas = Array.isArray(dados.sales) ? dados.sales : [];
    const valorOS = (o) => num(o.final_value || (o.financial_breakdown || {}).approved_total);
    const total = feitas.filter((o) => String(o.status).toLowerCase() !== "recusada").reduce((a, o) => a + valorOS(o), 0) + vendas.filter((s) => { const st = STATUS_VENDA(s); return !st || st[0] === "Pago"; }).reduce((a, s) => a + num(s.total), 0);
    const linhas = [
      ...feitas.map((o) => ({ os: o, dt: o.delivery_date || o.completion_date || o.entry_date, t: `${o.number} · ${eqNome(o.equipment_id)}`, s: `${String(o.status).toLowerCase() === "recusada" ? "Orçamento recusado" + (o.completion_date ? " em " + dataBR(o.completion_date) : "") : o.delivery_date ? "Entregue em " + dataBR(o.delivery_date) : "Encerrada"}${o.payment_method ? " · " + o.payment_method : ""}`, v: String(o.status).toLowerCase() === "recusada" ? 0 : valorOS(o) }))
    ].sort((a, b) => String(b.dt || "").localeCompare(String(a.dt || "")));
    $("v-hi").innerHTML = `<div class="pc-resumo"><div class="pc-cartao"><b>${feitas.filter((o) => String(o.status).toLowerCase() !== "recusada").length}</b><span>serviços concluídos</span></div><div class="pc-cartao"><b>${brl(total)}</b><span>total pago em serviços e compras</span></div><div class="pc-cartao"><b>${eqs.length}</b><span>equipamentos cadastrados</span></div></div>`
      + (linhas.length ? '<div class="pc-cartao"><ul class="pc-hist">' + linhas.map((l) => {
        const linha = `<span class="ic" aria-hidden="true"><i class="fa-solid ${l.os ? "fa-screwdriver-wrench" : "fa-bag-shopping"}"></i></span><div><p>${esc(l.t)}</p><small>${esc(l.s)}</small></div><span class="v">${brl(l.v)}</span>`;
        return l.os
          ? `<li class="pc-hist-os"><details data-k="hi-${esc(l.os.id)}"><summary class="pc-hist-linha">${linha}<i class="fa-solid fa-chevron-down pc-seta" aria-hidden="true"></i></summary><div class="pc-hist-det">${corpoOS(l.os, true)}</div></details></li>`
          : `<li><div class="pc-hist-linha">${linha}</div></li>`;
      }).join("") + "</ul></div>"
        : '<div class="pc-cartao"><p>Suas ordens de serviço encerradas aparecem aqui. As compras ficam na aba Compras.</p></div>');    selosNovos(); setTimeout(observarVistos, 0);
  }

  /* Fotos, vídeos e documentos da OS.
     O link pode vir relativo, com endereço interno ou http; sempre vira https no domínio da API.
     Arquivo novo (ainda não visto pelo cliente neste aparelho) ganha selo "Novo". */
  const anexosCache = {};
  const chaveVistos = () => { const c = ((dados || {}).viewer || {}).client || {}; return "mc_vistos_" + (c.id || c.cellphone || c.phone || "cliente"); };
  const vistos = () => { try { return new Set(JSON.parse(localStorage.getItem(chaveVistos()) || "[]")); } catch { return new Set(); } };
  const marcarVistos = (ids) => { const v = vistos(); ids.forEach((x) => v.add(x)); try { localStorage.setItem(chaveVistos(), JSON.stringify([...v].slice(-500))); } catch { /* sem espaço */ } };
  function urlArquivo(a) {
    let u = String(a.url || a.signed_url || a.signedUrl || a.signedURL || a.public_url || "").trim();
    if (!u) return "";
    if (u.startsWith("/")) u = API + (u.startsWith("/storage/") ? "" : "/storage/v1") + u;
    try {
      const x = new URL(u), base = new URL(API);
      if (x.host !== base.host) { x.protocol = base.protocol; x.host = base.host; x.port = ""; }
      x.protocol = "https:";
      return x.origin === base.origin ? x.toString() : "";
    } catch { return ""; }
  }
  const idArquivo = (a) => String(a.id || a.storage_path || a.path || urlArquivo(a).split("?")[0]);
  const tipoArquivo = (a) => {
    const t = String(a.mime_type || a.mimetype || a.content_type || a.file_type || a.type || "").toLowerCase();
    const n = String(a.original_name || a.file_name || a.name || urlArquivo(a).split("?")[0]).toLowerCase();
    if (t.startsWith("image") || /\.(jpe?g|png|gif|webp|heic|bmp)$/.test(n)) return "img";
    if (t.startsWith("video") || /\.(mp4|webm|mov|m4v|3gp|mkv)$/.test(n)) return "video";
    return "doc";
  };
  function listaArquivos(lista) {
    const v = vistos();
    return '<div class="pc-arq-grade">' + lista.map((a) => {
      const u = esc(urlArquivo(a)), nome = esc(a.caption || a.original_name || a.file_name || "Arquivo"), t = tipoArquivo(a);
      const novo = !v.has(idArquivo(a)) ? '<span class="pc-tag warn pc-novo">Novo</span>' : "";
      const quando = a.created_at ? `<small>${esc(dataHora(a.created_at))}</small>` : "";
      const midia = t === "img" ? `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="${nome}" loading="lazy"></a>`
        : t === "video" ? `<video src="${u}" controls preload="metadata"></video>`
        : `<a class="pc-arq-doc" href="${u}" target="_blank" rel="noopener"><i class="fa-solid fa-file-lines" aria-hidden="true"></i></a>`;
      return `<figure class="pc-arq-item">${midia}<figcaption>${novo}<a href="${u}" target="_blank" rel="noopener">${nome}</a>${quando}</figcaption></figure>`;
    }).join("") + "</div>";
  }
  function blocoArquivos(o, leitura) {
    const id = esc(o.id), lista = anexosCache[o.id];
    const qtd = lista ? lista.length : num(o.attachments_count);
    const novos = lista ? lista.filter((a) => !vistos().has(idArquivo(a))).length : 0;
    const corpo = lista ? (lista.length ? listaArquivos(lista) : '<p class="pc-mute">Nenhuma foto, vídeo ou documento nesta OS ainda.</p>')
      : leitura ? `<button class="pc-bt" type="button" data-anexos="${id}"><i class="fa-solid fa-images" aria-hidden="true"></i> Ver fotos, vídeos e documentos</button>`
      : '<p class="pc-mute">Carregando…</p>';
    return `<section class="pc-arq${novos ? " tem-novo" : ""}" data-arq="${id}" aria-label="Fotos, vídeos e documentos"><h3><i class="fa-solid fa-images" aria-hidden="true"></i> Fotos, vídeos e documentos${qtd ? ` <span class="pc-arq-qtd">${qtd}</span>` : ""}</h3>`
      + (novos ? `<p class="pc-arq-aviso"><i class="fa-solid fa-bell" aria-hidden="true"></i> A loja incluiu ${novos} ${novos === 1 ? "arquivo novo" : "arquivos novos"} nesta OS.</p>` : "")
      + `<div class="pc-anexos" id="anx-${id}">${corpo}</div></section>`;
  }
  function selosNovos() {
    (dados && Array.isArray(dados.serviceOrders) ? dados.serviceOrders : []).forEach((o) => {
      const lista = anexosCache[o.id], card = document.querySelector(`[data-k="os-${CSS.escape(o.id)}"] > summary .pc-osdir`);
      if (!card) return;
      const n = lista ? lista.filter((a) => !vistos().has(idArquivo(a))).length : 0;
      let selo = card.querySelector(".pc-novo-os");
      if (n && !selo) { card.insertAdjacentHTML("afterbegin", '<span class="pc-tag warn pc-novo-os"><i class="fa-solid fa-images" aria-hidden="true"></i> Arquivo novo</span>'); }
      if (!n && selo) selo.remove();
    });
  }
  function redesenharArquivos(id) {
    const o = ((dados || {}).serviceOrders || []).find((x) => x.id === id);
    document.querySelectorAll(`[data-arq="${CSS.escape(id)}"]`).forEach((sec) => {
      if (o) sec.outerHTML = blocoArquivos(o, !!sec.closest("#v-hi"));
    });
    selosNovos(); observarVistos();
  }
  async function carregarAnexos(id, silencioso) {
    const alvo = $("anx-" + id);
    if (alvo && !silencioso && !anexosCache[id]) alvo.textContent = "Carregando…";
    try {
      const j = await api("/customer/service-orders/" + encodeURIComponent(id) + "/attachments");
      const lista = (j.attachments || []).filter((a) => urlArquivo(a));
      const antes = JSON.stringify((anexosCache[id] || []).map(idArquivo));
      anexosCache[id] = lista;
      if (!silencioso || antes !== JSON.stringify(lista.map(idArquivo))) redesenharArquivos(id);
    } catch (e) { tratarErro(e); if (alvo && !silencioso) alvo.textContent = "Não foi possível carregar os arquivos agora."; }
  }
  function carregarArquivosAtivos(silencioso) {
    (Array.isArray((dados || {}).serviceOrders) ? dados.serviceOrders : []).filter((o) => !encerrada(o)).forEach((o) => carregarAnexos(o.id, silencioso));
  }
  /* Marca como vistos os arquivos que ficaram 2 s na tela com a OS aberta */
  let obsVistos = null;
  function observarVistos() {
    if (!("IntersectionObserver" in window)) return;
    if (obsVistos) obsVistos.disconnect();
    const timers = new Map();
    obsVistos = new IntersectionObserver((ents) => ents.forEach((en) => {
      const id = en.target.getAttribute("data-arq");
      if (en.isIntersecting && !document.hidden) {
        timers.set(id, setTimeout(() => { const l = anexosCache[id]; if (l && l.length) { marcarVistos(l.map(idArquivo)); setTimeout(() => redesenharArquivos(id), 8000); } }, 2000));
      } else { clearTimeout(timers.get(id)); }
    }), { threshold: 0.4 });
    document.querySelectorAll(".pc-arq.tem-novo").forEach((sec) => { if (sec.offsetParent) obsVistos.observe(sec); });
  }

  async function abrirPainel() {
    $("telaEntrada").classList.add("hide"); $("telaPainel").classList.remove("hide"); $("sair").classList.remove("hide");
    $("v-os").innerHTML = '<p class="pc-carreg">Carregando suas ordens de serviço…</p>';
    try { dados = await api("/customer/home"); assinatura = JSON.stringify(dados); ultimaBusca = Date.now(); render(); marcarHora(); carregarArquivosAtivos(false); }
    catch (e) { tratarErro(e); $("v-os").innerHTML = '<div class="pc-cartao"><p>Não foi possível carregar seus dados agora. Tente de novo em instantes.</p></div>'; }
    window.scrollTo(0, 0);
  }
  /* Atualização automática: busca de novo a cada 30 s com a aba visível e quando o cliente volta pra aba.
     Só redesenha se algo mudou; mantém aba, cartões abertos, arquivos carregados e rolagem.
     Não atualiza com confirmação aberta, texto digitado ou logo depois de uma decisão. */
  let ultimaBusca = 0, buscando = false, ultimaAcao = 0, assinatura = "", enviando = false;
  const chaveDet = (d) => {
    const k = d.getAttribute("data-k");
    if (k) return k;
    const pai = d.parentElement && d.parentElement.closest("[data-k]");
    if (!pai) return "";
    return pai.getAttribute("data-k") + ":" + Array.prototype.indexOf.call(pai.querySelectorAll("details"), d);
  };
  function ocupado() {
    const painel = $("telaPainel");
    if (!dados || painel.classList.contains("hide")) return true;
    if (Date.now() - ultimaAcao < 15000) return true;
    if (enviando || painel.querySelector('[role="alertdialog"]')) return true;
    const ativo = document.activeElement;
    if (ativo && painel.contains(ativo) && (ativo.tagName === "TEXTAREA" || (ativo.tagName === "INPUT" && /^(text|search|tel|email|number)$/.test(ativo.type)))) return true;
    return Array.prototype.some.call(painel.querySelectorAll("textarea"), (c) => c.value.trim());
  }
  function marcarHora() {
    let el = $("pcAtual");
    if (!el) { el = document.createElement("small"); el.id = "pcAtual"; el.className = "pc-atual"; el.setAttribute("aria-live", "off"); $("olaSub").insertAdjacentElement("afterend", el); }
    el.textContent = "Atualizado às " + new Date().toLocaleTimeString("pt-BR");
  }
  async function atualizarSozinho() {
    if (buscando || document.hidden || ocupado()) return;
    buscando = true; ultimaBusca = Date.now();
    try {
      const novo = await api("/customer/home");
      const ass = JSON.stringify(novo);
      carregarArquivosAtivos(true);
      if (ass === assinatura) { marcarHora(); return; }
      if (ocupado()) return;
      const abertos = {}, anexos = {};
      document.querySelectorAll("#telaPainel details").forEach((d) => { const k = chaveDet(d); if (k) abertos[k] = d.open; });
      const y = window.scrollY, foco = document.activeElement && document.activeElement.closest("[data-k]");
      const kFoco = foco ? foco.getAttribute("data-k") : "";
      dados = novo; assinatura = ass; render();
      document.querySelectorAll("#telaPainel details").forEach((d) => { const k = chaveDet(d); if (k in abertos) d.open = abertos[k]; });
      window.scrollTo(0, y); marcarHora();
      if (kFoco) { const f = document.querySelector(`[data-k="${CSS.escape(kFoco)}"] > summary`); if (f) f.focus({ preventScroll: true }); }
    } catch (e) { tratarErro(e); }
    finally { buscando = false; }
  }
  setInterval(atualizarSozinho, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - ultimaBusca > 5000) atualizarSozinho(); });
  addEventListener("focus", () => { if (Date.now() - ultimaBusca > 5000) atualizarSozinho(); });

  function tratarErro(e) { if (e && (e.status === 401 || e.status === 403)) sair(); }
  function sair() {
    limparSessao(); dados = null;
    $("telaPainel").classList.add("hide"); $("telaEntrada").classList.remove("hide"); $("sair").classList.add("hide");
    $("fPrimeiro").classList.add("hide"); $("fLogin").classList.remove("hide"); $("senhaLogin").value = "";
  }
  function aba(id) {
    ["os", "eq", "pr", "co", "hi"].forEach((k) => { const on = k === id; $("t-" + k).setAttribute("aria-selected", String(on)); $("v-" + k).classList.toggle("hide", !on); });
  }

  /* ---------------- Eventos ---------------- */
  ["os", "eq", "pr", "co", "hi"].forEach((k) => $("t-" + k).addEventListener("click", () => aba(k)));
  document.querySelector(".pc-abas").addEventListener("keydown", (e) => {
    const ks = ["os", "eq", "pr", "co", "hi"], cur = ks.findIndex((k) => $("t-" + k).getAttribute("aria-selected") === "true");
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = (cur + (e.key === "ArrowRight" ? 1 : ks.length - 1)) % ks.length; aba(ks[n]); $("t-" + ks[n]).focus(); }
  });
  $("v-hi").addEventListener("click", (e) => {
    const anx = e.target.closest("[data-anexos]");
    if (anx) carregarAnexos(anx.getAttribute("data-anexos"));
  });
  $("v-pr").addEventListener("change", (e) => {
    const cx = e.target.closest("[data-pritem]");
    if (!cx) return;
    const id = cx.getAttribute("data-prop"), it = cx.getAttribute("data-pritem");
    const pr = (dados.proposals || []).find((x) => x.id === id);
    if (pr && (pr.items || []).some((i) => i.id === it && i.approval_status === "approved")) return renderPropostas();
    const s = forasProp[id] || (forasProp[id] = new Set());
    if (cx.checked) s.delete(it); else s.add(it);
    renderPropostas();
    const volta = document.querySelector(`[data-pritem="${CSS.escape(it)}"]`);
    if (volta) volta.focus();
  });
  $("v-pr").addEventListener("click", (e) => {
    const md = e.target.closest("[data-prmodo]");
    if (md) { modoProp[md.getAttribute("data-prop")] = md.getAttribute("data-prmodo"); renderPropostas(); const b = document.querySelector(`[data-prmodo="${md.getAttribute("data-prmodo")}"][data-prop="${CSS.escape(md.getAttribute("data-prop"))}"]`); if (b) b.focus(); return; }
    const dc = e.target.closest("[data-prdecidir]");
    if (dc) return confirmarProposta(dc.getAttribute("data-prop"), dc.getAttribute("data-prdecidir"));
    const cf = e.target.closest("[data-prconfirmar]");
    if (cf) return enviarProposta(cf.getAttribute("data-prop"), cf.getAttribute("data-prconfirmar"), cf);
    const vt = e.target.closest("[data-prvoltar]");
    if (vt) $("pconf-" + vt.getAttribute("data-prvoltar")).innerHTML = "";
  });
  $("v-os").addEventListener("click", (e) => {
    const anx = e.target.closest("[data-anexos]");
    if (anx) return carregarAnexos(anx.getAttribute("data-anexos"));
    const dec = e.target.closest("[data-decidir]");
    if (dec) return pedirConfirmacao(dec.dataset.os, dec.dataset.item, dec.dataset.decidir);
    const conf = e.target.closest("[data-confirmar]");
    if (conf) return enviarDecisao(conf.dataset.os, conf.dataset.item, conf.dataset.confirmar, conf);
    const canc = e.target.closest("[data-cancelar]");
    if (canc) { const a = $("conf-" + canc.dataset.cancelar); if (a) a.innerHTML = ""; }
  });
  $("sair").addEventListener("click", sair);
  document.addEventListener("toggle", (e) => { if (e.target.matches && e.target.matches("details")) observarVistos(); }, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) observarVistos(); });

  // Comportamentos do site (cabeçalho, menu e links de WhatsApp)
  const header = $("header");
  const marcar = () => header && header.classList.toggle("is-scrolled", window.scrollY > 8);
  addEventListener("scroll", marcar, { passive: true }); marcar();
  const nav = $("nav");
  $("menu-toggle").addEventListener("click", () => nav.classList.toggle("aberto"));
  document.querySelectorAll(".link-whats").forEach((a) => {
    a.href = WA + encodeURIComponent(a.getAttribute("data-whats") || "Olá!");
    a.target = "_blank"; a.rel = "noopener";
  });

  $("formLogin").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cel = $("celLogin").value, senha = $("senhaLogin").value;
    if (loginDigits(cel).length < 10) { $("erroLogin").textContent = "Informe o celular com DDD."; return; }
    $("erroLogin").textContent = "";
    try { salvarSessao(await authFetch("password", { email: loginEmail(cel), password: senha })); $("senhaLogin").value = ""; abrirPainel(); }
    catch { $("erroLogin").textContent = "Celular ou senha não conferem. Se for seu primeiro acesso, crie sua senha abaixo."; }
  });
  $("irEsqueci").addEventListener("click", () => $("avisoEsqueci").classList.toggle("hide"));
  $("irPrimeiro").addEventListener("click", () => { $("fLogin").classList.add("hide"); $("fPrimeiro").classList.remove("hide"); etapa(1); $("celPrimeiro").focus(); });
  $("voltar").addEventListener("click", () => { $("fPrimeiro").classList.add("hide"); $("fLogin").classList.remove("hide"); });
  function etapa(n) { [1, 2, 3].forEach((i) => { $("etapa" + i).classList.toggle("hide", i !== n); $("p" + i).classList.toggle("on", i <= n); }); }

  let celPrimeiro = "", codigoOk = "";
  $("formCel").addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = loginDigits($("celPrimeiro").value);
    if (d.length < 10) { $("erroCel").textContent = "Informe o celular com DDD."; return; }
    $("erroCel").textContent = "";
    try {
      await api("/customer/first-access/request-code", { publico: true, metodo: "POST", corpo: { login: d } });
      celPrimeiro = d;
      $("txtEnviado").textContent = `Se o número terminado em ${d.slice(-4)} estiver cadastrado, você recebe um código de 6 dígitos pelo WhatsApp. Ele vale por 10 minutos.`;
      etapa(2); $("codigo").focus();
    } catch (err) {
      $("erroCel").textContent = err.status === 503 ? "O primeiro acesso pelo site ainda não está liberado. Fale com a loja pelo WhatsApp." : (err.message || "Não foi possível enviar o código agora.");
    }
  });
  $("formCod").addEventListener("submit", (e) => {
    e.preventDefault();
    const c = dig($("codigo").value);
    if (c.length !== 6) { $("erroCod").textContent = "O código tem 6 dígitos."; return; }
    codigoOk = c; $("erroCod").textContent = ""; etapa(3); $("senha1").focus();
  });
  $("formSenha").addEventListener("submit", async (e) => {
    e.preventDefault();
    const a = $("senha1").value, b = $("senha2").value;
    if (a.length < 8) { $("erroSenha").textContent = "A senha precisa ter pelo menos 8 caracteres."; return; }
    if (a !== b) { $("erroSenha").textContent = "As duas senhas não são iguais."; return; }
    $("erroSenha").textContent = "";
    try {
      const j = await api("/customer/first-access", { publico: true, metodo: "POST", corpo: { login: celPrimeiro, code: codigoOk, password: a } });
      const s = j.session || j;
      if (s && s.access_token) salvarSessao(s); else salvarSessao(await authFetch("password", { email: loginEmail(celPrimeiro), password: a }));
      $("senha1").value = ""; $("senha2").value = ""; abrirPainel();
    } catch (err) {
      if (err.status === 401) { etapa(2); $("erroCod").textContent = err.message || "Código inválido ou expirado."; }
      else $("erroSenha").textContent = err.message || "Não foi possível criar sua senha agora.";
    }
  });

  if (!CFG.ANON_KEY) { $("erroLogin").textContent = "Portal em configuração."; }
  else if (memoria) abrirPainel();
})();
