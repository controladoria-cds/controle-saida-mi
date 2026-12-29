// Tela de trocar senha: obrigatória no primeiro acesso (senha expirada) ou voluntária.
import { api } from '../api.js';
import { esc, ehApp } from '../util.js';

export function telaTrocarSenha(raiz, { obrigatoria, titulo = 'Trocar senha', aoConcluir, aoCancelar, aoSair }) {
  raiz.innerHTML = `
    <div class="centro">
      <form class="cartao" id="form-senha" autocomplete="off">
        <h1 class="titulo-tela">${obrigatoria ? 'Defina uma nova senha' : titulo}</h1>
        ${obrigatoria ? '<p class="dica">Sua senha é provisória. Crie a sua para continuar.</p>' : ''}
        <label>Senha atual<input name="atual" aria-describedby="erro-senha" type="password" required autocomplete="current-password"></label>
        <label>Nova senha<input name="nova" aria-describedby="erro-senha" type="password" required minlength="8" maxlength="72" autocomplete="new-password"></label>
        <label>Repita a nova senha<input name="repete" type="password" required minlength="8" maxlength="72" autocomplete="new-password"></label>
        <small>Mínimo de 8 caracteres.</small>
        <p class="erro" role="alert" id="erro-senha" hidden></p>
        <button class="btn grande" type="submit">Salvar senha</button>
        <button class="btn sec" type="button" id="voltar">${obrigatoria ? 'Sair' : 'Cancelar'}</button>
        ${obrigatoria ? '' : '<button class="btn-link" type="button" id="sair-conta">Sair da conta</button>'}
      </form>
    </div>`;
  const form = raiz.querySelector('#form-senha');
  const erro = raiz.querySelector('#erro-senha');
  raiz.querySelector('#voltar').onclick = obrigatoria ? aoSair : aoCancelar;
  const sairConta = raiz.querySelector('#sair-conta');
  if (sairConta) sairConta.onclick = aoSair;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    erro.hidden = true;
    form.repete.removeAttribute('aria-invalid');
    const botao = form.querySelector('button[type=submit]');
    if (form.nova.value !== form.repete.value) {
      erro.textContent = 'As duas senhas não são iguais.'; erro.hidden = false;
      form.repete.setAttribute('aria-invalid', 'true'); form.repete.focus(); return;
    }
    botao.disabled = true; botao.textContent = 'Salvando…'; botao.setAttribute('aria-busy', 'true');
    try {
      await api.trocarSenha(form.nova.value, form.atual.value);
      aoConcluir();
    } catch (e) {
      erro.textContent = e.message; erro.hidden = false;
      botao.disabled = false; botao.textContent = 'Salvar senha'; botao.removeAttribute('aria-busy');
    }
  };
  if (!ehApp()) form.atual.focus();
}
