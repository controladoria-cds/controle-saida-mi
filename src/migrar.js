// Traz os dados do endereço antigo (bwernerdev.github.io) para o novo. O navegador separa
// por endereço: o antigo abre numa janela e manda as chaves `csmi-*` por postMessage.
// Só no site novo. A sessão não vai junto: é só entrar de novo.
const ANTIGO = 'https://bwernerdev.github.io';
export const NOVO = 'https://controladoria-cds.github.io';

/** Liga o botão; some fora do endereço novo e no APK (origem diferente). */
export function ligarMigracao(botao) {
  if (location.origin !== NOVO) { botao.hidden = true; return; }
  botao.hidden = false;
  botao.onclick = () => {
    if (!confirm('Trazer os dados do endereço antigo? Isso substitui o que já está salvo aqui.')) return;
    const janela = window.open(`${ANTIGO}/controle-saida-mi/migrar.html`, 'migrar-csmi', 'width=420,height=320');
    if (!janela) { alert('O navegador bloqueou a janela. Libere pop-ups para este site e tente de novo.'); return; }
    const limite = setTimeout(() => {
      window.removeEventListener('message', ouvir);
      alert('Não recebi os dados do endereço antigo. Tente de novo.');
    }, 15000);
    function ouvir(ev) {
      if (ev.origin !== ANTIGO || ev.source !== janela) return;
      const d = ev.data;
      if (!d || d.tipo !== 'controle-saida-mi:dados' || typeof d.local !== 'object') return;
      clearTimeout(limite);
      window.removeEventListener('message', ouvir);
      let n = 0;
      for (const [k, v] of Object.entries(d.local || {})) {
        if (!k.startsWith('csmi-') || typeof v !== 'string') continue;
        try { localStorage.setItem(k, v); n++; } catch { /* modo privado */ }
      }
      try { janela.close(); } catch { /* já fechada */ }
      alert(n ? `Pronto: ${n} itens trazidos. A página vai recarregar.` : 'O endereço antigo não tinha dados para trazer.');
      if (n) location.reload();
    }
    window.addEventListener('message', ouvir);
  };
}
