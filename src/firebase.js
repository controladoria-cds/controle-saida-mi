// Única inicialização do Firebase; api.js e chegada/api.js usam estas mesmas instâncias.
import { initializeApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';

export const FIREBASE_CONFIG = {
  apiKey: import.meta.env?.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env?.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env?.VITE_FIREBASE_APP_ID,
};

let instancias;
export function firebase() {
  if (instancias) return instancias;
  const app = initializeApp(FIREBASE_CONFIG);
  // Sem resolvedor de popup: só e-mail e senha (e a CSP/Capacitor não precisam de iframe).
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  // Cache persistente: reconexão não cobra a consulta inteira de novo (cota diária de leituras).
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  instancias = { app, auth, db };
  return instancias;
}
