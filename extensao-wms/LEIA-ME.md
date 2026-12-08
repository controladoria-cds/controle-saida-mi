# Extensão WMS (Chrome e Edge)
- Instalar: `chrome://extensions` ou `edge://extensions` > Modo do desenvolvedor > Carregar sem pacote > esta pasta.
- Atualização automática: clicar no ícone da extensão > "Autorizar atualização automática" > escolher esta pasta > "Permitir em todas as visitas" (uma vez). Confere a cada 1 h; "↑" no ícone = precisa de 1 clique.
- Publicar versão nova: mudar `version` no `manifest.json` e dar push (o Pages publica). Mudou permissão, site ou content script: cada PC copia a pasta de novo.
- Só funciona com o WMS (`http://stvapl`) logado no mesmo navegador. Sem login, o app mostra "Faça login no WMS".
- O app (painel web) detecta a extensão sozinho; sem ela a chegada é registrada normal e a ficha fica "Não lançado".
- Ensaio (faz tudo menos REGISTRAR CHEGADA): no console do app, `localStorage['csmi-wms-ensaio']='1'`; desligar: `removeItem`.
- Mudou o app de endereço? Ajustar `matches` do `ponte.js` em `manifest.json`.
- Linha da expedição/recebimento: texto da coluna Tipo; só segue com exatamente uma.
