# tests/cliente/

- `cliente.test.mjs`: cliente real (`src/api.js`, `src/chegada/api.js`, fila offline) nos emuladores Auth + Firestore.
- `ambiente.mjs`: carrega `src/` pelo Vite e simula o navegador.
- `npm run test:cliente` (precisa de Java; roda em `testes.yml`).
