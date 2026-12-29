// Último acesso: cada um grava só o próprio, com a hora do servidor, sem atrapalhar a edição pelo admin.
import { test, before, after } from 'node:test';
import {
  ambiente, horas, assertFails, assertSucceeds, doc, updateDoc, serverTimestamp,
} from './apoio.mjs';

let env;
let como;
before(async () => { ({ env, como } = await ambiente()); });
after(() => env.cleanup());

test('ultimo_acesso', async () => {
  const meu = doc(como('port'), 'perfis', 'port');
  await assertSucceeds(updateDoc(meu, { ultimo_acesso: serverTimestamp() }));
  await assertFails(updateDoc(meu, { ultimo_acesso: horas(-1) }));
  await assertFails(updateDoc(meu, { ultimo_acesso: serverTimestamp(), papel: 'admin' }));
  await assertFails(updateDoc(doc(como('bal'), 'perfis', 'port'), { ultimo_acesso: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(como('adm'), 'perfis', 'port'), { nome: 'Outro nome' }));
});
