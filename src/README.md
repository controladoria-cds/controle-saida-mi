# src/

| Arquivo | Conteúdo |
|---|---|
| `main.js` | Entrada: sessão → perfil → casca (menu lateral, cabeçalho com abas, faixa de rede) → tela do sistema e aba. Endereço por aba (`#/sistema/aba`); a casca fica e só o conteúdo é remontado |
| `api.js` | Camada de dados com a mesma interface em duas versões: Supabase (produção) e demonstração (`api-demo.js`, carregada sob demanda). Guarda a sessão de login (nativo no APK) e lança `SemConexao` quando há sessão salva mas não há rede |
| `api-demo.js` | Backend de demonstração em `localStorage`. Só entra quando o build não tem `VITE_SUPABASE_URL` |
| `offline.js` | Modo offline, por cima de `api.js`: cópia local das listas e do perfil, fila de cadastro/saída/cancelamento feitos sem rede e lista do que o servidor recusou |
| `atualizador.js` | Só no APK: confere a última Release do GitHub e abre o instalador (plugin nativo `Atualizador`) |
| `config.js` | URL e chave anon do Supabase. Vazio = modo demonstração |
| `util.js` | Placa, lacre, validações, `semConexao()`/`ehErroDeRede`, datas, `esc()`, aviso flutuante, `ehApp()` |
| `icones.js` | Ícones do menu (SVG desenhado à mão, traço único) |
| `style.css` | Tokens em `:root` (cor, tipo, espaço, camadas) e estilo de todas as telas |
| `chegada/` | Regras e dados da Chegada: `campos.js` (ficha), `relatorio.js` (XLSX no navegador), `api.js` (Supabase e demo) |
| `telas/` | Telas e o módulo `comum.js` com o que elas dividem |
