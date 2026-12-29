// Conexão com o Firebase: variáveis VITE_FIREBASE_* no build (ver firebase.js). A configuração
// web é pública por natureza: quem protege os dados são o login e firestore.rules.
//
// Sem apiKey ou projectId, o app roda em MODO DEMONSTRAÇÃO: dados só neste navegador
// (localStorage), usuários balanca@demo e portaria@demo, qualquer senha.
import { FIREBASE_CONFIG } from './firebase.js';

export const MODO_DEMO = !FIREBASE_CONFIG.apiKey || !FIREBASE_CONFIG.projectId;
