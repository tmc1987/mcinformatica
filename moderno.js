/* ============================================================
   MC INFORMÁTICA — Detalhes de interface
   - cabeçalho com sombra ao rolar
   - selo "aberto agora" calculado pelo horário de Brasília
   - destaque do dia na lista de horários
   - letreiro da faixa azul
   - entrada suave dos blocos ao rolar
   ============================================================ */
(() => {
    // Horário da loja (0 = domingo). Mesmo horário do rodapé.
    const HORARIOS = {
        1: [9, 18], 2: [9, 18], 3: [9, 18], 4: [9, 18], 5: [9, 18],
        6: [9, 13]
    };
    const NOMES_DIA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
    const movimentoReduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // ---------- Cabeçalho ----------
    const header = document.querySelector(".header");
    if (header) {
        const marcar = () => header.classList.toggle("is-scrolled", window.scrollY > 8);
        marcar();
        window.addEventListener("scroll", marcar, { passive: true });
    }

    // ---------- Hora local da loja (Brodowski/SP) ----------
    function agoraNaLoja() {
        try {
            const partes = new Intl.DateTimeFormat("en-US", {
                timeZone: "America/Sao_Paulo",
                weekday: "short",
                hour: "numeric",
                minute: "numeric",
                hourCycle: "h23"
            }).formatToParts(new Date());
            const valor = (tipo) => partes.find((p) => p.type === tipo)?.value;
            const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(valor("weekday"));
            return { dia, minutos: Number(valor("hour")) * 60 + Number(valor("minute")) };
        } catch {
            const d = new Date();
            return { dia: d.getDay(), minutos: d.getHours() * 60 + d.getMinutes() };
        }
    }

    function proximaAbertura(dia) {
        for (let i = 1; i <= 7; i++) {
            const d = (dia + i) % 7;
            if (HORARIOS[d]) return { d, emDias: i };
        }
        return null;
    }

    function textoStatus() {
        const { dia, minutos } = agoraNaLoja();
        const hoje = HORARIOS[dia];
        if (hoje && minutos >= hoje[0] * 60 && minutos < hoje[1] * 60) {
            return { aberto: true, titulo: "Aberto agora", detalhe: `até ${hoje[1]}h` };
        }
        if (hoje && minutos < hoje[0] * 60) {
            return { aberto: false, titulo: "Fechado agora", detalhe: `abre hoje às ${hoje[0]}h` };
        }
        const prox = proximaAbertura(dia);
        if (!prox) return null;
        const quando = prox.emDias === 1 ? "amanhã" : NOMES_DIA[prox.d];
        return { aberto: false, titulo: "Fechado agora", detalhe: `abre ${quando} às ${HORARIOS[prox.d][0]}h` };
    }

    function atualizarStatus() {
        const status = textoStatus();
        document.querySelectorAll("[data-status-loja]").forEach((el) => {
            if (!status) { el.hidden = true; return; }
            el.hidden = false;
            el.classList.toggle("is-aberto", status.aberto);
            el.innerHTML = `<span class="status-luz" aria-hidden="true"></span> ${status.titulo} <small>· ${status.detalhe}</small>`;
        });
        const { dia } = agoraNaLoja();
        document.querySelectorAll("[data-dias]").forEach((li) => {
            const dias = li.dataset.dias.split(",").map(Number);
            li.classList.toggle("is-hoje", dias.includes(dia));
        });
    }
    atualizarStatus();
    window.setInterval(atualizarStatus, 60000);

    // ---------- Letreiro da faixa azul ----------
    const faixa = document.querySelector(".faixa-manifesto div");
    if (faixa && !movimentoReduzido) {
        const conteudo = faixa.innerHTML;
        faixa.innerHTML =
            `<span class="faixa-copia">${conteudo} <span>✳</span>&nbsp;</span>` +
            `<span class="faixa-copia" aria-hidden="true">${conteudo} <span>✳</span>&nbsp;</span>`;
        faixa.parentElement.classList.add("is-letreiro");
    }

    // ---------- Entrada suave ao rolar ----------
    if (movimentoReduzido || !("IntersectionObserver" in window)) return;
    const grupos = [
        ".diferencial",
        ".secao-intro",
        ".grade-servicos .servico",
        ".visite-card",
        ".convite-conteudo",
        ".catalogo-intro",
        ".rodape-coluna"
    ];
    const alvos = [];
    grupos.forEach((seletor) => {
        document.querySelectorAll(seletor).forEach((el, i) => {
            el.dataset.revelar = "";
            el.style.setProperty("--ordem", String(i % 4));
            alvos.push(el);
        });
    });
    if (!alvos.length) return;
    document.documentElement.classList.add("mc-anima");
    const observador = new IntersectionObserver((entradas) => {
        entradas.forEach((entrada) => {
            if (!entrada.isIntersecting) return;
            entrada.target.classList.add("is-visivel");
            observador.unobserve(entrada.target);
        });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    alvos.forEach((el) => observador.observe(el));
})();
