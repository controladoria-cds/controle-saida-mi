// Tela de login (e-mail + senha do Supabase Auth).
import { api } from '../api.js';
import { ehApp } from '../util.js';
import { versaoInstalada } from '../atualizador.js';

export function telaLogin(raiz, aoEntrar) {
  raiz.innerHTML = `
    <div class="login">
      <section class="login-marca">
        <img src="./marca.webp" alt="Controladoria Administrativa CDs, Seara" width="240" height="218">
        <h1>Controle de Entrada e Saída - MI</h1>
      </section>
      <form id="form-login" autocomplete="on">
        <h2 class="so-leitor">Entrar</h2>
        ${api.demo ? `<p class="dica">Modo demonstração: use <b>balanca@demo</b>, <b>portaria@demo</b>
          ou <b>admin@demo</b>, com qualquer senha.</p>` : ''}
        <label>E-mail<input name="email" type="email" required autocomplete="username" inputmode="email" spellcheck="false"></label>
        <label>Senha<input name="senha" type="password" ${api.demo ? '' : 'required'} autocomplete="current-password"></label>
        <p class="erro" role="alert" id="erro-login" hidden></p>
        <button class="btn grande" type="submit">Entrar</button>
        <p class="versao" id="versao-app" hidden></p>
      </form>
    </div>`;
  const form = raiz.querySelector('#form-login');
  const erro = raiz.querySelector('#erro-login');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const botao = form.querySelector('button');
    botao.disabled = true; botao.textContent = 'Entrando…'; botao.setAttribute('aria-busy', 'true'); erro.hidden = true;
    try {
      await api.entrar(form.email.value, form.senha.value);
      aoEntrar();
    } catch (e) {
      erro.textContent = e.message; erro.hidden = false;
      botao.disabled = false; botao.textContent = 'Entrar'; botao.removeAttribute('aria-busy');
    }
  };
  if (!ehApp()) form.email.focus(); // no APK o teclado abriria por cima do logo

  // No APK, mostra a versão instalada (ajuda a conferir a autoatualização).
  versaoInstalada().then((v) => {
    const el = raiz.querySelector('#versao-app');
    if (v && el) { el.textContent = `Versão ${v.versionName}`; el.hidden = false; }
  });
}
