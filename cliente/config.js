/* Área do cliente MC Informática — configuração pública.
   A chave "anon" do Supabase é pública por natureza: quem protege os dados
   são as regras RLS do banco e a customer-api. NUNCA coloque aqui a
   service_role nem o token do WhatsApp. */
window.MC_PORTAL = {
  API_URL: "https://api.mcinformatica.net.br",
  ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzg0ODA5NjYxLCJleHAiOjE5NDI0ODk2NjF9.C5o86U-ESjM_1xJm7VZAoRsDA_6W4dyvID7Bn2M9F_0", // anon (role: anon), pública
  WHATSAPP_LOJA: "5516996198688",
  PROPOSTA_DECISAO: true
};
