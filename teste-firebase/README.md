# teste-firebase

Página descartável: prova login, gravação, leitura e tempo real do Firebase na rede interna antes da migração. Abrir `index.html` no PC da balança. Apagar depois.

No console do Firebase:
- Authentication: ativar E-mail/senha e criar um usuário de teste.
- Firestore: criar o banco em `southamerica-east1`, modo de produção.
- Regras do Firestore:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /teste_conexao/{id} { allow read, write: if request.auth != null; }
  }
}
```
