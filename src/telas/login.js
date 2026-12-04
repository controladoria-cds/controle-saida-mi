// Tela de login (e-mail + senha do Supabase Auth).
import { api } from '../api.js';
import { ehApp, esc } from '../util.js';
import { versaoInstalada } from '../atualizador.js';
import { ligarMigracao } from '../migrar.js';

export function telaLogin(raiz, aoEntrar) {
  raiz.innerHTML = `
    <div class="centro login">
      <form class="cartao" id="form-login" autocomplete="on">
        <div class="login-marca"><img src="./marca.webp" alt="Controladoria Administrativa CDs, Seara" width="132" height="120">
          <h1>Controle de Entrada e Saída - MI</h1></div>
        ${api.demo ? `<p class="dica">Modo demonstração: use <b>balanca@demo</b>, <b>portaria@demo</b>
          ou <b>admin@demo</b>, com qualquer senha.</p>` : ''}
        <label>E-mail<input name="email" type="email" required autocomplete="username" inputmode="email"></label>
        <label>Senha<input name="senha" type="password" ${api.demo ? '' : 'required'} autocomplete="current-password"></label>
        <p class="erro" id="erro-login" hidden></p>
        <button class="btn grande" type="submit">Entrar</button>
        <p class="versao" id="versao-app" hidden></p>
        <button class="btn-link" type="button" id="botao-migrar" hidden title="Traz o que ficou salvo no endereço antigo (bwernerdev.github.io)">Trazer dados do endereço antigo</button>
      </form>
    </div>`;
  const form = raiz.querySelector('#form-login');
  const erro = raiz.querySelector('#erro-login');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const botao = form.querySelector('button');
    botao.disabled = true; botao.textContent = 'Entrando…'; erro.hidden = true;
    try {
      await api.entrar(form.email.value, form.senha.value);
      aoEntrar();
    } catch (e) {
      erro.innerHTML = esc(e.message); erro.hidden = false;
      botao.disabled = false; botao.textContent = 'Entrar';
    }
  };
  if (!ehApp()) form.email.focus(); // no APK o teclado abriria por cima do logo
  ligarMigracao(raiz.querySelector('#botao-migrar'));

  // No APK, mostra a versão instalada (ajuda a conferir a autoatualização).
  versaoInstalada().then((v) => {
    const el = raiz.querySelector('#versao-app');
    if (v && el) { el.textContent = `Versão ${v.versionName}`; el.hidden = false; }
  });
}
