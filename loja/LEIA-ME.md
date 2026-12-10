# Publicar a extensão na loja do Edge
1. `node loja/gerar.mjs` (gera `loja/extensao-edge.zip`).
2. https://partner.microsoft.com/dashboard/microsoftedge > criar conta de desenvolvedor (grátis) > **Create new extension** > enviar o zip.
3. Availability: **Hidden** (só instala quem tem o link).
4. Privacidade: https://controladoria-cds.github.io/controle-saida-mi/privacidade-extensao.html
5. Descrição: "Lança no WMS interno as chegadas de veículos registradas no Controle de Saída MI."
6. Notas ao revisor: "Internal company tool. It only works with the intranet system http://stvapl, which is not reachable from outside. It fills the WMS arrival form with data registered in our web app."
7. Aprovada: cada PC abre o link, clica **Obter** e **remove a extensão antiga** (as duas juntas lançam em dobro).

- Versão nova: subir `version` no `manifest.json`, gerar o zip e enviar em **Update**.
