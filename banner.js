/* Banner de serviços: navegação manual, rotação automática e pausa para leitura. */
(() => {
    const banner = document.querySelector(".banner-servicos");
    if (!banner) return;

    const telas = [...banner.querySelectorAll(".banner-tela")];
    const pontos = [...banner.querySelectorAll(".banner-pontos button")];
    const contador = document.getElementById("banner-contador");
    const botaoPausa = document.getElementById("banner-pausa");
    const movimentoReduzido = window.matchMedia("(prefers-reduced-motion: reduce)");
    let atual = 0;
    let timer;
    let transicao;
    let pausadoPeloUsuario = false;

    // Economia de dados: com "economizar dados" ligado ou rede 2G, fica só a imagem.
    const conexao = navigator.connection || {};
    const economizarDados = Boolean(conexao.saveData) || /(^|-)2g$/.test(conexao.effectiveType || "");
    let bannerNaTela = true;

    // Cada vídeo só é baixado quando o destaque dele aparece (antes, os 5 carregavam juntos).
    function prepararVideo(tela) {
        const existente = tela.querySelector(".banner-video");
        if (existente) return existente;
        const caminho = tela.dataset.video;
        const arte = tela.querySelector(".banner-arte");
        if (!caminho || !arte || economizarDados) return null;
        const video = document.createElement("video");
        video.className = "banner-video";
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute("muted", "");
        video.setAttribute("playsinline", "");
        video.setAttribute("aria-hidden", "true");
        video.preload = "auto";
        if (tela.dataset.poster) {
            video.poster = tela.dataset.poster;
            arte.style.setProperty("--poster", `url("${tela.dataset.poster}")`);
        }
        video.src = caminho;
        arte.classList.add("has-banner-video");
        video.addEventListener("error", () => {
            video.remove();
            arte.classList.remove("has-banner-video");
        }, { once: true });
        arte.prepend(video);
        return video;
    }

    // Pausa o vídeo quando o carrossel sai da tela.
    if ("IntersectionObserver" in window) {
        new IntersectionObserver((entradas) => {
            bannerNaTela = entradas[0].isIntersecting;
            sincronizarVideos();
        }, { threshold: 0.15 }).observe(banner);
    }

    function sincronizarVideos() {
        telas.forEach((tela, indice) => {
            const video = tela.querySelector(".banner-video");
            if (!video) return;
            const deveReproduzir = indice === atual && bannerNaTela && !document.hidden && !movimentoReduzido.matches && !pausadoPeloUsuario;
            if (deveReproduzir) video.play().catch(() => {});
            else video.pause();
        });
    }

    function mostrar(indice) {
        const proximo = (indice + telas.length) % telas.length;
        window.clearTimeout(transicao);
        telas.forEach(tela => {
            if (tela.classList.contains("is-exiting")) {
                tela.classList.remove("is-exiting");
                tela.hidden = true;
            }
        });

        if (proximo !== atual) {
            const anterior = telas[atual];
            anterior.classList.remove("is-active");
            if (movimentoReduzido.matches) {
                anterior.hidden = true;
            } else {
                anterior.classList.add("is-exiting");
                transicao = window.setTimeout(() => {
                    anterior.classList.remove("is-exiting");
                    anterior.hidden = true;
                }, 700);
            }
        }

        atual = proximo;
        telas[atual].hidden = false;
        telas[atual].classList.add("is-active");
        const videoAtivo = prepararVideo(telas[atual]);
        if (videoAtivo) {
            try { videoAtivo.currentTime = 0; } catch {}
        }
        pontos.forEach((ponto, posicao) => {
            const ativo = posicao === atual;
            ponto.classList.toggle("is-active", ativo);
            if (ativo) ponto.setAttribute("aria-current", "true");
            else ponto.removeAttribute("aria-current");
        });
        contador.textContent = `${String(atual + 1).padStart(2, "0")} / ${String(telas.length).padStart(2, "0")}`;
        sincronizarVideos();
    }

    function parar() {
        window.clearTimeout(timer);
        timer = undefined;
    }

    function iniciar() {
        parar();
        banner.classList.toggle("is-paused", pausadoPeloUsuario || movimentoReduzido.matches || document.hidden);
        sincronizarVideos();
        if (document.hidden || movimentoReduzido.matches || pausadoPeloUsuario) return;
        // Reinicia o indicador sempre que os 10 segundos de exibição recomeçam.
        pontos[atual].classList.remove("is-active");
        void pontos[atual].offsetWidth;
        pontos[atual].classList.add("is-active");
        timer = window.setTimeout(() => {
            mostrar(atual + 1);
            iniciar();
        }, 10000);
    }

    botaoPausa.addEventListener("click", () => {
        pausadoPeloUsuario = !pausadoPeloUsuario;
        botaoPausa.setAttribute("aria-pressed", String(pausadoPeloUsuario));
        botaoPausa.setAttribute("aria-label", pausadoPeloUsuario ? "Retomar rotação automática" : "Pausar rotação automática");
        botaoPausa.querySelector("i").className = pausadoPeloUsuario ? "fa-solid fa-play" : "fa-solid fa-pause";
        iniciar();
    });

    banner.querySelector("#banner-anterior").addEventListener("click", () => {
        mostrar(atual - 1);
        iniciar();
    });
    banner.querySelector("#banner-proximo").addEventListener("click", () => {
        mostrar(atual + 1);
        iniciar();
    });
    pontos.forEach((ponto, indice) => ponto.addEventListener("click", () => {
        mostrar(indice);
        iniciar();
    }));

    document.addEventListener("visibilitychange", iniciar);
    movimentoReduzido.addEventListener("change", iniciar);

    mostrar(0);
    iniciar();
})();
